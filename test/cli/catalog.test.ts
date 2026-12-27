import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { syntheticCapabilities } from "../fixtures/synthetic-capabilities.ts";

const entry = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "relay-catalog-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const projects = ["a", "b"].map((name) => {
    const path = join(dir, name);
    mkdirSync(path);
    execFileSync("git", ["-C", path, "init", "-q"]);
    return path;
  });
  const policy = join(dir, "policy.toml");
  writeFileSync(policy, readFileSync(new URL("../../config/policy.toml", import.meta.url)));
  const state = join(dir, "state");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  symlinkSync(execFileSync("which", ["git"], { encoding: "utf8" }).trim(), join(bin, "git"));
  const run = (args: string[], input?: unknown) => {
    const result = spawnSync(process.execPath, [entry, ...args, "--state-dir", state],
      { encoding: "utf8", input: input === undefined ? undefined : JSON.stringify(input),
        env: { ...process.env, PATH: bin } });
    assert.ifError(result.error);
    return result;
  };
  const importCatalog = (project: string, raw: unknown, ...flags: string[]) =>
    run(["catalog", "import", "--policy", policy, "--project", project, ...flags], raw);
  const request = (project: string, category = "complex_debugging") => ({ category, size: "normal", risk: "normal",
    access: "read", needs: [], project, depth: 0 });
  const route = (project: string, category?: string, ...flags: string[]) =>
    JSON.parse(run(["route", "--policy", policy, ...flags], request(project, category)).stdout);
  const sql = (query: string) => {
    const db = new DatabaseSync(join(state, "relay.sqlite"), { readOnly: true });
    try { return db.prepare(query).all(); } finally { db.close(); }
  };
  const shortRaw = () => {
    const raw = syntheticCapabilities("capabilities-full.json");
    raw.providers[0].models = raw.providers[0].models.filter(({ id }: { id: string }) => id !== "gpt-6.3-astra");
    raw.providers[1].models = raw.providers[1].models.filter(({ id }: { id: string }) => id !== "claude-opus-5-6");
    raw.providers[0].omittedModels = 1;
    raw.providers[1].omittedModels = 1;
    return raw;
  };
  return { dir, projects: projects as [string, string], policy, state, run, importCatalog, route, sql, shortRaw };
}

test("an import stores only policy fields, separately for each host and project", (t) => {
  const f = fixture(t);
  const [a, b] = f.projects;
  const raw = syntheticCapabilities("capabilities-full.json");
  raw.providers[0].displayName = "DISPLAY_MARKER";
  raw.providers[0].models[0].label = "LABEL_MARKER";
  raw.providers[0].constraints = ["CONSTRAINT_MARKER"];
  const imported = f.importCatalog(a, raw, "--t3-version", "0.1.16", "--codex-version", "1.2.3",
    "--opencode-version", "2.5.1");
  assert.equal(imported.status, 0, imported.stderr);
  assert.doesNotMatch(imported.stdout + imported.stderr, /MARKER/);
  const output = JSON.parse(imported.stdout);
  assert.equal(output.action, "imported");
  assert.deepEqual(output.providers.map(({ provider, instance }: { provider: string; instance: string }) => [provider, instance]),
    [["openai", "codex"], ["anthropic", "claude"]]);
  assert.deepEqual(output.providers[0].models[2],
    { model: "gpt-6.2-sol", efforts: ["low", "medium", "high"], standardSpeed: true, speedOption: true });
  const stored = f.sql("SELECT host, catalog, versions FROM catalogs") as Array<{ host: string; catalog: string; versions: string }>;
  assert.equal(stored.length, 1);
  assert.doesNotMatch(readFileSync(join(f.state, "relay.sqlite")).toString("latin1"), /MARKER/);
  assert.deepEqual(JSON.parse(stored[0]!.versions), { t3: "0.1.16", codex: "1.2.3", opencode: "2.5.1" });

  assert.equal(f.route(a).action, "manual");
  assert.deepEqual(f.route(b).reasons, ["catalog_missing"]);
  assert.deepEqual(f.route(a, undefined, "--host", "other").reasons, ["catalog_missing"]);
  assert.equal(f.importCatalog(b, raw, "--host", "other").status, 0);
  assert.equal(f.route(b, undefined, "--host", "other").action, "manual");
  assert.deepEqual(f.route(b).reasons, ["catalog_missing"]);
  assert.equal(f.sql("SELECT count(*) AS total FROM catalogs")[0]?.total, 2);
});

