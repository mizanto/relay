import assert from "node:assert/strict";
import { test } from "node:test";
import { readPolicy } from "../../src/cli/policy-file.ts";
import { parsePolicy } from "../../src/core/policy.ts";

const policy = readPolicy(new URL("../../config/policy.toml", import.meta.url));

test("validates the portable policy", () => {
  assert.deepEqual(parsePolicy(policy), policy);
});

test("accepts a legacy category-only policy", () => {
  const { profiles: _profiles, ...legacy } = policy;
  assert.deepEqual(parsePolicy(legacy), legacy);
});

test("rejects a profile that refers to a missing task category", () => {
  const input = {
    ...policy,
    profiles: { reviewer: { description: "Review work", simple: "routine_review",
      normal: "missing_category", complex: "in_depth_review" } },
  };
  assert.throws(() => parsePolicy(input), { message: /profiles\.reviewer\.normal/ });
});

test("reports invalid references and hard limits with field paths", () => {
  const cases: Array<[string, (input: typeof policy) => void]> = [
    ["roles.sol.provider", (input) => { input.roles.sol!.provider = "unknown"; }],
    ["tasks.routine_review.primary.role", (input) => { input.tasks.routine_review!.primary.role = "toString"; }],
    ["tasks.routine_review.primary.effort", (input) => {
      input.tasks.routine_review!.primary = { role: "astra", effort: "high" };
    }],
    ["tasks.routine_review.row", (input) => { input.tasks.routine_review!.row = 21; }],
    ["roles.sonnet.model", (input) => { input.roles.sonnet!.model = "claude-fable-5-2"; }],
    ["tasks.routine_review.fallback.0.role", (input) => {
      input.tasks.routine_review!.fallback = [{ role: "terra", effort: "medium" }];
    }],
    ["limits.max_attempts", (input) => { input.limits.max_attempts = 4; }],
    ["tasks.explore_codebase.fallback", (input) => { input.tasks.explore_codebase!.fallback = []; }],
  ];
  for (const [path, mutate] of cases) {
    const input = structuredClone(policy);
    mutate(input);
    assert.throws(() => parsePolicy(input), { message: new RegExp(path.replaceAll(".", "\\.")) });
  }
});
