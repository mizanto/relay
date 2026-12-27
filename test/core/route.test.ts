import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { readPolicy } from "../../src/cli/policy-file.ts";
import { nextAttempt } from "../../src/core/attempts.ts";
import { selectRoute } from "../../src/core/route.ts";
import { availabilitySchema, catalogSchema, type Availability, type Catalog, type Request, type Decision } from "../../src/core/types.ts";

const policy = readPolicy(new URL("../../config/policy.toml", import.meta.url));
const now = Date.parse("2026-12-15T12:00:00Z");
const request: Request = {
  category: "routine_review", size: "normal", risk: "low", access: "read",
  needs: ["shell"], project: "/checkout", depth: 0,
};

function catalog(source = policy): Catalog {
  return {
    observedAt: now,
    providers: Object.keys(source.providers).map((provider) => ({
      provider, instance: `${provider}-instance`, coverage: "complete",
      models: Object.values(source.roles).filter((role) => role.provider === provider).map((role) => ({
        model: role.model, efforts: ["low", "medium", "high"], tools: ["shell"],
        inputs: ["text", "image"], standardSpeed: true, access: "subscription",
      })),
    })),
  };
}

const goRoles = new Set(Object.entries(policy.roles).filter(([, role]) => role.provider === "opencode-go").map(([id]) => id));

/** The shipped policy without the OpenCode Go fallbacks appended after every incumbent route. */
function withoutGoFallbacks(): typeof policy {
  const copy = structuredClone(policy);
  for (const task of Object.values(copy.tasks)) {
    const last = task.fallback.at(-1);
    if (last && goRoles.has(last.role) && task.primary_requires_provider === undefined) task.fallback.pop();
    assert.ok(task.fallback.every(({ role }) => !goRoles.has(role)) || task.primary_requires_provider, `row ${task.row}`);
  }
  return copy;
}

/** Reverts the 2026-12-27.1 update: the Claude 5.6 IDs and the 15 rows it changed. */
function beforeClaude56(current: typeof policy): typeof policy {
  const copy = structuredClone(current);
  copy.roles.sonnet!.model = "claude-sonnet-5-5";
  copy.roles.opus!.model = "claude-opus-5-5";
  const changed = [10, 12, 13, 16, 17, 18, 19, 20, 21, 26, 28, 30, 31, 35, 36];
  for (const task of Object.values(copy.tasks)) {
    if (!changed.includes(task.row)) continue;
    assert.deepEqual(task.escalation[0], { role: "opus", effort: "medium" }, `row ${task.row}`);
    task.escalation.shift();
    // Rows 16 and 21 also swapped Sonnet and Sol at the same effort.
    if (task.row === 16 || task.row === 21) {
      [task.primary, task.fallback[0]] = [task.fallback[0]!, task.primary];
    }
  }
  return copy;
}

const withoutGoExclusions = (decision: Decision): Decision =>
  ({ ...decision, excluded: decision.excluded.filter(({ role }) => !goRoles.has(role)) });

function decide(overrides: Partial<Request> = {}, snapshot = catalog(), availability?: Availability): Decision {
  return selectRoute({ policy, request: { ...request, ...overrides }, catalog: snapshot, availability, now });
}

for (const [category, task] of Object.entries(policy.tasks)) {
  test(`row ${task.row} selects the primary for ${category} and falls back on unavailability`, () => {
    const first = decide({ category });
    assert.equal(first.action, "delegate");
    assert.equal(first.route?.role, task.primary.role);
    assert.equal(first.route?.effort, task.primary.effort);
    assert.equal(first.route?.source, "primary");

    const snapshot = catalog();
    const primary = policy.roles[task.primary.role]!;
    const provider = snapshot.providers.find((entry) => entry.provider === primary.provider)!;
    provider.models = provider.models.filter((model) => model.model !== primary.model);
    const second = decide({ category }, snapshot);
    assert.equal(second.route?.role, task.fallback[0]!.role);
    assert.equal(second.route?.effort, task.fallback[0]!.effort);
    assert.equal(second.route?.source, "fallback");
    assert.deepEqual(second.excluded, [{ role: task.primary.role, reason: "model_absent" }]);
  });
}

