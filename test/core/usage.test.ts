import assert from "node:assert/strict";
import { test } from "node:test";
import { readPolicy } from "../../src/cli/policy-file.ts";
import { nextAttempt } from "../../src/core/attempts.ts";
import { parsePolicy, type Policy } from "../../src/core/policy.ts";
import { selectRoute } from "../../src/core/route.ts";
import type { Availability, Catalog, Request, ResolvedRoute } from "../../src/core/types.ts";
import { usageEffects, type UsageSnapshot, type UsageWindow } from "../../src/core/usage.ts";

const policy = readPolicy(new URL("../../config/policy.toml", import.meta.url));
const now = Date.parse("2026-12-18T12:00:00Z");
const minute = 60_000;
const hour = 60 * minute;
const request: Request = {
  category: "implement_feature", size: "normal", risk: "normal", access: "write", needs: [], project: "/checkout", depth: 0,
};

function catalog(): Catalog {
  return {
    observedAt: now,
    providers: Object.keys(policy.providers).map((provider) => ({
      provider, instance: `${provider}-instance`, coverage: "complete",
      models: Object.values(policy.roles).filter((role) => role.provider === provider).map((role) => ({
        model: role.model, efforts: ["low", "medium", "high"], standardSpeed: true, access: "subscription",
      })),
    })),
  };
}

const window = (kind: UsageWindow["kind"], usedPercent: number, resetsIn: number): UsageWindow =>
  ({ kind, usedPercent, resetsAt: now + resetsIn, minutes: kind === "session" ? 300 : 10080 });
const codex = (windows: UsageWindow[], extra: Partial<UsageSnapshot> = {}): UsageSnapshot =>
  ({ provider: "openai", source: "codex", observedAt: now - minute, windows, ...extra });

test("a session window below its reserve disables the provider until that window resets", () => {
  const atReserve = usageEffects(policy, [codex([window("session", 90, hour)])], now);
  assert.deepEqual(atReserve.quotaUntil, {});
  assert.equal(atReserve.providers[0]?.state, "ok");

  const below = usageEffects(policy, [codex([window("session", 90.5, hour), window("weekly", 20, 6 * 24 * hour)])], now);
  assert.deepEqual(below.quotaUntil, { openai: now + hour });
  assert.equal(below.providers[0]?.state, "low");
  assert.equal(below.providers[0]?.until, now + hour);
});

test("both windows below their reserves bind until the later reset", () => {
  const effects = usageEffects(policy, [codex([window("session", 100, hour), window("weekly", 97, 2 * 24 * hour)])], now);
  assert.deepEqual(effects.quotaUntil, { openai: now + 2 * 24 * hour });
});

test("a low reading binds until its reset however old it is, and an old reading with enough left is ignored", () => {
  const old = now - 3 * hour;
  const low = usageEffects(policy, [codex([window("session", 99, hour)], { observedAt: old })], now);
  assert.deepEqual(low.quotaUntil, { openai: now + hour });

  const plenty = usageEffects(policy, [codex([window("session", 50, hour), window("weekly", 99, hour * 24)].slice(0, 1),
    { observedAt: old })], now);
  assert.deepEqual(plenty.quotaUntil, {});
  assert.deepEqual(plenty.demoted, []);
  assert.equal(plenty.providers[0]?.state, "stale");
});

test("a window that has already reset is ignored", () => {
  const effects = usageEffects(policy, [codex([window("session", 100, -minute)])], now);
  assert.deepEqual(effects.quotaUntil, {});
  assert.deepEqual(effects.providers[0]?.windows, []);
});

test("weekly use ahead of the week elapsed by more than the margin demotes the provider", () => {
  // Five days left of seven: 28.6% of the week has passed.
  const fiveDays = 5 * 24 * hour;
  const ahead = usageEffects(policy, [codex([window("weekly", 40, fiveDays)])], now);
  assert.deepEqual(ahead.demoted, ["openai"]);
  assert.equal(ahead.providers[0]?.state, "pace");
  assert.equal(ahead.providers[0]?.ahead, 11.4);

  const within = usageEffects(policy, [codex([window("weekly", 38, fiveDays)])], now);
  assert.deepEqual(within.demoted, []);
});

test("a block from the provider holds until an exhausted window resets, or until the reading expires", () => {
  const exhausted = usageEffects(policy, [codex([window("session", 100, hour)], { blocked: true })], now);
  assert.deepEqual(exhausted.quotaUntil, { openai: now + hour });
  assert.equal(exhausted.providers[0]?.state, "blocked");

  const unexplained = usageEffects(policy, [codex([window("session", 20, hour)], { blocked: true })], now);
  assert.deepEqual(unexplained.quotaUntil, { openai: now - minute + 15 * minute });
});

