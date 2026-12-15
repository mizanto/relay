import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));

test("the built command shows help and package version from another directory", () => {
  const cwd = mkdtempSync(join(tmpdir(), "relay-"));
  try {
    const help = spawnSync(process.execPath, [entry, "--help"], { cwd, encoding: "utf8" });
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Usage: relay/);
    const version = spawnSync(process.execPath, [entry, "--version"], { cwd, encoding: "utf8" });
    const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
    assert.equal(version.status, 0, version.stderr);
    assert.equal(version.stdout.trim(), manifest.version);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
