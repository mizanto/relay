import { effortRank, validatePolicy } from "./policy.ts";
import { demoteRoutes, inspectCandidates, taskForRequest, type Candidate, type RouteContext } from "./route.ts";
import { requestSchema, type ResolvedRoute } from "./types.ts";

export type Outcome = {
  kind: "passed" | "in_progress" | "approval_required" | "wait_timeout"
    | "unavailable" | "quality_failure" | "dispatch_rejected" | "permission_denied" | "cancelled" | "unknown";
};

/** A rejected dispatch. `model_unavailable` rules out the model at every effort, `provider_unavailable` the provider. */
export type RejectedRoute = ResolvedRoute & { cause?: "model_unavailable" | "provider_unavailable" };

export type NextAttempt =
  | { action: "close" | "wait" | "stop" | "refresh_catalog"; reason: string; route?: never }
  | { action: "fallback" | "escalate"; reason: string; route: ResolvedRoute };

export function nextAttempt(
  context: RouteContext, attempts: readonly ResolvedRoute[], outcome: Outcome,
  rejected: readonly RejectedRoute[] = [],
): NextAttempt {
  const stop = (reason: string): NextAttempt => ({ action: "stop", reason });
  if (attempts.length === 0 && outcome.kind !== "dispatch_rejected") return stop("no_attempt");

  switch (outcome.kind) {
    case "passed":
      return { action: "close", reason: "passed" };
    case "in_progress":
    case "approval_required":
    case "wait_timeout":
      return { action: "wait", reason: outcome.kind };
    case "unavailable":
    case "quality_failure":
    case "dispatch_rejected":
      break;
    case "permission_denied":
    case "cancelled":
    case "unknown":
      return stop(outcome.kind);
    default:
      return stop("unknown");
  }

  const policy = validatePolicy(context.policy);
  if (!policy.success) return stop("invalid_policy");
  const request = requestSchema.safeParse(context.request);
  if (!request.success) return stop("invalid_request");
  if (request.data.depth >= policy.data.limits.max_depth) return stop("depth_limit");
  if (request.data.manualSelection) return stop("user_selected_route");

  const task = taskForRequest(policy.data, request.data);
  if (!task) return stop("unknown_category");

  const lastRejected = outcome.kind === "dispatch_rejected" ? rejected.at(-1) : undefined;
  if (outcome.kind === "dispatch_rejected" && !lastRejected) return stop("no_rejected_dispatch");
  const escalation = outcome.kind === "quality_failure" || lastRejected?.source === "escalation";
  if (attempts.some(({ source }) => source === "escalation")) {
    return stop(task.human_review ? "human_review" : "escalation_used");
  }
  if (!escalation && attempts.some(({ source }) => source === "fallback")) {
    return stop("fallback_used");
  }
  if (attempts.length >= policy.data.limits.max_attempts) {
    return stop(escalation && task.human_review ? "human_review" : "attempt_limit");
  }

  const source = escalation ? "escalation" : "fallback";
  const candidates: Candidate[] = [];
  for (const spec of task[source]) {
    const role = policy.data.roles[spec.role];
    if (!role) continue;
    if (attempts.some((attempt) => attempt.model === role.model
        && effortRank[attempt.effort] >= effortRank[spec.effort])) continue;
    if (rejected.some((route) => route.provider === role.provider && (route.cause === "provider_unavailable"
        || (route.model === role.model && (route.cause === "model_unavailable" || route.effort === spec.effort))))) continue;
    candidates.push({ ...spec, source });
  }
  // The whole list is inspected at once, so a metered route can see why the included routes before it were excluded.
  const { routes, refresh } = inspectCandidates({ ...context, policy: policy.data, request: request.data }, candidates);
  if (refresh) return { action: "refresh_catalog", reason: refresh };
  const route = demoteRoutes(routes, context.availability?.demoted)[0];
  if (route) return { action: escalation ? "escalate" : "fallback", reason: outcome.kind, route };

  if (escalation && task.human_review) return stop("human_review");
  return stop(escalation ? "no_eligible_escalation" : "no_eligible_fallback");
}
