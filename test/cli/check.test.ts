import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { checkNode } from "../../src/cli/check.ts";
import { resolveCheckout } from "../../src/cli/checkout.ts";
import { withState } from "../../src/cli/state.ts";
import { syntheticCapabilities } from "../fixtures/synthetic-capabilities.ts";

const entry = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));

function fixture(t: TestContext, clients: Record<string, string> = {
  t3: "0.1.16", codex: "1.2.3", claude: "2.1.332", opencode: "2.5.1",
}) {
  const dir = mkdtempSync(join(tmpdir(), "relay-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin");
  const log = join(dir, "calls.log");
  mkdirSync(bin);
  // The check needs Git for the project's checkout, and nothing else from the real PATH.
  symlinkSync(execFileSync("which", ["git"], { encoding: "utf8" }).trim(), join(bin, "git"));
  for (const [name, version] of Object.entries(clients)) {
    // The fake client records its arguments, so tests can prove that only --version runs.
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\necho "${name} version ${version}"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const policy = join(dir, "policy.toml");
  writeFileSync(policy, readFileSync(new URL("../../config/policy.toml", import.meta.url)));
  const project = join(dir, "project");
  mkdirSync(project);
  execFileSync("git", ["-C", project, "init", "-q"]);
  const state = join(dir, "state");
  const runCheck = (extra: string[], nodeArgs: string[] = []) => {
    const result = spawnSync(process.execPath, [...nodeArgs, entry, "check", "--policy", policy, "--state-dir", state, ...extra],
      { encoding: "utf8", env: { PATH: bin, HOME: dir } });
    assert.ifError(result.error);
    return { status: result.status, output: JSON.parse(result.stdout) as { ok: boolean; checks: Array<{ name: string; status: string; detail: string }> },
      stderr: result.stderr };
  };
  const run = (...extra: string[]) => runCheck(extra);
  return { dir, bin, log, policy, project, state, run, runCheck };
}

const byName = (checks: Array<{ name: string; status: string; detail: string }>, name: string) =>
  checks.find((check) => check.name === name)!;

test("a healthy setup passes, and clients only run with --version or Codex's rate-limit read", (t) => {
  const f = fixture(t);
  const { status, output } = f.run();
  assert.equal(status, 0);
  assert.equal(output.ok, true);
  const version = execFileSync(process.execPath, [entry, "--version"], { encoding: "utf8" }).trim();
  assert.deepEqual(byName(output.checks, "relay"), { name: "relay", status: "ok", detail: version });
  assert.equal(byName(output.checks, "policy").status, "ok");
  assert.equal(byName(output.checks, "state").status, "ok");
  assert.equal(byName(output.checks, "hosts").status, "warn");
  assert.deepEqual(["t3", "codex", "claude", "opencode"].map((name) => byName(output.checks, `client:${name}`).detail),
    ["0.1.16", "1.2.3", "2.1.332", "2.5.1"]);
  // The fake Codex gives no rate limits, and the temporary HOME has no T3 logs, so routing ignores usage.
  assert.deepEqual(byName(output.checks, "usage:openai"),
    { name: "usage:openai", status: "ok", detail: "no reading, so routing ignores usage" });
  assert.equal(byName(output.checks, "usage:anthropic").detail, "no reading, so routing ignores usage");
  assert.deepEqual(readFileSync(f.log, "utf8").trim().split("\n").sort(),
    ["claude --version", "codex --version", "codex app-server", "opencode --version", "t3 --version"]);
});

test("a missing client is a warning, not a failure", (t) => {
  const f = fixture(t, { t3: "0.1.16" });
  const { status, output } = f.run();
  assert.equal(status, 0);
  assert.deepEqual([byName(output.checks, "client:codex").status, byName(output.checks, "client:codex").detail],
    ["warn", "not found on PATH"]);
});

test("catalog import detects omitted versions and gives explicit versions precedence", (t) => {
  const f = fixture(t, { t3: "0.1.16", codex: "1.2.3", claude: "2.1.332" });
  const imported = spawnSync(process.execPath, [entry, "catalog", "import", "--policy", f.policy,
    "--project", f.project, "--state-dir", f.state, "--codex-version", "1.2.0"], {
    input: '{"providers":[]}', encoding: "utf8", env: { PATH: f.bin, HOME: f.dir },
  });
  assert.equal(imported.status, 0, imported.stderr);
  const checkout = resolveCheckout(f.project);
  const stored = withState(f.state, (state) => state.catalog("local", checkout.id));
  assert.deepEqual(stored?.versions, { t3: "0.1.16", codex: "1.2.0", claude: "2.1.332" });
  assert.deepEqual(readFileSync(f.log, "utf8").trim().split("\n").sort(),
    ["claude --version", "t3 --version"]);
});

test("an invalid policy, malformed hosts.toml, or unwritable state fail the check", (t) => {
  const invalid = fixture(t);
  writeFileSync(invalid.policy, readFileSync(invalid.policy, "utf8").replace('provider = "openai"', 'provider = "missing"'));
  const policy = invalid.run();
  assert.equal(policy.status, 1);
  assert.equal(byName(policy.output.checks, "policy").status, "fail");

  const hosts = fixture(t);
  writeFileSync(join(hosts.dir, "hosts.toml"), "attestation_days = \"never\"\n");
  assert.equal(byName(hosts.run().output.checks, "hosts").status, "fail");

  const locked = fixture(t);
  mkdirSync(locked.state, { mode: 0o500 });
  const state = locked.run();
  assert.equal(state.status, 1);
  assert.deepEqual([byName(state.output.checks, "state").status, byName(state.output.checks, "state").detail],
    ["fail", "state_unwritable"]);
});

test("a current attestation and a stored catalog are reported without exposing details", (t) => {
  const f = fixture(t);
  const today = new Date().toISOString().slice(0, 10);
  writeFileSync(join(f.dir, "hosts.toml"), `[t3.instances.codex]\nprovider = "openai"\nsign_in = "subscription"\n`
    + `billing = "included_only"\nverified_on = ${today}\n`);
  const capabilities = JSON.stringify(syntheticCapabilities("capabilities-full.json"));
  const imported = spawnSync(process.execPath, [entry, "catalog", "import", "--policy", f.policy, "--project", f.project,
    "--state-dir", f.state, "--codex-version", "1.2.0", "--claude-version", "2.1.332", "--opencode-version", "2.5.0"],
  { input: capabilities, encoding: "utf8" });
  assert.equal(imported.status, 0, imported.stderr);
  const { output } = f.run("--project", f.project);
  assert.equal(byName(output.checks, "hosts").status, "ok");
  assert.match(byName(output.checks, "hosts").detail, /1 with a current attestation/);
  const catalog = byName(output.checks, "catalog");
  assert.equal(catalog.status, "warn");
  assert.match(catalog.detail, /version changed: codex, opencode/);
  assert.equal(byName(f.run("--project", join(f.dir, "missing")).output.checks, "project").status, "fail");
});

test("catalog check warns when a stored catalog reaches seven days old", (t) => {
  const f = fixture(t);
  const observedAt = Date.parse("2026-12-15T12:00:00Z");
  const checkout = resolveCheckout(f.project);
  withState(f.state, (state) =>
    state.saveCatalog("local", checkout.id, { observedAt, providers: [] }, {}, observedAt));
  const runAt = (now: number) => f.runCheck(["--project", f.project],
    ["--import", `data:text/javascript,Date.now=()=>${now}`]).output.checks;
  const expiresAt = observedAt + 7 * 86_400_000;
  assert.equal(byName(runAt(expiresAt - 1), "catalog").status, "ok");
  const expired = byName(runAt(expiresAt), "catalog");
  assert.equal(expired.status, "warn");
  assert.match(expired.detail, /expired/);
});

test("each instance shows whether its attestation is current, by the same rules as the billing gate", (t) => {
  const f = fixture(t);
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const instance = (name: string, provider: string, extra: string) =>
    `[t3.instances.${name}]\nprovider = "${provider}"\n${extra}\n`;
  const good = `sign_in = "subscription"\nbilling = "included_only"\n`;
  writeFileSync(join(f.dir, "hosts.toml"), `attestation_days = 30\n`
    + instance("current", "p1", `${good}verified_on = ${day(0)}`)
    + instance("expired", "p2", `${good}verified_on = ${day(-40)}`)
    + instance("future", "p3", `${good}verified_on = ${day(5)}`)
    + instance("api", "p4", `sign_in = "api_key"\nbilling = "included_only"\nverified_on = ${day(0)}`)
    + instance("unconfirmed", "p5", `sign_in = "subscription"\nbilling = "unconfirmed"\nverified_on = ${day(0)}`)
    + instance("invalidated", "p6", `${good}verified_on = ${day(0)}\ninvalidated = true`)
    + instance("blank", "p7", good.trim()));
  const { output } = f.run();
  const billing = (name: string) => byName(output.checks, `billing:${name}`);
  assert.deepEqual([billing("current").status, billing("current").detail], ["ok", "current"]);
  for (const [name, reason] of [["expired", "expired"], ["future", "verified_in_future"],
    ["api", "sign_in_not_subscription"], ["unconfirmed", "billing_not_included_only"],
    ["invalidated", "invalidated"], ["blank", "not_verified"]] as const) {
    assert.deepEqual([billing(name).status, billing(name).detail], ["warn", reason], name);
  }
  assert.match(byName(output.checks, "hosts").detail, /1 with a current attestation/);
});

test("Node 24 is required", () => {
  assert.equal(checkNode("24.8.0").status, "ok");
  assert.equal(checkNode("22.11.0").status, "fail");
  assert.equal(checkNode("25.0.0").status, "fail");
});

test("check without a policy path is a usage error", () => {
  const result = spawnSync(process.execPath, [entry, "check"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
});
