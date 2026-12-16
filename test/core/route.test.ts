import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { readPolicy } from "../../src/cli/policy-file.ts";
import { nextAttempt } from "../../src/core/attempts.ts";
import { selectRoute } from "../../src/core/route.ts";
import { availabilitySchema, catalogSchema, type Availability, type Catalog, type CategoryRequest, type Decision } from "../../src/core/types.ts";

const policy = readPolicy(new URL("../../config/policy.toml", import.meta.url));
const now = Date.parse("2026-12-15T12:00:00Z");
const request: CategoryRequest = {
  category: "routine_review", size: "normal", risk: "low", access: "read",
  needs: ["shell"], project: "/checkout", depth: 0,
};

function catalog(): Catalog {
  return {
    observedAt: now,
    providers: Object.keys(policy.providers).map((provider) => ({
      provider, instance: `${provider}-instance`, coverage: "complete",
      models: Object.values(policy.roles).filter((role) => role.provider === provider).map((role) => ({
        model: role.model, efforts: ["low", "medium", "high"], tools: ["shell"],
        inputs: ["text", "image"], standardSpeed: true, access: "subscription",
      })),
    })),
  };
}

function decide(overrides: Partial<CategoryRequest> = {}, snapshot = catalog(), availability?: Availability): Decision {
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

test("all 36 categories preserve their routing and follow-up decisions from 0.2.0", () => {
  assert.equal(Object.keys(policy.tasks).length, 36);
  const withGo = catalog();
  const withoutGo = { ...withGo, providers: withGo.providers.filter(({ provider }) => provider !== "opencode-go") };
  // Keep the decision metadata at the baseline version so the digest compares routing behavior.
  const baselineVersion = { ...policy, version: "2026-12-16.1" };
  const decisions = Object.keys(policy.tasks).map((category) => [withGo, withoutGo].map((snapshot) => {
    const context = { policy: baselineVersion, request: { ...request, category }, catalog: snapshot, now };
    const primary = selectRoute(context);
    assert.ok(primary.route);
    const unavailable = policy.roles[primary.route.role]!.model;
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

const profiles = {
  "code-explorer": ["find_files_and_symbols", "explore_codebase", "analyze_dependencies"],
  researcher: ["find_documentation", "analyze_documents", "analyze_documents"],
  engineer: ["mechanical_changes", "implement_feature", "complex_refactoring"],
  debugger: ["localized_fix", "debugging", "complex_debugging"],
  reviewer: ["routine_review", "routine_review", "in_depth_review"],
  architect: ["break_down_task", "design_component", "architecture"],
  writer: ["write_commit_messages", "technical_documentation", "technical_documentation"],
} as const;
const complexities = ["simple", "normal", "complex"] as const;
const { category: _category, ...sharedRequest } = request;

for (const [profile, categories] of Object.entries(profiles)) {
  for (const [index, category] of categories.entries()) {
    const complexity = complexities[index]!;
    test(`${profile} ${complexity} routes like ${category}`, () => {
      const byCategory = { ...sharedRequest, category };
      const byProfile = { ...sharedRequest, profile, complexity };
      const snapshot = catalog();
      const context = { policy, catalog: snapshot, now };
      const primary = selectRoute({ ...context, request: byCategory });
      assert.equal(primary.action, "delegate");
      assert.ok(primary.route);
      const { provider, model } = primary.route;
      const reduced = { ...snapshot, providers: snapshot.providers.map((entry) => ({
        ...entry, models: entry.models.filter((candidate) => candidate.model !== model),
      })) };
      const withoutOptionalProvider = { ...snapshot, providers: snapshot.providers.filter(
        (entry) => entry.provider !== "opencode-go",
      ) };
      for (const overrides of [
        {},
        { catalog: reduced },
        { catalog: withoutOptionalProvider },
        { availability: { disabledUntil: { [provider]: now + 1 } } },
      ]) {
        assert.deepEqual(selectRoute({ ...context, ...overrides, request: byProfile }),
          selectRoute({ ...context, ...overrides, request: byCategory }));
      }
      for (const overrides of [
        { risk: "high" },
        { independentFrom: provider },
        { depth: 1 },
        { manualSelection: true },
        { size: "small", risk: "low" },
      ]) {
        assert.deepEqual(selectRoute({ ...context, request: { ...byProfile, ...overrides } }),
          selectRoute({ ...context, request: { ...byCategory, ...overrides } }));
      }
      for (const kind of ["unavailable", "quality_failure"] as const) {
        assert.deepEqual(nextAttempt({ ...context, request: byProfile }, [primary.route], { kind }),
          nextAttempt({ ...context, request: byCategory }, [primary.route], { kind }));
      }
    });
  }
}

test("a high-risk routine reviewer uses the in-depth review row", () => {
  const context = { policy, catalog: catalog(), now };
  const actual = selectRoute({ ...context,
    request: { ...sharedRequest, profile: "reviewer", complexity: "normal", risk: "high" } });
  assert.equal(actual.route?.role, policy.tasks.in_depth_review!.primary.role);
  assert.deepEqual(actual, selectRoute({ ...context,
    request: { ...sharedRequest, category: "in_depth_review", risk: "high" } }));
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
  for (const overrides of [{ size: "small" }, { category: "another_task" }] satisfies Partial<CategoryRequest>[]) {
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
  const previous = structuredClone(policy);
  delete previous.providers["opencode-go"];
  delete previous.roles.ember;
  delete previous.tasks.explore_codebase!.primary_requires_provider;
  previous.tasks.explore_codebase!.primary = { role: "terra", effort: "medium" };
  previous.tasks.explore_codebase!.fallback = [{ role: "sonnet", effort: "medium" }];
  const withGo = catalog();
  const withoutGo = { ...withGo, providers: withGo.providers.filter(({ provider }) => provider !== "opencode-go") };
  for (const [category, task] of Object.entries(policy.tasks)) {
    const taskRequest = { ...request, category };
    const old = selectRoute({ policy: previous, request: taskRequest, catalog: withoutGo, now });
    const absent = selectRoute({ policy, request: taskRequest, catalog: withoutGo, now });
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
  assert.equal(escalation.route?.role, "sol");
  assert.equal(escalation.route?.effort, "high");
});
