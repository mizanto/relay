import { readFileSync, statSync } from "node:fs";
import { allowsModelId, driverForProvider } from "../adapters/t3/drivers.ts";
import { attestationStatus, type HostConfig } from "../core/billing.ts";
import type { Policy } from "../core/policy.ts";
import { catalogObservedFor, catalogSchema, type Catalog, type Decision } from "../core/types.ts";
import type { Checkout } from "./checkout.ts";
import { projectAllowed } from "./delegation.ts";
import type { State } from "./state.ts";

export function readCatalog(path: string): Catalog | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw new Error("Cannot read catalog");
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("Invalid catalog JSON");
  }
  const catalog = catalogSchema.safeParse(json);
  if (!catalog.success) {
    const issues = catalog.error.issues.map(({ path, message }) => `${path.join(".") || "catalog"}: ${message}`);
    throw new Error(`Invalid catalog: ${issues.join("; ")}`);
  }
  return catalog.data;
}

export const defaultHost = "local";

export type CatalogScope = { host: string; projectId: string };
export type CatalogSource = { catalog?: Catalog; importedAt: number };

/** An explicit --catalog path replaces the stored catalog. Its modification time is the import time. */
export function explicitCatalog(path: string): CatalogSource {
  const catalog = readCatalog(path);
  return { catalog, importedAt: catalog ? Math.floor(statSync(path).mtimeMs) : 0 };
}

export function storedCatalog(state: State, scope: CatalogScope): CatalogSource {
  const stored = state.catalog(scope.host, scope.projectId);
  return { catalog: stored?.catalog, importedAt: stored?.importedAt ?? 0 };
}

/** Filters opt-in providers before selection so an ineligible instance cannot prompt a model search. */
export function routingCatalog(catalog: Catalog, hosts: HostConfig, checkout: Checkout, now: number): Catalog {
  const providers = catalog.providers.flatMap((entry) => {
    const { provider, instance } = entry;
    const driver = driverForProvider(provider);
    if (!driver) return [];
    if (driver.optIn) {
      const projects = driver.metered ? hosts.metered?.[provider]?.projects : hosts.instances[instance]?.projects;
      if (!attestationStatus(hosts, instance, now, provider, driver.metered).current
          || !projects || !projectAllowed({ ...hosts, allowedProjects: projects }, checkout)) return [];
    }
    if (driver.modelPrefix === undefined) return [entry];
    return [{ ...entry, models: entry.models.filter(({ model }) => allowsModelId(driver, model)) }];
  });
  return { ...catalog, providers };
}

export type RefreshHint = { search: string[] };

/**
 * Allows one refresh for each distinct problem. If a catalog was imported after the request and the
 * same problem remains, the decision becomes a stop.
 */
export function boundRefresh(state: State, scope: CatalogScope, decision: Decision, source: CatalogSource,
  policy: Policy, now: number): { decision: Decision; hint?: RefreshHint } {
  const { host, projectId } = scope;
  if (decision.action !== "refresh_catalog") {
    if (decision.route) state.clearRefreshTicket(host, projectId);
    return { decision };
  }
  const hidden = decision.excluded.filter(({ reason }) => reason === "catalog_short_list").map(({ role }) => role).sort();
  const signature = [decision.reasons[0], ...hidden].join(":");
  const ticket = state.refreshTicket(host, projectId);
  // A search counts only for the models it searched for, so an unrelated search is no refresh.
  const importedAt = Math.max(source.importedAt, ...hidden.flatMap((role) => {
    const model = policy.roles[role]?.model;
    return model && source.catalog ? [catalogObservedFor(source.catalog, model)] : [];
  }));
  if (ticket?.signature === signature && importedAt > ticket.requestedAt) {
    return { decision: { ...decision, action: "stop", reasons: ["catalog_refresh_failed"] } };
  }
  if (ticket?.signature !== signature) state.saveRefreshTicket(host, projectId, signature, now);
  const search = [...new Set(hidden.flatMap((role) => policy.roles[role]?.model ?? []))];
  return { decision, hint: search.length ? { search } : undefined };
}
