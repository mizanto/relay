import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { resolveCheckout } from "../../src/cli/checkout.ts";
import { gateDelegation } from "../../src/cli/delegation.ts";
import { fingerprintCheckout } from "../../src/cli/git-fingerprint.ts";
import { decideRoute } from "../../src/cli/route.ts";
import { requestSchema } from "../../src/core/types.ts";

const entry = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));
const capabilities = JSON.parse(readFileSync(new URL("../fixtures/t3/capabilities-full.json", import.meta.url), "utf8"));
const goCapabilities = JSON.parse(readFileSync(new URL("../fixtures/t3/capabilities-opencode.json", import.meta.url), "utf8"));
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
  { encoding: "utf8" });
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

type Hosts = { allowed?: string[]; openai?: string; anthropic?: string; verified?: string; signIn?: string; billing?: string; invalidated?: boolean };

function hostsToml(hosts: Hosts): string {
  const instance = (name: string, provider: string) => `[t3.instances.${name}]\nprovider = "${provider}"\n`
    + `sign_in = "${hosts.signIn ?? "subscription"}"\nbilling = "${hosts.billing ?? "included_only"}"\n`
    + `${hosts.verified === "none" ? "" : `verified_on = ${hosts.verified ?? day(0)}\n`}${hosts.invalidated ? "invalidated = true\n" : ""}`;
  return `allowed_projects = ${JSON.stringify(hosts.allowed ?? [])}\n${instance(hosts.openai ?? "codex", "openai")}${instance(hosts.anthropic ?? "claude", "anthropic")}`;
}

function repository(path: string): string {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q");
  writeFileSync(join(path, "file.txt"), "content\n");
  git(path, "add", ".");
  git(path, "commit", "-q", "-m", "initial");
  return realpathSync.native(path);
}

function fixture(t: TestContext, hosts: Hosts | "default" = "default") {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "relay-delegation-")));
  t.after(() => {
    chmodSync(join(dir, "state"), 0o700);
    rmSync(dir, { recursive: true, force: true });
  });
  const repo = repository(join(dir, "repo"));
  const policy = join(dir, "policy.toml");
  writeFileSync(policy, readFileSync(new URL("../../config/policy.toml", import.meta.url)));
  const state = join(dir, "state");
  const setHosts = (value: Hosts | "none") => {
    if (value === "none") rmSync(join(dir, "hosts.toml"), { force: true });
    else writeFileSync(join(dir, "hosts.toml"), hostsToml(value));
  };
  setHosts(hosts === "default" ? { allowed: [repo] } : hosts);
  const cli = (args: string[], input?: unknown) => {
    const result = spawnSync(process.execPath, [entry, ...args, "--state-dir", state],
      { encoding: "utf8", input: input === undefined ? undefined : JSON.stringify(input) });
    assert.ifError(result.error);
    return JSON.parse(result.stdout);
  };
  const importCatalog = (project = repo, snapshot = capabilities) =>
    cli(["catalog", "import", "--policy", policy, "--project", project], snapshot);
  importCatalog();
  const write = { category: "implement_feature", size: "normal", risk: "normal", access: "write", needs: [], project: repo, depth: 0 };
  const read = { ...write, category: "routine_review", access: "read" };
  const route = (request: object = write) => cli(["route", "--policy", policy], request);
  const report = (id: string, sequence: number, attempt: number, kind: string, fields: object = {}) =>
    cli(["report", id, "--policy", policy], { sequence, attempt, kind, ...fields });
  const sql = (query: string) => {
    const db = new DatabaseSync(join(state, "relay.sqlite"), { readOnly: true });
    try { return db.prepare(query).get() as Record<string, number | string>; } finally { db.close(); }
  };
  const slots = () => (cli(["status"]).slots as unknown[]).length;
  return { dir, repo, policy, state, cli, route, report, sql, slots, setHosts, importCatalog, write, read };
}

type Fixture = ReturnType<typeof fixture>;

