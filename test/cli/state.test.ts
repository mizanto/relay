import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { resolveCheckout } from "../../src/cli/checkout.ts";

function temporary(t: TestContext): string {
  const path = mkdtempSync(join(tmpdir(), "relay-state-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test("symlinks and nested paths share a checkout, linked worktrees do not", (t) => {
  const dir = temporary(t);
  const repo = join(dir, "repo");
  const worktree = join(dir, "worktree");
  const nested = join(repo, "nested");
  mkdirSync(nested, { recursive: true });
  execFileSync("git", ["-C", repo, "init", "-q"]);
  execFileSync("git", ["-C", repo, "-c", "user.name=Relay", "-c", "user.email=relay@example.test",
    "commit", "-qm", "base", "--allow-empty"]);
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "--detach", worktree]);
  const alias = join(dir, "alias");
  symlinkSync(nested, alias);

  const root = resolveCheckout(repo);
  assert.equal(root.git, true);
  assert.deepEqual(resolveCheckout(nested), root);
  assert.deepEqual(resolveCheckout(alias), root);
  assert.notEqual(resolveCheckout(worktree).id, root.id);
  assert.equal(resolveCheckout(dir).git, false);
});

test("unwritable, corrupt, or locked state permits direct work and stops other decisions", (t) => {
  const dir = temporary(t);
  const entry = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));
  const policy = fileURLToPath(new URL("../../config/policy.toml", import.meta.url));
  const catalog = join(dir, "catalog.json");
  const fixture = JSON.parse(readFileSync(new URL("../fixtures/catalog.json", import.meta.url), "utf8"));
  writeFileSync(catalog, JSON.stringify({ ...fixture, observedAt: Date.now() }));
  const request = { category: "routine_review", size: "normal", risk: "low",
    access: "write", needs: [], project: dir, depth: 0 };
  const denied = join(dir, "denied");
  mkdirSync(denied, { mode: 0o500 });
  const corrupt = join(dir, "corrupt");
  mkdirSync(corrupt);
  writeFileSync(join(corrupt, "relay.sqlite"), "broken database");
  const busy = join(dir, "busy");
  mkdirSync(busy);
  const db = new DatabaseSync(join(busy, "relay.sqlite"));
  db.exec("BEGIN EXCLUSIVE");
  try {
    for (const [stateDir, reason] of [[denied, "state_unwritable"], [corrupt, "state_corrupt"], [busy, "state_busy"]] as const) {
      const route = (size: string, category = request.category) => {
        const result = spawnSync(process.execPath, [entry, "route", "--state-dir", stateDir,
          "--policy", policy, "--catalog", catalog], {
          input: JSON.stringify({ ...request, size, category }), encoding: "utf8", timeout: 5000,
        });
        assert.ifError(result.error);
        return JSON.parse(result.stdout);
      };
      const decision = route("normal");
      assert.equal(decision.action, "stop");
      assert.deepEqual(decision.reasons, [reason]);
      const direct = route("small");
      assert.equal(direct.action, "direct");
      assert.deepEqual(direct.reasons, ["small_low_risk", "state_unavailable"]);
      const unknown = route("small", "another_task");
      assert.equal(unknown.action, "stop");
      assert.deepEqual(unknown.reasons, ["unknown_category", reason]);
      assert.equal(unknown.categories.length, 36);
    }
  } finally {
    db.close();
  }
});