test("unknown categories stop before task shortcuts or catalog checks", () => {
  const unknown = { ...request, category: "another_task" };
  const expected = {
    action: "stop", reasons: ["unknown_category"], excluded: [],
    policyVersion: policy.version, categories: Object.keys(policy.tasks),
  };
  for (const overrides of [
    { request: { ...unknown, independentFrom: "openai" } },
    { request: { ...unknown, risk: "high" as const } },
    { request: { ...unknown, size: "small" as const, risk: "low" as const } },
    { catalog: undefined },
    { catalog: { ...catalog(), observedAt: 0 } },
  ]) {
    assert.deepEqual(selectRoute({ policy, request: unknown, catalog: catalog(), now, ...overrides }), expected);
  }
  assert.deepEqual(decide({ ...unknown, depth: 1, manualSelection: true }).reasons, ["depth_limit"]);
  assert.deepEqual(decide({ ...unknown, manualSelection: true }).reasons, ["user_selected_route"]);
});

test("apart from the Claude 5.6 update, all 36 categories preserve their decisions from 0.2.0", () => {
  assert.equal(Object.keys(policy.tasks).length, 36);
  // The 2026-12-18 Go fallbacks are appended last; without them every decision must match 0.2.0.
  const incumbent = beforeClaude56(withoutGoFallbacks());
  const withGo = catalog(incumbent);
  const withoutGo = { ...withGo, providers: withGo.providers.filter(({ provider }) => provider !== "opencode-go") };
  // Keep the decision metadata at the baseline version so the digest compares routing behavior.
  const baselineVersion = { ...incumbent, version: "2026-12-16.1" };
  const decisions = Object.keys(policy.tasks).map((category) => [withGo, withoutGo].map((snapshot) => {
    const context = { policy: baselineVersion, request: { ...request, category }, catalog: snapshot, now };
    const primary = selectRoute(context);
    assert.ok(primary.route);
    const unavailable = incumbent.roles[primary.route.role]!.model;
    const reduced = { ...snapshot, providers: snapshot.providers.map((provider) => ({
      ...provider, models: provider.models.filter(({ model }) => model !== unavailable),
    })) };
    return {
      category, primary, catalogFallback: selectRoute({ ...context, catalog: reduced }),
      fallback: nextAttempt(context, [primary.route], { kind: "unavailable" }),
      escalation: nextAttempt(context, [primary.route], { kind: "quality_failure" }),
    };
  }));
  const digest = createHash("sha256").update(JSON.stringify(decisions)).digest("hex");
  // Captured from 0.2.0 before changing category validation.
  assert.equal(digest, "c84466ba0b010698adc23a597780047bb67aa495562e40ed3c06beee4dfb9dbf");
});

test("applies direct, depth, manual selection, risk, and independence rules", () => {
  assert.deepEqual(decide({ size: "small" }).reasons, ["small_low_risk"]);
  assert.deepEqual(decide({ depth: 1, independentFrom: "openai" }).reasons, ["depth_limit"]);
  assert.equal(decide({ manualSelection: true }).action, "manual");
  assert.deepEqual(decide({ manualSelection: true }).reasons, ["user_selected_route"]);
  assert.equal(decide({ risk: "high", size: "small" }).route?.role, "astra");
  const independent = decide({ size: "small", independentFrom: "openai" });
  assert.equal(independent.route?.role, "sonnet");
  assert.deepEqual(independent.reasons, ["independence_required"]);
  assert.deepEqual(independent.excluded, [{ role: "sol", reason: "same_provider_as_author" }]);
  const snapshot = catalog();
  snapshot.providers[1]!.models = [];
  const goReviewer = decide({ independentFrom: "openai" }, snapshot);
  assert.deepEqual([goReviewer.route?.role, goReviewer.reasons], ["kimi", ["independence_required"]]);
  snapshot.providers = snapshot.providers.filter(({ provider }) => provider !== "opencode-go");
  assert.deepEqual(decide({ independentFrom: "openai" }, snapshot).reasons, ["independence_unavailable"]);
});

