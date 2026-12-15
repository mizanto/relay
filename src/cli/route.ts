import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { applyBillingGate } from "../core/billing.ts";
import { parseArgs } from "node:util";
import { selectRoute } from "../core/route.ts";
import { buildDispatch, type Dispatch } from "../adapters/t3/dispatch.ts";
import { requestSchema, type Decision, type Request } from "../core/types.ts";
import { boundRefresh, defaultHost, explicitCatalog, storedCatalog, type RefreshHint } from "./catalog-source.ts";
import { resolveCheckout } from "./checkout.ts";
import { planLaunch } from "./launch.ts";
import { readHostConfig } from "./host-config.ts";
import { defaultStateDirectory, StateError, withState } from "./state.ts";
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

export function asDryRun(decision: Decision): Decision {
  return { ...decision, action: "manual", reasons: [...decision.reasons, "dry_run"] };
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
    const now = Date.now();
    const hosts = readHostConfig(join(dirname(values.policy), "hosts.toml"));
    const id = randomUUID();
    let checkout;
    try {
      checkout = resolveCheckout(request.project);
    } catch {
      printDecision({ action: "stop", reasons: ["checkout_unavailable"], excluded: [] }, id);
      return 0;
    }
    const launch = planLaunch(request, checkout, policy.limits.max_children);
    let recommendation: Decision | undefined;
    const scope = { host: values.host ?? defaultHost, projectId: checkout.id };
    try {
      let hint: RefreshHint | undefined;
      let dispatch: Dispatch | undefined;
      const decision = withState(values["state-dir"] ?? defaultStateDirectory(), (state) => {
        const source = explicit ?? storedCatalog(state, scope);
        const selected = selectRoute({ policy, request, catalog: source.catalog, now,
          availability: { disabledUntil: state.disabledUntil(now) } });
        const bounded = boundRefresh(state, scope, selected, source.importedAt, policy, now);
        recommendation = bounded.decision;
        hint = bounded.hint;
        if (recommendation.route && !launch) {
          recommendation = { action: "stop", reasons: ["worktree_unavailable"], excluded: recommendation.excluded,
            policyVersion: recommendation.policyVersion };
        }
        const gated = applyBillingGate(recommendation, hosts, now);
        const dryRun = recommendation.action === "delegate" ? asDryRun(gated) : gated;
        // The dispatch is a preview that accompanies a dry-run recommendation. It authorizes nothing.
        if (launch && dryRun.route && dryRun.reasons.includes("dry_run")) {
          dispatch = buildDispatch({ route: dryRun.route, request, catalog: source.catalog, decisionId: id,
            attempt: 1, isolation: launch.isolation });
        }
        return state.recordDecision({ id, checkout, now, reservation: launch?.reservation,
          category: Object.hasOwn(policy.tasks, request.category) ? request.category : "unknown",
          decision: dryRun });
      });
      printDecision(decision, id, {
        ...(hint ? { refresh: hint } : {}),
        ...(dispatch && decision.route ? { dispatch, dispatchPreview: true } : {}),
      });
    } catch (error) {
      const local = recommendation ?? selectRoute({ policy, request, catalog: explicit?.catalog, now });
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
