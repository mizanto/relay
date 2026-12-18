import { parseArgs } from "node:util";
import { z } from "zod";
import type { Policy } from "../core/policy.ts";
import { readPolicy } from "./policy-file.ts";
import { defaultStateDirectory, StateError, withState } from "./state.ts";
import { refreshUsage, usageReport, type UsageReaders } from "./usage.ts";

export const stateDirectoryOption = { "state-dir": { type: "string" } } as const;
export const decisionId = z.uuid();

export function printResult(result: object): number {
  console.log(JSON.stringify(result));
  return 0;
}

export function commandFailure(error: unknown, reason: string): number {
  return printResult(failureResult(error, reason));
}

export function failureResult(error: unknown, reason: string) {
  return { action: "stop", reason: error instanceof StateError ? error.message : reason } as const;
}

/** Slots and disables, plus usage readings and metered spend when a policy is given. Stale readings are refreshed first. */
export function readStatus(directory: string, policy?: Policy, readers?: UsageReaders) {
  if (policy) refreshUsage(policy, directory, Date.now(), readers);
  return withState(directory, (state) => {
    const now = Date.now();
    return {
      slots: state.slots(), disabledUntil: state.disabledUntil(now),
      ...(policy ? { usage: usageReport(state, policy, now), meteredSpentToday: state.meteredSpent(now).day } : {}),
    };
  });
}

export function runStatus(args: string[], release: boolean): number {
  try {
    const { values, positionals } = parseArgs({ args, options: { ...stateDirectoryOption, policy: { type: "string" } },
      allowPositionals: true });
    const [id] = positionals;
    if (release ? positionals.length !== 1 || !decisionId.safeParse(id).success : positionals.length !== 0) {
      return printResult({ action: "stop", reason: "invalid_arguments" });
    }
    const directory = values["state-dir"] ?? defaultStateDirectory();
    const result = release && id
      ? withState(directory, (state) =>
        state.release(id) ? { action: "released" } : { action: "stop", reason: "decision_not_found" })
      : readStatus(directory, values.policy ? readPolicy(values.policy) : undefined);
    return printResult(result);
  } catch (error) {
    return commandFailure(error, "invalid_arguments");
  }
}
