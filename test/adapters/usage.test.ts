import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { importCapabilities } from "../../src/adapters/t3/catalog.ts";
import { allowsModelId, driverForProvider } from "../../src/adapters/t3/drivers.ts";
import { readT3LogUsage, statuslineSnapshot, statuslineText, t3LogLineSnapshot } from "../../src/adapters/usage/claude.ts";
import { codexSnapshot, readCodexUsage } from "../../src/adapters/usage/codex.ts";
import { parsePolicy } from "../../src/core/policy.ts";
import { documentedMeteredPolicy } from "../fixtures/metered-policy.ts";

const now = Date.parse("2026-12-18T12:00:00Z");

// Shapes follow the Codex app-server v2 schema (`GetAccountRateLimitsResponse`) with synthetic values.
const rateLimits = {
  rateLimits: { limitId: "premium", primary: null, secondary: null, planType: "plus" },
  rateLimitsByLimitId: {
    codex: {
      limitId: "codex",
      primary: { usedPercent: 97, windowDurationMins: 300, resetsAt: 1797598254 },
      secondary: { usedPercent: 37, windowDurationMins: 10080, resetsAt: 1798047580 },
    },
  },
  ordinaryUsageAllowed: true,
};

function temporary(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "relay-usage-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a Codex read keeps the codex bucket and tells windows apart by duration", () => {
  assert.deepEqual(codexSnapshot(rateLimits, now), {
    provider: "openai", source: "codex", observedAt: now, windows: [
      { kind: "session", usedPercent: 97, resetsAt: 1797598254000, minutes: 300 },
      { kind: "weekly", usedPercent: 37, resetsAt: 1798047580000, minutes: 10080 },
    ],
  });
  const swapped = { ...rateLimits, rateLimitsByLimitId: { codex: {
    primary: rateLimits.rateLimitsByLimitId.codex.secondary, secondary: { usedPercent: 5, windowDurationMins: 60, resetsAt: 1 },
  } } };
  assert.deepEqual(codexSnapshot(swapped, now)?.windows.map(({ kind }) => kind), ["weekly"]);
});

test("a Codex read that forbids ordinary use is blocked, and an empty read is no reading", () => {
  assert.equal(codexSnapshot({ ...rateLimits, ordinaryUsageAllowed: false }, now)?.blocked, true);
  assert.deepEqual(codexSnapshot({ rateLimits: { primary: null, secondary: null }, ordinaryUsageAllowed: false }, now),
    { provider: "openai", source: "codex", observedAt: now, windows: [], blocked: true });
  assert.equal(codexSnapshot({ rateLimits: { primary: null } }, now), undefined);
  assert.equal(codexSnapshot({ error: "nope" }, now), undefined);
});

test("the Codex reader talks to the app-server over stdio and gives up quietly", (t) => {
  const dir = temporary(t);
  const server = (body: string) => {
    const path = join(dir, `server-${Math.random().toString(36).slice(2)}.mjs`);
    writeFileSync(path, `import { createInterface } from "node:readline";
const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => { const message = JSON.parse(line); ${body} });
`);
    return [process.execPath, path];
  };
  const answering = server(`if (message.id === 0) console.log(JSON.stringify({ id: 0, result: {} }));
if (message.id === 1) console.log(JSON.stringify({ id: 1, result: ${JSON.stringify(rateLimits)} }));`);
  assert.equal(readCodexUsage(now, { command: answering })?.windows.length, 2);

  const failing = server(`if (message.id === 1) console.log(JSON.stringify({ id: 1, error: { code: -1, message: "no" } }));`);
  assert.equal(readCodexUsage(now, { command: failing }), undefined);
  const silent = server("");
  const started = Date.now();
  assert.equal(readCodexUsage(now, { command: silent, timeoutMs: 300 }), undefined);
  assert.ok(Date.now() - started < 5000);
  assert.equal(readCodexUsage(now, { command: [join(dir, "missing")] }), undefined);
});

test("the Claude status line gives both windows, or no reading without rate_limits", () => {
  const snapshot = statuslineSnapshot({ model: { id: "x" }, rate_limits: {
    five_hour: { used_percentage: 22.5, resets_at: 1797603600 }, seven_day: { used_percentage: 52, resets_at: 1797883200 },
  } }, now);
  assert.deepEqual(snapshot, { provider: "anthropic", source: "claude_statusline", observedAt: now, windows: [
    { kind: "session", usedPercent: 22.5, resetsAt: 1797603600000, minutes: 300 },
    { kind: "weekly", usedPercent: 52, resetsAt: 1797883200000, minutes: 10080 },
  ] });
  assert.equal(statuslineText(snapshot), "5h 23% · week 52%");
  assert.equal(statuslineSnapshot({ model: { id: "x" } }, now), undefined);
  assert.equal(statuslineSnapshot("garbage", now), undefined);
  assert.equal(statuslineText(undefined), "");
});

