import { effortRank, validatePolicy } from "./policy.ts";
import { inspectCandidates, taskForRequest, type RouteContext } from "./route.ts";
import { requestSchema, type ResolvedRoute } from "./types.ts";

export type Outcome = {
  kind: "passed" | "in_progress" | "approval_required" | "wait_timeout"
    | "unavailable" | "quality_failure" | "permission_denied" | "cancelled" | "unknown";
};

export type NextAttempt =
  | { action: "close" | "wait" | "stop"; reason: string; route?: never }
  | { action: "fallback" | "escalate"; reason: string; route: ResolvedRoute };

export function nextAttempt(
  context: RouteContext, attempts: readonly ResolvedRoute[], outcome: Outcome,
): NextAttempt {
  const stop = (reason: string): NextAttempt => ({ action: "stop", reason });
  if (attempts.length === 0) return stop("no_attempt");

  switch (outcome.kind) {
    case "passed":
      return { action: "close", reason: "passed" };
    case "in_progress":
    case "approval_required":
    case "wait_timeout":
      return { action: "wait", reason: outcome.kind };
    case "unavailable":
    case "quality_failure":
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

  const escalation = outcome.kind === "quality_failure";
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
  for (const spec of task[source]) {
    const model = policy.data.roles[spec.role]?.model;
    if (attempts.some((attempt) => attempt.model === model
        && effortRank[attempt.effort] >= effortRank[spec.effort])) continue;

    const { routes, refresh } = inspectCandidates(
      { ...context, policy: policy.data, request: request.data }, [{ ...spec, source }],
    );
    if (refresh) return stop(refresh);
    if (routes[0]) {
      return { action: escalation ? "escalate" : "fallback", reason: outcome.kind, route: routes[0] };
    }
  }

  if (escalation && task.human_review) return stop("human_review");
  return stop(escalation ? "no_eligible_escalation" : "no_eligible_fallback");
}