function goFixture(t: TestContext, explicit: boolean) {
  const f = fixture(t);
  const policy = readFileSync(f.policy, "utf8").replace(
    /(\[tasks\.implement_feature\][^[]*?fallback = \[)/,
    '$1{ role = "ember", effort = "high" }, ',
  );
  writeFileSync(f.policy, policy + `
[providers.opencode-go]

[roles.ember]
provider = "opencode-go"
model = "opencode-go/muse-ember-1.1"
max_effort = "high"

[tasks.go_first]
row = 100
label = "Try Go first"
primary = { role = "ember", effort = "high" }
fallback = [{ role = "sol", effort = "medium" }]
escalation = []
human_review = false
`);
  const hosts = (instance?: string, settings: { projects?: string[]; verified?: string; extra?: string } = {}) => {
    f.setHosts({ allowed: [f.repo] });
    if (instance) appendFileSync(join(f.dir, "hosts.toml"), `[t3.instances.${instance}]
provider = "opencode-go"
verified_on = ${settings.verified ?? day(0)}
${settings.projects ? `projects = ${JSON.stringify(settings.projects)}` : ""}
${settings.extra ?? 'sign_in = "subscription"\nbilling = "included_only"'}
`);
  };
  hosts("opencode", { projects: [f.repo] });
  f.importCatalog(f.repo, { providers: [...capabilities.providers, { ...goCapabilities.providers[0], omittedModels: 1 }] });

  const catalogArgs: string[] = [];
  if (explicit) {
    const path = join(f.dir, "catalog.json");
    writeFileSync(path, f.sql("SELECT catalog FROM catalogs").catalog as string);
    catalogArgs.push("--catalog", path);
  }
  const route = (request: object = f.write) => f.cli(["route", "--policy", f.policy, ...catalogArgs], request);
  const followUp = (id: string) => f.cli(["report", id, "--policy", f.policy, ...catalogArgs], {
    sequence: 1, attempt: 1, kind: "dispatch_rejected", cause: "model_unavailable", request: f.write,
  });
  return { ...f, hosts, route, followUp, first: { ...f.write, category: "go_first" } };
}

for (const [condition, revoke, explicit] of [
  ["the instance is unbound", (f) => f.hosts(), false],
  ["another instance is bound", (f) => f.hosts("other", { projects: [f.repo] }), true],
  ["projects is missing", (f) => f.hosts("opencode"), true],
  ["only another project is listed", (f) => f.hosts("opencode", { projects: [join(f.dir, "other")] }), false],
  ["the attestation expires", (f) => f.hosts("opencode", { projects: [f.repo], verified: day(-40) }), false],
  ["the attestation is invalidated", (f) => f.hosts("opencode", { projects: [f.repo],
    extra: 'sign_in = "subscription"\nbilling = "included_only"\ninvalidated = true' }), true],
  ["sign-in uses an API key", (f) => f.hosts("opencode", { projects: [f.repo],
    extra: 'sign_in = "api_key"\nbilling = "included_only"' }), false],
  ["billing is unconfirmed", (f) => f.hosts("opencode", { projects: [f.repo],
    extra: 'sign_in = "subscription"\nbilling = "unconfirmed"' }), true],
] satisfies [string, (f: ReturnType<typeof goFixture>) => void, boolean][]) {
  test(`Go opt-in is rechecked on first offers, follow-ups, and replays when ${condition}`, (t) => {
    const f = goFixture(t, explicit);
    const expectDispatch = (result: ReturnType<typeof f.route>, instance: string) => {
      assert.equal(result.action, "delegate");
      assert.equal(result.dispatch.target.providerInstanceId, instance);
      assert.equal(result.refresh, undefined);
    };
    const release = (id: string) => assert.equal(f.cli(["release", id]).action, "released");
    const first = f.route(f.first);
    expectDispatch(first, "opencode");
    release(first.decisionId);

    const offered = f.route();
    expectDispatch(f.followUp(offered.decisionId), "opencode");
    revoke(f);
    const replay = f.followUp(offered.decisionId);
    assert.deepEqual([replay.action, replay.duplicate], ["manual", true]);
    assert.equal(replay.dispatch, undefined);
    assert.equal(replay.dispatchPreview, undefined);
    assert.equal(f.slots(), 1);
    release(offered.decisionId);

    const incumbent = f.route(f.first);
    expectDispatch(incumbent, "codex");
    release(incumbent.decisionId);
    expectDispatch(f.followUp(f.route().decisionId), "claude");
  });
}

test("a delegation needs a stored lifecycle, and it carries real dispatch arguments", (t) => {
  const f = fixture(t);
  const decision = f.route();
  assert.equal(decision.action, "delegate");
  assert.equal(decision.route.source, "primary");
  assert.ok(!decision.reasons.includes("dry_run"));
  assert.equal(decision.dispatchPreview, undefined);
  assert.equal(decision.dispatch.clientRequestId, `relay:${decision.decisionId}:1`);
  assert.equal(decision.dispatch.target.providerInstanceId, "codex");
  assert.equal(decision.dispatch.isolation, "shared");
  assert.equal(f.sql("SELECT count(*) AS total FROM lifecycles").total, 1);
  assert.equal(f.sql("SELECT count(*) AS total FROM slots").total, 1);
});

test("route, started, passed closes the decision and frees the slot", (t) => {
  const f = fixture(t);
  const { decisionId: id } = f.route();
  assert.deepEqual(f.report(id, 1, 1, "started"), { action: "wait", reason: "started", attempt: 1 });
  assert.equal(f.slots(), 1);
  assert.deepEqual(f.report(id, 2, 1, "passed"), { action: "close", reason: "passed" });
  assert.equal(f.slots(), 0);
  assert.equal(f.route().action, "delegate");
});

test("a reader that changes the checkout cannot pass with a single report", (t) => {
  const f = fixture(t);
  writeFileSync(join(f.repo, "untracked.txt"), "dirty\n");
  const decision = f.route(f.read);
  assert.equal(decision.action, "delegate");
  assert.equal(decision.dispatch.isolation, "shared");
  writeFileSync(join(f.repo, "file.txt"), "changed\n");
  assert.deepEqual(f.report(decision.decisionId, 1, 1, "passed"),
    { action: "stop", reason: "checkout_changed" });
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'started'").total, 1);
  assert.equal(f.slots(), 0);
});

test("a reader held as unknown from an offer cannot pass after the checkout changes", (t) => {
  const f = fixture(t);
  // A dirty checkout makes the reader share it, so the offer records a fingerprint. A clean one gets a worktree.
  writeFileSync(join(f.repo, "untracked.txt"), "dirty\n");
  const decision = f.route(f.read);
  assert.equal(decision.action, "delegate");
  assert.equal(decision.dispatch.isolation, "shared");
  assert.equal(f.report(decision.decisionId, 1, 1, "unknown").action, "stop");
  // The offer is held, and no attempt has started yet.
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'started'").total, 0);
  assert.equal(f.slots(), 1);
  writeFileSync(join(f.repo, "file.txt"), "changed\n");
  assert.deepEqual(f.report(decision.decisionId, 2, 1, "passed"), { action: "stop", reason: "checkout_changed" });
  assert.equal(f.sql("SELECT count(*) AS total FROM attempts WHERE kind = 'started'").total, 1);
  assert.equal(f.slots(), 0);
});

test("a fallback after a confirmed outage delegates to the other provider and keeps the slot", (t) => {
  const f = fixture(t);
  const { decisionId: id } = f.route();
  f.report(id, 1, 1, "started");
  const fallback = f.report(id, 2, 1, "unavailable", { cause: "provider_unavailable", stopped: true,
    until: Date.now() + 3_600_000, request: f.write });
  assert.equal(fallback.action, "delegate");
  assert.equal(fallback.route.source, "fallback");
  assert.equal(fallback.dispatchPreview, undefined);
  assert.deepEqual([fallback.dispatch.target.providerInstanceId, fallback.dispatch.clientRequestId], ["claude", `relay:${id}:2`]);
  assert.equal(f.slots(), 1);
  assert.equal(f.report(id, 3, 2, "started").action, "wait");
  assert.equal(f.report(id, 4, 2, "passed").action, "close");
  assert.equal(f.slots(), 0);
});

test("an escalation after a failed check delegates once more, and a failed second check closes", (t) => {
  const f = fixture(t);
  const { decisionId: id } = f.route();
  f.report(id, 1, 1, "started");
  const escalation = f.report(id, 2, 1, "quality_failure", { request: f.write });
  assert.equal(escalation.action, "delegate");
  assert.equal(escalation.route.source, "escalation");
  assert.equal(escalation.dispatch.target.options.reasoningEffort ?? escalation.dispatch.target.options.effort, "high");
  assert.equal(f.report(id, 3, 2, "started").action, "wait");
  const closed = f.report(id, 4, 2, "quality_failure", { request: f.write });
  assert.equal(closed.action, "stop");
  assert.equal(f.slots(), 0);
});

test("cancellation closes the decision without a fallback", (t) => {
  const f = fixture(t);
  const { decisionId: id } = f.route();
  f.report(id, 1, 1, "started");
  assert.deepEqual(f.report(id, 2, 1, "cancelled"), { action: "stop", reason: "cancelled" });
  assert.equal(f.slots(), 0);
});

// Every prerequisite is removed separately, and a delegation must not appear.
function refused(name: string, prepare: (f: Fixture) => void, expected: { action: string; reasons: string[] }, slots = 0) {
  test(`without ${name}, there is no delegation and no slot is taken`, (t) => {
    const f = fixture(t);
    assert.equal(f.route().action, "delegate", "the baseline delegates");
    assert.equal(f.cli(["release", f.sql("SELECT decision_id AS id FROM slots").id as string]).action, "released");
    prepare(f);
    const decision = f.route();
    assert.deepEqual({ action: decision.action, reasons: decision.reasons }, expected);
    assert.equal(f.slots(), slots);
    if (decision.action === "manual") assert.equal(decision.dispatchPreview, true);
  });
}

refused("an allowlist entry", (f) => f.setHosts({ allowed: [] }), { action: "manual", reasons: ["primary", "project_not_allowed"] });
refused("a hosts file", (f) => f.setHosts("none"), { action: "manual", reasons: ["primary", "project_not_allowed"] });
refused("the repository root in the allowlist, only a subfolder", (f) => {
  mkdirSync(join(f.repo, "sub"));
  f.setHosts({ allowed: [join(f.repo, "sub")] });
}, { action: "manual", reasons: ["primary", "project_not_allowed"] });
refused("the repository root in the allowlist, only its parent", (f) => f.setHosts({ allowed: [join(f.repo, "..")] }),
  { action: "manual", reasons: ["primary", "project_not_allowed"] });
refused("a confirmed sign-in type", (f) => f.setHosts({ allowed: [f.repo], signIn: "api_key" }), { action: "manual", reasons: ["primary", "billing_unconfirmed"] });
refused("confirmed billing", (f) => f.setHosts({ allowed: [f.repo], billing: "unconfirmed" }), { action: "manual", reasons: ["primary", "billing_unconfirmed"] });
refused("a verification date", (f) => f.setHosts({ allowed: [f.repo], verified: "none" }), { action: "manual", reasons: ["primary", "billing_unconfirmed"] });
refused("an unexpired attestation", (f) => f.setHosts({ allowed: [f.repo], verified: day(-40) }), { action: "manual", reasons: ["primary", "billing_unconfirmed"] });
refused("a past verification date", (f) => f.setHosts({ allowed: [f.repo], verified: day(3) }), { action: "manual", reasons: ["primary", "billing_unconfirmed"] });
refused("an uninvalidated attestation", (f) => f.setHosts({ allowed: [f.repo], invalidated: true }), { action: "manual", reasons: ["primary", "billing_unconfirmed"] });
refused("an attestation for the selected instance", (f) => f.setHosts({ allowed: [f.repo], openai: "other-instance" }),
  { action: "manual", reasons: ["primary", "billing_unconfirmed"] });
refused("a stored catalog", (f) => rmSync(join(f.state, "relay.sqlite")), { action: "refresh_catalog", reasons: ["catalog_missing"] });
refused("a fresh catalog", (f) => {
  const db = new DatabaseSync(join(f.state, "relay.sqlite"));
  const row = db.prepare("SELECT catalog FROM catalogs").get() as { catalog: string };
  const stale = { ...JSON.parse(row.catalog), observedAt: Date.now() - 8 * 86_400_000 };
  db.prepare("UPDATE catalogs SET catalog = ?").run(JSON.stringify(stale));
  db.close();
}, { action: "refresh_catalog", reasons: ["catalog_stale"] });
refused("a free slot", (f) => {
  assert.equal(f.route().action, "delegate");
}, { action: "stop", reasons: ["checkout_in_use"] }, 1);

test("without a writable state, there is no delegation", (t) => {
  const f = fixture(t);
  chmodSync(f.state, 0o500);
  const decision = f.route();
  assert.equal(decision.action, "stop");
  assert.equal(decision.reasons[0], "state_unwritable");
  assert.equal(decision.dispatch, undefined);
});

test("without dispatch arguments, a route is manual", () => {
  const root = realpathSync.native(tmpdir());
  const route = { role: "x", effort: "medium" as const, source: "primary" as const, provider: "nobody", instance: "i", model: "m" };
  const hosts = { attestationDays: 30, allowedProjects: [root], instances: { i: { provider: "nobody", signIn: "subscription" as const,
    billing: "included_only" as const, verifiedAt: Date.now() - 1000 } } };
  const result = gateDelegation({ decision: { action: "delegate", route, reasons: ["primary"], excluded: [] }, hosts,
    checkout: { id: "x", path: root, git: true }, request: requestSchema.parse({ category: "c", size: "normal", risk: "normal",
      access: "read", needs: [], project: root, depth: 0 }), decisionId: "d", attempt: 1, isolation: "shared", now: Date.now() });
  assert.deepEqual([result.decision.action, result.decision.reasons], ["manual", ["primary", "dispatch_unavailable"]]);
  assert.equal(result.dispatch, undefined);
});

test("an allowlist entry covers its repository only, not nested repositories or other worktrees", (t) => {
  const f = fixture(t);
  const nested = repository(join(f.repo, "nested"));
  const worktree = join(f.dir, "worktree");
  git(f.repo, "worktree", "add", "-q", worktree);
  mkdirSync(join(f.repo, "sub"));
  const decide = (project: string) => {
    const decision = f.route({ ...f.write, project });
    if (decision.action === "delegate") f.cli(["release", decision.decisionId]);
    return decision.action === "delegate" ? "delegate" : decision.reasons.at(-1);
  };
  assert.equal(decide(f.repo), "delegate");
  assert.equal(decide(join(f.repo, "sub")), "delegate", "a subfolder resolves to its checkout root");
  for (const project of [nested, realpathSync.native(worktree)]) f.importCatalog(project);
  assert.equal(decide(nested), "project_not_allowed");
  assert.equal(decide(realpathSync.native(worktree)), "project_not_allowed");
  f.setHosts({ allowed: [realpathSync.native(worktree)] });
  assert.equal(decide(realpathSync.native(worktree)), "delegate");
  assert.equal(decide(f.repo), "project_not_allowed");
});

test("a relative allowlist entry is invalid", (t) => {
  const f = fixture(t);
  f.setHosts({ allowed: ["relative/path"] });
  const result = spawnSync(process.execPath, [entry, "route", "--policy", f.policy, "--state-dir", f.state],
    { input: JSON.stringify(f.write), encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid hosts\.toml/);
  assert.equal(result.stdout, "");
});

test("a fallback and an escalation check the allowlist, billing and providers again, and close when refused", (t) => {
  const cases: Array<[string, (f: Fixture) => void, string]> = [
    ["the allowlist", (f) => f.setHosts({ allowed: [] }), "project_not_allowed"],
    ["invalidated billing", (f) => f.setHosts({ allowed: [f.repo], invalidated: true }), "billing_unconfirmed"],
    ["an expired attestation", (f) => f.setHosts({ allowed: [f.repo], verified: day(-40) }), "billing_unconfirmed"],
    ["a changed sign-in", (f) => f.setHosts({ allowed: [f.repo], signIn: "api_key" }), "billing_unconfirmed"],
  ];
  for (const [name, change, reason] of cases) {
    for (const [kind, fields] of [["unavailable", { cause: "quota_exhausted", stopped: true, until: Date.now() + 3_600_000 }],
      ["quality_failure", {}]] as const) {
      const f = fixture(t);
      const { decisionId: id } = f.route();
      f.report(id, 1, 1, "started");
      change(f);
      const result = f.report(id, 2, 1, kind, { ...fields, request: f.write });
      assert.equal(result.action, "manual", `${name} ${kind}`);
      assert.equal(result.reason, reason, `${name} ${kind}`);
      assert.equal(result.dispatchPreview, true, `${name} ${kind}`);
      assert.equal(f.slots(), 0, `${name} ${kind}: the slot is freed`);
      assert.equal(f.report(id, 3, 1, "started").reason, "report_out_of_order");
    }
  }
});

test("a provider disable after the launch removes the fallback, and a stale catalog needs a refresh first", (t) => {
  const disabled = fixture(t);
  const { decisionId: id } = disabled.route();
  disabled.report(id, 1, 1, "started");
  assert.equal(disabled.cli(["provider", "disable", "anthropic", "--until", new Date(Date.now() + 3_600_000).toISOString(),
    "--policy", disabled.policy]).action, "disabled");
  const stopped = disabled.report(id, 2, 1, "unavailable", { cause: "quota_exhausted", stopped: true,
    until: Date.now() + 3_600_000, request: disabled.write });
  assert.equal(stopped.action, "stop");
  assert.equal(disabled.slots(), 0);

  const stale = fixture(t);
  const second = stale.route();
  stale.report(second.decisionId, 1, 1, "started");
  const db = new DatabaseSync(join(stale.state, "relay.sqlite"));
  const row = db.prepare("SELECT catalog FROM catalogs").get() as { catalog: string };
  db.prepare("UPDATE catalogs SET catalog = ?").run(JSON.stringify({ ...JSON.parse(row.catalog), observedAt: Date.now() - 8 * 86_400_000 }));
  db.close();
  const result = stale.report(second.decisionId, 2, 1, "quality_failure", { request: stale.write });
  assert.equal(result.action, "refresh_catalog");
  assert.equal(stale.slots(), 1);
});

test("an expired or invalidated attestation never interrupts a running task", (t) => {
  const f = fixture(t);
  const { decisionId: id } = f.route();
  f.report(id, 1, 1, "started");
  f.setHosts({ allowed: [], invalidated: true, verified: day(-40) });
  assert.equal(f.report(id, 2, 1, "in_progress").action, "wait");
  assert.equal(f.report(id, 3, 1, "wait_timeout").action, "wait");
  assert.deepEqual(f.report(id, 4, 1, "passed"), { action: "close", reason: "passed" });
  assert.equal(f.slots(), 0);
});

function runAsync(args: string[], input: unknown): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry, ...args]);
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("error", reject);
    child.on("close", () => resolve(JSON.parse(out)));
    child.stdin.end(JSON.stringify(input));
  });
}

