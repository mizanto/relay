import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { readPolicy } from "../../src/cli/policy-file.ts";

const cli = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));
const mcp = fileURLToPath(new URL("../../dist/mcp/main.js", import.meta.url));

async function connect(t: TestContext, args: string[]) {
  const child = spawn(process.execPath, [mcp, ...args], { env: { ...process.env, PATH: "/usr/bin:/bin" } });
  let diagnostics = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { diagnostics += chunk; });
  t.after(() => { child.kill(); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let nextId = 0;
  const send = (method: string, params: object, id?: number) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  };
  const request = async (method: string, params: object = {}) => {
    const id = ++nextId;
    send(method, params, id);
    const line = await lines.next();
    assert.ok(!line.done, diagnostics || "MCP server closed before replying");
    const message = JSON.parse(line.value);
    assert.equal(message.id, id);
    assert.equal(message.jsonrpc, "2.0");
    return message;
  };
  const handshake = await request("initialize", {
    protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "relay-test", version: "1.0.0" },
  });
  assert.equal(handshake.result.protocolVersion, "2025-11-25");
  assert.equal(handshake.result.serverInfo.name, "relay");
  send("notifications/initialized", {});
  const call = async (name: string, args: object = {}) => (await request("tools/call", { name, arguments: args })).result;
  const result = async (name: string, args?: object) => {
    const response = await call(name, args);
    assert.ok(!response.isError, JSON.stringify(response));
    assert.deepEqual(JSON.parse(response.content[0].text), response.structuredContent);
    return response.structuredContent;
  };
  return { request, call, result };
}

