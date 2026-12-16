import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

test("src/core has no Node APIs, adapters, provider names, or T3 terms", () => {
  const directory = new URL("../../src/core/", import.meta.url);
  const files = readdirSync(directory).filter((name) => name.endsWith(".ts"));
  assert.ok(files.length > 0);
  for (const name of files) {
    const source = readFileSync(new URL(name, directory), "utf8");
    assert.doesNotMatch(source, /node:|adapters|\bt3\b|codex|claude|openai|anthropic|opencode|orchestrator/i, name);
  }
});
