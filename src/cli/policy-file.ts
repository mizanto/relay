import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { parsePolicy, type Policy } from "../core/policy.ts";

export function readPolicy(path: string | URL): Policy {
  let input;
  try {
    input = parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("Cannot read or parse policy.toml");
  }
  const policy = parsePolicy(input);
  const issues = Object.entries(policy.providers).flatMap(([provider, { usage }]) => (usage ?? [])
    .filter((source) => !knownUsageSources.includes(source)).map((source) => `providers.${provider}.usage: Unknown usage source ${source}`));
  if (issues.length) throw new Error(issues.join("\n"));
  return policy;
}

/** Usage sources this build can read or ingest. */
export const knownUsageSources = ["codex", "claude_statusline", "t3_logs", "json"];
