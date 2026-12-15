import { readFileSync, statSync } from "node:fs";
import { supportedCatalog } from "../adapters/t3/catalog.ts";
import type { Policy } from "../core/policy.ts";
import { catalogSchema, type Catalog, type Decision } from "../core/types.ts";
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
  return { catalog: catalog && supportedCatalog(catalog), importedAt: catalog ? Math.floor(statSync(path).mtimeMs) : 0 };
}

export function storedCatalog(state: State, scope: CatalogScope): CatalogSource {
  const stored = state.catalog(scope.host, scope.projectId);
  return { catalog: stored && supportedCatalog(stored.catalog), importedAt: stored?.importedAt ?? 0 };
}

export type RefreshHint = { search: string[] };

/**
 * Allows one refresh for each distinct problem. If a catalog was imported after the request and the
 * same problem remains, the decision becomes a stop.
 */
export function boundRefresh(state: State, scope: CatalogScope, decision: Decision, importedAt: number,
  policy: Policy, now: number): { decision: Decision; hint?: RefreshHint } {
  const { host, projectId } = scope;
  if (decision.action !== "refresh_catalog") {
    if (decision.route) state.clearRefreshTicket(host, projectId);
    return { decision };
  }
  const hidden = decision.excluded.filter(({ reason }) => reason === "catalog_short_list").map(({ role }) => role).sort();
  const signature = [decision.reasons[0], ...hidden].join(":");
  const ticket = state.refreshTicket(host, projectId);
  if (ticket?.signature === signature && importedAt > ticket.requestedAt) {
    return { decision: { ...decision, action: "stop", reasons: ["catalog_refresh_failed"] } };
  }
  if (ticket?.signature !== signature) state.saveRefreshTicket(host, projectId, signature, now);
  const search = [...new Set(hidden.flatMap((role) => policy.roles[role]?.model ?? []))];
  return { decision, hint: search.length ? { search } : undefined };
}
