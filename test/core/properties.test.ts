import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { readPolicy } from "../../src/cli/policy-file.ts";
import { nextAttempt } from "../../src/core/attempts.ts";
import { selectRoute, type RouteContext } from "../../src/core/route.ts";
import { effortRank, type Effort, type RouteSpec } from "../../src/core/policy.ts";
import type { ResolvedRoute } from "../../src/core/types.ts";

const original = readPolicy(new URL("../../config/policy.toml", import.meta.url));
const now = Date.parse("2026-12-15T12:00:00Z");
const effort = fc.constantFrom<Effort>("low", "medium", "high");
const route = fc.record({ role: fc.constantFrom("sol", "sonnet", "terra", "astra", "opus"), effort });

test("generated policies and outcomes never retry a forbidden or previously tried route", () => {
  fc.assert(fc.property(
    fc.array(route, { maxLength: 8 }), fc.array(route, { maxLength: 8 }),
    fc.array(fc.constantFrom("quality_failure", "unavailable", "dispatch_rejected"), { minLength: 4, maxLength: 8 }),
    fc.option(route, { nil: undefined }), fc.integer({ min: 1, max: 3 }),
    (fallback, escalation, outcomes, forbidden, limit) => {
      const policy = structuredClone(original);
      policy.limits.max_attempts = limit;
      if (forbidden) policy.limits.forbidden_models.push(policy.roles[forbidden.role]!.model);
      const row = policy.tasks.routine_review!;
      const withinLimit = (entry: RouteSpec) => effortRank[entry.effort] <= effortRank[policy.roles[entry.role]!.max_effort];
      row.fallback = fallback.filter((entry) => policy.roles[entry.role]!.provider !== "openai" && withinLimit(entry));
      row.escalation = escalation.filter(withinLimit);

      const context: RouteContext = {
        policy, now,
        request: { category: "routine_review", size: "normal", risk: "low", access: "read",
          needs: [], project: "/checkout", depth: 0 },
        catalog: { observedAt: now, providers: Object.keys(policy.providers).map((provider) => ({
          provider, instance: provider, coverage: "complete",
          models: Object.values(policy.roles).filter((role) => role.provider === provider).map((role) => ({
            model: role.model, efforts: ["low", "medium", "high"], tools: [], inputs: ["text"],
            standardSpeed: true, access: "subscription",
          })),
        })) },
      };
      const initial = selectRoute(context);
      if (forbidden) {
        assert.equal(initial.action, "stop");
        assert.equal(initial.route, undefined);
        const primary = original.tasks.routine_review!.primary;
        const role = original.roles[primary.role]!;
        const history: ResolvedRoute[] = [{
          ...primary, source: "primary", model: role.model, provider: role.provider, instance: role.provider,
        }];
        for (const kind of ["quality_failure", "unavailable"] as const) {
          assert.deepEqual(nextAttempt(context, history, { kind }), { action: "stop", reason: "invalid_policy" });
        }
        return;
      }

      assert.equal(initial.action, "delegate");
      const attempts: ResolvedRoute[] = [];
      const rejected: ResolvedRoute[] = [];
      let current = initial.route;
      for (const kind of outcomes) {
        assert.ok(current);
        if (kind === "dispatch_rejected") rejected.push(current);
        else attempts.push(current);
        const next = nextAttempt(context, attempts, { kind }, rejected);
        if (kind === "dispatch_rejected" && current.source === "primary" && row.fallback.length > 0) {
          assert.equal(next.action, "fallback");
        }
        if (!next.route) break;
        const proposed = next.route;
        assert.ok(!policy.limits.forbidden_models.includes(proposed.model));
        assert.ok(!attempts.some((previous) => previous.model === proposed.model
          && effortRank[previous.effort] >= effortRank[proposed.effort]));
        assert.ok(!rejected.some((previous) => previous.provider === proposed.provider
          && previous.model === proposed.model && previous.effort === proposed.effort));
        assert.ok(!attempts.some((previous) => previous.source === proposed.source));
        current = proposed;
      }
      assert.ok(attempts.length <= limit);
      assert.ok(attempts.filter(({ source }) => source === "fallback").length <= 1);
      assert.ok(attempts.filter(({ source }) => source === "escalation").length <= 1);
    },
  ), { numRuns: 300 });
});
