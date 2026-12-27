import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { stringify } from "smol-toml";
import { readPolicy } from "../../src/cli/policy-file.ts";
import { withState } from "../../src/cli/state.ts";
import { refreshUsage } from "../../src/cli/usage.ts";
import type { UsageSnapshot } from "../../src/core/usage.ts";
import { documentedMeteredPolicy } from "../fixtures/metered-policy.ts";
import { syntheticCapabilities } from "../fixtures/synthetic-capabilities.ts";

const entry = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));
const capabilities = syntheticCapabilities("capabilities-full.json");
const shippedPolicy = readFileSync(new URL("../../config/policy.toml", import.meta.url), "utf8");
const hour = 3_600_000;
const day = () => new Date().toISOString().slice(0, 10);

function fixture(t: TestContext, policyText = shippedPolicy) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "relay-usage-cli-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  execFileSync("git", ["-C", repo, "init", "-q"]);
  const policy = join(dir, "policy.toml");
  writeFileSync(policy, policyText);
  const state = join(dir, "state");
  writeFileSync(join(dir, "hosts.toml"), `allowed_projects = ${JSON.stringify([repo])}
[t3.instances.codex]
provider = "openai"
sign_in = "subscription"
billing = "included_only"
verified_on = ${day()}
[t3.instances.claude]
provider = "anthropic"
sign_in = "subscription"
billing = "included_only"
verified_on = ${day()}
[t3.metered.openrouter]
instance = "opencode"
sign_in = "api_key"
verified_on = ${day()}
projects = ${JSON.stringify([repo])}
`);
  const run = (args: string[], input?: unknown) => spawnSync(process.execPath, [entry, ...args, "--state-dir", state],
    { encoding: "utf8", input: input === undefined ? undefined : typeof input === "string" ? input : JSON.stringify(input) });
  const cli = (args: string[], input?: unknown) => JSON.parse(run(args, input).stdout);
  const write = { category: "implement_feature", size: "normal", risk: "normal", access: "write", needs: [], project: repo, depth: 0 };
  const route = (request: object = write) => cli(["route", "--policy", policy], request);
  return { dir, repo, policy, state, run, cli, route, write };
}

const reading = (provider: string, usedPercent: number, observedAt = Date.now()): UsageSnapshot => ({
  provider, source: "json", observedAt,
  windows: [{ kind: "session", usedPercent, resetsAt: Date.now() + hour, minutes: 300 }],
});

test("stale pull readings are refreshed, fresh ones are kept, and failures change nothing", (t) => {
  const f = fixture(t);
  const policy = readPolicy(f.policy);
  const calls: string[] = [];
  const now = Date.now();
  const codex = (value: UsageSnapshot | undefined) => () => {
    calls.push("codex");
    return value;
  };
  refreshUsage(policy, f.state, now, { codex: codex({ ...reading("openai", 50, now), source: "codex" }),
    t3_logs: () => { calls.push("t3_logs"); throw new Error("broken"); } });
  assert.deepEqual(calls, ["codex", "t3_logs"]);
  refreshUsage(policy, f.state, now + 60_000, { codex: codex(undefined) });
  assert.deepEqual(calls, ["codex", "t3_logs"], "a fresh reading is not read again");
  // A reader that reports another provider is ignored, and so is a reader the policy doesn't trust.
  refreshUsage(policy, f.state, now + 20 * 60_000, { codex: codex({ ...reading("anthropic", 99, now), source: "codex" }) });
  const stored = withState(f.state, (state) => state.usage());
  assert.deepEqual(stored.map(({ provider, source, windows }) => [provider, source, windows[0]?.usedPercent]), [["openai", "codex", 50]]);
});