test("an explicit --catalog replaces the stored catalog", (t) => {
  const f = fixture(t);
  assert.equal(f.importCatalog(f.projects[0], syntheticCapabilities("capabilities-full.json")).status, 0);
  assert.equal(f.route(f.projects[0]).action, "manual");
  assert.deepEqual(f.route(f.projects[0], undefined, "--catalog", join(f.dir, "missing.json")).reasons, ["catalog_missing"]);
});

test("invalid capabilities, versions, and arguments are rejected with diagnostics only", (t) => {
  const f = fixture(t);
  const bad = f.importCatalog(f.projects[0], { providers: [{ driverKind: "codex", secret: "SECRET_MARKER" }] });
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /providers\.0\.providerInstanceId/);
  assert.doesNotMatch(bad.stderr, /SECRET_MARKER/);
  assert.equal(f.importCatalog(f.projects[0], syntheticCapabilities("capabilities-full.json"), "--codex-version", "not a version").status, 1);
  assert.match(f.importCatalog(f.projects[0], syntheticCapabilities("capabilities-full.json"), "--opencode-version", "not a version").stderr,
    /Invalid --opencode-version/);
  assert.equal(f.run(["catalog", "import", "--policy", f.policy], syntheticCapabilities("capabilities-full.json")).status, 1);
});

test("a short list asks for one search per hidden model and never loops", (t) => {
  const f = fixture(t);
  const [a] = f.projects;
  assert.equal(f.importCatalog(a, f.shortRaw()).status, 0);
  const first = f.route(a);
  assert.deepEqual([first.action, first.reasons], ["refresh_catalog", ["catalog_short_list"]]);
  assert.deepEqual(first.refresh.search.sort(), ["claude-opus-5-6", "gpt-6.3-astra"]);

  // Confirming the primary resolves the request while opus is still hidden.
  assert.equal(f.importCatalog(a, syntheticCapabilities("capabilities-search.json"), "--search", "gpt-6.3-astra").status, 0);
  for (const result of [f.route(a), f.route(a)]) {
    assert.equal(result.action, "manual");
    assert.equal(result.route.role, "astra");
    assert.equal(result.refresh, undefined);
  }
  assert.equal(f.sql("SELECT count(*) AS total FROM catalog_refreshes")[0]?.total, 0);
});

test("import lists hidden policy models and reports confirmed absences separately", (t) => {
  const f = fixture(t);
  const [a] = f.projects;
  const raw = f.shortRaw();
  raw.providers[1].omittedModels = 0;
  const imported = f.importCatalog(a, raw);
  assert.equal(imported.status, 0, imported.stderr);
  const output = JSON.parse(imported.stdout);
  assert.deepEqual(output.search, ["gpt-6.3-astra"]);
  assert.deepEqual(output.providers[1].absent, ["claude-opus-5-6"]);

  const searched = f.importCatalog(a, syntheticCapabilities("capabilities-search-absent.json"), "--search", "gpt-6.3-astra");
  assert.equal(searched.status, 0, searched.stderr);
  const result = JSON.parse(searched.stdout);
  assert.deepEqual(result.search, []);
  assert.deepEqual(result.providers[0].absent, ["gpt-6.3-astra"]);
});