test("stdio tools share a stored decision and enforce the writer limit across processes", { timeout: 15_000 }, async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "relay-mcp-")));
  t.after(() => { rmSync(root, { recursive: true, force: true }); });
  const project = join(root, "project");
  const nested = join(project, "nested");
  const outsider = join(root, "other");
  mkdirSync(nested, { recursive: true });
  mkdirSync(outsider);
  execFileSync("git", ["init", "-q", project]);
  const verified = new Date().toISOString().slice(0, 10);
  const allowProject = (path: string) => writeFileSync(join(root, "hosts.toml"),
    `allowed_projects = [${JSON.stringify(path)}]
[t3.instances.codex]
provider = "openai"
sign_in = "subscription"
billing = "included_only"
verified_on = ${verified}
[t3.instances.claude]
provider = "anthropic"
sign_in = "subscription"
billing = "included_only"
verified_on = ${verified}
`);
  allowProject(project);
  const policy = join(root, "policy.toml");
  copyFileSync(new URL("../../config/policy.toml", import.meta.url), policy);
  const args = ["--policy", policy, "--state-dir", join(root, "state")];
  const input = readFileSync(new URL("../fixtures/t3/capabilities-full.json", import.meta.url));
  execFileSync(process.execPath, [cli, "catalog", "import", "--project", project, ...args], { input });
  const [first, second] = await Promise.all([connect(t, args), connect(t, args)]);
  const list = (await first.request("tools/list")).result.tools;
  assert.deepEqual(list.map(({ name }: { name: string }) => name).sort(),
    ["relay_check", "relay_report", "relay_route", "relay_status"]);
  const currentPolicy = readPolicy(policy);
  const categories = Object.keys(currentPolicy.tasks);
  assert.equal(categories.length, 36);
  const { description, inputSchema } = list.find(({ name }: { name: string }) => name === "relay_route");
  for (const category of categories) assert.ok(description.split(/\W+/).includes(category), category);
  for (const { name, inputSchema: schema } of list) {
    assert.equal(schema.type, "object", name);
    // Some clients reject a tool whose root schema is a union or drop its fields.
    for (const keyword of ["anyOf", "oneOf", "allOf"]) assert.ok(!(keyword in schema), `${name}: ${keyword}`);
  }
  for (const field of ["category", "profile", "complexity"]) {
    assert.ok(field in inputSchema.properties, field);
    assert.ok(!inputSchema.required.includes(field), field);
  }
  assert.deepEqual(inputSchema.properties.complexity.enum, ["simple", "normal", "complex"]);
  assert.deepEqual([...inputSchema.required].sort(), ["access", "depth", "needs", "project", "risk", "size"]);
  assert.equal(inputSchema.additionalProperties, false);
  for (const [profile, { description: summary, normal }] of Object.entries(currentPolicy.profiles ?? {})) {
    assert.ok(description.includes(profile), profile);
    assert.ok(description.includes(summary), summary);
    assert.ok(description.includes(`normal=${normal}`), normal);
  }
  assert.equal(Object.keys(currentPolicy.profiles ?? {}).length, 7);
  const check = await first.result("relay_check", { project });
  assert.equal(check.ok, true);
  assert.ok(check.checks.some(({ name, status }: { name: string; status: string }) => name === "state" && status === "ok"));
  const request = { category: "implement_feature", size: "normal", risk: "normal",
    access: "write", needs: [], project, depth: 0 };
  const malformed = await first.call("relay_route", { ...request, policyPath: join(root, "other.toml") });
  assert.equal(malformed.isError, true);
  const forbidden = await first.call("relay_route", { ...request, project: outsider });
  assert.equal(forbidden.isError, true);
  assert.deepEqual((await first.result("relay_status")).slots, []);

  const unknown = await first.result("relay_route", { ...request, category: "another_task" });
  assert.equal(unknown.action, "stop");
  assert.deepEqual(unknown.reasons, ["unknown_category"]);
  assert.deepEqual(unknown.categories, categories);
  assert.deepEqual((await first.result("relay_status")).slots, []);
  using db = new DatabaseSync(join(root, "state", "relay.sqlite"), { readOnly: true });
  assert.equal(db.prepare("SELECT category FROM decisions WHERE id = ?").get(unknown.decisionId)?.category, "unknown");
  const lifecycle = db.prepare("SELECT 1 FROM lifecycles WHERE decision_id = ?");
  assert.equal(lifecycle.get(unknown.decisionId), undefined);

  const { category: _category, ...common } = request;
  const byProfile = { ...common, profile: "engineer", complexity: "normal" };
  const count = (table: "decisions" | "lifecycles") => db.prepare(`SELECT count(*) AS total FROM ${table}`).get()?.total;
  const decisionCount = count("decisions");
  const lifecycleCount = count("lifecycles");
  for (const invalid of [
    { ...byProfile, profile: "unknown", depth: 1, manualSelection: true },
    common,
    { ...common, complexity: "normal" },
    { ...common, profile: "engineer" },
    { ...byProfile, category: "implement_feature" },
    { ...request, complexity: "normal" },
  ]) {
    const response = await first.call("relay_route", invalid);
    assert.equal(response.isError, true);
    const cliResult = spawnSync(process.execPath, [cli, "route", ...args],
      { input: JSON.stringify(invalid), encoding: "utf8" });
    assert.equal(cliResult.status, 1, cliResult.stdout);
    assert.match(cliResult.stderr, /Invalid request/i);
    if ("profile" in invalid && invalid.profile === "unknown") {
      assert.deepEqual(response.structuredContent.reasons, ["invalid_request"]);
      assert.deepEqual(JSON.parse(cliResult.stdout).reasons, ["invalid_request"]);
    }
  }
  assert.equal(count("decisions"), decisionCount);
  assert.equal(count("lifecycles"), lifecycleCount);
  assert.deepEqual((await first.result("relay_status")).slots, []);

  const decisions = await Promise.all([first.result("relay_route", request), second.result("relay_route", request)]);
  const winner = decisions.find(({ action }) => action === "delegate");
  assert.ok(winner);
  assert.deepEqual(decisions.map(({ action }) => action).sort(), ["delegate", "stop"]);
  assert.deepEqual(decisions.find(({ action }) => action === "stop").reasons, ["checkout_in_use"]);
  const decisionId = winner.decisionId;
  assert.deepEqual((await second.result("relay_status")).slots.map((slot: { decisionId: string }) => slot.decisionId), [decisionId]);
  assert.deepEqual(await second.result("relay_report", { decisionId, report: { sequence: 1, attempt: 1, kind: "started" } }),
    { action: "wait", reason: "started", attempt: 1 });
  assert.deepEqual(await first.result("relay_report", {
    decisionId, report: {
      sequence: 2, attempt: 1, kind: "t3_result", check: "passed",
      result: { status: "completed", executedModel: winner.route.model, text: "ignored" },
    },
  }), { action: "close", reason: "passed", observedModel: "confirmed" });
  assert.deepEqual((await second.result("relay_status")).slots, []);

  const roleDecision = await first.result("relay_route", byProfile);
  assert.equal(roleDecision.action, "delegate");
  assert.equal(roleDecision.profile, "engineer");
  assert.equal(roleDecision.category, "implement_feature");
  assert.equal(db.prepare("SELECT category FROM decisions WHERE id = ?").get(roleDecision.decisionId)?.category,
    roleDecision.category);
  assert.deepEqual(roleDecision.route, winner.route);
  const escalation = await second.result("relay_report", {
    decisionId: roleDecision.decisionId, report: {
      sequence: 1, attempt: 1, kind: "t3_result", check: "failed", request: byProfile,
      result: { status: "completed", executedModel: roleDecision.route.model },
    },
  });
  assert.equal(escalation.action, "delegate");
  assert.equal(escalation.reason, "quality_failure");
  assert.equal(escalation.route.source, "escalation");
  assert.equal(escalation.route.model, winner.route.model);
  assert.equal(escalation.route.effort, "high");
  assert.equal((await second.result("relay_report", { decisionId: roleDecision.decisionId,
    report: { sequence: 2, attempt: 2, kind: "cancelled" } })).reason, "cancelled");

  const local = JSON.parse(execFileSync(process.execPath, [cli, "route", ...args],
    { input: JSON.stringify({ ...byProfile, depth: 1 }), encoding: "utf8" }));
  assert.deepEqual([local.action, local.profile, local.category], ["direct", "engineer", "implement_feature"]);

  const reader = await first.result("relay_route", { ...request, access: "read", category: "routine_review" });
  assert.equal(reader.action, "delegate");
  assert.equal(reader.dispatch.isolation, "shared");
  assert.equal((await second.result("relay_route", request)).reasons[0], "checkout_in_use");
  const cancel = { decisionId: reader.decisionId, report: { sequence: 1, attempt: 1, kind: "cancelled" } };
  allowProject(nested);
  assert.deepEqual((await first.result("relay_status")).slots, []);
  assert.equal((await second.result("relay_report", cancel)).reason, "project_not_allowed");
  const nestedCheck = await first.result("relay_check", { project: nested });
  assert.equal(nestedCheck.ok, false);
  assert.ok(!nestedCheck.checks.some(({ name }: { name: string }) => name === "catalog"));
  allowProject(project);
  assert.equal((await first.result("relay_status")).slots[0].decisionId, reader.decisionId);
  assert.equal((await second.result("relay_report", cancel)).reason, "cancelled");
  assert.deepEqual((await first.result("relay_status")).slots, []);
  allowProject(nested);
  assert.equal((await second.result("relay_report", cancel)).reason, "project_not_allowed");

  allowProject(project);
  const completed = await first.result("relay_route", { ...request, access: "read", category: "routine_review" });
  assert.equal(completed.action, "delegate");
  const finalReport = {
    decisionId: completed.decisionId, report: {
      sequence: 1, attempt: 1, kind: "t3_result", check: "passed",
      result: { status: "completed", executedModel: completed.route.model },
    },
  };
  const closed = { action: "close", reason: "passed", observedModel: "confirmed" };
  assert.deepEqual(await second.result("relay_report", finalReport), closed);
  assert.deepEqual(await first.result("relay_report", finalReport), { ...closed, duplicate: true });
  assert.deepEqual((await first.result("relay_status")).slots, []);

  const mismatched = await first.result("relay_route", { ...request, access: "read", category: "routine_review" });
  assert.equal(mismatched.action, "delegate");
  assert.deepEqual(await second.result("relay_report", {
    decisionId: mismatched.decisionId, report: {
      sequence: 1, attempt: 1, kind: "t3_result",
      result: { status: "completed", executedModel: "different-model" },
    },
  }), { action: "stop", reason: "model_mismatch", observedModel: "mismatched" });
  assert.deepEqual((await first.result("relay_status")).slots, []);
});


test("stdio starts with an unreadable policy and reports invalid_policy on route calls", { timeout: 15_000 }, async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "relay-mcp-")));
  t.after(() => { rmSync(root, { recursive: true, force: true }); });
  writeFileSync(join(root, "hosts.toml"), `allowed_projects = [${JSON.stringify(root)}]\n`);
  const client = await connect(t, ["--policy", join(root, "missing.toml"), "--state-dir", join(root, "state")]);
  const response = await client.call("relay_route", {
    profile: "reviewer", complexity: "normal", size: "normal", risk: "normal", access: "read", needs: [], project: root, depth: 0,
  });
  assert.equal(response.isError, true);
  assert.equal(response.structuredContent.action, "stop");
  assert.deepEqual(response.structuredContent.reasons, ["invalid_policy"]);
});