test("20 parallel routes never exceed the writer slot or the limit of two children", async (t) => {
  const f = fixture(t);
  const route = (request: object) => runAsync(["route", "--policy", f.policy, "--state-dir", f.state], request);
  const writers = await Promise.all(Array.from({ length: 20 }, () => route(f.write)));
  assert.equal(writers.filter(({ action }) => action === "delegate").length, 1);
  assert.ok(writers.every(({ action, reasons }) => action === "delegate" || (action === "stop" && (reasons as string[])[0] === "checkout_in_use")));
  assert.equal(f.slots(), 1);
  f.cli(["release", f.sql("SELECT decision_id AS id FROM slots").id as string]);

  const repos = Array.from({ length: 6 }, (_, i) => repository(join(f.dir, `reader-${i}`)));
  f.setHosts({ allowed: repos });
  for (const repo of repos) f.importCatalog(repo);
  const readers = await Promise.all(repos.flatMap((repo) => [0, 1, 2].map(() => route({ ...f.read, project: repo }))));
  assert.equal(readers.filter(({ action }) => action === "delegate").length, 2);
  assert.ok(readers.filter(({ action }) => action === "stop").every(({ reasons }) =>
    ["child_limit", "checkout_in_use"].includes((reasons as string[])[0]!)));
  assert.equal(f.slots(), 2);
});