test("the status-line ingest stores Claude's limits, prints a short line and never fails", (t) => {
  const f = fixture(t);
  const input = { rate_limits: { five_hour: { used_percentage: 12, resets_at: Date.now() / 1000 + 3600 },
    seven_day: { used_percentage: 40, resets_at: Date.now() / 1000 + 86400 } } };
  const printed = f.run(["usage", "ingest", "--source", "claude-statusline", "--print"], input);
  assert.equal(printed.status, 0);
  assert.equal(printed.stdout.trim(), "5h 12% · week 40%");
  const status = f.cli(["status", "--policy", f.policy]);
  assert.equal(status.usage[0].provider, "anthropic");
  assert.equal(status.usage[0].source, "claude_statusline");
  assert.equal(status.usage[0].state, "ok");
  assert.deepEqual(status.meteredSpentToday, {});

  const garbage = f.run(["usage", "ingest", "--source", "claude-statusline"], "not json");
  assert.deepEqual([garbage.status, garbage.stdout], [0, ""]);
  assert.equal(f.cli(["usage", "ingest", "--source", "json"], { provider: "openai" }).reason, "usage_invalid");
  assert.equal(f.cli(["usage", "ingest", "--source", "nope"]).reason, "invalid_arguments");
  assert.deepEqual(Object.keys(f.cli(["status"])).sort(), ["disabledUntil", "slots"]);
});

test("a low reading moves a route to the fallback, shows in relay check, and goes away when the window resets", (t) => {
  const f = fixture(t, shippedPolicy.replace('usage = ["codex"]', 'usage = ["codex", "json"]'));
  f.cli(["catalog", "import", "--policy", f.policy, "--project", f.repo], capabilities);
  const first = f.route();
  assert.equal(first.route.role, "sol");
  f.cli(["release", first.decisionId]);

  assert.deepEqual(f.cli(["usage", "ingest", "--source", "json"], reading("openai", 95)), { action: "recorded" });
  const routed = f.route();
  assert.equal(routed.route.role, "sonnet");
  assert.deepEqual(routed.excluded, [{ role: "sol", reason: "provider_quota_low" }, { role: "ember", reason: "model_absent" }]);
  f.cli(["release", routed.decisionId]);

  const check = f.cli(["check", "--policy", f.policy, "--project", f.repo]);
  const line = check.checks.find(({ name }: { name: string }) => name === "usage:openai");
  assert.equal(line.status, "warn");
  assert.match(line.detail, /^json, 0 min old; session 95% used, resets .*; low until /);

  const expired = { ...reading("openai", 100), windows: [{ kind: "session", usedPercent: 100, resetsAt: Date.now() - 1000, minutes: 300 }] };
  f.cli(["usage", "ingest", "--source", "json"], { ...expired, observedAt: Date.now() + 1 });
  assert.equal(f.route().route.role, "sol");
});

test("a metered fallback needs the user's confirmation, then delegates once and counts its estimate", (t) => {
  const f = fixture(t, stringify(documentedMeteredPolicy()));
  const opencode = { providerInstanceId: "opencode", driverKind: "opencode", canRunChildTask: true, models: [
    { id: "openrouter/deepseek/deepseek-v4-pro", options: [{ id: "variant", values: ["low", "medium", "high"] }] },
  ] };
  f.cli(["catalog", "import", "--policy", f.policy, "--project", f.repo], { providers: [...capabilities.providers, opencode] });
  const until = new Date(Date.now() + hour).toISOString();
  f.cli(["provider", "disable", "openai", "--until", until, "--policy", f.policy]);
  f.cli(["provider", "disable", "anthropic", "--until", until, "--policy", f.policy]);

  const offer = f.route();
  assert.equal(offer.action, "manual");
  assert.deepEqual(offer.reasons, ["fallback", "metered_confirmation"]);
  assert.equal(offer.route.model, "openrouter/deepseek/deepseek-v4-pro");
  assert.equal(offer.dispatchPreview, true);
  assert.deepEqual(offer.dispatch.target, { providerInstanceId: "opencode", model: "openrouter/deepseek/deepseek-v4-pro",
    options: { variant: "high" } });
  assert.deepEqual(offer.metered, { usd: 0.4, spentToday: 0, maxUsdPerDay: 3, maxUsdPerDecision: 1,
    confirmWith: offer.decisionId, confirmWithinMinutes: 10 });

  const other = f.route({ ...f.write, category: "debugging", confirm: offer.decisionId });
  assert.equal(other.action, "manual");
  assert.ok(other.reasons.includes("confirmation_mismatch"));

  const confirmed = f.route({ ...f.write, confirm: offer.decisionId });
  assert.equal(confirmed.action, "delegate");
  assert.equal(confirmed.dispatchPreview, undefined);
  assert.equal(confirmed.dispatch.target.model, "openrouter/deepseek/deepseek-v4-pro");
  assert.equal(f.cli(["report", confirmed.decisionId, "--policy", f.policy], { sequence: 1, attempt: 1, kind: "started" }).action, "wait");
  assert.deepEqual(f.cli(["status", "--policy", f.policy]).meteredSpentToday, { openrouter: 0.4 });
  f.cli(["report", confirmed.decisionId, "--policy", f.policy], { sequence: 2, attempt: 1, kind: "passed" });

  const reused = f.route({ ...f.write, confirm: offer.decisionId });
  assert.equal(reused.action, "manual");
  assert.ok(reused.reasons.includes("confirmation_unknown"));
  assert.equal(reused.metered.spentToday, 0.4);
});