test("matches the current instance, model and effort only when independence is unnecessary", () => {
  const caller = { instance: "openai-instance", model: "gpt-6.2-sol", effort: "medium" } as const;
  assert.equal(decide({ caller }).action, "direct");
  assert.equal(decide({ caller: { ...caller, effort: "high" } }).action, "delegate");
  assert.equal(decide({ caller: { ...caller, instance: "other-instance" } }).action, "delegate");
  assert.equal(decide({ caller, independentFrom: "anthropic" }).action, "delegate");
});

test("records every missing capability and rejects paid or nonstandard routes", () => {
  const snapshot = catalog();
  const model = snapshot.providers[0]!.models.find((entry) => entry.model === "gpt-6.1-terra")!;
  Object.assign(model, { tools: [], inputs: [], efforts: [], standardSpeed: false, access: "paid" });
  const result = decide({ category: "analyze_images", needs: ["shell"], inputs: ["image"] }, snapshot);
  assert.equal(result.route?.role, "sonnet");
  assert.deepEqual(result.excluded.map(({ reason }) => reason), [
    "paid_access", "standard_speed_unavailable", "effort_unavailable", "input_unavailable", "tool_unavailable",
  ]);
  assert.equal(decide({ inputs: ["image"] }).route?.role, "sol");
  assert.deepEqual(decide({}, catalog(), { disabledUntil: { openai: now + 1 } }).excluded,
    [{ role: "sol", reason: "provider_disabled" }]);
});

test("uses an eligible primary when the fallback is hidden", () => {
  const snapshot = catalog();
  snapshot.providers[1]!.coverage = "short";
  snapshot.providers[1]!.models = [];
  const result = decide({}, snapshot);
  assert.equal(result.action, "delegate");
  assert.equal(result.route?.role, "sol");
});

test("refreshes for a hidden primary ahead of an eligible fallback", () => {
  const snapshot = catalog();
  snapshot.providers[0]!.coverage = "short";
  snapshot.providers[0]!.models = [];
  const result = decide({}, snapshot);
  assert.equal(result.action, "refresh_catalog");
  assert.deepEqual(result.reasons, ["catalog_short_list"]);
  assert.deepEqual(result.excluded, [{ role: "sol", reason: "catalog_short_list" }]);
});

test("skips a hidden model of a disabled provider", () => {
  const snapshot = catalog();
  snapshot.providers[0]!.coverage = "short";
  snapshot.providers[0]!.models = [];
  const result = decide({}, snapshot, { disabledUntil: { openai: now + 1 } });
  assert.equal(result.action, "delegate");
  assert.equal(result.route?.role, "sonnet");
  assert.deepEqual(result.excluded, [{ role: "sol", reason: "provider_disabled" }]);
});

test("refreshes missing, stale and incomplete catalogs", () => {
  assert.equal(selectRoute({ policy, request, now }).action, "refresh_catalog");
  const week = 7 * 86_400_000;
  assert.equal(decide({}, { ...catalog(), observedAt: now - week + 1 }).action, "delegate");
  assert.deepEqual(decide({}, { ...catalog(), observedAt: now - week }).reasons, ["catalog_stale"]);
  const snapshot = catalog();
  snapshot.providers[0]!.models = [];
  snapshot.providers[0]!.coverage = "short";
  assert.equal(decide({}, snapshot).action, "refresh_catalog");
  assert.equal(decide({ independentFrom: "openai" }, snapshot).route?.role, "sonnet");
});

test("stops on an invalid policy or an invalid request", () => {
  assert.deepEqual(selectRoute({ policy: {}, request, now }).reasons, ["invalid_policy"]);
  assert.deepEqual(decide({ depth: -1 }).reasons, ["invalid_request"]);
});

