import { createHash } from "node:crypto";
import { accessSync, constants, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { RejectedRoute } from "../core/attempts.ts";
import { catalogSchema, type Catalog, type Decision, type Request, type ResolvedRoute } from "../core/types.ts";
import { usageSnapshotSchema, type UsageSnapshot } from "../core/usage.ts";
import type { ClientVersions } from "../adapters/t3/catalog.ts";
import type { Checkout } from "./checkout.ts";
import { type GitFingerprint } from "./git-fingerprint.ts";

export function defaultStateDirectory(): string {
  return join(homedir(), ".local", "state", "model-routing");
}

export class StateError extends Error {
  constructor(publicReason: string) {
    super(publicReason);
  }
}

function stateError(error: unknown): StateError {
  if (error instanceof StateError) return error;
  if (error instanceof Error && "errcode" in error && typeof error.errcode === "number") {
    switch (error.errcode & 255) {
      case 5: case 6: return new StateError("state_busy");
      case 11: case 26: return new StateError("state_corrupt");
      case 3: case 8: case 14: return new StateError("state_unwritable");
    }
  }
  if (error instanceof Error && "code" in error && error.code !== "ERR_SQLITE_ERROR") {
    return new StateError("state_unwritable");
  }
  return new StateError("state_unavailable");
}

const schema = `
  CREATE TABLE IF NOT EXISTS decisions (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, category TEXT NOT NULL,
    created_at INTEGER NOT NULL, decision TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS slots (
    decision_id TEXT PRIMARY KEY REFERENCES decisions(id), checkout_id TEXT NOT NULL,
    checkout_path TEXT NOT NULL, writer INTEGER NOT NULL, outside_git INTEGER NOT NULL,
    shared INTEGER NOT NULL DEFAULT 1 CHECK (shared IN (0, 1))
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS shared_writer ON slots(checkout_id) WHERE writer = 1;
  CREATE UNIQUE INDEX IF NOT EXISTS outside_git_child ON slots(checkout_id) WHERE outside_git = 1;
  CREATE TABLE IF NOT EXISTS attempts (
    decision_id TEXT NOT NULL REFERENCES decisions(id), sequence INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('started', 'rejected')), route TEXT NOT NULL,
    PRIMARY KEY (decision_id, sequence)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS lifecycles (
    decision_id TEXT PRIMARY KEY REFERENCES decisions(id), data TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS reports (
    decision_id TEXT NOT NULL REFERENCES lifecycles(decision_id), sequence INTEGER NOT NULL,
    kind TEXT NOT NULL, digest TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY (decision_id, sequence)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS catalogs (
    host TEXT NOT NULL, project_id TEXT NOT NULL, imported_at INTEGER NOT NULL,
    catalog TEXT NOT NULL, versions TEXT NOT NULL, PRIMARY KEY (host, project_id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS catalog_refreshes (
    host TEXT NOT NULL, project_id TEXT NOT NULL, signature TEXT NOT NULL, requested_at INTEGER NOT NULL,
    PRIMARY KEY (host, project_id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS epochs (
    checkout_id TEXT PRIMARY KEY, epoch INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS provider_disables (
    provider TEXT PRIMARY KEY, until INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS provider_usage (
    provider TEXT NOT NULL, source TEXT NOT NULL, observed_at INTEGER NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (provider, source)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS metered_offers (
    decision_id TEXT PRIMARY KEY, request_hash TEXT NOT NULL, route TEXT NOT NULL, created_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0 CHECK (used IN (0, 1))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS metered_spend (
    decision_id TEXT NOT NULL, sequence INTEGER NOT NULL, provider TEXT NOT NULL, usd REAL NOT NULL,
    started_at INTEGER NOT NULL, PRIMARY KEY (decision_id, sequence)
  ) STRICT;
`;

export type Lifecycle = {
  phase: "offered" | "running" | "refresh" | "held" | "closed" | "released";
  route: ResolvedRoute;
  attempt: number;
  sequence: number;
  requestHash: string;
  policyVersion?: string;
  fingerprint?: GitFingerprint;
  pending?: "invalid_request" | "dispatch_rejected" | "unavailable" | "quality_failure";
  observedModel?: "confirmed" | "mismatched" | "unobserved";
  optionsRejectedAt?: number;
  refreshRequested?: string;
  refreshed?: string;
  hold?: "unknown" | "permission_denied";
  /** The phase before an unknown outcome held the decision. A launch that was never confirmed can still start. */
  heldFrom?: "offered" | "running";
};

export type StoredCatalog = { catalog: Catalog; importedAt: number; versions: ClientVersions };

/** A request's identity. A metered confirmation is not part of it, so a confirmed request matches its offer. */
export function requestHash(request: Request, checkoutId: string): string {
  const { confirm: _confirm, ...identity } = request;
  return createHash("sha256").update(JSON.stringify({ ...identity, project: checkoutId })).digest("hex");
}

export type MeteredOffer = { requestHash: string; route: ResolvedRoute; createdAt: number; used: boolean };

/** Local midnight before `now`, where the daily metered budget starts. */
export function startOfDay(now: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

export type Reservation = { access: "read" | "write"; isolation: "shared" | "worktree"; maxChildren: number };
type DecisionRecord = {
  id: string; checkout: Checkout; category: string; now: number; decision: Decision;
  reservation?: Reservation;
  request?: Request;
  fingerprint?: GitFingerprint;
};

function containsPath(parent: string, child: string): boolean {
  const offset = relative(parent, child);
  return !isAbsolute(offset) && offset !== ".." && !offset.startsWith(`..${sep}`);
}

export function needsFingerprint(checkout: Checkout, reservation?: Reservation): boolean {
  return checkout.git && reservation?.access === "read" && reservation.isolation === "shared";
}

// State is used inside the synchronous BEGIN IMMEDIATE scope owned by withState.
export class State {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  recordDecision({ id, checkout, category, now, reservation, decision, request, fingerprint }: DecisionRecord): Decision {
    const shared = reservation?.isolation === "shared";
    const writer = shared && reservation?.access === "write";
    if (decision.action === "delegate") {
      const denied = !reservation ? "slot_required" : this.#slotConflict(checkout, reservation);
      if (denied) decision = { action: "stop", reasons: [denied], excluded: [] };
    }
    if (decision.action === "delegate" && needsFingerprint(checkout, reservation) && !fingerprint) {
      decision = { action: "stop", reasons: ["fingerprint_unavailable"], excluded: [] };
    }
    this.#db.prepare("INSERT INTO decisions VALUES (?, ?, ?, ?, ?)")
      .run(id, checkout.id, category, now, JSON.stringify(decision));
    if (decision.action === "delegate") {
      this.#db.prepare("INSERT INTO slots VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, checkout.id, checkout.path, Number(writer), Number(!checkout.git), Number(shared));
      if (writer) this.#bumpEpoch(checkout.id);
      if (request && decision.route) {
        this.#db.prepare("INSERT INTO lifecycles VALUES (?, ?)").run(id, JSON.stringify({
          phase: "offered", route: decision.route, attempt: 1, sequence: 0,
          requestHash: requestHash(request, checkout.id), policyVersion: decision.policyVersion, fingerprint,
        } satisfies Lifecycle));
      }
    }
    return decision;
  }

  #slotConflict(checkout: Checkout, { access, isolation, maxChildren }: Reservation): string | undefined {
    if (!checkout.git) {
      const occupied = this.#db.prepare("SELECT checkout_path FROM slots WHERE outside_git = 1").all();
      if (occupied.some(({ checkout_path }) => {
        const path = checkout_path as string;
        return containsPath(path, checkout.path) || containsPath(checkout.path, path);
      })) return "outside_git_child_limit";
    }
    if (checkout.git && isolation === "shared") {
      const occupied = this.#db.prepare(
        "SELECT 1 FROM slots WHERE checkout_id = ? AND shared = 1 AND (? = 1 OR writer = 1) LIMIT 1",
      ).get(checkout.id, Number(access === "write"));
      if (occupied) return "checkout_in_use";
    }
    if (isolation === "shared") {
      // A directory outside Git overlaps any Git checkout inside it (or around it), in either order.
      const mixed = this.#db.prepare("SELECT checkout_path FROM slots WHERE shared = 1 AND outside_git = ?")
        .all(Number(checkout.git));
      if (mixed.some(({ checkout_path }) => {
        const path = checkout_path as string;
        return containsPath(path, checkout.path) || containsPath(checkout.path, path);
      })) return "checkout_in_use";
    }
    const count = this.#db.prepare("SELECT count(*) AS total FROM slots").get()?.total as number;
    return count >= Math.min(maxChildren, 2) ? "child_limit" : undefined;
  }

  recordAttempt(id: string, sequence: number, kind: "started" | "rejected", route: ResolvedRoute,
    cause?: RejectedRoute["cause"], now = Date.now()): void {
    this.#db.prepare("INSERT INTO attempts VALUES (?, ?, ?, ?)")
      .run(id, sequence, kind, JSON.stringify(cause ? { ...route, cause } : route));
    // Relay can't see actual spend, so a started metered attempt counts at the policy's estimate.
    if (kind === "started" && route.usd !== undefined) {
      this.#db.prepare("INSERT OR IGNORE INTO metered_spend VALUES (?, ?, ?, ?, ?)")
        .run(id, sequence, route.provider, route.usd, now);
    }
  }

  /** Estimated metered spend started since local midnight, and within one decision when an ID is given. */
  meteredSpent(now: number, decisionId?: string): { day: Record<string, number>; decision: Record<string, number> } {
    const totals = (rows: Array<Record<string, unknown>>) =>
      Object.fromEntries(rows.map(({ provider, usd }) => [provider as string, usd as number]));
    const day = totals(this.#db.prepare(
      "SELECT provider, sum(usd) AS usd FROM metered_spend WHERE started_at >= ? GROUP BY provider",
    ).all(startOfDay(now)));
    const decision = decisionId ? totals(this.#db.prepare(
      "SELECT provider, sum(usd) AS usd FROM metered_spend WHERE decision_id = ? GROUP BY provider",
    ).all(decisionId)) : {};
    return { day, decision };
  }

  saveMeteredOffer(id: string, hash: string, route: ResolvedRoute, now: number): void {
    this.#db.prepare("INSERT OR REPLACE INTO metered_offers VALUES (?, ?, ?, ?, 0)").run(id, hash, JSON.stringify(route), now);
  }

  meteredOffer(id: string): MeteredOffer | undefined {
    const row = this.#db.prepare("SELECT request_hash, route, created_at, used FROM metered_offers WHERE decision_id = ?").get(id);
    return row && { requestHash: row.request_hash as string, route: JSON.parse(row.route as string) as ResolvedRoute,
      createdAt: row.created_at as number, used: row.used === 1 };
  }

  useMeteredOffer(id: string): void {
    this.#db.prepare("UPDATE metered_offers SET used = 1 WHERE decision_id = ?").run(id);
  }

  /** Keeps the newest reading per provider and source. An older reading never replaces a newer one. */
  saveUsage(snapshot: UsageSnapshot): void {
    this.#db.prepare(`INSERT INTO provider_usage VALUES (?, ?, ?, ?)
      ON CONFLICT(provider, source) DO UPDATE SET observed_at = excluded.observed_at, data = excluded.data
      WHERE excluded.observed_at > provider_usage.observed_at`)
      .run(snapshot.provider, snapshot.source, snapshot.observedAt, JSON.stringify(snapshot));
  }

  usage(): UsageSnapshot[] {
    return this.#db.prepare("SELECT data FROM provider_usage ORDER BY provider, source").all().flatMap(({ data }) => {
      const parsed = usageSnapshotSchema.safeParse(JSON.parse(data as string));
      return parsed.success ? [parsed.data] : [];
    });
  }

  attempts(id: string, kind: "started" | "rejected"): RejectedRoute[] {
    return this.#db.prepare("SELECT route FROM attempts WHERE decision_id = ? AND kind = ? ORDER BY sequence")
      .all(id, kind).map(({ route }) => JSON.parse(route as string) as RejectedRoute);
  }

  decisionProject(id: string): string | undefined {
    return this.#db.prepare("SELECT project_id FROM decisions WHERE id = ?").get(id)?.project_id as string | undefined;
  }

  lifecycle(id: string): Lifecycle | undefined {
    const row = this.#db.prepare("SELECT data FROM lifecycles WHERE decision_id = ?").get(id);
    return row && JSON.parse(row.data as string) as Lifecycle;
  }

  slot(id: string): { checkoutId: string; path: string; isolation: "shared" | "worktree" } | undefined {
    const row = this.#db.prepare(
      "SELECT checkout_id AS checkoutId, checkout_path AS path, shared FROM slots WHERE decision_id = ?",
    ).get(id);
    return row && { checkoutId: row.checkoutId as string, path: row.path as string,
      isolation: row.shared === 1 ? "shared" : "worktree" };
  }

  slots() {
    return this.#db.prepare(`
      SELECT s.decision_id AS decisionId, s.checkout_id AS checkoutId, s.checkout_path AS checkoutPath, s.writer,
        s.outside_git AS outsideGit, d.created_at AS createdAt, l.data
      FROM slots s JOIN decisions d ON d.id = s.decision_id
      LEFT JOIN lifecycles l ON l.decision_id = s.decision_id ORDER BY d.created_at, d.id
    `).all().map(({ data, writer, outsideGit, checkoutId, ...slot }) => ({
      ...slot, checkoutId: checkoutId as string, writer: writer === 1, outsideGit: outsideGit === 1,
      phase: data ? (JSON.parse(data as string) as Lifecycle).phase : "reserved",
    }));
  }

  report(id: string, sequence: number): { digest: string; result: string } | undefined {
    return this.#db.prepare("SELECT digest, result FROM reports WHERE decision_id = ? AND sequence = ?")
      .get(id, sequence) as { digest: string; result: string } | undefined;
  }

  saveReport(id: string, lifecycle: Lifecycle, kind: string, digest: string, result: object): void {
    this.#db.prepare("INSERT INTO reports VALUES (?, ?, ?, ?, ?)")
      .run(id, lifecycle.sequence, kind, digest, JSON.stringify(result));
    this.#saveLifecycle(id, lifecycle);
    if (lifecycle.phase === "closed") this.#deleteSlot(id);
  }

  release(id: string): boolean {
    const lifecycle = this.lifecycle(id);
    if (lifecycle && lifecycle.phase !== "closed") {
      this.#saveLifecycle(id, { ...lifecycle, phase: "released" });
    }
    const removed = this.#deleteSlot(id);
    return removed || lifecycle !== undefined;
  }

  #saveLifecycle(id: string, lifecycle: Lifecycle): void {
    this.#db.prepare("UPDATE lifecycles SET data = ? WHERE decision_id = ?").run(JSON.stringify(lifecycle), id);
  }

  #deleteSlot(id: string): boolean {
    const row = this.#db.prepare("SELECT checkout_id, writer FROM slots WHERE decision_id = ?").get(id);
    if (row?.writer === 1) this.#bumpEpoch(row.checkout_id as string);
    return this.#db.prepare("DELETE FROM slots WHERE decision_id = ?").run(id).changes !== 0;
  }

  /**
   * Counts how often a shared writer took or released a checkout. A reader's isolation and fingerprint are
   * prepared outside the transaction, and they are still valid only if this count is unchanged.
   */
  epoch(checkoutId: string): number {
    const row = this.#db.prepare("SELECT epoch FROM epochs WHERE checkout_id = ?").get(checkoutId);
    return (row?.epoch as number | undefined) ?? 0;
  }

  #bumpEpoch(checkoutId: string): void {
    this.#db.prepare(`INSERT INTO epochs VALUES (?, 1)
      ON CONFLICT(checkout_id) DO UPDATE SET epoch = epoch + 1`).run(checkoutId);
  }

  catalog(host: string, projectId: string): StoredCatalog | undefined {
    const row = this.#db.prepare("SELECT imported_at, catalog, versions FROM catalogs WHERE host = ? AND project_id = ?")
      .get(host, projectId);
    if (!row) return undefined;
    try {
      const catalog = catalogSchema.parse(JSON.parse(row.catalog as string));
      return { catalog, importedAt: row.imported_at as number, versions: JSON.parse(row.versions as string) as ClientVersions };
    } catch {
      return undefined;
    }
  }

  saveCatalog(host: string, projectId: string, catalog: Catalog, versions: ClientVersions, importedAt: number): void {
    this.#db.prepare("INSERT OR REPLACE INTO catalogs VALUES (?, ?, ?, ?, ?)")
      .run(host, projectId, importedAt, JSON.stringify(catalog), JSON.stringify(versions));
  }

  refreshTicket(host: string, projectId: string): { signature: string; requestedAt: number } | undefined {
    const row = this.#db.prepare("SELECT signature, requested_at FROM catalog_refreshes WHERE host = ? AND project_id = ?")
      .get(host, projectId);
    return row && { signature: row.signature as string, requestedAt: row.requested_at as number };
  }

  saveRefreshTicket(host: string, projectId: string, signature: string, requestedAt: number): void {
    this.#db.prepare("INSERT OR REPLACE INTO catalog_refreshes VALUES (?, ?, ?, ?)").run(host, projectId, signature, requestedAt);
  }

  clearRefreshTicket(host: string, projectId: string): void {
    this.#db.prepare("DELETE FROM catalog_refreshes WHERE host = ? AND project_id = ?").run(host, projectId);
  }

  enableProvider(provider: string): void {
    this.#db.prepare("DELETE FROM provider_disables WHERE provider = ?").run(provider);
  }

  disabledUntil(now: number): Record<string, number> {
    return Object.fromEntries(this.#db.prepare("SELECT provider, until FROM provider_disables WHERE until > ?")
      .all(now).map(({ provider, until }) => [provider as string, until as number]));
  }

  disableProvider(provider: string, until: number, source: "manual" | "automatic"): void {
    this.#db.prepare(`INSERT INTO provider_disables VALUES (?, ?)
      ON CONFLICT(provider) DO UPDATE
      SET until = CASE WHEN ? = 1 THEN excluded.until ELSE max(until, excluded.until) END
    `).run(provider, until, Number(source === "manual"));
  }
}

export function withState<T>(directory: string, run: (state: State) => T): T {
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    accessSync(directory, constants.W_OK);
    const db = new DatabaseSync(join(directory, "relay.sqlite"), {
      timeout: 1000, enableForeignKeyConstraints: true,
    });
    try {
      db.exec("PRAGMA secure_delete = ON; BEGIN IMMEDIATE");
      db.exec(schema);
      if (!db.prepare("PRAGMA table_info(slots)").all().some(({ name }) => name === "shared")) {
        db.exec("ALTER TABLE slots ADD COLUMN shared INTEGER NOT NULL DEFAULT 1 CHECK (shared IN (0, 1))");
      }
      const result = run(new State(db));
      db.exec("COMMIT");
      return result;
    } finally {
      db.close();
    }
  } catch (error) {
    throw stateError(error);
  }
}
