import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

const entry = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));
const policy = fileURLToPath(new URL("../../config/policy.toml", import.meta.url));
const cwd = mkdtempSync(join(tmpdir(), "relay-route-"));
after(() => rmSync(cwd, { recursive: true, force: true }));

const catalogPath = join(cwd, "catalog.json");
const fixture = JSON.parse(readFileSync(new URL("../fixtures/catalog.json", import.meta.url), "utf8"));
writeFileSync(catalogPath, JSON.stringify({ ...fixture, observedAt: Date.now() }));

const request = {
  category: "routine_review", size: "normal", risk: "low",
  access: "read", needs: ["shell"], project: cwd, depth: 0,
};

function run(input: string, paths = { policy, catalog: catalogPath }) {
  const result = spawnSync(process.execPath, [
    entry, "route", "--json", "--policy", paths.policy, "--catalog", paths.catalog, "--state-dir", join(cwd, "state"),
  ], { input, encoding: "utf8", cwd });
  if (result.error) throw result.error;
  return result;
}

test("a would-be delegation recommends a route without dispatch arguments", () => {
  const result = run(JSON.stringify({ ...request, independentFrom: "openai" }));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const decision = JSON.parse(result.stdout);
  assert.equal(decision.action, "manual");
  assert.deepEqual(decision.reasons, ["independence_required", "billing_unconfirmed", "dry_run"]);
  assert.deepEqual(decision.excluded, [{ role: "sol", reason: "same_provider_as_author" }]);
  assert.equal(decision.route.role, "sonnet");
  assert.equal(decision.route.source, "fallback");
  assert.match(decision.decisionId, /^[0-9a-f-]{36}$/);
  assert.equal(decision.dispatch, undefined);
});

test("direct work retains its action without a dry-run reason", () => {
  const result = run(JSON.stringify({ ...request, size: "small" }));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const decision = JSON.parse(result.stdout);
  assert.equal(decision.action, "direct");
  assert.deepEqual(decision.reasons, ["small_low_risk"]);
});

test("an invalid JSON request produces a diagnostic and empty stdout", () => {
  const result = run("{invalid");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid request JSON/);
  assert.equal(result.stdout, "");
});

test("an invalid request shape uses the same diagnostic stream", () => {
  const result = run(JSON.stringify({ ...request, depth: -1 }));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /depth/);
  assert.equal(result.stdout, "");
});

test("an invalid policy produces a diagnostic and a stop decision", () => {
  const invalid = join(cwd, "invalid-policy.toml");
  writeFileSync(invalid, readFileSync(policy, "utf8").replace('provider = "openai"', 'provider = "missing"'));
  const result = run(JSON.stringify(request), { policy: invalid, catalog: catalogPath });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /roles\.luna\.provider/);
  assert.equal(JSON.parse(result.stdout).action, "stop");
});

test("a missing catalog produces a refresh decision", () => {
  const result = run(JSON.stringify(request), { policy, catalog: join(cwd, "missing.json") });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(JSON.parse(result.stdout).action, "refresh_catalog");
  assert.deepEqual(JSON.parse(result.stdout).reasons, ["catalog_missing"]);
});

test("a malformed catalog fails without contaminating stdout", () => {
  const invalid = join(cwd, "invalid-catalog.json");
  writeFileSync(invalid, JSON.stringify({ ...fixture, providers: "wrong" }));
  const result = run(JSON.stringify(request), { policy, catalog: invalid });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid catalog.*providers/);
  assert.equal(result.stdout, "");
});

test("dry runs preserve unverified catalog capabilities in JSON", () => {
  const incomplete = join(cwd, "incomplete-catalog.json");
  const snapshot = structuredClone(fixture);
  const primary = snapshot.providers[0].models.find(({ model }: { model: string }) => model === "gpt-6.3-astra");
  delete primary.tools;
  delete primary.inputs;
  writeFileSync(incomplete, JSON.stringify({ ...snapshot, observedAt: Date.now() }));

  const result = run(JSON.stringify({ ...request, category: "complex_debugging", inputs: ["image"] }),
    { policy, catalog: incomplete });
  assert.equal(result.status, 0, result.stderr);
  const decision = JSON.parse(result.stdout);
  assert.equal(decision.action, "manual");
  assert.equal(decision.route.role, "astra");
  assert.deepEqual(decision.route.unverified, ["tools", "inputs"]);
  assert.ok(decision.reasons.includes("dry_run"));
});