test("a refresh that does not resolve the problem becomes a stop", (t) => {
  const f = fixture(t);
  const [a] = f.projects;
  assert.deepEqual(f.route(a).reasons, ["catalog_missing"]);
  assert.equal(f.route(a).action, "refresh_catalog");

  assert.equal(f.importCatalog(a, f.shortRaw()).status, 0);
  assert.equal(f.route(a).action, "refresh_catalog");
  assert.equal(f.importCatalog(a, f.shortRaw()).status, 0);
  const failed = f.route(a);
  assert.deepEqual([failed.action, failed.reasons], ["stop", ["catalog_refresh_failed"]]);
  assert.equal(f.route(a).action, "stop");

  // A catalog that resolves the problem clears it.
  assert.equal(f.importCatalog(a, syntheticCapabilities("capabilities-full.json")).status, 0);
  assert.equal(f.route(a).action, "manual");
  assert.equal(f.sql("SELECT count(*) AS total FROM catalog_refreshes")[0]?.total, 0);
});

test("a stale catalog is refreshed once", (t) => {
  const f = fixture(t);
  const [a] = f.projects;
  assert.equal(f.importCatalog(a, syntheticCapabilities("capabilities-full.json")).status, 0);
  const db = new DatabaseSync(join(f.state, "relay.sqlite"));
  const row = db.prepare("SELECT catalog FROM catalogs").get() as { catalog: string };
  const catalog = JSON.parse(row.catalog);
  catalog.observedAt -= 8 * 86_400_000;
  db.prepare("UPDATE catalogs SET catalog = ?, imported_at = imported_at - ?").run(JSON.stringify(catalog), 8 * 86_400_000);
  db.close();
  const stale = f.route(a);
  assert.deepEqual([stale.action, stale.reasons], ["refresh_catalog", ["catalog_stale"]]);
  assert.equal(f.importCatalog(a, syntheticCapabilities("capabilities-full.json")).status, 0);
  assert.equal(f.route(a).action, "manual");
});

test("a catalog imported for an empty provider list stops instead of looping", (t) => {
  const f = fixture(t);
  const [a] = f.projects;
  assert.equal(f.importCatalog(a, { providers: [] }).status, 0);
  const decision = f.route(a);
  assert.deepEqual([decision.action, decision.reasons], ["stop", ["no_eligible_route"]]);
});

test("a search keeps the stored import time and does not count as another model's refresh", (t) => {
  const f = fixture(t);
  const [a] = f.projects;
  assert.equal(f.importCatalog(a, f.shortRaw()).status, 0);
  const before = f.sql("SELECT imported_at, catalog FROM catalogs")[0] as { imported_at: number; catalog: string };
  assert.equal(f.route(a).action, "refresh_catalog");

  // A search for a model that is not hidden does not resolve the short list, and it is no refresh.
  const raw = syntheticCapabilities("capabilities-full.json");
  for (const entry of raw.providers) entry.models = entry.models.filter(({ id }: { id: string }) => id === "gpt-6.1-terra");
  assert.equal(f.importCatalog(a, raw, "--search", "gpt-6.1-terra").status, 0);
  const after = f.sql("SELECT imported_at, catalog FROM catalogs")[0] as { imported_at: number; catalog: string };
  assert.equal(after.imported_at, before.imported_at);
  assert.equal(JSON.parse(after.catalog).observedAt, JSON.parse(before.catalog).observedAt);
  const again = f.route(a);
  assert.deepEqual([again.action, again.reasons], ["refresh_catalog", ["catalog_short_list"]]);
});

test("a search keeps the stored client versions", (t) => {
  const f = fixture(t);
  const [a] = f.projects;
  assert.equal(f.importCatalog(a, f.shortRaw(), "--t3-version", "0.1.16", "--codex-version", "1.2.3",
    "--opencode-version", "2.5.1").status, 0);
  assert.equal(f.importCatalog(a, syntheticCapabilities("capabilities-search.json"), "--search", "gpt-6.3-astra").status, 0);
  const stored = f.sql("SELECT versions FROM catalogs")[0] as { versions: string };
  assert.deepEqual(JSON.parse(stored.versions), { t3: "0.1.16", codex: "1.2.3", opencode: "2.5.1" });
});

test("a search without a current stored catalog is rejected", (t) => {
  const f = fixture(t);
  const result = f.importCatalog(f.projects[0], syntheticCapabilities("capabilities-search.json"), "--search", "gpt-6.3-astra");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /current stored catalog/);
});
