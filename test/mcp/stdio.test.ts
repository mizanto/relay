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
import { syntheticCapabilities } from "../fixtures/synthetic-capabilities.ts";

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
  const input = JSON.stringify(syntheticCapabilities("capabilities-full.json"));
  execFileSync(process.execPath, [cli, "catalog", "import", "--project", project, ...args], { input });
  const [first, second] = await Promise.all([connect(t, args), connect(t, args)]);
  const list = (await first.request("tools/list")).result.tools;
  assert.deepEqual(list.map(({ name }: { name: string }) => name).sort(),
    ["relay_check", "relay_report", "relay_route", "relay_status"]);
  const categories = Object.keys(readPolicy(policy).tasks);
  assert.equal(categories.length, 36);
  const { description, inputSchema } = list.find(({ name }: { name: string }) => name === "relay_route");
  for (const category of categories) assert.ok(description.split(/\W+/).includes(category), category);
  for (const { name, inputSchema: schema } of list) {
    assert.equal(schema.type, "object", name);
    // Some clients reject a tool whose root schema is a union or drop its fields.
    for (const keyword of ["anyOf", "oneOf", "allOf"]) assert.ok(!(keyword in schema), `${name}: ${keyword}`);
  }
  assert.deepEqual([...inputSchema.required].sort(), ["access", "category", "needs", "project", "risk", "size"]);
  const { properties } = inputSchema;
  assert.equal(properties.depth.default, 0);
  assert.equal(properties.depth.description,
    "0 for a thread the user started, even if you plan to delegate. 1 only if you are a delegated child. Defaults to 0.");
  assert.equal(properties.needs.description,
    "Tools the child must have, such as shell. Use an empty list if none. Not a task description.");
  assert.equal(properties.caller.description,
    "Your own instance, model and effort from orchestrator_capabilities, so Relay can answer direct if your model fits.");
  for (const field of ["size", "risk", "access", "independentFrom", "project"]) {
    assert.ok(properties[field].description?.length, field);
  }
  assert.equal(inputSchema.additionalProperties, false);
  assert.ok(!("profile" in inputSchema.properties));
  assert.ok(!("complexity" in inputSchema.properties));
  const hints = [
    "Use analyze_documents for research in outside sources as well as supplied documents.",
    "Use routine_review to check a change or its tests, and verify_review_findings only to confirm findings that a review already reported.",
  ];
  for (const hint of hints) {
    for (const category of hint.match(/\b\w+_\w+\b/g)!) assert.ok(categories.includes(category), category);
  }
  assert.ok(description.endsWith(`Valid category IDs: ${categories.join(", ")}. ${hints.join(" ")}`));
  const check = await first.result("relay_check", { project });
  assert.equal(check.ok, true);
  assert.ok(check.checks.some(({ name, status }: { name: string; status: string }) => name === "state" && status === "ok"));
  const defaultDepth = { category: "implement_feature", size: "normal", risk: "normal",
    access: "write", needs: [], project };
  const request = { ...defaultDepth, depth: 0 };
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
  const count = (table: "decisions" | "lifecycles") => db.prepare(`SELECT count(*) AS total FROM ${table}`).get()?.total;
  const decisionCount = count("decisions");
  const lifecycleCount = count("lifecycles");
  for (const invalid of [
    common,
    { ...common, profile: "engineer", complexity: "normal" },
    { ...request, profile: "engineer" },
    { ...request, complexity: "normal" },
  ]) {
    const response = await first.call("relay_route", invalid);
    assert.equal(response.isError, true);
    const cliResult = spawnSync(process.execPath, [cli, "route", ...args],
      { input: JSON.stringify(invalid), encoding: "utf8" });
    assert.equal(cliResult.status, 1, cliResult.stdout);
    assert.match(cliResult.stderr, /Invalid request/i);
  }
  assert.equal(count("decisions"), decisionCount);
  assert.equal(count("lifecycles"), lifecycleCount);
  assert.deepEqual((await first.result("relay_status")).slots, []);

  const child = await first.result("relay_route", { ...defaultDepth, depth: 1 });
  assert.equal(child.action, "direct");
  assert.deepEqual(child.reasons, ["depth_limit"]);
  assert.deepEqual((await first.result("relay_status")).slots, []);

  const decisions = await Promise.all([first.result("relay_route", defaultDepth), second.result("relay_route", request)]);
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

  for (const [routeRequest, reportRequest] of [[defaultDepth, request], [request, defaultDepth]]) {
    const offered = await first.result("relay_route", routeRequest);
    assert.equal(offered.action, "delegate");
    const rejected = await second.result("relay_report", {
      decisionId: offered.decisionId, report: {
        sequence: 1, attempt: 1, kind: "dispatch_rejected", cause: "model_unavailable", request: reportRequest,
      },
    });
    assert.equal(rejected.action, "delegate");
    assert.equal(rejected.route.source, "fallback");
    assert.equal((await second.result("relay_report", {
      decisionId: offered.decisionId, report: { sequence: 2, attempt: 2, kind: "cancelled" },
    })).reason, "cancelled");
  }
  assert.deepEqual((await second.result("relay_status")).slots, []);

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
    category: "routine_review", size: "normal", risk: "normal", access: "read", needs: [], project: root, depth: 0,
  });
  assert.equal(response.isError, true);
  assert.equal(response.structuredContent.action, "stop");
  assert.deepEqual(response.structuredContent.reasons, ["invalid_policy"]);
});
