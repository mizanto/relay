import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  readlinkSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const version: string = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

function fixture(t: TestContext) {
  const temp = mkdtempSync(join(tmpdir(), "relay-installer-test-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const checkout = join(temp, "checkout");
  const home = join(temp, "home");
  const config = join(home, ".config/model-routing");
  const policy = join(config, "policy.toml");
  const hosts = join(config, "hosts.toml");
  const base = join(home, "relay releases");
  const claude = join(home, "claude-skills/catalog-refresh");
  const codex = join(home, "codex-skills/catalog-refresh");
  const bin = join(temp, "bin");
  const log = join(temp, "npm.log");
  mkdirSync(config, { recursive: true });
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, "node"));
  const env = {
    PATH: [bin, "/usr/bin", "/bin"].join(":"),
    HOME: home,
    TMPDIR: temp,
    GIT_CONFIG_NOSYSTEM: "1",
    RELAY_INSTALL_BASE: base,
    RELAY_CLAUDE_SKILL_DIR: claude,
    RELAY_CODEX_SKILL_DIR: codex,
    FIXTURE_SOURCE: root,
    FIXTURE_TEMP: temp,
    FIXTURE_LOG: log,
  };
  mkdirSync(checkout);
  for (const entry of ["config", "scripts", "skills", "package.json", "package-lock.json"]) {
    cpSync(join(root, entry), join(checkout, entry), { recursive: true });
  }
  const git = (args: string[]) => execFileSync("git", args, { cwd: checkout, env, encoding: "utf8" }).trim();
  git(["init", "--quiet"]);
  git(["add", "."]);
  const tree = git(["write-tree"]);
  const snapshot = git(["-c", "user.name=Installer Test", "-c", "user.email=test@example.invalid",
    "commit-tree", tree, "-m", "Installer fixture"]);
  git(["update-ref", "HEAD", snapshot]);
  const archivedPolicy = readFileSync(join(checkout, "config/policy.toml"), "utf8");
  writeFileSync(policy, archivedPolicy);
  writeFileSync(hosts, "");
  const state = join(home, ".local/state/model-routing");
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, "relay.sqlite"), "user database");

  // Use the real compiled CLI for config checks. Stub npm to keep the installer
  // tests offline and prevent the archived check suite from invoking itself.
  writeFileSync(join(bin, "npm"), `#!/bin/bash
set -eu
case "$PWD/" in "$FIXTURE_TEMP"/*) ;; *) exit 99 ;; esac
printf '%s\\n' "$*" >> "$FIXTURE_LOG"
case "$*" in
  'ci --ignore-scripts') ;;
  'run check')
    test "\${FAIL_BUILD:-0}" = 0
    cp -R "$FIXTURE_SOURCE/dist" ./dist
    ;;
  'ci --omit=dev --ignore-scripts')
    ln -s "$FIXTURE_SOURCE/node_modules" ./node_modules
    ;;
  *) exit 98 ;;
esac
`, { mode: 0o700 });
  const run = (args: string[] = [], extraEnv = {}, cwd = checkout) => {
    const result = spawnSync("bash", [join(checkout, "scripts/install.sh"), ...args], {
      cwd, env: { ...env, ...extraEnv }, encoding: "utf8",
    });
    assert.ifError(result.error);
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const current = join(base, "current");
  const seed = () => {
    mkdirSync(join(base, "previous"), { recursive: true });
    symlinkSync("previous", current);
  };
  return { run, seed, checkout, base, current, policy, hosts, archivedPolicy, claude, codex, log, state };
}

