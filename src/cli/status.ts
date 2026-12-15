import { parseArgs } from "node:util";
import { z } from "zod";
import { defaultStateDirectory, StateError, withState } from "./state.ts";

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

export function readStatus(directory: string) {
  return withState(directory, (state) => ({ slots: state.slots(), disabledUntil: state.disabledUntil(Date.now()) }));
}

export function runStatus(args: string[], release: boolean): number {
  try {
    const { values, positionals } = parseArgs({ args, options: stateDirectoryOption, allowPositionals: true });
    const [id] = positionals;
    if (release ? positionals.length !== 1 || !decisionId.safeParse(id).success : positionals.length !== 0) {
      return printResult({ action: "stop", reason: "invalid_arguments" });
    }
    const directory = values["state-dir"] ?? defaultStateDirectory();
    const result = release && id
      ? withState(directory, (state) =>
        state.release(id) ? { action: "released" } : { action: "stop", reason: "decision_not_found" })
      : readStatus(directory);
    return printResult(result);
  } catch (error) {
    return commandFailure(error, "invalid_arguments");
  }
}