test("a reader's preparation is repeated when a shared writer changes the checkout meanwhile", (t) => {
  const f = fixture(t);
  writeFileSync(join(f.repo, "untracked.txt"), "dirty\n");
  f.importCatalog();
  const request = requestSchema.parse(f.read);
  const checkout = resolveCheckout(f.repo);
  const rounds: number[] = [];
  const ids: string[] = [];
  const run = (disturb: (round: number) => void) => decideRoute({ policyPath: f.policy, request, host: "local",
    directory: f.state, id: (ids.push(crypto.randomUUID()), ids.at(-1)!), afterPrepare: (round) => { rounds.push(round); disturb(round); } }, checkout);
  const writer = () => {
    const decision = f.route();
    assert.equal(decision.action, "delegate");
    assert.equal(f.cli(["release", decision.decisionId]).action, "released");
    writeFileSync(join(f.repo, "written-by-child.txt"), String(Math.random()));
  };

  const once = run((round) => { if (round === 0) writer(); });
  assert.deepEqual(rounds, [0, 1]);
  assert.deepEqual([once.decision.action, once.decision.reasons], ["delegate", ["primary"]]);
  assert.equal((once.extra as { dispatch: { isolation: string } }).dispatch.isolation, "shared");
  // The stored fingerprint is the one of the final checkout, including the child's file.
  const stored = JSON.parse(f.sql("SELECT data FROM lifecycles ORDER BY rowid DESC LIMIT 1").data as string);
  assert.deepEqual(stored.fingerprint, fingerprintCheckout(f.repo));

  assert.equal(f.cli(["release", ids[0]!]).action, "released");
  rounds.length = 0;
  const never = run(() => writer());
  assert.deepEqual(rounds, [0, 1, 2]);
  assert.deepEqual([never.decision.action, never.decision.reasons], ["stop", ["checkout_changed"]]);
});

