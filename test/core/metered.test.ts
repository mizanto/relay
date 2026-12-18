import assert from "node:assert/strict";
import { test } from "node:test";
import { nextAttempt } from "../../src/core/attempts.ts";
import { attestationStatus, type HostConfig } from "../../src/core/billing.ts";
import { parsePolicy, type Policy } from "../../src/core/policy.ts";
import { documentedMeteredPolicy } from "../fixtures/metered-policy.ts";
import { inspectCandidates, selectRoute } from "../../src/core/route.ts";
import type { Availability, Catalog, Request, ResolvedRoute } from "../../src/core/types.ts";

const policy: Policy = parsePolicy(documentedMeteredPolicy());
const now = Date.parse("2026-12-18T12:00:00Z");
const hour = 3_600_000;
const request: Request = {
  category: "implement_feature", size: "normal", risk: "normal", access: "write", needs: [], project: "/checkout", depth: 0,
};

function catalog(paid = true): Catalog {
  return {
    observedAt: now,
    providers: Object.keys(policy.providers).map((provider) => ({
      provider, instance: provider === "openrouter" ? "opencode-go-instance" : `${provider}-instance`, coverage: "complete",
      models: Object.values(policy.roles).filter((role) => role.provider === provider).map((role) => ({
        model: role.model, efforts: ["low", "medium", "high"], standardSpeed: true,
        access: provider === "openrouter" && paid ? "paid" : "subscription",
      })),
    })),
  };
}

const decide = (availability: Availability, overrides: Partial<Request> = {}, policyOverride = policy) =>
  selectRoute({ policy: policyOverride, request: { ...request, ...overrides }, catalog: catalog(), now, availability });
const outage: Availability = { disabledUntil: { openai: now + hour, "opencode-go": now + hour }, quotaUntil: { anthropic: now + hour } };

test("the documented example is a valid policy", () => {
  assert.equal(policy.providers.openrouter?.billing, "metered");
  assert.deepEqual(policy.tasks.implement_feature?.fallback.at(-1), { role: "deepseek-pro", effort: "high" });
});

test("a metered route is offered only when every included route is unavailable", () => {
  assert.equal(decide({}).route?.role, "sol");
  const oneLeft = decide({ disabledUntil: { openai: now + hour } });
  assert.equal(oneLeft.route?.role, "sonnet");

  const allOut = decide(outage);
  assert.equal(allOut.action, "delegate");
  assert.equal(allOut.route?.role, "deepseek-pro");
  assert.equal(allOut.route?.provider, "openrouter");
  assert.equal(allOut.route?.usd, 0.4);
  assert.deepEqual(allOut.excluded, [
    { role: "sol", reason: "provider_disabled" }, { role: "sonnet", reason: "provider_quota_low" },
    { role: "ember", reason: "provider_disabled" },
  ]);
});

test("an included route excluded for a capability keeps the metered route out", () => {
  const snapshot = catalog();
  snapshot.providers.find(({ provider }) => provider === "anthropic")!.models
    .find(({ model }) => model === "claude-sonnet-5-5")!.efforts = ["low"];
  const decision = selectRoute({ policy, request, catalog: snapshot, now,
    availability: { disabledUntil: { openai: now + hour, "opencode-go": now + hour } } });
  assert.equal(decision.action, "stop");
  assert.deepEqual(decision.excluded, [
    { role: "sol", reason: "provider_disabled" }, { role: "sonnet", reason: "effort_unavailable" },
    { role: "ember", reason: "provider_disabled" }, { role: "deepseek-pro", reason: "included_available" },
  ]);
});

test("use = fallback offers the metered route wherever it is reached", () => {
  const loose = parsePolicy({ ...policy, providers: { ...policy.providers, openrouter: { ...policy.providers.openrouter, use: "fallback" } } });
  const snapshot = catalog();
  snapshot.providers.find(({ provider }) => provider === "anthropic")!.models = [];
  const decision = selectRoute({ policy: loose, request, catalog: snapshot, now,
    availability: { disabledUntil: { openai: now + hour, "opencode-go": now + hour } } });
  assert.equal(decision.route?.role, "deepseek-pro");
});

test("the daily and per-decision budgets exclude a metered route", () => {
  assert.equal(decide({ ...outage, meteredSpent: { day: { openrouter: 2.6 } } }).route?.role, "deepseek-pro");
  const day = decide({ ...outage, meteredSpent: { day: { openrouter: 2.61 } } });
  assert.equal(day.action, "stop");
  assert.deepEqual(day.excluded.at(-1), { role: "deepseek-pro", reason: "metered_budget" });
  const decision = decide({ ...outage, meteredSpent: { decision: { openrouter: 0.61 } } });
  assert.deepEqual(decision.excluded.at(-1), { role: "deepseek-pro", reason: "metered_budget" });
});

