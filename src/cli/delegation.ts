import { realpathSync } from "node:fs";
import { buildDispatch, type Dispatch } from "../adapters/t3/dispatch.ts";
import { applyBillingGate, type HostConfig } from "../core/billing.ts";
import type { Catalog, CategoryRequest, Decision } from "../core/types.ts";
import type { Checkout } from "./checkout.ts";

/**
 * True only when an entry resolves to this checkout's real root. A folder's entry doesn't cover nested
 * repositories, other worktrees, or a subfolder of a repository, because those resolve to other roots.
 */
export function projectAllowed(hosts: HostConfig, checkout: Checkout): boolean {
  return hosts.allowedProjects.some((entry) => {
    try {
      return realpathSync.native(entry) === checkout.path;
    } catch {
      return false;
    }
  });
}

export type Gated = { decision: Decision; dispatch?: Dispatch; preview?: true };

/**
 * The last checks before Relay says `delegate`: the allowlist, then the billing attestation of the selected
 * instance, then the dispatch arguments. A refusal is `manual` with its reason and a dispatch preview, and it
 * reserves nothing. A delegation carries the real dispatch and never a preview.
 */
export function gateDelegation(input: {
  decision: Decision; hosts: HostConfig; checkout: Checkout; request: CategoryRequest; catalog?: Catalog;
  decisionId: string; attempt: number; isolation: Dispatch["isolation"]; now: number;
}): Gated {
  const { decision, hosts, checkout, request, catalog, decisionId, attempt, isolation, now } = input;
  if (decision.action !== "delegate" || !decision.route) return { decision };
  const gated = projectAllowed(hosts, checkout)
    ? applyBillingGate(decision, hosts, now)
    : { ...decision, action: "manual" as const, reasons: [...decision.reasons, "project_not_allowed"] };
  const dispatch = buildDispatch({ route: decision.route, request, catalog, decisionId, attempt, isolation });
  if (gated.action === "delegate") {
    return dispatch ? { decision: gated, dispatch }
      : { decision: { ...gated, action: "manual", reasons: [...gated.reasons, "dispatch_unavailable"] } };
  }
  return { decision: gated, ...(dispatch ? { dispatch, preview: true as const } : {}) };
}
