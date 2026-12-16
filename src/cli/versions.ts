import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { versionPattern, type ClientVersions } from "../adapters/t3/catalog.ts";

export const clientNames = ["t3", "codex", "claude", "opencode"] as const;

/** Runs only `<client> --version` and keeps the version number. */
export function detectClientVersions(overrides: ClientVersions = {}): ClientVersions {
  const versions = { ...overrides };
  for (const name of clientNames) {
    if (versions[name] !== undefined) continue;
    const result = spawnSync(name, ["--version"], { encoding: "utf8", timeout: 5000 });
    if (result.error || result.status !== 0) continue;
    const version = /\d+\.\d+\.\d+[0-9A-Za-z.+_-]*/.exec(result.stdout)?.[0];
    if (version && versionPattern.test(version)) versions[name] = version;
  }
  return versions;
}

export function relayVersion(): string {
  return JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
}