test("without a metered binding the metered route stays manual and never offers a confirmation", (t) => {
  const f = fixture(t, stringify(documentedMeteredPolicy()));
  writeFileSync(join(f.dir, "hosts.toml"), readFileSync(join(f.dir, "hosts.toml"), "utf8").replace(/\[t3\.metered[\s\S]*$/, ""));
  const opencode = { providerInstanceId: "opencode", driverKind: "opencode", canRunChildTask: true, models: [
    { id: "openrouter/deepseek/deepseek-v4-pro", options: [{ id: "variant", values: ["high"] }] },
  ] };
  f.cli(["catalog", "import", "--policy", f.policy, "--project", f.repo], { providers: [...capabilities.providers, opencode] });
  const until = new Date(Date.now() + hour).toISOString();
  f.cli(["provider", "disable", "openai", "--until", until, "--policy", f.policy]);
  f.cli(["provider", "disable", "anthropic", "--until", until, "--policy", f.policy]);
  const decision = f.route();
  assert.equal(decision.action, "stop");
  assert.deepEqual(decision.excluded.at(-1), { role: "deepseek-pro", reason: "model_absent" });
});

test("a fallback after a failure that would be metered closes with an offer the parent can confirm", (t) => {
  const f = fixture(t, stringify(documentedMeteredPolicy()));
  const opencode = { providerInstanceId: "opencode", driverKind: "opencode", canRunChildTask: true, models: [
    { id: "openrouter/deepseek/deepseek-v4-pro", options: [{ id: "variant", values: ["high"] }] },
  ] };
  f.cli(["catalog", "import", "--policy", f.policy, "--project", f.repo], { providers: [...capabilities.providers, opencode] });
  f.cli(["provider", "disable", "anthropic", "--until", new Date(Date.now() + hour).toISOString(), "--policy", f.policy]);
  const first = f.route();
  assert.equal(first.route.role, "sol");
  f.cli(["report", first.decisionId, "--policy", f.policy], { sequence: 1, attempt: 1, kind: "started" });
  const failed = f.cli(["report", first.decisionId, "--policy", f.policy], { sequence: 2, attempt: 1, kind: "unavailable",
    cause: "quota_exhausted", stopped: true, until: Date.now() + hour, request: f.write });
  assert.equal(failed.action, "manual");
  assert.equal(failed.reason, "metered_confirmation");
  assert.equal(failed.dispatchPreview, true);
  assert.equal(f.cli(["status"]).slots.length, 0);

  const confirmed = f.route({ ...f.write, confirm: first.decisionId });
  assert.equal(confirmed.action, "delegate");
  assert.equal(confirmed.route.provider, "openrouter");
});
