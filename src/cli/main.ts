#!/usr/bin/env node
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);

if (args.length === 0 || (args.length === 1 && args[0] === "--help")) {
  console.log("Usage: relay [--help | --version]");
} else if (args.length === 1 && args[0] === "--version") {
  const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  console.log(manifest.version);
} else {
  console.error("Unknown arguments. Run relay --help for usage.");
  process.exitCode = 1;
}
