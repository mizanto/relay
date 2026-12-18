import { isAbsolute } from "node:path";
import { parseArgs } from "node:util";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { defaultHost } from "../cli/catalog-source.ts";
import { readPolicy } from "../cli/policy-file.ts";
import { defaultStateDirectory } from "../cli/state.ts";
import { relayVersion } from "../cli/versions.ts";
import { requestSchema } from "../core/types.ts";
import { checkInput, relayTools, reportInput, statusInput } from "./tools.ts";

function start() {
  const { values } = parseArgs({
    options: { policy: { type: "string" }, host: { type: "string" }, "state-dir": { type: "string" } },
  });
  const policyPath = values.policy;
  const directory = values["state-dir"] ?? defaultStateDirectory();
  const host = values.host ?? defaultHost;
  if (!policyPath || !isAbsolute(policyPath) || !isAbsolute(directory) || !host.trim()) {
    throw new Error("Relay MCP requires an absolute --policy path, an absolute state directory, and a nonempty host ID");
  }

  // Run read-only client version probes from the installed copy instead of the client's checkout.
  process.chdir(import.meta.dirname);
  const tools = relayTools({ policyPath, directory, host });
  const server = new McpServer({ name: "relay", version: relayVersion() });
  let routeDescription = "Store a routing decision for an allowlisted T3 project and return its dispatch arguments when eligible.";
  try {
    const categories = Object.keys(readPolicy(policyPath).tasks);
    routeDescription += ` Valid category IDs: ${categories.join(", ")}.`;
    routeDescription += " Use analyze_documents for research in outside sources as well as supplied documents. "
      + "Use routine_review to check a change or its tests, and verify_review_findings only to confirm findings that a review already reported.";
  } catch {
    // Calls report invalid_policy if the policy is still unreadable.
  }
  server.registerTool("relay_route", {
    description: routeDescription,
    inputSchema: requestSchema.extend({
      size: requestSchema.shape.size
        .describe("Size of the task, with small reserved for limited work such as a lookup or simple edit."),
      risk: requestSchema.shape.risk
        .describe("Risk of the task, assessed separately from whether an independent opinion is required."),
      access: requestSchema.shape.access
        .describe("Use read for tasks that only inspect the checkout and write for tasks that need to change it."),
      needs: requestSchema.shape.needs
        .describe("Tools the child must have, such as shell. Use an empty list if none. Not a task description."),
      independentFrom: requestSchema.shape.independentFrom
        .describe("The author's provider, supplied only when an independent opinion is required."),
      caller: requestSchema.shape.caller
        .describe("Your own instance, model and effort from orchestrator_capabilities, so Relay can answer direct if your model fits."),
      project: requestSchema.shape.project.describe("The absolute path to the allowlisted checkout root."),
      depth: requestSchema.shape.depth
        .describe("0 for a thread the user started, even if you plan to delegate. 1 only if you are a delegated child. Defaults to 0."),
      confirm: requestSchema.shape.confirm
        .describe("Only after the user agreed in chat to a metered (pay-per-token) route that Relay answered manual with reason "
          + "metered_confirmation: that decision ID, with the same request otherwise. Never set it on your own."),
    }),
  }, tools.route);
  server.registerTool("relay_report", {
    description: "Apply the next report to a Relay decision and return its updated routing action. "
      + 'To decline a proposed attempt and free its slot, report kind "cancelled" with the next sequence and that attempt number.',
    inputSchema: reportInput,
  }, tools.report);
  server.registerTool("relay_status", {
    description: "Read occupied Relay slots, provider disable times, provider usage readings and today's estimated metered spend.",
    inputSchema: statusInput,
  }, tools.status);
  server.registerTool("relay_check", {
    description: "Check Relay's configuration, state, and optionally the catalog for an allowlisted T3 project.",
    inputSchema: checkInput,
  }, tools.check);
  serveStdio(() => server);
}

try {
  start();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
