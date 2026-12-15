import { z } from "zod";
import { requestSchema } from "../../core/types.ts";

const base = { sequence: z.int().positive(), attempt: z.int().positive() };
const expiry = z.int().positive();

// `result` and `failure` strip every field Relay doesn't read, so T3 text can't reach storage or output.
export const t3ReportSchema = z.union([
  z.strictObject({
    ...base, kind: z.literal("t3_result"),
    result: z.object({ status: z.string(), executedModel: z.string().nullable().optional() }),
    check: z.enum(["passed", "failed"]).optional(),
    // The parent confirms a cause after inspecting the child. T3 reports no structured cause.
    cause: z.enum(["provider_unavailable", "quota_exhausted"]).optional(),
    stopped: z.literal(true).optional(),
    until: expiry.optional(),
    request: requestSchema.optional(),
  }),
  z.strictObject({
    ...base, kind: z.literal("t3_failure"),
    failure: z.object({ code: z.string() }),
    until: expiry.optional(),
    request: requestSchema.optional(),
  }),
]);
export type T3Report = z.infer<typeof t3ReportSchema>;

export type ObservedModel = "confirmed" | "mismatched" | "unobserved";

/** An empty or missing executed model is neither a match nor a mismatch. */
export function observeModel(requested: string, executed: string | null | undefined): ObservedModel {
  const value = executed?.trim();
  if (!value) return "unobserved";
  return value === requested ? "confirmed" : "mismatched";
}

// Statuses of `OrchestratorMcpDelegatedTaskStatus` plus `cancel_requested` from `task_cancel`.
const progress = new Set(["queued", "starting", "running", "cancel_requested"]);

const permissionFailures = new Set([
  "capability_denied", "runtime_mode_escalation_denied", "interaction_mode_escalation_denied", "thread_credential_required",
]);
// Failures that say nothing about the model, the provider, or the options.
const unclearFailures = new Set([
  "parent_not_active", "task_not_found", "task_not_cancellable", "thread_not_found", "run_not_found",
  "thread_not_sendable", "thread_not_interruptible", "orchestration_error", "target_required",
]);

export type Normalized =
  | { report: Record<string, unknown>; executed?: string | null; reason?: string }
  | { stop: string };

/** Translates a T3 status or failure into the report vocabulary of the lifecycle. */
export function normalizeT3Report(input: T3Report): Normalized {
  const { sequence, attempt, request } = input;
  const make = (kind: string, fields: Record<string, unknown> = {}) =>
    ({ sequence, attempt, kind, ...fields });

  if (input.kind === "t3_failure") {
    const { code } = input.failure;
    if (code === "model_unavailable") {
      return request ? { report: make("dispatch_rejected", { cause: "model_unavailable", request }) } : { stop: "request_required" };
    }
    if (code === "provider_unavailable") {
      if (!request) return { stop: "request_required" };
      return input.until ? { report: make("dispatch_rejected", { cause: "provider_unavailable", until: input.until, request }) }
        : { stop: "expiry_required" };
    }
    if (code === "invalid_request") return { report: make("invalid_request") };
    if (permissionFailures.has(code)) return { report: make("permission_denied") };
    return { report: make("unknown"), reason: unclearFailures.has(code) ? undefined : "unknown_failure" };
  }

  const { status, executedModel } = input.result;
  const executed = executedModel ?? null;
  const done = (kind: string, fields: Record<string, unknown> = {}, reason?: string): Normalized =>
    ({ report: make(kind, fields), executed, ...(reason ? { reason } : {}) });

  const unavailable = (): Normalized | undefined => input.cause && input.stopped && input.until && request
    ? done("unavailable", { cause: input.cause, stopped: true, until: input.until, request })
    : undefined;

  if (progress.has(status)) return done("in_progress");
  switch (status) {
    case "waiting":
      return done("approval_required");
    case "completed":
      // Completion is not a pass. The parent reports its own check.
      if (input.check === "passed") return done("passed");
      if (input.check === "failed") return request ? done("quality_failure", { request }) : { stop: "request_required" };
      return done("check_required");
    case "failed":
      // Without a confirmed cause, the outcome stays unknown and the slot stays held.
      return unavailable() ?? done("unknown");
    case "cancelled":
      return done("cancelled");
    case "interrupted":
      // T3 reports `interrupted` after `task_cancel`. Only the parent's `stopped` confirmation closes it:
      // without a cause it is a cancellation, with a complete cause it is an unavailability, otherwise it stays held.
      if (!input.stopped) return done("unknown");
      if (!input.cause) return done("cancelled");
      return unavailable() ?? done("unknown");
    default:
      return done("unknown", {}, "unknown_status");
  }
}
