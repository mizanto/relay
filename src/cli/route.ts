import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { resolveRequest, selectRoute } from "../core/route.ts";
import type { Policy } from "../core/policy.ts";
import { requestSchema, type CategoryRequest, type Decision, type Request } from "../core/types.ts";
import { boundRefresh, defaultHost, explicitCatalog, routingCatalog, storedCatalog, type CatalogSource, type RefreshHint } from "./catalog-source.ts";
import { resolveCheckout, type Checkout } from "./checkout.ts";
import { gateDelegation } from "./delegation.ts";
import { fingerprintCheckout, type GitFingerprint } from "./git-fingerprint.ts";
import { planLaunch } from "./launch.ts";
import { readHostConfig } from "./host-config.ts";
import { defaultStateDirectory, needsFingerprint, StateError, withState } from "./state.ts";
import { readPolicy } from "./policy-file.ts";

function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Invalid ${label} JSON`);
  }
}

export function parseRequest(input: unknown): Request {
  const request = requestSchema.safeParse(input);
  if (!request.success) {
    throw new Error(`Invalid request: ${request.error.issues.map(({ path }) => path.join(".") || "request").join(", ")}`);
  }
  return request.data;
}
function decisionResult(decision: Decision, decisionId = randomUUID(), extra: object = {}) {
  return { decisionId, ...decision, ...extra };
}

function profileFields(request: Request, resolved: CategoryRequest) {
  return "profile" in request ? { profile: request.profile, category: resolved.category } : {};
}

function invalidRequest(policy: Policy): Decision {
  return { action: "stop", reasons: ["invalid_request"], excluded: [], policyVersion: policy.version };
}

function routeOptions(args: string[]) {
  try {
    return parseArgs({
      args, options: { policy: { type: "string" }, catalog: { type: "string" }, host: { type: "string" },
        json: { type: "boolean" }, "state-dir": { type: "string" } },
    }).values;
  } catch {
    throw new Error("Invalid route arguments");
  }
}

export type RouteInput = {
  policyPath: string; request: Request; explicit?: CatalogSource; host: string; directory: string; id: string;
  clean?: (path: string) => boolean;
  /** Called after each preparation outside the transaction. Tests use it to change the checkout. */
  afterPrepare?: (round: number) => void;
};
export type RouteOutput = { decision: Decision; extra: object };

const ROUNDS = 3;

type Settled = { decision: Decision; extra: object };
type Retry = "changed" | "fingerprint";

/**
 * Prepares what is slow outside SQLite (isolation, the fingerprint), then decides inside one transaction.
 * The transaction rereads everything that could have changed, namely the policy, hosts, catalog, disables, the
 * clock and the checkout. It then accepts the preparation only if no shared writer took or released the
 * checkout since it began. Otherwise it prepares again. `delegate` is returned only after the slot is stored.
 */
export function decideRoute(input: RouteInput, checkout: Checkout,
  onRecommendation?: (decision: Decision, resolved: CategoryRequest) => void): RouteOutput {
  const { policyPath, request, explicit, host, directory, id } = input;
  const hostsPath = join(dirname(policyPath), "hosts.toml");
  const scope = { host, projectId: checkout.id };
  for (let round = 0; round < ROUNDS; round++) {
    // The epoch is read first, so the isolation check and the fingerprint below are at least as new as it.
    const epoch = withState(directory, (state) => state.epoch(checkout.id));
    const prepared = readPolicy(policyPath);
    const launch = planLaunch(request, checkout, prepared.limits.max_children, input.clean);
    let fingerprint: GitFingerprint | null | undefined;
    input.afterPrepare?.(round);

    for (;;) {
      const outcome = withState(directory, (state): Settled | { retry: Retry } => {
        if (state.epoch(checkout.id) !== epoch) return { retry: "changed" };
        const now = Date.now();
        let policy: Policy;
        let hosts: ReturnType<typeof readHostConfig>;
        let current: Checkout;
        try {
          policy = readPolicy(policyPath);
          hosts = readHostConfig(hostsPath);
          current = resolveCheckout(request.project);
        } catch {
          return { decision: { action: "stop", reasons: ["config_changed"], excluded: [] }, extra: {} };
        }
        if (policy.limits.max_children !== prepared.limits.max_children
            || current.id !== checkout.id || current.path !== checkout.path) return { retry: "changed" };

        const resolved = resolveRequest(policy, request);
        if (!resolved) return { decision: invalidRequest(policy), extra: {} };
        const source = explicit ?? storedCatalog(state, scope);
        const catalog = source.catalog && routingCatalog(source.catalog, hosts, current, now);
        const selected = selectRoute({ policy, request: resolved, catalog, now,
          availability: { disabledUntil: state.disabledUntil(now) } });
        const bounded = boundRefresh(state, scope, selected, { ...source, catalog }, policy, now);
        let recommendation = bounded.decision;
        if (recommendation.route && !launch) {
          recommendation = { action: "stop", reasons: ["worktree_unavailable"], excluded: recommendation.excluded,
            policyVersion: recommendation.policyVersion };
        }
        onRecommendation?.(recommendation, resolved);
        const gated = gateDelegation({ decision: recommendation, hosts, checkout, request: resolved, catalog,
          decisionId: id, attempt: 1, isolation: launch?.isolation ?? "shared", now });
        if (gated.decision.action === "delegate" && fingerprint === undefined && needsFingerprint(checkout, launch?.reservation)) {
          return { retry: "fingerprint" };
        }
        const category = Object.hasOwn(policy.tasks, resolved.category) ? resolved.category : "unknown";
        const decision = state.recordDecision({ id, checkout, now, reservation: launch?.reservation, request: resolved,
          category, decision: gated.decision, fingerprint: fingerprint ?? undefined });
        return { decision, extra: {
          ...profileFields(request, resolved),
          ...(bounded.hint ? { refresh: bounded.hint satisfies RefreshHint } : {}),
          ...(gated.dispatch && decision.route && decision.action === "delegate" ? { dispatch: gated.dispatch } : {}),
          ...(gated.dispatch && decision.route && decision.action === "manual" ? { dispatch: gated.dispatch, dispatchPreview: true } : {}),
        } };
      });
      if (!("retry" in outcome)) return outcome;
      if (outcome.retry === "changed") break;
      try {
        fingerprint = fingerprintCheckout(checkout.path) ?? null;
      } catch {
        fingerprint = null;
      }
    }
  }
  return { decision: { action: "stop", reasons: ["checkout_changed"], excluded: [] }, extra: {} };
}

type RouteOptions = Pick<RouteInput, "policyPath" | "directory" | "host" | "clean"> & {
  catalogPath?: string;
  allowsCheckout?: (checkout: Checkout) => boolean;
};

export function routeRequest(request: Request, options: RouteOptions) {
  let policy;
  try {
    policy = readPolicy(options.policyPath);
  } catch (error) {
    return { result: decisionResult({ action: "stop", reasons: ["invalid_policy"], excluded: [] }), error };
  }
  const resolved = resolveRequest(policy, request);
  const profileError = () => new Error("Invalid request: unknown profile");
  if (!resolved) return { result: decisionResult(invalidRequest(policy)), error: profileError() };

  const explicit = options.catalogPath ? explicitCatalog(options.catalogPath) : undefined;
  const hosts = readHostConfig(join(dirname(options.policyPath), "hosts.toml"));
  const id = randomUUID();
  let fields = profileFields(request, resolved);
  const resultFor = (decision: Decision, extra = {}) => decisionResult(decision, id, { ...fields, ...extra });
  let checkout;
  try {
    checkout = resolveCheckout(request.project);
  } catch {
    return { result: resultFor({ action: "stop", reasons: ["checkout_unavailable"], excluded: [] }) };
  }
  if (options.allowsCheckout && !options.allowsCheckout(checkout)) {
    return { result: resultFor({ action: "stop", reasons: ["project_not_allowed"], excluded: [] }) };
  }
  let recommendation: Decision | undefined;
  try {
    const { decision, extra } = decideRoute({ ...options, request, explicit, id },
      checkout, (value, current) => {
        recommendation = value;
        fields = profileFields(request, current);
      });
    if (decision.reasons.includes("invalid_request")) {
      return { result: decisionResult(decision, id), error: profileError() };
    }
    return { result: resultFor(decision, extra) };
  } catch (error) {
    // No state was stored. Direct work can still proceed.
    const now = Date.now();
    const catalog = explicit?.catalog && routingCatalog(explicit.catalog, hosts, checkout, now);
    const local = recommendation ?? selectRoute({ policy, request: resolved, catalog, now });
    if (local.action === "direct") {
      return { result: resultFor({ ...local, reasons: [...local.reasons, "state_unavailable"] }) };
    }
    const reason = error instanceof StateError ? error.message : "state_unavailable";
    if (local.reasons.includes("unknown_category")) {
      return { result: resultFor({ ...local, reasons: [...local.reasons, reason] }) };
    }
    return { result: resultFor({ action: "stop", reasons: [reason], excluded: [] }) };
  }
}

export function runRoute(args: string[]): number {
  try {
    const values = routeOptions(args);
    if (!values.policy) throw new Error("relay route requires a --policy path");
    const request = parseRequest(parseJson(readFileSync(0, "utf8"), "request"));
    const { result, error } = routeRequest(request, {
      policyPath: values.policy, catalogPath: values.catalog, host: values.host ?? defaultHost,
      directory: values["state-dir"] ?? defaultStateDirectory(),
    });
    console.log(JSON.stringify(result));
    if (error !== undefined) throw error;
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
