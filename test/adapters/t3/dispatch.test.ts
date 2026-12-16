import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDispatch, type Dispatch } from "../../../src/adapters/t3/dispatch.ts";
import type { Catalog, Request, ResolvedRoute } from "../../../src/core/types.ts";

const id = "11111111-1111-4111-8111-111111111111";
const request: Request = { category: "implement_feature", size: "normal", risk: "normal", access: "write",
  needs: [], project: "/project", depth: 0 };
const sol: ResolvedRoute = { role: "sol", effort: "medium", source: "primary", provider: "openai",
  instance: "codex", model: "gpt-6.2-sol" };
const sonnet: ResolvedRoute = { role: "sonnet", effort: "medium", source: "fallback", provider: "anthropic",
  instance: "claude", model: "claude-sonnet-5-5" };
const haiku: ResolvedRoute = { role: "haiku", effort: "low", source: "primary", provider: "anthropic",
  instance: "claude", model: "claude-haiku-5-5" };
const catalog: Catalog = { observedAt: 1, providers: [{ provider: "anthropic", instance: "claude", coverage: "complete",
  models: [{ model: "claude-haiku-5-5", efforts: ["low"], standardSpeed: true, speedOption: false, access: "unknown" }] }] };

test("snapshots cover both providers and both access types", () => {
  const cases: Array<[string, Parameters<typeof buildDispatch>[0], Dispatch]> = [
    ["OpenAI writer", { route: sol, request, decisionId: id, attempt: 1, isolation: "shared" }, {
      target: { providerInstanceId: "codex", model: "gpt-6.2-sol",
        options: { reasoningEffort: "medium", serviceTier: "default" } },
      role: "implementation", isolation: "shared", mode: "async", clientRequestId: `relay:${id}:1` }],
    ["Anthropic reader in a clean checkout", { route: sonnet, request: { ...request, category: "routine_review", access: "read" },
      decisionId: id, attempt: 1, isolation: "worktree" }, {
      target: { providerInstanceId: "claude", model: "claude-sonnet-5-5", options: { effort: "medium", fastMode: false } },
      role: "review", isolation: "worktree", mode: "async", clientRequestId: `relay:${id}:1` }],
    ["Anthropic reader in a dirty checkout", { route: sonnet, request: { ...request, category: "explore_codebase", access: "read" },
      decisionId: id, attempt: 1, isolation: "shared" }, {
      target: { providerInstanceId: "claude", model: "claude-sonnet-5-5", options: { effort: "medium", fastMode: false } },
      role: "research", isolation: "shared", mode: "async", clientRequestId: `relay:${id}:1` }],
    ["a model without a speed option", { route: haiku, request: { ...request, category: "simple_unit_tests" }, catalog,
      decisionId: id, attempt: 1, isolation: "shared" }, {
      target: { providerInstanceId: "claude", model: "claude-haiku-5-5", options: { effort: "low" } },
      role: "test", isolation: "shared", mode: "async", clientRequestId: `relay:${id}:1` }],
  ];
  for (const [name, input, expected] of cases) assert.deepEqual(buildDispatch(input), expected, name);
});

test("a retry of the same attempt repeats the request ID and a new attempt changes it", () => {
  const first = buildDispatch({ route: sol, request, decisionId: id, attempt: 1, isolation: "shared" });
  assert.deepEqual(buildDispatch({ route: sol, request, decisionId: id, attempt: 1, isolation: "shared" }), first);
  const second = buildDispatch({ route: sonnet, request, decisionId: id, attempt: 2, isolation: "shared" });
  assert.equal(second?.clientRequestId, `relay:${id}:2`);
  assert.notEqual(second?.clientRequestId, first?.clientRequestId);
  const other = buildDispatch({ route: sol, request, decisionId: "22222222-2222-4222-8222-222222222222", attempt: 1,
    isolation: "shared" });
  assert.notEqual(other?.clientRequestId, first?.clientRequestId);
});

test("OpenCode dispatch uses the full model ID and only the explicit variant", () => {
  const route: ResolvedRoute = { role: "ember", effort: "high", source: "primary", provider: "opencode-go",
    instance: "opencode", model: "opencode-go/muse-ember-1.1" };
  assert.deepEqual(buildDispatch({ route, request, decisionId: id, attempt: 1, isolation: "shared" })?.target, {
    providerInstanceId: "opencode", model: "opencode-go/muse-ember-1.1", options: { variant: "high" },
  });
  assert.equal(buildDispatch({ route: { ...route, model: "anthropic/claude-sonnet-5-5" }, request,
    decisionId: id, attempt: 1, isolation: "shared" }), undefined);
});

test("a provider without a driver entry gets no dispatch, and no output has unset or nonstandard values", () => {
  assert.equal(buildDispatch({ route: { ...sol, provider: "mystery" }, request, decisionId: id, attempt: 1, isolation: "shared" }),
    undefined);
  for (const route of [sol, sonnet, haiku]) {
    const dispatch = buildDispatch({ route, request, decisionId: id, attempt: 1, isolation: "shared" })!;
    const text = JSON.stringify(dispatch);
    assert.doesNotMatch(text, /undefined|null|"fast"|true/);
    assert.ok(dispatch.target.model && dispatch.target.providerInstanceId);
    assert.ok(Object.values(dispatch.target.options).includes(route.effort));
  }
});
