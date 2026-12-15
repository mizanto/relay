import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const worker = fileURLToPath(new URL("../fixtures/reserve-slot.ts", import.meta.url));

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "relay-slots-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  execFileSync("git", ["-C", repo, "init", "-q"]);
  return { dir, repo, state: join(dir, "state") };
}

function start(state: string, project: string, id: string, access: string, stay = false, isolation = "shared") {
  const child = spawn(process.execPath, [worker, state, project, id, access, stay ? "stay" : "", isolation],
    { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout });
  const result = new Promise<{ action: string; reasons: string[] }>((resolve, reject) => {
    lines.once("line", (line) => resolve(JSON.parse(line)));
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`Worker exited before answering (${code})`)));
  });
  return { child, result };
}

test("20 competing writer processes acquire exactly one slot for a checkout", async (t) => {
  const { repo, state } = fixture(t);
  const actions = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    start(state, repo, String(i), "write").result));
  assert.equal(actions.filter(({ action }) => action === "delegate").length, 1);
});

test("20 competing readers acquire exactly two Git slots or one outside Git", async (t) => {
  const { dir, repo } = fixture(t);
  for (const [project, limit] of [[repo, 2], [dir, 1]] as const) {
    const actions = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      start(join(dir, `state-${limit}`), project, String(i), "read").result));
    assert.equal(actions.filter(({ action }) => action === "delegate").length, limit);
  }
});

test("outside Git, ancestors and descendants conflict in either order", async (t) => {
  const { dir } = fixture(t);
  const parent = join(dir, "Folder");
  const child = join(parent, "nested");
  const sibling = join(dir, "FolderSibling");
  mkdirSync(child, { recursive: true });
  mkdirSync(sibling);
  for (const [index, [first, second]] of ([[parent, child], [child, parent]] as const).entries()) {
    const state = join(dir, `outside-${index}`);
    assert.equal((await start(state, first, "first", "read").result).action, "delegate");
    assert.equal((await start(state, second, "second", "read").result).action, "stop");
    assert.equal((await start(state, sibling, "sibling", "read").result).action, "delegate");
  }
});

test("outside Git, case aliases use the same path on case-insensitive volumes", async (t) => {
  const { dir, state } = fixture(t);
  const parent = join(dir, "Folder");
  const child = join(parent, "Nested");
  const alias = join(dir, "folder", "nested");
  mkdirSync(child, { recursive: true });
  if (!existsSync(alias)) return t.skip("Test volume is case-sensitive");
  assert.equal((await start(state, child, "first", "read").result).action, "delegate");
  assert.equal((await start(state, alias, "alias", "read").result).action, "stop");
});

test("a shared task outside Git conflicts with an overlapping Git checkout in either order", async (t) => {
  const { dir, repo } = fixture(t);
  for (const [index, [first, second]] of ([[dir, repo], [repo, dir]] as const).entries()) {
    const state = join(dir, `mixed-${index}`);
    assert.equal((await start(state, first, "first", "write").result).action, "delegate");
    const denied = await start(state, second, "second", "write").result;
    assert.equal(denied.action, "stop");
    assert.deepEqual(denied.reasons, ["checkout_in_use"]);
    assert.equal((await start(state, repo, "worktree", "write", false, "worktree").result).action, "delegate");
  }
});

test("shared readers and writers conflict in either order", async (t) => {
  const { dir, repo } = fixture(t);
  for (const [first, second] of [["read", "write"], ["write", "read"]] as const) {
    const state = join(dir, `shared-${first}`);
    assert.equal((await start(state, repo, "first", first).result).action, "delegate");
    const denied = await start(state, repo, "second", second).result;
    assert.equal(denied.action, "stop");
    assert.deepEqual(denied.reasons, ["checkout_in_use"]);
  }
});

test("worktree tasks only count against the global limit", async (t) => {
  const { dir, repo } = fixture(t);
  for (const [index, first, second] of [[1, "shared", "worktree"], [2, "worktree", "shared"]] as const) {
    const state = join(dir, `isolation-${index}`);
    assert.equal((await start(state, repo, "first", "write", false, first).result).action, "delegate");
    assert.equal((await start(state, repo, "second", "write", false, second).result).action, "delegate");
    const denied = await start(state, repo, "third", "write", false, "worktree").result;
    assert.deepEqual(denied.reasons, ["child_limit"]);
  }
});

test("killing the writer leaves a usable database and a retained writer slot", async (t) => {
  const { state, repo } = fixture(t);
  const writer = start(state, repo, "first", "write", true);
  t.after(() => writer.child.kill());
  assert.equal((await writer.result).action, "delegate");
  const exit = once(writer.child, "exit");
  writer.child.kill("SIGKILL");
  await exit;
  assert.equal((await start(state, repo, "second", "write").result).action, "stop");
  assert.deepEqual(await start(state, repo, "reader", "read").result,
    { action: "stop", reasons: ["checkout_in_use"], excluded: [] });
  assert.equal((await start(state, repo, "worktree-reader", "read", false, "worktree").result).action, "delegate");
});
