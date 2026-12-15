import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { selectRoute } from "../core/route.ts";
import type { Policy } from "../core/policy.ts";
import { requestSchema, type Decision, type Request } from "../core/types.ts";
import { boundRefresh, defaultHost, explicitCatalog, storedCatalog, type CatalogSource, type RefreshHint } from "./catalog-source.ts";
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

function readRequest(): Request {
  const request = requestSchema.safeParse(parseJson(readFileSync(0, "utf8"), "request"));
  if (!request.success) {
    throw new Error(`Invalid request: ${request.error.issues.map(({ path }) => path.join(".") || "request").join(", ")}`);
  }
  return request.data;
}

export { readCatalog } from "./catalog-source.ts";

function printDecision(decision: Decision, decisionId = randomUUID(), extra: object = {}): void {
  console.log(JSON.stringify({ decisionId, ...decision, ...extra }));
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
    const launch = planLaunch(request, checkout, prepared.limits.max_children);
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

        const source: CatalogSource = explicit ?? storedCatalog(state, scope);
        const selected = selectRoute({ policy, request, catalog: source.catalog, now,
          availability: { disabledUntil: state.disabledUntil(now) } });
        const bounded = boundRefresh(state, scope, selected, source, policy, now);
        let recommendation = bounded.decision;
        if (recommendation.route && !launch) {
          recommendation = { action: "stop", reasons: ["worktree_unavailable"], excluded: recommendation.excluded,
            policyVersion: recommendation.policyVersion };
        }
        onRecommendation?.(recommendation);
        const gated = gateDelegation({ decision: recommendation, hosts, checkout, request, catalog: source.catalog,
          decisionId: id, attempt: 1, isolation: launch?.isolation ?? "shared", now });
        if (gated.decision.action === "delegate" && fingerprint === undefined && needsFingerprint(checkout, launch?.reservation)) {
          return { retry: "fingerprint" };
        }
        const decision = state.recordDecision({ id, checkout, now, reservation: launch?.reservation, request,
          category: category(policy), decision: gated.decision, fingerprint: fingerprint ?? undefined });
        return { decision, extra: {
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

export function runRoute(args: string[]): number {
  try {
    const values = routeOptions(args);
    if (!values.policy) throw new Error("relay route requires a --policy path");

    const request = readRequest();
    let policy;
    try {
      policy = readPolicy(values.policy);
    } catch (error) {
      printDecision({ action: "stop", reasons: ["invalid_policy"], excluded: [] });
      throw error;
    }

    const explicit = values.catalog ? explicitCatalog(values.catalog) : undefined;
    readHostConfig(join(dirname(values.policy), "hosts.toml"));
    const id = randomUUID();
    let checkout;
    try {
      checkout = resolveCheckout(request.project);
    } catch {
      printDecision({ action: "stop", reasons: ["checkout_unavailable"], excluded: [] }, id);
      return 0;
    }
    let recommendation: Decision | undefined;
    try {
      const { decision, extra } = decideRoute({ policyPath: values.policy, request, explicit, id,
        host: values.host ?? defaultHost, directory: values["state-dir"] ?? defaultStateDirectory() },
      checkout, (value) => { recommendation = value; });
      printDecision(decision, id, extra);
    } catch (error) {
      // No state was stored, so `delegate` is never printed here. Direct work can still proceed.
      const local = recommendation ?? selectRoute({ policy, request, catalog: explicit?.catalog, now: Date.now() });
      if (local.action === "direct") {
        printDecision({ ...local, reasons: [...local.reasons, "state_unavailable"] }, id);
      } else {
        const reason = error instanceof StateError ? error.message : "state_unavailable";
        printDecision({ action: "stop", reasons: [reason], excluded: [] }, id);
      }
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
