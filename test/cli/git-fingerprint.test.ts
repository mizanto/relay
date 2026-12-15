import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fingerprintCheckout } from "../../src/cli/git-fingerprint.ts";

function repository(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "relay-fingerprint-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", [
    "-C", dir, "-c", "user.name=Relay", "-c", "user.email=relay@example.test", ...args,
  ]);
  git("init", "-q");
  writeFileSync(join(dir, "tracked"), "original");
  git("add", "tracked");
  git("commit", "-qm", "base");
  return { dir, git };
}

test("detects HEAD changes even when the working tree and index are unchanged", (t) => {
  const { dir, git } = repository(t);
  const before = fingerprintCheckout(dir);
  git("commit", "-qm", "empty", "--allow-empty");
  const after = fingerprintCheckout(dir);
  assert.notEqual(after?.head, before?.head);
  assert.equal(after?.index, before?.index);
  assert.equal(after?.files, before?.files);
});

test("distinguishes index changes from working tree changes", (t) => {
  const { dir, git } = repository(t);
  const before = fingerprintCheckout(dir);
  writeFileSync(join(dir, "tracked"), "edited");
  const edited = fingerprintCheckout(dir);
  assert.equal(edited?.index, before?.index);
  assert.notEqual(edited?.files, before?.files);
  git("add", "tracked");
  const staged = fingerprintCheckout(dir);
  assert.notEqual(staged?.index, edited?.index);
  assert.equal(staged?.files, edited?.files);
});

test("hashes untracked bytes and unusual names even without a status change", (t) => {
  const { dir, git } = repository(t);
  const name = join(dir, "tab\t newline\n -é");
  writeFileSync(name, Buffer.from([0, 255]));
  const status = git("status", "--porcelain", "-z");
  const before = fingerprintCheckout(dir);
  assert.deepEqual(fingerprintCheckout(dir), before);
  writeFileSync(name, Buffer.from([255, 0]));
  const edited = fingerprintCheckout(dir);
  assert.deepEqual(git("status", "--porcelain", "-z"), status);
  assert.notEqual(edited?.files, before?.files);
  renameSync(name, join(dir, "renamed\n"));
  assert.notEqual(fingerprintCheckout(dir)?.files, edited?.files);
});

test("hashes symlink targets without opening them", (t) => {
  const { dir } = repository(t);
  const path = join(dir, "link");
  symlinkSync("absent", path);
  const before = fingerprintCheckout(dir);
  rmSync(path);
  symlinkSync("other-absent", path);
  assert.notEqual(fingerprintCheckout(dir)?.files, before?.files);
});

test("returns no fingerprint outside Git", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "relay-no-git-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(fingerprintCheckout(dir), undefined);
});
