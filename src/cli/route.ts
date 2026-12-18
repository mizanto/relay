import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { selectRoute } from "../core/route.ts";
import type { Policy } from "../core/policy.ts";
import { requestSchema, type Decision, type Request } from "../core/types.ts";
import { boundRefresh, defaultHost, explicitCatalog, routingCatalog, storedCatalog, type CatalogSource, type RefreshHint } from "./catalog-source.ts";
import { resolveCheckout, type Checkout } from "./checkout.ts";
import { gateDelegation } from "./delegation.ts";
import { fingerprintCheckout, type GitFingerprint } from "./git-fingerprint.ts";
import { planLaunch } from "./launch.ts";
import { readHostConfig } from "./host-config.ts";
import { defaultStateDirectory, needsFingerprint, requestHash, StateError, withState, type MeteredOffer } from "./state.ts";
import { readPolicy } from "./policy-file.ts";
import { availabilityFor, refreshUsage, type UsageReaders } from "./usage.ts";
import type { ResolvedRoute } from "../core/types.ts";

/** How long the user's agreement to a metered offer stays valid. */
export const CONFIRMATION_LIFETIME = 10 * 60 * 1000;

const sameRoute = (a: ResolvedRoute, b: ResolvedRoute) =>
  a.provider === b.provider && a.instance === b.instance && a.model === b.model && a.effort === b.effort;

/** Why a confirmation doesn't apply to this route, or nothing when it does. */
export function confirmationIssue(offer: MeteredOffer | undefined, hash: string, route: ResolvedRoute, now: number): string | undefined {
  if (!offer || offer.used) return "confirmation_unknown";
  if (offer.requestHash !== hash) return "confirmation_mismatch";
  if (offer.createdAt > now || now - offer.createdAt > CONFIRMATION_LIFETIME) return "confirmation_expired";
  if (!sameRoute(offer.route, route)) return "confirmation_route_changed";
  return undefined;
}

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
export function decideRoute(input: RouteInput, checkout: Checkout, onRecommendation?: (decision: Decision) => void): RouteOutput {
  const { policyPath, request, explicit, host, directory, id } = input;
  const hostsPath = join(dirname(policyPath), "hosts.toml");
  const scope = { host, projectId: checkout.id };
  const category = (policy: Policy) => Object.hasOwn(policy.tasks, request.category) ? request.category : "unknown";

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

        const source = explicit ?? storedCatalog(state, scope);
        const catalog = source.catalog && routingCatalog(source.catalog, hosts, current, now);
        const availability = availabilityFor(state, policy, now);
        const selected = selectRoute({ policy, request, catalog, now, availability });
        const bounded = boundRefresh(state, scope, selected, { ...source, catalog }, policy, now);
        let recommendation = bounded.decision;
        if (recommendation.route && !launch) {
          recommendation = { action: "stop", reasons: ["worktree_unavailable"], excluded: recommendation.excluded,
            policyVersion: recommendation.policyVersion };
        }
        onRecommendation?.(recommendation);
        const hash = requestHash(request, current.id);
        const metered = recommendation.action === "delegate" && recommendation.route?.usd !== undefined;
        const issue = metered && request.confirm
          ? confirmationIssue(state.meteredOffer(request.confirm), hash, recommendation.route!, now) : undefined;
        if (issue) recommendation = { ...recommendation, reasons: [...recommendation.reasons, issue] };
        const gated = gateDelegation({ decision: recommendation, hosts, checkout, request, catalog,
          decisionId: id, attempt: 1, isolation: launch?.isolation ?? "shared", now,
          confirmed: metered && request.confirm !== undefined && !issue });
        if (gated.decision.action === "delegate" && fingerprint === undefined && needsFingerprint(checkout, launch?.reservation)) {
          return { retry: "fingerprint" };
        }
        const decision = state.recordDecision({ id, checkout, now, reservation: launch?.reservation, request,
          category: category(policy), decision: gated.decision, fingerprint: fingerprint ?? undefined });
        let meteredExtra = {};
        if (metered && decision.route) {
          if (decision.action === "delegate" && request.confirm) state.useMeteredOffer(request.confirm);
          if (decision.action === "manual" && decision.reasons.at(-1) === "metered_confirmation") {
            state.saveMeteredOffer(id, hash, decision.route, now);
            const config = policy.providers[decision.route.provider]!;
            meteredExtra = { metered: { usd: decision.route.usd, spentToday: availability.meteredSpent?.day?.[decision.route.provider] ?? 0,
              maxUsdPerDay: config.max_usd_per_day, maxUsdPerDecision: config.max_usd_per_decision,
              confirmWith: id, confirmWithinMinutes: CONFIRMATION_LIFETIME / 60_000 } };
          }
        }
        return { decision, extra: {
          ...meteredExtra,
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
  usageReaders?: UsageReaders;
};

export function routeRequest(request: Request, options: RouteOptions) {
  let policy;
  try {
    policy = readPolicy(options.policyPath);
  } catch (error) {
    return { result: decisionResult({ action: "stop", reasons: ["invalid_policy"], excluded: [] }), error };
  }

  const explicit = options.catalogPath ? explicitCatalog(options.catalogPath) : undefined;
  const hosts = readHostConfig(join(dirname(options.policyPath), "hosts.toml"));
  const id = randomUUID();
  let checkout;
  try {
    checkout = resolveCheckout(request.project);
  } catch {
    return { result: decisionResult({ action: "stop", reasons: ["checkout_unavailable"], excluded: [] }, id) };
  }
  if (options.allowsCheckout && !options.allowsCheckout(checkout)) {
    return { result: decisionResult({ action: "stop", reasons: ["project_not_allowed"], excluded: [] }, id) };
  }
  // Slow readers run before the transaction. Without a reading, routing is the same as before.
  refreshUsage(policy, options.directory, Date.now(), options.usageReaders);
  let recommendation: Decision | undefined;
  try {
    const { decision, extra } = decideRoute({ ...options, request, explicit, id },
      checkout, (value) => { recommendation = value; });
    return { result: decisionResult(decision, id, extra) };
  } catch (error) {
    // No state was stored. Direct work can still proceed.
    const now = Date.now();
    const catalog = explicit?.catalog && routingCatalog(explicit.catalog, hosts, checkout, now);
    const local = recommendation ?? selectRoute({ policy, request, catalog, now });
    if (local.action === "direct") {
      return { result: decisionResult({ ...local, reasons: [...local.reasons, "state_unavailable"] }, id) };
    }
    const reason = error instanceof StateError ? error.message : "state_unavailable";
    if (local.reasons.includes("unknown_category")) {
      return { result: decisionResult({ ...local, reasons: [...local.reasons, reason] }, id) };
    }
    return { result: decisionResult({ action: "stop", reasons: [reason], excluded: [] }, id) };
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