test("the example hosts file and an unreadable allowlist entry are shown by relay check", (t) => {
  const f = fixture(t, { allowed: [] });
  f.setHosts({ allowed: [join(f.dir, "missing"), f.repo] });
  const result = spawnSync(process.execPath, [entry, "check", "--policy", f.policy, "--state-dir", f.state], { encoding: "utf8" });
  const checks = JSON.parse(result.stdout).checks as Array<{ name: string; status: string; detail: string }>;
  assert.deepEqual(checks.filter(({ name }) => name.startsWith("allowed_project")).map(({ status, detail }) => [status, detail.split(" ").at(-1)]),
    [["warn", "unresolvable"], ["ok", "root)"]]);


});

// A repeated report must not grant a launch again unless the decision is still offered and still allowed.
function offeredFallback(t: TestContext) {
  const f = fixture(t);
  const { decisionId: id } = f.route();
  f.report(id, 1, 1, "started");
  const fields = { request: f.write };
  const first = f.report(id, 2, 1, "quality_failure", fields);
  assert.equal(first.action, "delegate");
  const again = () => f.report(id, 2, 1, "quality_failure", fields);
  const dump = () => JSON.stringify([f.sql("SELECT group_concat(data) AS v FROM lifecycles"),
    f.sql("SELECT group_concat(decision_id) AS v FROM slots"), f.sql("SELECT count(*) AS v FROM reports"),
    f.sql("SELECT count(*) AS v FROM attempts")]);
  return { f, id, first, again, dump };
}

