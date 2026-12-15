import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { normalizeT3Report, observeModel, t3ReportSchema } from "../../../src/adapters/t3/outcome.ts";
import { requestSchema } from "../../../src/core/types.ts";

const load = (name: string) => JSON.parse(readFileSync(new URL(`../../fixtures/t3/${name}`, import.meta.url), "utf8"));
const results = load("results.json") as Array<{ name: string; result: { status: string; executedModel?: string | null } }>;
const failures = load("failures.json") as Array<{ code: string; message: string }>;
const request = requestSchema.parse({ category: "implement_feature", size: "normal", risk: "normal", access: "write",
  needs: [], project: "/project", depth: 0 });

const kindOf = (input: object) => {
  const parsed = t3ReportSchema.parse({ sequence: 1, attempt: 1, ...input });
  const normalized = normalizeT3Report(parsed);
  assert.ok("report" in normalized, JSON.stringify(normalized));
  return normalized.report.kind;
};

const expectedResults: Record<string, string> = {
  queued: "in_progress", starting: "in_progress", running: "in_progress", waiting: "approval_required",
  completed: "check_required", failed: "unknown", cancelled: "cancelled", interrupted: "unknown",
  completed_executed_model_differs: "check_required", completed_executed_model_null: "check_required",
  completed_executed_model_omitted: "check_required", completed_executed_model_blank: "check_required",
  cancel_cancel_requested: "in_progress", cancel_completed: "check_required", cancel_failed: "unknown",
  cancel_cancelled: "cancelled", cancel_interrupted: "unknown",
};

test("every status fixture has an expected outcome", () => {
  assert.deepEqual(results.map(({ name }) => name).sort(), Object.keys(expectedResults).sort());
  for (const { name, result } of results) {
    assert.equal(kindOf({ kind: "t3_result", result }), expectedResults[name], name);
  }
});

test("completion is not a pass until the parent reports its check", () => {
  const completed = results.find(({ name }) => name === "completed")!.result;
  assert.equal(kindOf({ kind: "t3_result", result: completed, check: "passed" }), "passed");
  assert.equal(kindOf({ kind: "t3_result", result: completed, check: "failed", request }), "quality_failure");
  assert.deepEqual(normalizeT3Report(t3ReportSchema.parse({ sequence: 1, attempt: 1, kind: "t3_result", result: completed,
    check: "failed" })), { stop: "request_required" });
});

test("a failure without a confirmed cause is unknown", () => {
  const failed = results.find(({ name }) => name === "failed")!.result;
  const confirmed = { cause: "quota_exhausted", stopped: true, until: Date.now() + 60_000, request };
  assert.equal(kindOf({ kind: "t3_result", result: failed, ...confirmed }), "unavailable");
  for (const missing of ["cause", "stopped", "until", "request"] as const) {
    const partial: Record<string, unknown> = { ...confirmed };
    delete partial[missing];
    assert.equal(kindOf({ kind: "t3_result", result: failed, ...partial }), "unknown", missing);
  }
});

test("an interrupted task is cancelled only when the parent confirms the stop", () => {
  const interrupted = results.find(({ name }) => name === "interrupted")!.result;
  assert.equal(kindOf({ kind: "t3_result", result: interrupted }), "unknown");
  assert.equal(kindOf({ kind: "t3_result", result: interrupted, stopped: true }), "cancelled");
  const confirmed = { cause: "quota_exhausted", stopped: true, until: Date.now() + 60_000, request };
  assert.equal(kindOf({ kind: "t3_result", result: interrupted, ...confirmed }), "unavailable");
  for (const missing of ["until", "request"] as const) {
    const partial: Record<string, unknown> = { ...confirmed };
    delete partial[missing];
    assert.equal(kindOf({ kind: "t3_result", result: interrupted, ...partial }), "unknown", missing);
  }
  // A cause without the stop confirmation proves nothing.
  const { stopped: _stopped, ...unstopped } = confirmed;
  assert.equal(kindOf({ kind: "t3_result", result: interrupted, ...unstopped }), "unknown");
});

test("an unknown status is unknown and carries its own reason", () => {
  const normalized = normalizeT3Report(t3ReportSchema.parse({ sequence: 1, attempt: 1, kind: "t3_result",
    result: { status: "teleporting" } }));
  assert.deepEqual(normalized, { report: { sequence: 1, attempt: 1, kind: "unknown" }, executed: null, reason: "unknown_status" });
});

const expectedFailures: Record<string, string> = {
  model_unavailable: "dispatch_rejected", provider_unavailable: "dispatch_rejected", invalid_request: "invalid_request",
  capability_denied: "permission_denied", runtime_mode_escalation_denied: "permission_denied",
  interaction_mode_escalation_denied: "permission_denied", thread_credential_required: "permission_denied",
  parent_not_active: "unknown", task_not_found: "unknown", task_not_cancellable: "unknown", thread_not_found: "unknown",
  run_not_found: "unknown", thread_not_sendable: "unknown", thread_not_interruptible: "unknown",
  orchestration_error: "unknown", target_required: "unknown",
};

test("every failure fixture has an expected outcome and its message is dropped", () => {
  assert.deepEqual(failures.map(({ code }) => code).sort(), Object.keys(expectedFailures).sort());
  for (const failure of failures) {
    const normalized = normalizeT3Report(t3ReportSchema.parse({ sequence: 1, attempt: 1, kind: "t3_failure",
      failure, until: Date.now() + 60_000, request }));
    assert.ok("report" in normalized, failure.code);
    assert.equal(normalized.report.kind, expectedFailures[failure.code], failure.code);
    assert.doesNotMatch(JSON.stringify(normalized), /MARKER/);
  }
  assert.equal(kindOf({ kind: "t3_failure", failure: { code: "something_new" } }), "unknown");
});

test("rejections need the request, and a provider rejection needs an expiry", () => {
  const parse = (failure: object, extra: object) =>
    normalizeT3Report(t3ReportSchema.parse({ sequence: 1, attempt: 1, kind: "t3_failure", failure, ...extra }));
  assert.deepEqual(parse({ code: "model_unavailable" }, {}), { stop: "request_required" });
  assert.deepEqual(parse({ code: "provider_unavailable" }, { request }), { stop: "expiry_required" });
  assert.deepEqual(parse({ code: "provider_unavailable" }, { until: 5 }), { stop: "request_required" });
});

test("the observed model is confirmed, mismatched, or unobserved", () => {
  assert.equal(observeModel("gpt-6.2-sol", "gpt-6.2-sol"), "confirmed");
  assert.equal(observeModel("gpt-6.2-sol", "claude-sonnet-5-5"), "mismatched");
  for (const empty of [null, undefined, "", "  "]) assert.equal(observeModel("gpt-6.2-sol", empty), "unobserved");
});
