import { fingerprintCheckout, type GitFingerprint } from "../../src/cli/git-fingerprint.ts";
import { needsFingerprint, withState, type Reservation, type State } from "../../src/cli/state.ts";
import type { Decision } from "../../src/core/types.ts";

export function recordReservation(directory: string, record: Parameters<State["recordDecision"]>[0] & { reservation: Reservation }): Decision {
  let fingerprint: GitFingerprint | undefined;
  if (record.decision.action === "delegate" && needsFingerprint(record.checkout, record.reservation)) {
    try {
      fingerprint = fingerprintCheckout(record.checkout.path);
    } catch {
      // The transaction below records a stop if a required fingerprint is missing.
    }
  }
  return withState(directory, (state) => state.recordDecision({ ...record, fingerprint }));
}