test("a repeated report right after the offer returns the same dispatch", (t) => {
  const { first, again, dump } = offeredFallback(t);
  const before = dump();
  assert.deepEqual(again(), { ...first, duplicate: true });
  assert.equal(dump(), before);
});

test("a repeated offer after the slot was released is not active", (t) => {
  const { f, id, again, dump } = offeredFallback(t);
  assert.equal(f.cli(["release", id]).action, "released");
  const before = dump();
  assert.deepEqual(again(), { action: "stop", reason: "decision_not_active", duplicate: true });
  assert.equal(dump(), before);
});

test("a repeated offer cannot reuse a checkout that another writer has taken", (t) => {
  const { f, id, again } = offeredFallback(t);
  assert.equal(f.cli(["release", id]).action, "released");
  const other = f.route();
  assert.equal(other.action, "delegate");
  assert.deepEqual(again(), { action: "stop", reason: "decision_not_active", duplicate: true });
  assert.equal(f.slots(), 1);
  assert.equal(f.sql("SELECT decision_id AS v FROM slots").v, other.decisionId);
});

test("a repeated offer after the attempt started or the decision closed returns a stop", (t) => {
  const { f, id, again } = offeredFallback(t);
  assert.equal(f.report(id, 3, 2, "started").action, "wait");
  assert.deepEqual(again(), { action: "stop", reason: "attempt_already_started", duplicate: true });
  assert.equal(f.slots(), 1);
  assert.equal(f.report(id, 4, 2, "passed").action, "close");
  assert.deepEqual(again(), { action: "stop", reason: "decision_not_active", duplicate: true });
});

