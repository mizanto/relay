import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));
const seed = fileURLToPath(new URL("../fixtures/active-decision.ts", import.meta.url));

function fixture(t: TestContext, access = "write") {
  const temp = mkdtempSync(join(tmpdir(), "relay-lifecycle-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const project = join(temp, "checkout-private-path");
  mkdirSync(project);
  execFileSync("git", ["-C", project, "init", "-q"]);
  const directory = join(temp, "state");
  const policy = join(temp, "policy.toml");
  writeFileSync(policy, readFileSync(new URL("../../config/policy.toml", import.meta.url)));
  const catalog = join(temp, "catalog.json");
  const snapshot = JSON.parse(readFileSync(new URL("../fixtures/catalog.json", import.meta.url), "utf8"));
  snapshot.providers[0].account = "CREDENTIAL_MARKER";
  writeFileSync(catalog, JSON.stringify({ ...snapshot, observedAt: Date.now() }));
  const request = { category: "implement_feature", size: "normal", risk: "normal",
    access, needs: [], project, depth: 0 };
  const id = randomUUID();
  const seeded = execFileSync(process.execPath, [seed, directory, policy, catalog, id, JSON.stringify(request)],
    { encoding: "utf8" });
  assert.equal(JSON.parse(seeded).action, "delegate");
  const path = join(directory, "relay.sqlite");
  const cli = (args: string[], input?: unknown) => {
    const result = spawnSync(process.execPath, [entry, ...args, "--state-dir", directory],
      { encoding: "utf8", input: input === undefined ? undefined : JSON.stringify(input) });
    assert.ifError(result.error);
    return JSON.parse(result.stdout);
  };
  const report = (sequence: number, attempt: number, kind: string, fields: object = {}, catalogPath = catalog) =>
    cli(["report", id, "--policy", policy, "--catalog", catalogPath], { sequence, attempt, kind, ...fields });
  const sql = (query: string) => {
    const db = new DatabaseSync(path, { readOnly: true });
    try { return db.prepare(query).get(); } finally { db.close(); }
  };
  return { id, request, project, report, cli, sql, path, policy, catalog, directory };
}

test("reports are ordered, idempotent and keep slots across fallback and escalation", (t) => {
  const f = fixture(t);
  const started = f.report(1, 1, "started");
  assert.equal(started.action, "wait");
  assert.deepEqual(f.report(1, 1, "started"), { ...started, duplicate: true });
  assert.equal(f.report(3, 1, "passed").reason, "report_out_of_order");
  assert.equal(f.report(1, 1, "passed").reason, "report_out_of_order");
  assert.equal(f.report(2, 1, "wait_timeout").action, "wait");
  assert.equal(f.report(3, 1, "in_progress").action, "wait");
  assert.equal(f.report(4, 1, "approval_required").action, "wait");
  const escalation = f.report(5, 1, "quality_failure", { request: f.request });
  assert.equal(escalation.action, "manual");
  assert.equal(escalation.route.source, "escalation");
  assert.equal(f.sql("SELECT kind FROM reports WHERE sequence = 5")?.kind, "quality_failure");
  assert.ok(escalation.reasons.includes("dry_run"));
  assert.equal(escalation.dispatchPreview, true);
  assert.equal(escalation.dispatch.clientRequestId, `relay:${f.id}:2`);
  assert.equal(escalation.dispatch.isolation, "shared");
  assert.equal(escalation.dispatch.target.providerInstanceId, escalation.route.instance);
  assert.equal(escalation.dispatch.target.options.reasoningEffort ?? escalation.dispatch.target.options.effort, "high");
  assert.deepEqual(f.report(5, 1, "quality_failure", { request: f.request }), { ...escalation, duplicate: true });
  assert.equal(f.cli(["status"]).slots.length, 1);
  assert.equal(f.report(6, 1, "passed").reason, "report_out_of_order");
  assert.equal(f.report(6, 2, "started").action, "wait");
  assert.equal(f.report(7, 2, "passed").action, "close");
  assert.equal(f.cli(["status"]).slots.length, 0);
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'started'")?.total, 2);
});

test("confirmed failures disable providers, while refresh and rejections spend no attempt", (t) => {
  const f = fixture(t);
  const rejected = f.report(1, 1, "dispatch_rejected",
    { cause: "provider_unavailable", until: Date.now() + 60_000, request: f.request }, f.catalog + ".missing");
  assert.equal(rejected.action, "refresh_catalog");
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'started'")?.total, 0);
  const fallback = f.report(2, 1, "catalog_refreshed", { request: f.request });
  assert.equal(fallback.action, "manual");
  assert.equal(fallback.route.source, "fallback");
  assert.equal(f.cli(["status"]).slots.length, 1);
  assert.equal(f.report(3, 2, "started").action, "wait");
  const failed = f.report(4, 2, "quality_failure", { request: f.request });
  assert.equal(failed.reason, "no_eligible_escalation");
  assert.equal(f.cli(["status"]).slots.length, 0);
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'rejected'")?.total, 1);
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'started'")?.total, 1);
  assert.ok(f.cli(["status"]).disabledUntil.openai > Date.now());
  const route = () => f.cli(["route", "--policy", f.policy, "--catalog", f.catalog], f.request);
  assert.equal(route().route.provider, "anthropic");
  assert.equal(f.cli(["provider", "enable", "openai", "--policy", f.policy]).action, "enabled");
  assert.equal(route().route.provider, "openai");
  assert.equal(f.cli(["status"]).disabledUntil.openai, undefined);
  const until = Date.now() + 1000;
  assert.equal(f.cli(["provider", "disable", "openai", "--until", new Date(until).toISOString(), "--policy", f.policy]).action, "disabled");
  assert.ok(f.cli(["status"]).disabledUntil.openai);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(until - Date.now(), 0) + 10);
  assert.equal(f.cli(["status"]).disabledUntil.openai, undefined);
});

test("confirmed quota exhaustion retains the slot for fallback", (t) => {
  const f = fixture(t);
  f.report(1, 1, "started");
  assert.equal(f.report(2, 1, "unavailable", {
    cause: "quota_exhausted", until: Date.now() + 60_000, request: f.request,
  }).reason, "report_invalid");
  const next = f.report(2, 1, "unavailable", {
    cause: "quota_exhausted", stopped: true, until: Date.now() + 60_000, request: f.request,
  });
  assert.equal(next.route.source, "fallback");
  assert.equal(f.cli(["status"]).slots.length, 1);
  assert.ok(f.cli(["status"]).disabledUntil.openai);
});

test("provider commands reject providers outside the selected policy", (t) => {
  const f = fixture(t);
  const until = new Date(Date.now() + 60_000).toISOString();
  const disable = f.cli(["provider", "disable", "unlisted", "--until", until, "--policy", f.policy]);
  const enable = f.cli(["provider", "enable", "unlisted", "--policy", f.policy]);
  for (const result of [disable, enable]) {
    assert.deepEqual(result, { action: "stop", reason: "unknown_provider" });
  }
  assert.deepEqual(f.cli(["status"]).disabledUntil, {});
});

test("explicit provider disables replace the expiry, while reports can only extend it", (t) => {
  const f = fixture(t);
  const now = Date.now();
  const disable = (until: number) => f.cli([
    "provider", "disable", "openai", "--until", new Date(until).toISOString(), "--policy", f.policy,
  ]);
  assert.equal(disable(now + 180_000).action, "disabled");
  assert.equal(disable(now + 120_000).action, "disabled");
  assert.equal(f.cli(["status"]).disabledUntil.openai, now + 120_000);

  assert.equal(f.report(1, 1, "started").action, "wait");
  const fallback = f.report(2, 1, "unavailable", {
    cause: "quota_exhausted", stopped: true, until: now + 60_000, request: f.request,
  });
  assert.equal(fallback.route.source, "fallback");
  assert.equal(f.cli(["status"]).disabledUntil.openai, now + 120_000);
});

test("uncertain stops retain the slot until explicit release", (t) => {
  const f = fixture(t);
  f.report(1, 1, "started");
  assert.equal(f.report(2, 1, "unknown").action, "stop");
  const status = f.cli(["status"]);
  assert.equal(status.slots[0].phase, "held");
  assert.equal(status.slots[0].checkoutPath, realpathSync.native(f.project));
  assert.equal(f.cli(["release", f.id]).action, "released");
  assert.equal(f.cli(["release", f.id]).action, "released");
  assert.equal(f.cli(["status"]).slots.length, 0);
  assert.equal(f.report(3, 1, "passed").reason, "report_out_of_order");
});

for (const [kind, phase] of [["cancelled", "closed"], ["model_mismatch", "closed"], ["permission_denied", "held"]] as const) {
  test(`${kind} stops without fallback`, (t) => {
    const f = fixture(t);
    f.report(1, 1, "started");
    assert.equal(f.report(2, 1, kind).action, "stop");
    assert.equal(f.cli(["status"]).slots.length, phase === "closed" ? 0 : 1);
  });
}

test("invalid options wait for a catalog refresh without counting a launch", (t) => {
  const f = fixture(t);
  assert.equal(f.report(1, 1, "invalid_request").action, "refresh_catalog");
  assert.equal(f.report(2, 1, "started").reason, "report_out_of_order");
  const refreshed = JSON.parse(readFileSync(f.catalog, "utf8"));
  writeFileSync(f.catalog, JSON.stringify({ ...refreshed, observedAt: Date.now() }));
  assert.equal(f.report(2, 1, "catalog_refreshed", { request: f.request }).route.source, "primary");
  assert.deepEqual(f.report(3, 2, "invalid_request"), { action: "stop", reason: "options_rejected" });
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts")?.total, 0);
  assert.equal(f.cli(["status"]).slots.length, 0);
});

test("an options rejection followed by a catalog that predates it stops", (t) => {
  const f = fixture(t);
  assert.equal(f.report(1, 1, "invalid_request").action, "refresh_catalog");
  assert.deepEqual(f.report(2, 1, "catalog_refreshed", { request: f.request }),
    { action: "stop", reason: "catalog_predates_rejection" });
  assert.equal(f.cli(["status"]).slots.length, 0);
});

test("every transition may refresh the catalog once and then stops", (t) => {
  const missing = (f: ReturnType<typeof fixture>) => f.catalog + ".missing";
  const scenarios: Array<[string, (f: ReturnType<typeof fixture>) => unknown]> = [
    ["dispatch_rejected", (f) => f.report(1, 1, "dispatch_rejected",
      { cause: "model_unavailable", request: f.request }, missing(f))],
    ["unavailable", (f) => {
      f.report(1, 1, "started");
      return f.report(2, 1, "unavailable", { cause: "quota_exhausted", stopped: true,
        until: Date.now() + 60_000, request: f.request }, missing(f));
    }],
    ["quality_failure", (f) => {
      f.report(1, 1, "started");
      return f.report(2, 1, "quality_failure", { request: f.request }, missing(f));
    }],
  ];
  for (const [name, begin] of scenarios) {
    const f = fixture(t);
    assert.equal((begin(f) as { action: string }).action, "refresh_catalog", name);
    const sequence = name === "dispatch_rejected" ? 2 : 3;
    const result = f.report(sequence, 1, "catalog_refreshed", { request: f.request }, missing(f));
    assert.deepEqual(result, { action: "stop", reason: "catalog_refresh_failed" }, name);
    assert.equal(f.cli(["status"]).slots.length, 0, name);
    assert.equal(f.report(sequence + 1, 1, "catalog_refreshed", { request: f.request }, missing(f)).reason,
      "report_out_of_order", name);
  }
});

test("reports use the stored catalog unless --catalog replaces it", (t) => {
  const f = fixture(t);
  const raw = JSON.parse(readFileSync(new URL("../fixtures/t3/capabilities-full.json", import.meta.url), "utf8"));
  const stored = (sequence: number, kind: string, fields: object = {}) =>
    f.cli(["report", f.id, "--policy", f.policy], { sequence, attempt: 1, kind, ...fields });
  assert.equal(f.cli(["catalog", "import", "--policy", f.policy, "--project", f.project], raw).action, "imported");
  const rejected = stored(1, "dispatch_rejected", { cause: "model_unavailable", request: f.request });
  assert.equal(rejected.action, "manual");
  assert.equal(rejected.route.source, "fallback");
  assert.equal(rejected.route.instance, "claude");
});

test("shared read-only checkout changes invalidate a passing outcome", (t) => {
  const f = fixture(t, "read");
  f.report(1, 1, "started");
  writeFileSync(join(f.project, "untracked"), "new content");
  assert.equal(f.report(2, 1, "passed").reason, "checkout_changed");
  assert.equal(f.cli(["status"]).slots.length, 0);
});

test("route and status stay available while a report fingerprints a checkout", async (t) => {
  const f = fixture(t, "read");
  f.report(1, 1, "started");
  const bin = join(f.directory, "bin");
  mkdirSync(bin);
  const marker = join(bin, "fingerprinting");
  const resume = join(bin, "resume");
  const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh
case "$*" in
  *"ls-files --stage"*)
    touch "$RELAY_TEST_MARKER"
    while [ ! -e "$RELAY_TEST_RESUME" ]; do sleep 0.02; done
    ;;
esac
exec "$RELAY_TEST_GIT" "$@"
`, { mode: 0o700 });
  const slow = spawn(process.execPath, [entry, "report", f.id, "--state-dir", f.directory], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RELAY_TEST_GIT: git,
      RELAY_TEST_MARKER: marker, RELAY_TEST_RESUME: resume },
  });
  const done = once(slow, "close");
  let output = "";
  slow.stdout.setEncoding("utf8").on("data", (chunk: string) => { output += chunk; });
  slow.stdin.end(JSON.stringify({ sequence: 2, attempt: 1, kind: "passed" }));
  try {
    for (let i = 0; i < 150 && !existsSync(marker) && slow.exitCode === null; i++) await delay(20);
    assert.ok(existsSync(marker), "report reached the fingerprint subprocess");
    assert.equal(f.cli(["route", "--policy", f.policy, "--catalog", f.catalog], f.request).action, "manual");
    assert.equal(f.cli(["status"]).slots.length, 1);
    assert.equal(f.cli(["release", f.id]).action, "released");
  } finally {
    writeFileSync(resume, "");
    await done;
  }
  assert.equal(JSON.parse(output).reason, "report_out_of_order");
  assert.equal(f.sql("SELECT count(*) AS total FROM reports WHERE sequence = 2")?.total, 0);
});

test("the database and CLI streams omit task text, credentials, and project paths outside slots", (t) => {
  const f = fixture(t);
  const options = { ...f.request, project: f.project };
  const markers = { prompt: "PROMPT_MARKER", summary: "SUMMARY_MARKER", code: "CODE_MARKER", credentials: "CREDENTIAL_MARKER" };
  const args = ["route", "--state-dir", f.directory, "--policy", f.policy, "--catalog", f.catalog];
  const rejected = spawnSync(process.execPath, [entry, ...args], { encoding: "utf8", input: JSON.stringify({ ...options, ...markers }) });
  const decision = f.cli(["route", "--policy", f.policy, "--catalog", f.catalog], options);
  assert.equal(decision.action, "manual");
  assert.ok(decision.reasons.includes("dry_run"));
  const refused = f.report(1, 1, "started", markers);
  assert.equal(refused.reason, "report_invalid");
  f.report(1, 1, "started");
  f.report(2, 1, "passed");
  const database = readFileSync(f.path).toString();
  for (const marker of Object.values(markers)) {
    assert.ok(!(database + rejected.stdout + rejected.stderr + JSON.stringify(decision) + JSON.stringify(refused)).includes(marker));
  }
  assert.ok(!(rejected.stdout + rejected.stderr + JSON.stringify(decision)).includes(f.project));
  const decisionLog = f.sql("SELECT group_concat(decision || project_id) AS data FROM decisions")?.data as string;
  assert.ok(!decisionLog.includes(f.project));
});
