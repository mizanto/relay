#!/usr/bin/env node
import { runCheck } from "./check.ts";
import { runCatalog } from "./catalog.ts";
import { runProvider } from "./provider.ts";
import { runReport } from "./report.ts";
import { runStatus } from "./status.ts";
import { runRoute } from "./route.ts";
import { runUsage } from "./usage.ts";
import { relayVersion } from "./versions.ts";

const args = process.argv.slice(2);

if (args.length === 0 || (args.length === 1 && args[0] === "--help")) {
  console.log("Usage: relay [--help | --version]\n       relay route [--json] --policy PATH [--catalog PATH] [--host ID] [--state-dir PATH]\n       relay report ID --policy PATH [--catalog PATH] [--host ID] [--state-dir PATH]\n       relay catalog import --policy PATH --project PATH [--host ID] [--search MODEL] [--t3-version V] [--codex-version V] [--claude-version V] [--opencode-version V] [--state-dir PATH]\n       relay check --policy PATH [--project PATH] [--host ID] [--state-dir PATH]\n       relay status [--policy PATH] [--state-dir PATH]\n       relay release ID [--state-dir PATH]\n       relay provider disable PROVIDER --until TIME [--policy PATH] [--state-dir PATH]\n       relay provider enable PROVIDER [--policy PATH] [--state-dir PATH]\n       relay usage ingest --source claude-statusline|json [--print] [--state-dir PATH]");
} else if (args.length === 1 && args[0] === "--version") {
  console.log(relayVersion());
} else if (args[0] === "route") {
  process.exitCode = runRoute(args.slice(1));
} else if (args[0] === "report") {
  process.exitCode = runReport(args.slice(1));
} else if (args[0] === "status" || args[0] === "release") {
  process.exitCode = runStatus(args.slice(1), args[0] === "release");
} else if (args[0] === "check") {
  process.exitCode = runCheck(args.slice(1));
} else if (args[0] === "catalog") {
  process.exitCode = runCatalog(args.slice(1));
} else if (args[0] === "provider") {
  process.exitCode = runProvider(args.slice(1));
} else if (args[0] === "usage") {
  process.exitCode = runUsage(args.slice(1));
} else {
  console.error("Unknown arguments. Run relay --help for usage.");
  process.exitCode = 1;
}