for (const [name, change, reason] of [
  ["the project leaves the allowlist", (f: Fixture) => f.setHosts({ allowed: [] }), "project_not_allowed"],
  ["billing expires", (f: Fixture) => f.setHosts({ allowed: [f.repo], verified: day(-40) }), "billing_unconfirmed"],
  ["the provider is disabled", (f: Fixture) => f.cli(["provider", "disable", "openai", "--until",
    new Date(Date.now() + 3_600_000).toISOString(), "--policy", f.policy]), "provider_disabled"],
  ["the catalog goes stale", (f: Fixture) => {
    const db = new DatabaseSync(join(f.state, "relay.sqlite"));
    const row = db.prepare("SELECT catalog FROM catalogs").get() as { catalog: string };
    db.prepare("UPDATE catalogs SET catalog = ?").run(JSON.stringify({ ...JSON.parse(row.catalog), observedAt: Date.now() - 8 * 86_400_000 }));
    db.close();
  }, "catalog_stale"],
] as const) {
  test(`a repeated offer is manual without dispatch when ${name}, and keeps its slot`, (t) => {
    const { f, again, dump } = offeredFallback(t);
    change(f);
    const before = dump();
    const result = again();
    assert.deepEqual([result.action, result.reason, result.duplicate], ["manual", reason, true]);
    assert.equal(result.dispatch, undefined);
    assert.equal(result.dispatchPreview, undefined);
    assert.equal(f.slots(), 1);
    assert.equal(dump(), before);
  });
}

