import assert from "node:assert/strict";
import { test } from "node:test";
import { readPolicy } from "../../src/cli/policy-file.ts";
import { nextAttempt } from "../../src/core/attempts.ts";
import type { RouteContext } from "../../src/core/route.ts";
import type { RouteSpec } from "../../src/core/policy.ts";
import type { ResolvedRoute, RouteSource } from "../../src/core/types.ts";

const policy = readPolicy(new URL("../../config/policy.toml", import.meta.url));
const now = Date.parse("2026-12-15T12:00:00Z");
const base: RouteContext = {
  policy, now,
  request: { category: "routine_review", size: "normal", risk: "low", access: "read",
    needs: [], project: "/checkout", depth: 0 },
  catalog: {
    observedAt: now,
    providers: Object.keys(policy.providers).map((provider) => ({
      provider, instance: provider, coverage: "complete",
      models: Object.values(policy.roles).filter((role) => role.provider === provider).map((role) => ({
        model: role.model, efforts: ["low", "medium", "high"], tools: [], inputs: ["text"],
        standardSpeed: true, access: "subscription",
      })),
    })),
  },
};

function attempt(spec: RouteSpec, source: RouteSource): ResolvedRoute {
  const role = policy.roles[spec.role]!;
  return { ...spec, source, model: role.model, provider: role.provider, instance: role.provider };
}

for (const [category, task] of Object.entries(policy.tasks)) {
  test(`row ${task.row} handles quality failure for ${category}`, () => {
    const context = { ...base, request: { ...base.request, category } };
    const primary = attempt(task.primary, "primary");
    const result = nextAttempt(context, [primary], { kind: "quality_failure" });
    if (task.escalation[0]) {
      assert.equal(result.action, "escalate");
      assert.deepEqual(result.route, attempt(task.escalation[0], "escalation"));
      assert.deepEqual(
        nextAttempt(context, [primary, result.route!], { kind: "quality_failure" }),
        { action: "stop", reason: task.human_review ? "human_review" : "escalation_used" },
      );
    } else {
      assert.deepEqual(result, { action: "stop", reason: "human_review" });
    }
  });
}

test("unavailability uses one fallback and quality may then escalate", () => {
  const task = policy.tasks.routine_review!;
  const primary = attempt(task.primary, "primary");
  const fallback = attempt(task.fallback[0]!, "fallback");
  assert.deepEqual(nextAttempt(base, [primary], { kind: "unavailable" }),
    { action: "fallback", reason: "unavailable", route: fallback });
  assert.deepEqual(nextAttempt(base, [primary, fallback], { kind: "unavailable" }),
    { action: "stop", reason: "fallback_used" });
  assert.equal(nextAttempt(base, [primary, fallback], { kind: "quality_failure" }).action, "escalate");
});

test("closes completed attempts, waits on unsettled outcomes, and stops on explicit blocks", () => {
  const history = [attempt(policy.tasks.routine_review!.primary, "primary")];
  for (const kind of ["in_progress", "approval_required", "wait_timeout"] as const) {
    assert.equal(nextAttempt(base, history, { kind }).action, "wait");
  }
  for (const kind of ["cancelled", "permission_denied", "unknown"] as const) {
    assert.equal(nextAttempt(base, history, { kind }).action, "stop");
  }
  assert.equal(nextAttempt(base, history, { kind: "passed" }).action, "close");
});

test("skips an unavailable or repeated escalation in favor of the next listed option", () => {
  const context = structuredClone(base);
  context.request.category = "extract_structured_data";
  const primary = attempt(policy.tasks.extract_structured_data!.primary, "primary");
  const alternate = attempt(policy.tasks.extract_structured_data!.escalation[1]!, "escalation");
  context.availability = { disabledUntil: { openai: now + 1 } };
  assert.deepEqual(nextAttempt(context, [primary], { kind: "quality_failure" }).route, alternate);

  delete context.availability;
  context.policy.tasks.extract_structured_data!.escalation.unshift(policy.tasks.extract_structured_data!.primary);
  assert.equal(nextAttempt(context, [primary], { kind: "quality_failure" }).route?.role, "terra");
});

test("a fictional provider can supply a fallback and an independent reviewer", () => {
  const context = structuredClone(base);
  context.policy.providers.example = {};
  context.policy.roles.plume = { provider: "example", model: "plume-1", max_effort: "medium" };
  context.policy.tasks.routine_review!.fallback.push({ role: "plume", effort: "medium" });
  context.policy.tasks.routine_review!.escalation.push({ role: "plume", effort: "medium" });
  context.catalog!.providers.push({
    provider: "example", instance: "third-instance", coverage: "complete",
    models: [{ model: "plume-1", efforts: ["medium"], tools: [], inputs: ["text"],
      standardSpeed: true, access: "subscription" }],
  });
  const primary = attempt(policy.tasks.routine_review!.primary, "primary");
  context.availability = { disabledUntil: { anthropic: now + 1 } };
  assert.equal(nextAttempt(context, [primary], { kind: "unavailable" }).route?.provider, "example");
  context.request.independentFrom = "openai";
  context.request.category = "routine_review";
  const independent = attempt(policy.tasks.routine_review!.fallback[0]!, "fallback");
  const result = nextAttempt(context, [independent], { kind: "quality_failure" });
  assert.equal(result.action, "escalate");
  assert.equal(result.route?.role, "plume");
});

test("recommends an escalation with unverified required capabilities", () => {
  const context = structuredClone(base);
  context.request.needs = ["shell"];
  context.request.inputs = ["image"];
  const astra = context.catalog!.providers[0]!.models.find(({ model }) => model === "gpt-6.3-astra")!;
  Reflect.deleteProperty(astra, "tools");
  Reflect.deleteProperty(astra, "inputs");
  const primary = attempt(policy.tasks.routine_review!.primary, "primary");
  const result = nextAttempt(context, [primary], { kind: "quality_failure" });
  assert.equal(result.action, "escalate");
  assert.deepEqual(result.route?.unverified, ["tools", "inputs"]);
});