test("readings from untrusted sources, or for providers without thresholds, change nothing", () => {
  const untrusted = usageEffects(policy, [{ ...codex([window("session", 100, hour)]), source: "json" }], now);
  assert.deepEqual(untrusted, { quotaUntil: {}, demoted: [], providers: [] });

  const plain: Policy = parsePolicy({ ...policy, providers: { ...policy.providers, openai: { usage: ["codex"] } } });
  const reported = usageEffects(plain, [codex([window("session", 100, hour)])], now);
  assert.deepEqual(reported.quotaUntil, {});
  assert.equal(reported.providers[0]?.state, "ok");
});

test("the newest trusted reading wins", () => {
  const effects = usageEffects(policy, [
    { ...codex([window("session", 100, hour)]), provider: "anthropic", source: "t3_logs", observedAt: now - 2 * minute },
    { ...codex([window("session", 10, hour)]), provider: "anthropic", source: "claude_statusline", observedAt: now - minute },
  ], now);
  assert.deepEqual(effects.quotaUntil, {});
  assert.equal(effects.providers[0]?.source, "claude_statusline");
});

test("a provider held back by usage gives way to the fallback, with its own reason", () => {
  const decision = selectRoute({ policy, request, catalog: catalog(), now, availability: { quotaUntil: { openai: now + hour } } });
  assert.equal(decision.action, "delegate");
  assert.equal(decision.route?.role, "sonnet");
  assert.deepEqual(decision.excluded, [{ role: "sol", reason: "provider_quota_low" }]);
});

test("a demoted primary yields to the first route of another provider, and nothing changes when all are demoted", () => {
  const demoted = selectRoute({ policy, request, catalog: catalog(), now, availability: { demoted: ["openai"] } });
  assert.equal(demoted.route?.role, "sonnet");
  assert.equal(demoted.route?.source, "fallback");
  assert.deepEqual(demoted.reasons, ["fallback", "usage_pace:openai"]);

  const all = selectRoute({ policy, request, catalog: catalog(), now,
    availability: { demoted: ["openai", "anthropic", "opencode-go"] } });
  assert.equal(all.route?.role, "sol");
  assert.deepEqual(all.reasons, ["primary"]);
});

test("a conditional primary steps aside when its provider is held back by usage", () => {
  const explore: Request = { ...request, category: "explore_codebase", access: "read" };
  const decision = selectRoute({ policy, request: explore, catalog: catalog(), now,
    availability: { quotaUntil: { "opencode-go": now + hour } } });
  assert.equal(decision.route?.role, "terra");
  assert.equal(decision.route?.source, "primary");
});

test("without any usage effect, every decision equals the one made with disables alone", () => {
  for (const category of Object.keys(policy.tasks)) {
    for (const disabled of [{}, { openai: now + hour }, { anthropic: now + hour }] as Array<Record<string, number>>) {
      const base: Availability = { disabledUntil: disabled };
      const empty: Availability = { ...base, quotaUntil: {}, demoted: [], meteredSpent: { day: {}, decision: {} } };
      const input = { policy, request: { ...request, category }, catalog: catalog(), now };
      assert.deepEqual(selectRoute({ ...input, availability: empty }), selectRoute({ ...input, availability: base }), category);
    }
  }
});

test("a fallback after a failure skips a provider held back by usage", () => {
  const attempts: ResolvedRoute[] = [{ role: "sol", effort: "medium", source: "primary", provider: "openai",
    instance: "openai-instance", model: "gpt-6.2-sol" }];
  const context = { policy, request, catalog: catalog(), now, availability: { quotaUntil: { anthropic: now + hour } } };
  const next = nextAttempt(context, attempts, { kind: "unavailable" });
  assert.equal(next.action, "fallback");
  assert.deepEqual([next.route?.role, next.route?.effort], ["ember", "high"]);
  const goLow = { ...context, availability: { quotaUntil: { anthropic: now + hour, "opencode-go": now + hour } } };
  assert.deepEqual(nextAttempt(goLow, attempts, { kind: "unavailable" }), { action: "stop", reason: "no_eligible_fallback" });
  const escalation = nextAttempt(context, attempts, { kind: "quality_failure" });
  assert.equal(escalation.route?.role, "sol");
  assert.equal(escalation.route?.effort, "high");
});

test("usage thresholds need a usage source, and readers' names are checked outside the core", () => {
  assert.throws(() => parsePolicy({ ...policy, providers: { ...policy.providers, openai: { session_reserve_percent: 5 } } }),
    /providers\.openai\.usage: Usage thresholds need a usage source/);
  assert.throws(() => parsePolicy({ ...policy, providers: { ...policy.providers, openai: { usage: ["codex", "codex"] } } }),
    /Duplicate usage source/);
  assert.throws(() => parsePolicy({ ...policy, providers: { ...policy.providers, openai: { usage: ["codex"],
    session_reserve_percent: 101 } } }), /session_reserve_percent/);
  assert.throws(() => parsePolicy({ ...policy, limits: { ...policy.limits, usage_max_age_minutes: 0 } }), /usage_max_age_minutes/);
});
