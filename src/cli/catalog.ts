import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { catalogSearchIds, importCapabilities, versionPattern, type ClientVersions } from "../adapters/t3/catalog.ts";
import { resolveCheckout } from "./checkout.ts";
import { defaultHost } from "./catalog-source.ts";
import { readHostConfig } from "./host-config.ts";
import { readPolicy } from "./policy-file.ts";
import { defaultStateDirectory, withState } from "./state.ts";
import { commandFailure, printResult, stateDirectoryOption } from "./status.ts";
import { clientNames, detectClientVersions } from "./versions.ts";

function importOptions(args: string[]) {
  try {
    return parseArgs({
      args, allowPositionals: true,
      options: { ...stateDirectoryOption, policy: { type: "string" }, project: { type: "string" }, host: { type: "string" },
        search: { type: "string" }, "t3-version": { type: "string" }, "codex-version": { type: "string" },
        "claude-version": { type: "string" }, "opencode-version": { type: "string" } },
    });
  } catch {
    throw new Error("Invalid catalog arguments");
  }
}

function versionsFrom(values: Record<string, string | boolean | undefined>): ClientVersions {
  const versions: ClientVersions = {};
  for (const key of clientNames) {
    const flag = `${key}-version`;
    const value = values[flag];
    if (value === undefined) continue;
    if (typeof value !== "string" || !versionPattern.test(value)) throw new Error(`Invalid --${flag}`);
    versions[key] = value;
  }
  return versions;
}

export function runCatalog(args: string[]): number {
  try {
    const { values, positionals } = importOptions(args);
    if (positionals.length !== 1 || positionals[0] !== "import") throw new Error("Usage: relay catalog import");
    if (!values.policy || !values.project) throw new Error("relay catalog import requires --policy and --project");
    const overrides = versionsFrom(values);

    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(0, "utf8"));
    } catch {
      throw new Error("Invalid capabilities JSON");
    }
    const policy = readPolicy(values.policy);
    const hosts = readHostConfig(join(dirname(values.policy), "hosts.toml"));
    const instances = Object.fromEntries([
      ...Object.entries(hosts.instances).map(([name, { provider }]) => [provider, name]),
      ...Object.entries(hosts.metered ?? {}).map(([provider, { instance }]) => [provider, instance]),
    ]);
    const checkout = resolveCheckout(values.project);
    const host = values.host ?? defaultHost;
    const versions = detectClientVersions(overrides);
    const now = Date.now();

    // Validation errors must not be mistaken for state errors, so they leave the transaction as data.
    const outcome = withState(values["state-dir"] ?? defaultStateDirectory(), (state) => {
      const stored = state.catalog(host, checkout.id);
      try {
        const imported = importCapabilities(raw, { policy, now, search: values.search, instances,
          previous: values.search ? stored?.catalog : undefined });
        // A search keeps the stored import time, because it refreshed one model and not the catalog.
        const importedAt = values.search && stored ? stored.importedAt : now;
        state.saveCatalog(host, checkout.id, imported.catalog,
          values.search ? stored?.versions ?? {} : versions, importedAt);
        return imported;
      } catch (error) {
        return error instanceof Error ? error : new Error("Invalid capabilities");
      }
    });
    if (outcome instanceof Error) throw outcome;
    const { catalog, diagnostics } = outcome;
    for (const line of diagnostics) console.error(line);
    return printResult({
      action: "imported", host, observedAt: catalog.observedAt, diagnostics, search: catalogSearchIds(catalog, policy),
      providers: catalog.providers.map(({ provider, instance, coverage, models, absent }) =>
        ({ provider, instance, coverage, absent: absent ?? [],
          models: models.map(({ model, efforts, standardSpeed, speedOption }) => ({ model, efforts, standardSpeed, speedOption })) })),
    });
  } catch (error) {
    if (error instanceof Error && error.constructor === Error) {
      console.error(error.message);
      return 1;
    }
    return commandFailure(error, "invalid_arguments");
  }
}