// Synthetic lines in the shape T3 writes to its provider logs.
const logLine = (stamp: string, info: object) => `[${stamp}] NATIVE: ${JSON.stringify({ provider: "claudeAgent",
  kind: "protocol", payload: { message: { type: "rate_limit_event", rate_limit_info: info } } })}`;
const allowed = { status: "allowed", resetsAt: 1797603600, rateLimitType: "five_hour", unifiedWindows: {
  five_hour: { utilization: 0.26, resetsAt: 1797603600, status: "allowed" },
  seven_day: { utilization: 0.52, resetsAt: 1797883200, status: "allowed" },
} };

test("a T3 log line gives Claude's windows, and a rejection marks its window used up", () => {
  assert.deepEqual(t3LogLineSnapshot(logLine("2026-12-18T11:50:00.000Z", allowed)), {
    provider: "anthropic", source: "t3_logs", observedAt: Date.parse("2026-12-18T11:50:00.000Z"), windows: [
      { kind: "session", usedPercent: 26, resetsAt: 1797603600000, minutes: 300 },
      { kind: "weekly", usedPercent: 52, resetsAt: 1797883200000, minutes: 10080 },
    ],
  });
  const rejected = t3LogLineSnapshot(logLine("2026-12-18T11:50:00.000Z",
    { status: "rejected", rateLimitType: "seven_day", resetsAt: 1797883200 }));
  assert.deepEqual(rejected?.windows, [{ kind: "weekly", usedPercent: 100, resetsAt: 1797883200000, minutes: 10080 }]);
  assert.equal(t3LogLineSnapshot("[2026-12-18T11:50:00.000Z] NATIVE: {\"provider\":\"codex\"}"), undefined);
  assert.equal(t3LogLineSnapshot("[not a time] rate_limit_event claudeAgent {}"), undefined);
});

test("the T3 log reader takes the newest event from the most recently changed files", (t) => {
  const dir = temporary(t);
  const older = join(dir, "events.a.log");
  const newer = join(dir, "events.b.log");
  writeFileSync(older, [logLine("2026-12-18T10:00:00.000Z", allowed), "noise"].join("\n"));
  writeFileSync(newer, [logLine("2026-12-18T11:00:00.000Z", { ...allowed, unifiedWindows: {
    five_hour: { utilization: 0.9, resetsAt: 1797603600 } } }), "{\"unrelated\":true}"].join("\n"));
  writeFileSync(join(dir, "other.txt"), logLine("2026-12-18T11:59:00.000Z", allowed));
  utimesSync(older, new Date(now - 7_200_000), new Date(now - 7_200_000));
  const snapshot = readT3LogUsage(dir);
  assert.equal(snapshot?.observedAt, Date.parse("2026-12-18T11:00:00.000Z"));
  assert.equal(snapshot?.windows[0]?.usedPercent, 90);
  assert.equal(readT3LogUsage(join(dir, "missing")), undefined);
});

test("OpenRouter slugs have a vendor and a model, and other providers keep their own prefixes", () => {
  const openrouter = driverForProvider("openrouter")!;
  assert.equal(openrouter.metered, true);
  assert.equal(allowsModelId(openrouter, "openrouter/deepseek/deepseek-v4-pro"), true);
  assert.equal(allowsModelId(openrouter, "openrouter/deepseek"), false);
  assert.equal(allowsModelId(openrouter, "openrouter/a/b/c"), false);
  assert.equal(allowsModelId(openrouter, "opencode-go/muse-ember-1.1"), false);
  assert.equal(allowsModelId(driverForProvider("opencode-go")!, "opencode-go/a/b"), false);
});

test("one OpenCode instance feeds both OpenCode Go and OpenRouter, and OpenRouter models are paid", () => {
  const policy = parsePolicy(documentedMeteredPolicy());
  const raw = { providers: [{
    providerInstanceId: "opencode", driverKind: "opencode", canRunChildTask: true,
    models: [
      { id: "opencode-go/muse-ember-1.1", options: [{ id: "variant", values: ["low", "medium", "high"] }] },
      { id: "openrouter/deepseek/deepseek-v4-pro", options: [{ id: "variant", values: ["low", "medium", "high"] }] },
      { id: "openrouter/anthropic/claude-fable-5.2", options: [{ id: "variant", values: ["high"] }] },
    ],
  }] };
  const { catalog, diagnostics } = importCapabilities(raw, { policy, now });
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(catalog.providers.map(({ provider, instance, models, absent }) =>
    ({ provider, instance, models: models.map(({ model, access }) => `${model}:${access}`), absent })), [
    { provider: "opencode-go", instance: "opencode", models: ["opencode-go/muse-ember-1.1:unknown"],
      absent: ["opencode-go/kimi-k3.1-pro"] },
    { provider: "openrouter", instance: "opencode", models: ["openrouter/deepseek/deepseek-v4-pro:paid"],
      absent: ["openrouter/deepseek/deepseek-v4-flash"] },
  ]);
});
