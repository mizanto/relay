import assert from "node:assert/strict";
import { test } from "node:test";
import { applyBillingGate, attestationStatus, type HostConfig } from "../../src/core/billing.ts";
import type { Decision } from "../../src/core/types.ts";

const now = Date.UTC(2026, 11, 15, 12);
const day = 86_400_000;
const hosts = (instance: HostConfig["instances"][string]): HostConfig =>
  ({ attestationDays: 30, allowedProjects: [], instances: { codex: instance } });
const good = { provider: "openai", signIn: "subscription" as const, billing: "included_only" as const,
  verifiedAt: Date.UTC(2026, 11, 15) };

test("one rule decides whether an attestation is current", () => {
  assert.deepEqual(attestationStatus(hosts(good), "codex", now), { current: true });
  const reason = (instance: HostConfig["instances"][string], provider?: string) => {
    const status = attestationStatus(hosts(instance), "codex", now, provider);
    return status.current ? "current" : status.reason;
  };
  assert.equal(reason({ ...good, verifiedAt: now - 31 * day }), "expired");
  assert.equal(reason({ ...good, verifiedAt: now + day }), "verified_in_future");
  assert.equal(reason({ ...good, verifiedAt: undefined }), "not_verified");
  assert.equal(reason({ ...good, signIn: "api_key" }), "sign_in_not_subscription");
  assert.equal(reason({ ...good, billing: "unconfirmed" }), "billing_not_included_only");
  assert.equal(reason({ ...good, invalidated: true }), "invalidated");
  assert.equal(reason(good, "anthropic"), "provider_mismatch");
  assert.equal(attestationStatus(hosts(good), "other", now).current, false);
});

test("the billing gate uses the same rule", () => {
  const decision: Decision = { action: "delegate", reasons: [], excluded: [],
    route: { role: "sol", effort: "medium", source: "primary", provider: "openai", instance: "codex", model: "m" } };
  assert.equal(applyBillingGate(decision, hosts(good), now).action, "delegate");
  const blocked = applyBillingGate(decision, hosts({ ...good, signIn: "api_key" }), now);
  assert.deepEqual([blocked.action, blocked.reasons], ["manual", ["billing_unconfirmed"]]);
});