test("repeated wait, close, and stop reports are unchanged", (t) => {
  const f = fixture(t);
  const { decisionId: id } = f.route();
  const started = f.report(id, 1, 1, "started");
  const passed = f.report(id, 2, 1, "passed");
  assert.deepEqual(f.report(id, 1, 1, "started"), { ...started, duplicate: true });
  assert.deepEqual(f.report(id, 2, 1, "passed"), { ...passed, duplicate: true });
});

test("after a lost response, a rejection or an options error still reaches the fallback", (t) => {
  const rejected = fixture(t);
  const { decisionId: id } = rejected.route();
  assert.equal(rejected.report(id, 1, 1, "unknown").action, "stop");
  const fallback = rejected.report(id, 2, 1, "dispatch_rejected", { cause: "model_unavailable", request: rejected.write });
  assert.equal(fallback.action, "delegate");
  assert.equal(fallback.route.source, "fallback");
  assert.equal(rejected.sql("SELECT count(*) AS v FROM attempts WHERE kind = 'started'").v, 0);
  assert.equal(rejected.sql("SELECT count(*) AS v FROM attempts WHERE kind = 'rejected'").v, 1);
  assert.equal(rejected.slots(), 1);
  assert.equal(rejected.report(id, 3, 2, "started").action, "wait");

  const options = fixture(t);
  const second = options.route();
  assert.equal(options.report(second.decisionId, 1, 1, "unknown").action, "stop");
  assert.equal(options.report(second.decisionId, 2, 1, "invalid_request").action, "refresh_catalog");
  options.importCatalog();
  const again = options.report(second.decisionId, 3, 1, "catalog_refreshed", { request: options.write });
  assert.equal(again.action, "delegate");
  assert.equal(again.route.source, "primary");
  assert.equal(options.slots(), 1);
});

test("an unknown outcome of a running task still rejects a dispatch rejection or an options error", (t) => {
  const f = fixture(t);
  const { decisionId: id } = f.route();
  f.report(id, 1, 1, "started");
  assert.equal(f.report(id, 2, 1, "unknown").action, "stop");
  assert.equal(f.report(id, 3, 1, "dispatch_rejected", { cause: "model_unavailable", request: f.write }).reason, "report_out_of_order");
  assert.equal(f.report(id, 3, 1, "invalid_request").reason, "report_out_of_order");
});