test("installs the archived release, prints diffs and backs up a changed skill", (t) => {
  const f = fixture(t);
  const modifiedPolicy = f.archivedPolicy + "\n# local policy note\n";
  writeFileSync(f.policy, modifiedPolicy);
  mkdirSync(f.claude, { recursive: true });
  writeFileSync(join(f.claude, "SKILL.md"), "old skill\n");
  const result = f.run();
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /local policy note/);
  assert.match(result.output, /old skill/);
  assert.match(result.output, /close open decisions/i);
  assert.match(result.output, /restart all clients/i);
  assert.equal(readlinkSync(f.current), version);
  const release = join(f.base, version);
  assert.equal(statSync(release).mode & 0o777, 0o700);
  for (const file of ["dist/cli/main.js", "package.json", "package-lock.json", "node_modules"]) {
    assert.ok(existsSync(join(release, file)), file);
  }
  const skill = readFileSync(join(f.checkout, "skills/relay-catalog-refresh/SKILL.md"), "utf8");
  for (const dir of [f.claude, f.codex]) {
    assert.equal(readFileSync(join(dir, "SKILL.md"), "utf8"), skill);
  }
  assert.equal(readdirSync(dirname(f.claude)).some((entry) => entry.includes(".backup.")), false);
  const backup = readdirSync(join(f.base, "skill-backups")).find((entry) => entry.includes(".backup."));
  assert.ok(backup);
  assert.equal(readFileSync(join(f.base, "skill-backups", backup, "SKILL.md"), "utf8"), "old skill\n");
  assert.equal(readFileSync(f.policy, "utf8"), modifiedPolicy);
  assert.equal(readFileSync(f.hosts, "utf8"), "");
  assert.equal(readFileSync(join(f.state, "relay.sqlite"), "utf8"), "user database");
  assert.equal(readFileSync(f.log, "utf8"), "ci --ignore-scripts\nrun check\nci --omit=dev --ignore-scripts\n");
});

test("refuses an existing release and keeps current unchanged", (t) => {
  const f = fixture(t);
  f.seed();
  mkdirSync(join(f.base, version));
  const result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.output, /already exists/i);
  assert.equal(readlinkSync(f.current), "previous");
  assert.equal(existsSync(f.log), false);
});

for (const failure of ["policy", "missing policy", "hosts", "build", "dirty checkout"]) {
  test(`keeps current unchanged after a failed ${failure} check`, (t) => {
    const f = fixture(t);
    f.seed();
    if (failure === "policy") writeFileSync(f.policy, "[invalid");
    if (failure === "missing policy") rmSync(f.policy);
    if (failure === "hosts") writeFileSync(f.hosts, "[invalid");
    if (failure === "dirty checkout") writeFileSync(join(f.checkout, "untracked"), "");
    const result = f.run([], { FAIL_BUILD: failure === "build" ? "1" : "0" });
    assert.notEqual(result.status, 0, result.output);
    if (failure === "policy" || failure === "hosts") assert.match(result.output, new RegExp(failure, "i"));
    assert.equal(readlinkSync(f.current), "previous");
    assert.equal(existsSync(join(f.base, version)), false);
    assert.equal(existsSync(f.claude), false);
  });
}

test("rollback checks the target before switching and leaves skills in place", (t) => {
  const f = fixture(t);
  const installed = f.run();
  assert.equal(installed.status, 0, installed.output);
  cpSync(join(f.base, version), join(f.base, "0.0.1"), { recursive: true, verbatimSymlinks: true });
  const skillPath = join(f.claude, "SKILL.md");
  writeFileSync(skillPath, "local edit");
  writeFileSync(f.policy, "[invalid");
  assert.notEqual(f.run(["--rollback", "0.0.1"]).status, 0);
  assert.equal(readlinkSync(f.current), version);
  writeFileSync(f.policy, f.archivedPolicy);
  const result = f.run(["--rollback", "0.0.1"]);
  assert.equal(result.status, 0, result.output);
  assert.equal(readlinkSync(f.current), "0.0.1");
  assert.equal(readFileSync(skillPath, "utf8"), "local edit");
});

test("builds the checkout that contains the installer, not the current directory", (t) => {
  const f = fixture(t);
  const other = join(dirname(f.checkout), "other-repo");
  mkdirSync(other);
  execFileSync("git", ["init", "--quiet"], { cwd: other });
  writeFileSync(join(other, "README.md"), "not Relay\n");
  const result = f.run([], {}, other);
  assert.equal(result.status, 0, result.output);
  assert.equal(readlinkSync(f.current), version);
});

test("dry run verifies the build without making persistent changes", (t) => {
  const f = fixture(t);
  const result = f.run(["--dry-run"]);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /dry run/i);
  assert.equal(existsSync(f.base), false);
  assert.equal(existsSync(f.claude), false);
  assert.equal(existsSync(f.codex), false);
  assert.match(readFileSync(f.log, "utf8"), /run check/);
});
