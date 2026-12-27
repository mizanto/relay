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
  context.availability = { disabledUntil: { anthropic: now + 1, "opencode-go": now + 1 } };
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

test("rejected primary and fallback dispatches leave room for the next fallback", () => {
  const context = structuredClone(base);
  context.policy.limits.max_attempts = 1;
  const task = context.policy.tasks.routine_review!;
  const primary = attempt(task.primary, "primary");
  const sonnet = attempt(task.fallback[0]!, "fallback");
  task.fallback = [task.fallback[0]!, task.fallback[0]!, { role: "opus", effort: "medium" }];
  const opus = attempt(task.fallback[2]!, "fallback");
  const outcome = { kind: "dispatch_rejected" } as const;

  assert.deepEqual(nextAttempt(context, [], outcome, [primary]),
    { action: "fallback", reason: "dispatch_rejected", route: sonnet });
  assert.deepEqual(nextAttempt(context, [], outcome, [primary, sonnet]),
    { action: "fallback", reason: "dispatch_rejected", route: opus });
  assert.deepEqual(nextAttempt(context, [], outcome, [primary, sonnet, opus]),
    { action: "stop", reason: "no_eligible_fallback" });
  assert.deepEqual(nextAttempt(context, [], outcome), { action: "stop", reason: "no_rejected_dispatch" });
});

test("rejected Terra dispatch leaves Sonnet eligible for the same escalation", () => {
  const context = structuredClone(base);
  context.request.category = "extract_structured_data";
  context.policy.limits.max_attempts = 2;
  const task = policy.tasks.extract_structured_data!;
  const primary = attempt(task.primary, "primary");
  const terra = attempt(task.escalation[0]!, "escalation");
  const sonnet = attempt(task.escalation[1]!, "escalation");
  const outcome = { kind: "dispatch_rejected" } as const;

  assert.deepEqual(nextAttempt(context, [primary], outcome, [terra]),
    { action: "escalate", reason: "dispatch_rejected", route: sonnet });
  assert.deepEqual(nextAttempt(context, [primary], outcome, [terra, sonnet]),
    { action: "stop", reason: "no_eligible_escalation" });
  assert.deepEqual(nextAttempt(context, [primary, sonnet], { kind: "quality_failure" }, [terra]),
    { action: "stop", reason: "escalation_used" });
});

test("an exhausted rejected escalation leads to human review for complex debugging", () => {
  const context = { ...base, request: { ...base.request, category: "complex_debugging" } };
  const task = policy.tasks.complex_debugging!;
  const primary = attempt(task.primary, "primary");
  const rejected = attempt(task.escalation[0]!, "escalation");
  assert.deepEqual(nextAttempt(context, [primary], { kind: "dispatch_rejected" }, [rejected]),
    { action: "stop", reason: "human_review" });
});

test("a rejected route stays excluded even after a later started attempt", () => {
  const context = structuredClone(base);
  context.request.category = "implement_feature";
  const task = context.policy.tasks.implement_feature!;
  // Only Sol High stays listed, so the rejected route is the sole escalation candidate.
  task.escalation = task.escalation.filter(({ role }) => role === "sol");
  task.primary = task.escalation[0]!;
  const rejected = attempt(task.primary, "primary");
  const fallback = attempt(task.fallback[0]!, "fallback");
  assert.deepEqual(nextAttempt(context, [fallback], { kind: "quality_failure" }, [rejected]),
    { action: "stop", reason: "no_eligible_escalation" });
});

test("a temporary provider disable also applies to a later quality escalation", () => {
  const context = { ...base, availability: { disabledUntil: { openai: now + 1 } } };
  const task = policy.tasks.routine_review!;
  const primary = attempt(task.primary, "primary");
  const fallback = attempt(task.fallback[0]!, "fallback");
  assert.equal(nextAttempt(context, [primary], { kind: "unavailable" }).route?.role, "sonnet");
  assert.deepEqual(nextAttempt(context, [primary, fallback], { kind: "quality_failure" }),
    { action: "stop", reason: "no_eligible_escalation" });
  assert.equal(nextAttempt({ ...context, now: now + 1 }, [primary, fallback],
    { kind: "quality_failure" }).route?.role, "astra");
});

test("catalog refresh resumes the same escalation without consuming an attempt", () => {
  const context = structuredClone(base);
  context.request.category = "extract_structured_data";
  context.policy.limits.max_attempts = 2;
  const task = policy.tasks.extract_structured_data!;
  const started = [attempt(task.primary, "primary")];
  const rejected = [attempt(task.escalation[0]!, "escalation")];
  const outcome = { kind: "dispatch_rejected" } as const;

  const short = structuredClone(context.catalog!);
  const provider = short.providers.find(({ provider }) => provider === "anthropic")!;
  provider.coverage = "short";
  provider.models = provider.models.filter(({ model }) => model !== "claude-sonnet-5-6");
  const snapshots = [
    { catalog: undefined, reason: "catalog_missing" },
    { catalog: { ...context.catalog!, observedAt: now - 7 * 86_400_000 }, reason: "catalog_stale" },
    { catalog: short, reason: "catalog_short_list" },
  ];
  for (const { catalog, reason } of snapshots) {
    assert.deepEqual(nextAttempt({ ...context, catalog }, started, outcome, rejected),
      { action: "refresh_catalog", reason });
    assert.deepEqual(nextAttempt(context, started, outcome, rejected), {
      action: "escalate", reason: "dispatch_rejected", route: attempt(task.escalation[1]!, "escalation"),
    });
  }
});

test("an unavailable model stays excluded at every effort, and an unavailable provider at every model", () => {
  const context = structuredClone({ ...base,
    request: { ...base.request, category: "implement_feature", access: "write" as const } });
  // Without Opus in the list, the outcome depends only on whether Sol High is still eligible.
  const task = context.policy.tasks.implement_feature!;
  task.escalation = task.escalation.filter(({ role }) => role !== "opus");
  const primary = attempt(task.primary, "primary");
  const fallback = attempt(task.fallback[0]!, "fallback");
  assert.equal(task.escalation[0]?.role, "sol");
  assert.notEqual(task.escalation[0]?.effort, task.primary.effort);

  // Without a cause, the rejection only covers the same effort, so Sol High stays eligible.
  assert.equal(nextAttempt(context, [fallback], { kind: "quality_failure" }, [primary]).action, "escalate");
  const model = nextAttempt(context, [fallback], { kind: "quality_failure" }, [{ ...primary, cause: "model_unavailable" }]);
  assert.deepEqual(model, { action: "stop", reason: "no_eligible_escalation" });
  const provider = nextAttempt(context, [fallback], { kind: "quality_failure" }, [{ ...primary, cause: "provider_unavailable" }]);
  assert.deepEqual(provider, { action: "stop", reason: "no_eligible_escalation" });
  // Another model of the same provider is not excluded by a model rejection.
  const other = { ...primary, model: policy.roles.luna!.model, role: "luna" };
  assert.equal(nextAttempt(context, [fallback], { kind: "quality_failure" }, [{ ...other, cause: "model_unavailable" }]).action, "escalate");
});
