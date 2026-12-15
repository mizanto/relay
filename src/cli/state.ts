import { accessSync, constants, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Decision, ResolvedRoute } from "../core/types.ts";
import type { Checkout } from "./checkout.ts";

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
    checkout_path TEXT NOT NULL, writer INTEGER NOT NULL, outside_git INTEGER NOT NULL
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS shared_writer ON slots(checkout_id) WHERE writer = 1;
  CREATE UNIQUE INDEX IF NOT EXISTS outside_git_child ON slots(checkout_id) WHERE outside_git = 1;
  CREATE TABLE IF NOT EXISTS attempts (
    decision_id TEXT NOT NULL REFERENCES decisions(id), sequence INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('started', 'rejected')), route TEXT NOT NULL,
    PRIMARY KEY (decision_id, sequence)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS provider_disables (
    provider TEXT PRIMARY KEY, until INTEGER NOT NULL
  ) STRICT;
`;

type Reservation = { access: "read" | "write"; isolation: "shared" | "worktree"; maxChildren: number };
type DecisionRecord = {
  id: string; checkout: Checkout; category: string; now: number; decision: Decision;
  reservation?: Reservation;
};

// State is used inside the synchronous BEGIN IMMEDIATE scope owned by withState.
export class State {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  recordDecision({ id, checkout, category, now, reservation, decision }: DecisionRecord): Decision {
    const writer = reservation?.access === "write" && reservation.isolation === "shared";
    if (decision.action === "delegate") {
      const denied = !reservation ? "slot_required" : this.#slotConflict(checkout, writer, reservation.maxChildren);
      if (denied) decision = { action: "stop", reasons: [denied], excluded: [] };
    }
    this.#db.prepare("INSERT INTO decisions VALUES (?, ?, ?, ?, ?)")
      .run(id, checkout.id, category, now, JSON.stringify(decision));
    if (decision.action === "delegate") {
      this.#db.prepare("INSERT INTO slots VALUES (?, ?, ?, ?, ?)")
        .run(id, checkout.id, checkout.path, Number(writer), Number(!checkout.git));
    }
    return decision;
  }

  #slotConflict(checkout: Checkout, writer: boolean, maxChildren: number): string | undefined {
    const count = this.#db.prepare("SELECT count(*) AS total FROM slots").get()?.total as number;
    if (count >= Math.min(maxChildren, 2)) return "child_limit";
    const occupied = this.#db.prepare(
      "SELECT writer FROM slots WHERE checkout_id = ? AND (? = 1 OR writer = 1)",
    ).get(checkout.id, Number(!checkout.git));
    if (occupied && !checkout.git) return "outside_git_child_limit";
    if (occupied && writer) return "checkout_writer_limit";
    return undefined;
  }

  recordAttempt(id: string, sequence: number, kind: "started" | "rejected", route: ResolvedRoute): void {
    this.#db.prepare("INSERT INTO attempts VALUES (?, ?, ?, ?)").run(id, sequence, kind, JSON.stringify(route));
  }

  disabledUntil(now: number): Record<string, number> {
    return Object.fromEntries(this.#db.prepare("SELECT provider, until FROM provider_disables WHERE until > ?")
      .all(now).map(({ provider, until }) => [provider as string, until as number]));
  }

  disableProvider(provider: string, until: number): void {
    this.#db.prepare(`INSERT INTO provider_disables VALUES (?, ?)
      ON CONFLICT(provider) DO UPDATE SET until = max(until, excluded.until)`).run(provider, until);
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
      db.exec("BEGIN IMMEDIATE");
      db.exec(schema);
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
