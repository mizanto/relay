import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { parseArgs } from "node:util";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { defaultHost } from "../cli/catalog-source.ts";
import { readPolicy } from "../cli/policy-file.ts";
import { defaultStateDirectory } from "../cli/state.ts";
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
  const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  const tools = relayTools({ policyPath, directory, host });
  const server = new McpServer({ name: "relay", version });
  let routeDescription = "Store a routing decision for an allowlisted T3 project and return its dispatch arguments when eligible.";
  routeDescription += " Send either category or profile with complexity (simple, normal, or complex).";
  try {
    const policy = readPolicy(policyPath);
    const categories = Object.keys(policy.tasks);
    routeDescription += ` Valid category IDs: ${categories.join(", ")}.`;
    const profiles = Object.entries(policy.profiles ?? {});
    if (profiles.length > 0) {
      routeDescription += "\nExperimental profiles:\n" + profiles.map(([name, { description, simple, normal, complex }]) =>
        `${name}: ${description} (simple=${simple}, normal=${normal}, complex=${complex})`).join("\n");
    }
  } catch {
    // Calls report invalid_policy if the policy is still unreadable.
  }
  server.registerTool("relay_route", {
    description: routeDescription,
    inputSchema: requestSchema,
  }, tools.route);
  server.registerTool("relay_report", {
    description: "Apply the next report to a Relay decision and return its updated routing action. "
      + 'To decline a proposed attempt and free its slot, report kind "cancelled" with the next sequence and that attempt number.',
    inputSchema: reportInput,
  }, tools.report);
  server.registerTool("relay_status", {
    description: "Read occupied Relay slots and provider disable times.",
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
