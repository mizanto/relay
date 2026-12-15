import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { readPolicy } from "./policy-file.ts";
import { defaultStateDirectory, withState } from "./state.ts";
import { commandFailure, printResult, stateDirectoryOption } from "./status.ts";

export function runProvider(args: string[]): number {
  try {
    const { values, positionals } = parseArgs({
      args, options: { ...stateDirectoryOption, until: { type: "string" }, policy: { type: "string" } }, allowPositionals: true,
    });
    const [command, provider] = positionals;
    if (positionals.length !== 2 || !provider
        || (command !== "enable" && command !== "disable")) {
      return printResult({ action: "stop", reason: "invalid_arguments" });
    }
    let policy;
    try {
      policy = readPolicy(values.policy ?? join(homedir(), ".config", "model-routing", "policy.toml"));
    } catch {
      return printResult({ action: "stop", reason: "invalid_policy" });
    }
    if (!Object.hasOwn(policy.providers, provider)) {
      return printResult({ action: "stop", reason: "unknown_provider" });
    }
    const until = z.iso.datetime({ offset: true }).safeParse(values.until);
    if (command === "enable" ? values.until !== undefined : !until.success || Date.parse(until.data) <= Date.now()) {
      return printResult({ action: "stop", reason: "invalid_disable_expiry" });
    }
    return printResult(withState(values["state-dir"] ?? defaultStateDirectory(), (state) => {
      if (command === "disable" && until.success) {
        state.disableProvider(provider, Date.parse(until.data), "manual");
        return { action: "disabled" };
      }
      state.enableProvider(provider);
      return { action: "enabled" };
    }));
  } catch (error) {
    return commandFailure(error, "invalid_arguments");
  }
}
