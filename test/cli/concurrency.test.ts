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

function start(state: string, project: string, id: string, access: string, stay = false) {
  const child = spawn(process.execPath, [worker, state, project, id, access, ...(stay ? ["stay"] : [])],
    { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout });
  const result = new Promise<string>((resolve, reject) => {
    lines.once("line", (line) => resolve(JSON.parse(line).action));
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`Worker exited before answering (${code})`)));
  });
  return { child, result };
}

test("20 competing writer processes acquire exactly one slot for a checkout", async (t) => {
  const { repo, state } = fixture(t);
  const actions = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    start(state, repo, String(i), "write").result));
  assert.equal(actions.filter((action) => action === "delegate").length, 1);
});

test("20 competing readers acquire exactly two Git slots or one outside Git", async (t) => {
  const { dir, repo } = fixture(t);
  for (const [project, limit] of [[repo, 2], [dir, 1]] as const) {
    const actions = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      start(join(dir, `state-${limit}`), project, String(i), "read").result));
    assert.equal(actions.filter((action) => action === "delegate").length, limit);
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
    assert.equal(await start(state, first, "first", "read").result, "delegate");
    assert.equal(await start(state, second, "second", "read").result, "stop");
    assert.equal(await start(state, sibling, "sibling", "read").result, "delegate");
  }
});

test("outside Git, case aliases use the same path on case-insensitive volumes", async (t) => {
  const { dir, state } = fixture(t);
  const parent = join(dir, "Folder");
  const child = join(parent, "Nested");
  const alias = join(dir, "folder", "nested");
  mkdirSync(child, { recursive: true });
  if (!existsSync(alias)) return t.skip("Test volume is case-sensitive");
  assert.equal(await start(state, child, "first", "read").result, "delegate");
  assert.equal(await start(state, alias, "alias", "read").result, "stop");
});

test("killing the writer leaves a usable database and a retained writer slot", async (t) => {
  const { state, repo } = fixture(t);
  const writer = start(state, repo, "first", "write", true);
  t.after(() => writer.child.kill());
  assert.equal(await writer.result, "delegate");
  const exit = once(writer.child, "exit");
  writer.child.kill("SIGKILL");
  await exit;
  assert.equal(await start(state, repo, "second", "write").result, "stop");
  assert.equal(await start(state, repo, "reader", "read").result, "delegate");
});
