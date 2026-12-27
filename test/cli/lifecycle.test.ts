import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { syntheticCapabilities } from "../fixtures/synthetic-capabilities.ts";

const entry = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));
const seed = fileURLToPath(new URL("../fixtures/active-decision.ts", import.meta.url));

function fixture(t: TestContext, access = "write", reportTime?: number) {
  const temp = mkdtempSync(join(tmpdir(), "relay-lifecycle-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const project = join(temp, "checkout-private-path");
  mkdirSync(project);
  execFileSync("git", ["-C", project, "init", "-q"]);
  const directory = join(temp, "state");
  const policy = join(temp, "policy.toml");
  writeFileSync(policy, readFileSync(new URL("../../config/policy.toml", import.meta.url)));
  const today = new Date().toISOString().slice(0, 10);
  // Test values: the project is allowed, and both instances are attested for subscription use.
  const hosts = (openai: string, anthropic: string) => writeFileSync(join(temp, "hosts.toml"),
    `allowed_projects = ["${project}"]\n`
    + [[openai, "openai"], [anthropic, "anthropic"]].map(([name, provider]) =>
      `[t3.instances.${name}]\nprovider = "${provider}"\nsign_in = "subscription"\nbilling = "included_only"\nverified_on = ${today}\n`).join(""));
  hosts("sample-openai", "sample-anthropic");
  const catalog = join(temp, "catalog.json");
  const snapshot = JSON.parse(readFileSync(new URL("../fixtures/catalog.json", import.meta.url), "utf8"));
  writeFileSync(catalog, JSON.stringify({ ...snapshot, observedAt: reportTime ?? Date.now() }));
  const request = { category: "implement_feature", size: "normal", risk: "normal",
    access, needs: [], project, depth: 0 };
  const id = randomUUID();
  const seeded = execFileSync(process.execPath, [seed, directory, policy, catalog, id, JSON.stringify(request)],
    { encoding: "utf8" });
  assert.equal(JSON.parse(seeded).action, "delegate");
  const path = join(directory, "relay.sqlite");
  const cli = (args: string[], input?: unknown) => {
    const clock = reportTime !== undefined && args[0] === "report"
      ? ["--import", `data:text/javascript,Date.now=()=>${reportTime}`] : [];
    const result = spawnSync(process.execPath, [...clock, entry, ...args, "--state-dir", directory],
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
  /** The same catalog without Opus, so only Sol High could take an escalation. */
  const catalogWithoutOpus = () => {
    const reduced = JSON.parse(readFileSync(catalog, "utf8"));
    for (const provider of reduced.providers) {
      provider.models = provider.models.filter(({ model }: { model: string }) => model !== "claude-opus-5-6");
    }
    const file = join(temp, "catalog-without-opus.json");
    writeFileSync(file, JSON.stringify(reduced));
    return file;
  };
  return { id, request, project, report, cli, sql, path, policy, catalog, catalogWithoutOpus, directory, hosts, temp };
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
  assert.equal(escalation.action, "delegate");
  assert.equal(escalation.route.source, "escalation");
  assert.equal(f.sql("SELECT kind FROM reports WHERE sequence = 5")?.kind, "quality_failure");
  assert.ok(!escalation.reasons.includes("dry_run"));
  assert.equal(escalation.dispatchPreview, undefined);
  assert.equal(escalation.dispatch.clientRequestId, `relay:${f.id}:2`);
  assert.equal(escalation.dispatch.isolation, "shared");
  assert.equal(escalation.dispatch.target.providerInstanceId, escalation.route.instance);
  assert.equal(escalation.dispatch.target.model, "claude-opus-5-6");
  assert.equal(escalation.dispatch.target.options.effort, "medium");
  assert.deepEqual(f.report(5, 1, "quality_failure", { request: f.request }), { ...escalation, duplicate: true });
  assert.equal(f.cli(["status"]).slots.length, 1);
  assert.equal(f.report(6, 1, "passed").reason, "report_out_of_order");
  assert.equal(f.report(6, 2, "started").action, "wait");
  assert.equal(f.report(7, 2, "passed").action, "close");
  assert.equal(f.cli(["status"]).slots.length, 0);
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'started'")?.total, 2);
});

for (const scenario of ["changed policy", "changed request", "unreadable policy"] as const) {
  test(`quality failure rejects ${scenario} without consuming its sequence or slot`, (t) => {
    const f = fixture(t);
    assert.equal(f.report(1, 1, "started").action, "wait");
    const policy = readFileSync(f.policy, "utf8");
    const request = scenario === "changed request" ? { ...f.request, risk: "high" } : f.request;
    const backup = `${f.policy}.backup`;
    if (scenario === "changed policy") writeFileSync(f.policy, policy.replace(/^version = ".*"/m, 'version = "changed"'));
    if (scenario === "unreadable policy") renameSync(f.policy, backup);
    const lifecycle = f.sql("SELECT data FROM lifecycles")?.data;
    const slots = f.cli(["status"]).slots;
    const reason = scenario === "changed policy" ? "report_policy_changed"
      : scenario === "changed request" ? "report_context_mismatch" : "report_context_invalid";
    assert.deepEqual(f.report(2, 1, "quality_failure", { request }), { action: "stop", reason });
    assert.equal(f.sql("SELECT data FROM lifecycles")?.data, lifecycle);
    assert.deepEqual(f.cli(["status"]).slots, slots);
    assert.equal(f.sql("SELECT count(*) AS total FROM reports WHERE sequence = 2")?.total, 0);
    if (scenario === "changed policy") writeFileSync(f.policy, policy);
    if (scenario === "unreadable policy") renameSync(backup, f.policy);
    const retry = f.report(2, 1, "quality_failure", { request: f.request });
    assert.equal(retry.action, "delegate");
    assert.equal(retry.route.source, "escalation");
    assert.equal(f.cli(["status"]).slots.length, 1);
  });
}

test("quality failure closes a changed shared read checkout without escalation", (t) => {
  const f = fixture(t, "read");
  assert.equal(f.report(1, 1, "started").action, "wait");
  writeFileSync(join(f.project, "untracked"), "new content");
  const result = f.report(2, 1, "quality_failure", { request: f.request });
  assert.deepEqual(result, { action: "stop", reason: "checkout_changed" });
  assert.equal(JSON.parse(f.sql("SELECT data FROM lifecycles")?.data as string).phase, "closed");
  assert.equal(f.cli(["status"]).slots.length, 0);
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts")?.total, 1);
  assert.equal(f.report(3, 1, "quality_failure", { request: f.request }).reason, "report_out_of_order");
});

test("confirmed failures disable providers, while refresh and rejections spend no attempt", (t) => {
  const f = fixture(t);
  const rejected = f.report(1, 1, "dispatch_rejected",
    { cause: "provider_unavailable", until: Date.now() + 60_000, request: f.request }, f.catalog + ".missing");
  assert.equal(rejected.action, "refresh_catalog");
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'started'")?.total, 0);
  const fallback = f.report(2, 1, "catalog_refreshed", { request: f.request });
  assert.equal(fallback.action, "delegate");
  assert.equal(fallback.route.source, "fallback");
  assert.equal(f.cli(["status"]).slots.length, 1);
  assert.equal(f.report(3, 2, "started").action, "wait");
  const failed = f.report(4, 2, "quality_failure", { request: f.request }, f.catalogWithoutOpus());
  assert.equal(failed.reason, "no_eligible_escalation");
  assert.equal(f.cli(["status"]).slots.length, 0);
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'rejected'")?.total, 1);
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'started'")?.total, 1);
  assert.ok(f.cli(["status"]).disabledUntil.openai > Date.now());
  const route = () => {
    const decision = f.cli(["route", "--policy", f.policy, "--catalog", f.catalog], f.request);
    assert.equal(f.cli(["release", decision.decisionId]).action, "released");
    return decision;
  };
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
  const manualExpiry = now + 365 * 24 * 60 * 60 * 1000;
  assert.equal(disable(manualExpiry).action, "disabled");
  assert.equal(f.cli(["status"]).disabledUntil.openai, manualExpiry);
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

test("a lost launch response that is later found resolves to a started attempt once", (t) => {
  const f = fixture(t);
  assert.equal(f.report(1, 1, "unknown").action, "stop");
  assert.equal(f.cli(["status"]).slots[0].phase, "held");
  // The child task was found, so the same attempt is started and keeps its slot.
  assert.deepEqual(f.report(2, 1, "started"), { action: "wait", reason: "started", attempt: 1 });
  assert.equal(f.cli(["status"]).slots[0].phase, "running");
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts")?.total, 1);
  assert.equal(f.report(3, 1, "started").reason, "report_out_of_order");
  const failed = f.report(3, 1, "quality_failure", { request: f.request });
  assert.equal(failed.route.source, "escalation");
  assert.equal(failed.attempt, 2);
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts")?.total, 1);
  assert.equal(f.cli(["status"]).slots.length, 1);
});

for (const held of [false, true]) {
  for (const [kind, next] of [
    ["quality_failure", "escalation"], ["unavailable", "fallback"], ["passed", undefined], ["model_mismatch", undefined],
  ] as const) {
    test(`one ${kind} report ${held ? "after an unknown launch" : "from an offer"} matches an explicit start`, (t) => {
      const implicit = fixture(t);
      const explicit = fixture(t);
      const sequence = held ? 2 : 1;
      const until = Date.now() + 60_000;
      if (held) {
        assert.equal(implicit.report(1, 1, "unknown").reason, "unknown");
        assert.equal(explicit.report(1, 1, "unknown").reason, "unknown");
      }
      const fields = (f: ReturnType<typeof fixture>) => {
        if (kind === "quality_failure") return { request: f.request };
        if (kind === "unavailable") return { request: f.request, cause: "quota_exhausted", stopped: true, until };
        return {};
      };
      assert.equal(explicit.report(sequence, 1, "started").reason, "started");
      const expected = explicit.report(sequence + 1, 1, kind, fields(explicit));
      const result = implicit.report(sequence, 1, kind, fields(implicit));
      assert.equal(result.reason, expected.reason);
      assert.equal(result.route?.source, next);
      if (expected.dispatch) {
        expected.dispatch.clientRequestId = `relay:${implicit.id}:2`;
      }
      assert.deepEqual(result, expected);

      const saved = (f: ReturnType<typeof fixture>) => {
        const { sequence, requestHash, ...lifecycle } = JSON.parse(f.sql("SELECT data FROM lifecycles")?.data as string);
        const { slots, disabledUntil } = f.cli(["status"]);
        return {
          lifecycle, disabledUntil,
          slots: slots.map(({ phase, writer }: { phase: string; writer: boolean }) => ({ phase, writer })),
          attempt: f.sql("SELECT kind, route FROM attempts"),
          total: f.sql("SELECT count(*) AS total FROM attempts")?.total,
        };
      };
      assert.deepEqual(saved(implicit), saved(explicit));
      assert.equal(implicit.sql("SELECT sequence FROM attempts")?.sequence, sequence);
      assert.deepEqual(implicit.report(sequence, 1, kind, fields(implicit)), { ...result, duplicate: true });
      assert.equal(implicit.report(sequence, 1, "started").reason, "report_out_of_order");
      assert.equal(implicit.report(sequence + 1, 1, "started").reason, "report_out_of_order");
      assert.deepEqual(saved(implicit), saved(explicit));
    });
  }
}

test("an unknown outcome of a running task can't later become a start", (t) => {
  const f = fixture(t);
  f.report(1, 1, "started");
  assert.equal(f.report(2, 1, "unknown").action, "stop");
  assert.equal(f.report(3, 1, "started").reason, "report_out_of_order");
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts")?.total, 1);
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

for (const [kind, fields, changePolicy] of [
  ["cancelled", {}, false],
  ["cancelled", {}, true],
  ["t3_result", { result: { status: "cancelled" } }, true],
] as const) {
  test(`${kind} closes a pending refresh ${changePolicy ? "after a policy change" : "with the original policy"}`, (t) => {
    const f = fixture(t);
    assert.equal(f.report(1, 1, "invalid_request").action, "refresh_catalog");
    if (changePolicy) {
      writeFileSync(f.policy, readFileSync(f.policy, "utf8").replace(/^version = ".*"/m, 'version = "changed"'));
    }
    for (const other of ["started", "passed", "unknown", "permission_denied"]) {
      assert.equal(f.report(2, 1, other).reason, "report_out_of_order");
    }
    assert.equal(f.report(2, 1, kind, fields).reason, "cancelled");
    assert.equal(JSON.parse(f.sql("SELECT data FROM lifecycles")?.data as string).phase, "closed");
    assert.deepEqual(f.cli(["status"]).slots, []);
  });
}

test("an options rejection followed by a catalog that predates it stops", (t) => {
  const f = fixture(t);
  assert.equal(f.report(1, 1, "invalid_request").action, "refresh_catalog");
  assert.deepEqual(f.report(2, 1, "catalog_refreshed", { request: f.request }),
    { action: "stop", reason: "catalog_predates_rejection" });
  assert.equal(f.cli(["status"]).slots.length, 0);
});

test("a search for another model is no refresh after an options rejection", (t) => {
  const f = fixture(t);
  const raw = syntheticCapabilities("capabilities-full.json");
  const stored = (sequence: number, kind: string, fields: object = {}) =>
    f.cli(["report", f.id, "--policy", f.policy], { sequence, attempt: 1, kind, ...fields });
  assert.equal(f.cli(["catalog", "import", "--policy", f.policy, "--project", f.project], raw).action, "imported");
  assert.equal(stored(1, "invalid_request").action, "refresh_catalog");
  const other = JSON.parse(JSON.stringify(raw));
  for (const entry of other.providers) entry.models = entry.models.filter(({ id }: { id: string }) => id === "gpt-6.1-terra");
  const searched = f.cli(["catalog", "import", "--policy", f.policy, "--project", f.project, "--search", "gpt-6.1-terra"], other);
  assert.equal(searched.action, "imported");
  assert.deepEqual(stored(2, "catalog_refreshed", { request: f.request }),
    { action: "stop", reason: "catalog_predates_rejection" });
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
  const raw = syntheticCapabilities("capabilities-full.json");
  const stored = (sequence: number, kind: string, fields: object = {}) =>
    f.cli(["report", f.id, "--policy", f.policy], { sequence, attempt: 1, kind, ...fields });
  assert.equal(f.cli(["catalog", "import", "--policy", f.policy, "--project", f.project], raw).action, "imported");
  f.hosts("codex", "claude");
  const rejected = stored(1, "dispatch_rejected", { cause: "model_unavailable", request: f.request });
  assert.equal(rejected.action, "delegate");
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
    // A second shared reader coexists with the one that is being fingerprinted.
    assert.equal(f.cli(["route", "--policy", f.policy, "--catalog", f.catalog], f.request).action, "delegate");
    assert.equal(f.cli(["status"]).slots.length, 2);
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
  const markers = { prompt: "PROMPT_MARKER", summary: "SUMMARY_MARKER", code: "CODE_MARKER" };
  const credential = "CREDENTIAL_MARKER";
  const args = ["route", "--state-dir", f.directory, "--policy", f.policy, "--catalog", f.catalog];
  const streams: string[] = [];
  const run = (extra: string[], input: object, catalog = f.catalog) => {
    const result = spawnSync(process.execPath, [entry, ...extra, "--state-dir", f.directory, "--policy", f.policy,
      "--catalog", catalog], { encoding: "utf8", input: JSON.stringify(input) });
    assert.ifError(result.error);
    streams.push(result.stdout, result.stderr);
    return result;
  };
  const rejected = spawnSync(process.execPath, [entry, ...args], { encoding: "utf8", input: JSON.stringify({ ...options, ...markers }) });
  streams.push(rejected.stdout, rejected.stderr);

  // A catalog with a credential in an extra `account` field is rejected without echoing it.
  const snapshot = JSON.parse(readFileSync(f.catalog, "utf8"));
  snapshot.providers[0].account = credential;
  const badCatalog = join(f.temp, "catalog-account.json");
  writeFileSync(badCatalog, JSON.stringify(snapshot));
  const catalogRun = run(["route"], options, badCatalog);
  assert.notEqual(catalogRun.status, 0);

  // A `hosts.toml` with an extra key that holds a credential is rejected without echoing it.
  const hostsPath = join(f.temp, "hosts.toml");
  const goodHosts = readFileSync(hostsPath, "utf8");
  writeFileSync(hostsPath, `api_key = "${credential}"\n${goodHosts}`);
  const hostsRun = run(["route"], options);
  assert.notEqual(hostsRun.status, 0);
  writeFileSync(hostsPath, goodHosts.replace("[t3.instances", `token = "${credential}"\n[t3.instances`));
  assert.notEqual(run(["route"], options).status, 0);
  writeFileSync(hostsPath, goodHosts);

  const decision = f.cli(["route", "--policy", f.policy, "--catalog", f.catalog], options);
  // The seeded shared writer holds the checkout, so a second writer is refused.
  assert.deepEqual([decision.action, decision.reasons], ["stop", ["checkout_in_use"]]);
  const refusedRun = run(["report", f.id], { sequence: 1, attempt: 1, kind: "started", ...markers, account: credential });
  const refused = JSON.parse(refusedRun.stdout);
  assert.equal(refused.reason, "report_invalid");
  f.report(1, 1, "started");
  f.report(2, 1, "passed");
  const database = readFileSync(f.path).toString();
  const everything = database + streams.join("") + JSON.stringify(decision) + JSON.stringify(refused);
  for (const marker of [...Object.values(markers), credential]) assert.ok(!everything.includes(marker), marker);
  assert.ok(!(rejected.stdout + rejected.stderr + JSON.stringify(decision)).includes(f.project));
  const decisionLog = f.sql("SELECT group_concat(decision || project_id) AS data FROM decisions")?.data as string;
  assert.ok(!decisionLog.includes(f.project));
});

const t3 = (name: string) => (JSON.parse(readFileSync(new URL("../fixtures/t3/results.json", import.meta.url), "utf8")) as
  Array<{ name: string; result: object }>).find((entry) => entry.name === name)!.result;

test("T3 results are normalized, and completion needs the parent's check", (t) => {
  const f = fixture(t);
  f.report(1, 1, "started");
  const completed = { result: t3("completed") };
  const pending = f.report(2, 1, "t3_result", completed);
  assert.deepEqual(pending, { action: "wait", reason: "check_required", attempt: 1, observedModel: "confirmed" });
  assert.equal(f.cli(["status"]).slots.length, 1);
  assert.equal(f.report(3, 1, "t3_result", { result: t3("running") }).action, "wait");
  assert.equal(f.report(4, 1, "t3_result", { result: t3("waiting") }).reason, "approval_required");
  assert.deepEqual(f.report(5, 1, "t3_result", { ...completed, check: "passed" }),
    { action: "close", reason: "passed", observedModel: "confirmed" });
  assert.equal(f.cli(["status"]).slots.length, 0);
});

test("the observed model is confirmed, mismatched, or unobserved without guessing", (t) => {
  const cases: Array<[string, string, string]> = [
    ["completed", "wait", "confirmed"],
    ["completed_executed_model_null", "wait", "unobserved"],
    ["completed_executed_model_omitted", "wait", "unobserved"],
    ["completed_executed_model_blank", "wait", "unobserved"],
    ["completed_executed_model_differs", "stop", "mismatched"],
  ];
  for (const [name, action, observed] of cases) {
    const f = fixture(t);
    f.report(1, 1, "started");
    const result = f.report(2, 1, "t3_result", { result: t3(name) });
    assert.equal(result.action, action, name);
    assert.equal(result.observedModel, observed, name);
    if (observed === "mismatched") {
      assert.equal(result.reason, "model_mismatch");
      assert.equal(f.report(3, 1, "t3_result", { result: t3("completed"), check: "passed" }).reason, "report_out_of_order");
    }
  }
});

test("a completion on another model without a check from an offer stops as a mismatch", (t) => {
  const f = fixture(t);
  const result = f.report(1, 1, "t3_result", { result: t3("completed_executed_model_differs") });
  assert.deepEqual([result.action, result.reason, result.observedModel], ["stop", "model_mismatch", "mismatched"]);
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'started'")?.total, 1);
  assert.equal(f.cli(["status"]).slots.length, 0);
});

test("a failed task without a confirmed cause is held, and one with a cause falls back", (t) => {
  const unknown = fixture(t);
  unknown.report(1, 1, "started");
  assert.deepEqual(unknown.report(2, 1, "t3_result", { result: t3("failed") }),
    { action: "stop", reason: "unknown", observedModel: "confirmed" });
  assert.equal(unknown.cli(["status"]).slots.length, 1);
  assert.equal(unknown.cli(["status"]).disabledUntil.openai, undefined);

  const confirmed = fixture(t);
  confirmed.report(1, 1, "started");
  const fallback = confirmed.report(2, 1, "t3_result", { result: t3("failed"), cause: "quota_exhausted", stopped: true,
    until: Date.now() + 60_000, request: confirmed.request });
  assert.equal(fallback.route.source, "fallback");
  assert.ok(confirmed.cli(["status"]).disabledUntil.openai > Date.now());
});

test("an interrupted task is held until the parent confirms the stop, then it closes without a fallback", (t) => {
  const f = fixture(t);
  f.report(1, 1, "started");
  assert.deepEqual(f.report(2, 1, "t3_result", { result: t3("interrupted") }),
    { action: "stop", reason: "unknown", observedModel: "confirmed" });
  assert.equal(f.cli(["status"]).slots[0].phase, "held");
  const refined = f.report(3, 1, "t3_result", { result: t3("interrupted"), stopped: true });
  assert.deepEqual(refined, { action: "stop", reason: "cancelled", observedModel: "confirmed" });
  assert.deepEqual(f.cli(["status"]).slots, []);
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts")?.total, 1);
});

test("a confirmed stop closes an interrupted task at once and frees the slot", (t) => {
  const f = fixture(t);
  f.report(1, 1, "started");
  const closed = f.report(2, 1, "t3_result", { result: t3("interrupted"), stopped: true });
  assert.equal(closed.action, "stop");
  assert.equal(closed.reason, "cancelled");
  assert.equal(closed.dispatch, undefined);
  assert.deepEqual(f.cli(["status"]).slots, []);
});

test("an interrupted task with a confirmed cause disables the provider and falls back", (t) => {
  const f = fixture(t);
  f.report(1, 1, "started");
  const fallback = f.report(2, 1, "t3_result", { result: t3("interrupted"), cause: "quota_exhausted", stopped: true,
    until: Date.now() + 60_000, request: f.request });
  assert.equal(fallback.route.source, "fallback");
  assert.ok(f.cli(["status"]).disabledUntil.openai > Date.now());
});

test("an interrupted task with a cause but no expiry or request stays held", (t) => {
  for (const partial of [{ request: undefined }, { until: undefined }] as const) {
    const f = fixture(t);
    f.report(1, 1, "started");
    const fields = { result: t3("interrupted"), cause: "quota_exhausted", stopped: true,
      until: Date.now() + 60_000, request: f.request, ...partial };
    const result = f.report(2, 1, "t3_result", JSON.parse(JSON.stringify(fields)));
    assert.deepEqual([result.action, result.reason], ["stop", "unknown"]);
    assert.equal(f.cli(["status"]).slots[0].phase, "held");
  }
});

test("an unknown T3 status holds the slot and stops", (t) => {
  const f = fixture(t);
  f.report(1, 1, "started");
  assert.deepEqual(f.report(2, 1, "t3_result", { result: { status: "teleporting" } }),
    { action: "stop", reason: "unknown_status", observedModel: "unobserved" });
  assert.equal(f.cli(["status"]).slots[0].phase, "held");
});

for (const [kind, fields] of [
  ["dispatch_rejected", { cause: "provider_unavailable" }],
  ["unavailable", { cause: "quota_exhausted", stopped: true }],
  ["t3_failure", { failure: { code: "provider_unavailable" } }],
  ["t3_result", { result: t3("failed"), cause: "quota_exhausted", stopped: true }],
  ["t3_result", { result: t3("interrupted"), cause: "quota_exhausted", stopped: true }],
] as const) {
  const status = "result" in fields ? ` (${(fields.result as { status: string }).status})` : "";
  test(`${kind}${status} rejects expiry beyond 35 days without consuming the report`, (t) => {
    const now = Date.now();
    const f = fixture(t, "write", now);
    const limit = now + 35 * 24 * 60 * 60 * 1000;
    const running = kind === "unavailable" || kind === "t3_result";
    if (running) assert.equal(f.report(1, 1, "started").action, "wait");
    const sequence = running ? 2 : 1;
    const before = f.cli(["status"]);
    const lifecycle = f.sql("SELECT data FROM lifecycles");
    const attempts = f.sql("SELECT count(*) AS total FROM attempts");
    const report = (until: number) => f.report(sequence, 1, kind, { ...fields, until, request: f.request });

    assert.equal(report(limit + 1).reason, "invalid_disable_expiry");
    const after = f.cli(["status"]);
    assert.deepEqual(after.disabledUntil, {});
    assert.deepEqual(after.slots, before.slots);
    assert.deepEqual(f.sql("SELECT data FROM lifecycles"), lifecycle);
    assert.deepEqual(f.sql("SELECT count(*) AS total FROM attempts"), attempts);
    assert.equal(f.sql(`SELECT count(*) AS total FROM reports WHERE sequence = ${sequence}`)?.total, 0);
    assert.equal(report(limit).route.source, "fallback");
    assert.equal(f.cli(["status"]).disabledUntil.openai, limit);
  });
}

test("T3 failures translate to rejections, permission stops, and holds", (t) => {
  const f = fixture(t);
  assert.equal(f.report(1, 1, "t3_failure", { failure: { code: "provider_unavailable" }, request: f.request }).reason,
    "expiry_required");
  assert.equal(f.report(1, 1, "t3_failure", { failure: { code: "model_unavailable" } }).reason, "request_required");
  const fallback = f.report(1, 1, "t3_failure", { failure: { code: "model_unavailable" }, request: f.request });
  assert.equal(fallback.route.source, "fallback");
  assert.equal(f.sql("SELECT route FROM attempts WHERE kind = 'rejected'")?.route
    && JSON.parse(f.sql("SELECT route FROM attempts WHERE kind = 'rejected'")!.route as string).cause, "model_unavailable");

  const denied = fixture(t);
  assert.equal(denied.report(1, 1, "t3_failure", { failure: { code: "capability_denied" } }).reason, "permission_denied");
  const held = fixture(t);
  assert.equal(held.report(1, 1, "t3_failure", { failure: { code: "orchestration_error" } }).reason, "unknown");
  assert.equal(held.cli(["status"]).slots.length, 1);
});

test("when Sol is rejected as unavailable and the fallback fails its check, Relay doesn't propose Sol High", (t) => {
  const failFallback = (withOpus: boolean) => {
    const f = fixture(t);
    const fallback = f.report(1, 1, "t3_failure", { failure: { code: "model_unavailable" }, request: f.request });
    assert.equal(fallback.route.model, "claude-sonnet-5-6");
    assert.equal(f.report(2, 2, "started").action, "wait");
    const result = f.report(3, 2, "t3_result", { result: { ...t3("completed"), executedModel: "claude-sonnet-5-6" },
      check: "failed", request: f.request }, withOpus ? f.catalog : f.catalogWithoutOpus());
    return { result, slots: f.cli(["status"]).slots.length };
  };
  const stopped = failFallback(false);
  assert.equal(stopped.result.action, "stop");
  assert.equal(stopped.result.reason, "no_eligible_escalation");
  assert.equal(stopped.slots, 0);
  const escalated = failFallback(true);
  assert.equal(escalated.result.action, "delegate");
  assert.equal(escalated.result.route.model, "claude-opus-5-6");
  assert.equal(escalated.slots, 1);
});

test("task text, replies, and error messages from T3 never reach the database or the output", (t) => {
  const f = fixture(t);
  const outputs: unknown[] = [];
  const marked = (name: string) => ({ ...(t3(name) as object), summary: "SYNTHETIC_SUMMARY_MARKER",
    latestTerminalSummary: "SYNTHETIC_SUMMARY_MARKER", task: "TASK_TEXT_MARKER", title: "TITLE_MARKER" });
  outputs.push(f.report(1, 1, "started"));
  outputs.push(f.report(2, 1, "t3_result", { result: marked("running") }));
  outputs.push(f.report(3, 1, "t3_result", { result: marked("completed") }));
  outputs.push(f.report(4, 1, "t3_result", { result: marked("failed"), cause: "provider_unavailable", stopped: true,
    until: Date.now() + 60_000, request: f.request }));
  outputs.push(f.report(5, 2, "t3_failure", { failure: { code: "orchestration_error", message: "SYNTHETIC_FAILURE_MESSAGE_MARKER" } }));
  outputs.push(f.cli(["status"]));
  const text = JSON.stringify(outputs) + readFileSync(f.path).toString("latin1");
  assert.doesNotMatch(text, /MARKER/);
  assert.ok(outputs.length > 5);
});
