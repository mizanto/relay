import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const load = (name: string) => JSON.parse(readFileSync(new URL(`../../fixtures/t3/${name}`, import.meta.url), "utf8"));
const contract = load("contract.json") as Record<string, string[] | string>;

// Set T3_ORCHESTRATOR_MCP to a checkout of packages/contracts/src/orchestratorMcp.ts at the pinned revision.
function literals(source: string, start: string): string[] {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `${start} not found`);
  const block = source.slice(from, source.indexOf("]", from));
  return [...block.matchAll(/"([a-z_]+)"/g)].map(([, value]) => value!);
}

test("fixtures cover every pinned status and failure code exactly once", () => {
  const results = load("results.json") as Array<{ name: string; result: { status: string } }>;
  const statuses = results.filter(({ name }) => !name.startsWith("cancel_") && !name.startsWith("completed_"))
    .map(({ result }) => result.status);
  assert.deepEqual(statuses, contract.delegatedTaskStatuses);
  const cancels = results.filter(({ name }) => name.startsWith("cancel_")).map(({ result }) => result.status);
  assert.deepEqual(cancels, contract.cancelStatuses);
  const failures = (load("failures.json") as Array<{ code: string }>).map(({ code }) => code);
  assert.deepEqual(failures, contract.failureCodes);
});

test("fixture lists match the pinned orchestratorMcp.ts when its path is provided", (t) => {
  const path = process.env.T3_ORCHESTRATOR_MCP;
  if (!path) return t.skip("T3_ORCHESTRATOR_MCP is not set");
  const source = readFileSync(path, "utf8");
  assert.deepEqual(literals(source, "export const OrchestratorMcpDelegatedTaskStatus = "), contract.delegatedTaskStatuses);
  assert.deepEqual(literals(source, "export const OrchestratorMcpTerminalDelegatedTaskStatus = "), contract.terminalStatuses);
  assert.deepEqual(literals(source, "export class OrchestratorMcpFailure"), contract.failureCodes);
  assert.deepEqual(literals(source, "export const OrchestratorMcpTaskCancelResult = ").slice(0, 5), contract.cancelStatuses);
});
