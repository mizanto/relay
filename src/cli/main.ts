#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { runRoute } from "./route.ts";

const args = process.argv.slice(2);

if (args.length === 0 || (args.length === 1 && args[0] === "--help")) {
  console.log("Usage: relay [--help | --version]\n       relay route [--json] --policy PATH --catalog PATH [--state-dir PATH]");
} else if (args.length === 1 && args[0] === "--version") {
  const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  console.log(manifest.version);
} else if (args[0] === "route") {
  process.exitCode = runRoute(args.slice(1));
} else {
  console.error("Unknown arguments. Run relay --help for usage.");
  process.exitCode = 1;
}