test("catalogs without the unused fields load and obsolete quota inputs are rejected", () => {
  const snapshot = catalog();
  for (const provider of snapshot.providers) {
    delete (provider as Record<string, unknown>).account;
    for (const model of provider.models) delete (model as Record<string, unknown>).quotaGroup;
  }
  assert.equal(catalogSchema.safeParse(snapshot).success, true);
  assert.equal(availabilitySchema.safeParse({ quota: [] }).success, false);
  assert.equal(catalogSchema.safeParse({ ...snapshot, providers: [
    { ...snapshot.providers[0], account: "obsolete" }, ...snapshot.providers.slice(1),
  ] }).success, false);
});

test("honors a manual selection before size and category shortcuts but after depth", () => {
  for (const overrides of [{ size: "small" }, { category: "another_task" }] satisfies Partial<Request>[]) {
    const result = decide({ ...overrides, manualSelection: true });
    assert.equal(result.action, "manual");
    assert.deepEqual(result.reasons, ["user_selected_route"]);
  }
  const child = decide({ depth: 1, category: "another_task", manualSelection: true });
  assert.equal(child.action, "direct");
  assert.deepEqual(child.reasons, ["depth_limit"]);
});

test("uses image support confirmed by the catalog for review, debugging, and architecture", () => {
  const snapshot = catalog();
  const astra = snapshot.providers[0]!.models.find(({ model }) => model === "gpt-6.3-astra")!;
  astra.inputs = ["image"];
  for (const category of ["in_depth_review", "complex_debugging", "architecture"]) {
    const result = decide({ category, inputs: ["image"] }, snapshot);
    assert.equal(result.route?.role, "astra", category);
    assert.equal(Object.hasOwn(result.route!, "unverified"), false);
  }
});

test("marks only the required tools and inputs that the catalog leaves unknown", () => {
  for (const fields of [["tools"], ["inputs"], ["tools", "inputs"]] as const) {
    const snapshot = catalog();
    const sol = snapshot.providers[0]!.models.find(({ model }) => model === "gpt-6.2-sol")!;
    sol.inputs = ["image"];
    for (const field of fields) Reflect.deleteProperty(sol, field);
    assert.deepEqual(decide({ inputs: ["image"] }, snapshot).route?.unverified, fields);
    const route = decide({ needs: [] }, snapshot).route;
    assert.ok(route);
    assert.equal(Object.hasOwn(route, "unverified"), false);
  }
});

test("Go changes only codebase exploration and preserves all incumbent routes", () => {
  const previous = withoutGoFallbacks();
  delete previous.providers["opencode-go"];
  delete previous.roles.ember;
  delete previous.roles.kimi;
  delete previous.tasks.explore_codebase!.primary_requires_provider;
  previous.tasks.explore_codebase!.primary = { role: "terra", effort: "medium" };
  previous.tasks.explore_codebase!.fallback = [{ role: "sonnet", effort: "medium" }];
  const withGo = catalog();
  const withoutGo = { ...withGo, providers: withGo.providers.filter(({ provider }) => provider !== "opencode-go") };
  for (const [category, task] of Object.entries(policy.tasks)) {
    const taskRequest = { ...request, category };
    const old = selectRoute({ policy: previous, request: taskRequest, catalog: withoutGo, now });
    const absent = withoutGoExclusions(selectRoute({ policy, request: taskRequest, catalog: withoutGo, now }));
    const presentRoute = selectRoute({ policy, request: taskRequest, catalog: withGo, now }).route;
    assert.deepEqual(absent, old, `row ${task.row} without Go`);
    if (task.row === 12) {
      assert.equal(presentRoute?.role, "ember");
      assert.equal(presentRoute?.effort, "high");
    } else {
      assert.deepEqual(presentRoute, old.route, `row ${task.row} with Go`);
    }
  }
});