test("paid models stay excluded unless their provider is metered", () => {
  const included = parsePolicy({
    ...policy,
    providers: { ...policy.providers, openrouter: {} },
    roles: Object.fromEntries(Object.entries(policy.roles).map(([id, { usd_per_task: _usd, ...role }]) => [id, role])),
  });
  const decision = selectRoute({ policy: included, request, catalog: catalog(), now, availability: outage });
  assert.equal(decision.action, "stop");
  assert.deepEqual(decision.excluded.at(-1), { role: "deepseek-pro", reason: "paid_access" });
});

test("a fallback after a failure reaches the metered route only when the included ones are unavailable", () => {
  const attempts: ResolvedRoute[] = [{ role: "sol", effort: "medium", source: "primary", provider: "openai",
    instance: "openai-instance", model: "gpt-6.2-sol" }];
  const context = { policy, request, catalog: catalog(), now };
  assert.equal(nextAttempt({ ...context, availability: {} }, attempts, { kind: "unavailable" }).route?.role, "sonnet");
  const metered = nextAttempt({ ...context, availability: { quotaUntil: { anthropic: now + hour, "opencode-go": now + hour } } }, attempts, { kind: "unavailable" });
  assert.equal(metered.action, "fallback");
  assert.equal(metered.route?.role, "deepseek-pro");
  assert.equal(metered.route?.usd, 0.4);
});

test("a metered primary source is refused even if a list reaches it first", () => {
  const { routes, excluded } = inspectCandidates({ policy, request, catalog: catalog(), now, availability: {} },
    [{ role: "deepseek-pro", effort: "high", source: "primary" }]);
  assert.deepEqual(routes, []);
  assert.deepEqual(excluded, [{ role: "deepseek-pro", reason: "metered_not_fallback" }]);
});

test("the policy rejects unsafe metered configurations", () => {
  const input = documentedMeteredPolicy();
  const invalid = (change: (copy: Record<string, any>) => void, message: RegExp) => {
    const copy = structuredClone(input);
    change(copy);
    assert.throws(() => parsePolicy(copy), message);
  };
  invalid((copy) => { delete copy.providers.openrouter.max_usd_per_day; }, /max_usd_per_day: A metered provider needs a cap/);
  invalid((copy) => { copy.providers.openrouter.max_usd_per_decision = 5; }, /The decision cap exceeds the daily cap/);
  invalid((copy) => { delete copy.roles["deepseek-pro"].usd_per_task; }, /usd_per_task: A metered role needs a cost estimate/);
  invalid((copy) => { copy.roles["deepseek-pro"].usd_per_task = 2; }, /The estimate exceeds the decision cap/);
  invalid((copy) => { copy.roles.sol.usd_per_task = 0.1; }, /Only a metered role takes a cost estimate/);
  invalid((copy) => { copy.providers.openai.max_usd_per_day = 1; }, /Only a metered provider takes this setting/);
  invalid((copy) => { copy.tasks.debugging.primary = { role: "deepseek-pro", effort: "high" }; }, /A primary cannot use a metered provider/);
  invalid((copy) => { copy.tasks.debugging.fallback.reverse(); }, /Metered routes must follow every included route/);
  invalid((copy) => { copy.tasks.explore_codebase.fallback.unshift({ role: "deepseek-pro", effort: "high" }); },
    /first fallback cannot be metered/);
});

test("a metered route needs its own binding and never borrows the instance's included-only attestation", () => {
  const hosts: HostConfig = {
    attestationDays: 30, allowedProjects: [],
    instances: { opencode: { provider: "opencode-go", signIn: "subscription", billing: "included_only", verifiedAt: now } },
  };
  assert.deepEqual(attestationStatus(hosts, "opencode", now, "openrouter", true), { current: false, reason: "metered_binding_missing" });
  const bound = { ...hosts, metered: { openrouter: { instance: "opencode", signIn: "api_key" as const, verifiedAt: now } } };
  assert.deepEqual(attestationStatus(bound, "opencode", now, "openrouter", true), { current: true });
  assert.deepEqual(attestationStatus(bound, "other", now, "openrouter", true), { current: false, reason: "metered_instance_mismatch" });
  assert.deepEqual(attestationStatus({ ...bound, metered: { openrouter: { instance: "opencode", verifiedAt: now } } },
    "opencode", now, "openrouter", true), { current: false, reason: "sign_in_not_api_key" });
  // The included path ignores metered bindings entirely.
  assert.deepEqual(attestationStatus(bound, "opencode", now, "openrouter"), { current: false, reason: "provider_mismatch" });
});