test("exploration keeps the Sonnet fallback after Terra when Go is absent or disabled", () => {
  const withGo = catalog();
  const withoutGo = { ...withGo, providers: withGo.providers.filter(({ provider }) => provider !== "opencode-go") };
  for (const context of [
    { catalog: withoutGo },
    { catalog: withGo, availability: { disabledUntil: { "opencode-go": now + 1 } } },
  ]) {
    const inputs = { ...context, policy, request: { ...request, category: "explore_codebase" }, now };
    const primary = selectRoute(inputs).route!;
    assert.deepEqual([primary.role, primary.effort, primary.source], ["terra", "medium", "primary"]);
    const fallback = nextAttempt(inputs, [primary], { kind: "unavailable" });
    assert.equal(fallback.action, "fallback");
    assert.deepEqual([fallback.route?.role, fallback.route?.effort], ["sonnet", "medium"]);
    assert.deepEqual(nextAttempt(inputs, [primary, fallback.route!], { kind: "unavailable" }),
      { action: "stop", reason: "fallback_used" });
  }
});

test("exploration falls back once on unavailability and escalates a failed check", () => {
  const context = { policy, request: { ...request, category: "explore_codebase" }, catalog: catalog(), now };
  const primary = selectRoute(context).route!;
  assert.equal(primary.role, "ember");
  const fallback = nextAttempt(context, [primary], { kind: "unavailable" });
  assert.equal(fallback.action, "fallback");
  assert.equal(fallback.route?.role, "terra");
  assert.equal(fallback.route?.effort, "medium");
  assert.deepEqual(nextAttempt(context, [primary, fallback.route!], { kind: "unavailable" }),
    { action: "stop", reason: "fallback_used" });
  const escalation = nextAttempt(context, [primary], { kind: "quality_failure" });
  assert.equal(escalation.action, "escalate");
  assert.deepEqual([escalation.route?.role, escalation.route?.effort], ["opus", "medium"]);
  const withoutAnthropic = nextAttempt({ ...context, availability: { disabledUntil: { anthropic: now + 1 } } },
    [primary], { kind: "quality_failure" });
  assert.deepEqual([withoutAnthropic.route?.role, withoutAnthropic.route?.effort], ["sol", "high"]);
});

for (const [category, effort] of [["localized_fix", "low"], ["complex_refactoring", "high"]] as const) {
  test(`${category} starts on Sonnet ${effort} and falls back to Sol ${effort} when Anthropic is unavailable`, () => {
    const primary = decide({ category }).route!;
    assert.deepEqual([primary.model, primary.effort, primary.source], ["claude-sonnet-5-6", effort, "primary"]);

    const availability = { disabledUntil: { anthropic: now + 1 } };
    const first = decide({ category }, catalog(), availability);
    assert.deepEqual([first.route?.model, first.route?.effort, first.route?.source], ["gpt-6.2-sol", effort, "fallback"]);
    assert.deepEqual(first.excluded, [{ role: "sonnet", reason: "provider_disabled" }]);
    const context = { policy, request: { ...request, category }, catalog: catalog(), availability, now };
    const next = nextAttempt(context, [primary], { kind: "unavailable" });
    assert.equal(next.action, "fallback");
    assert.deepEqual([next.route?.model, next.route?.effort], ["gpt-6.2-sol", effort]);
  });
}

test("a failed feature check escalates to Opus Medium, or to Sol High when Opus is unavailable", () => {
  const context = { policy, request: { ...request, category: "implement_feature" }, catalog: catalog(), now };
  const primary = selectRoute(context).route!;
  assert.deepEqual([primary.role, primary.effort], ["sol", "medium"]);
  const escalation = nextAttempt(context, [primary], { kind: "quality_failure" });
  assert.equal(escalation.action, "escalate");
  assert.deepEqual([escalation.route?.model, escalation.route?.effort], ["claude-opus-5-6", "medium"]);

  const snapshot = catalog();
  for (const provider of snapshot.providers) {
    provider.models = provider.models.filter(({ model }) => model !== "claude-opus-5-6");
  }
  const alternative = nextAttempt({ ...context, catalog: snapshot }, [primary], { kind: "quality_failure" });
  assert.equal(alternative.action, "escalate");
  assert.deepEqual([alternative.route?.model, alternative.route?.effort], ["gpt-6.2-sol", "high"]);
});
