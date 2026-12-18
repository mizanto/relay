import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { readCodexUsage } from "../adapters/usage/codex.ts";
import { readT3LogUsage, statuslineSnapshot, statuslineText } from "../adapters/usage/claude.ts";
import type { Policy, UsageSource } from "../core/policy.ts";
import type { Availability } from "../core/types.ts";
import { usageEffects, usageMaxAge, usageSnapshotSchema, type ProviderUsage, type UsageSnapshot } from "../core/usage.ts";
import { defaultStateDirectory, withState, type State } from "./state.ts";
import { commandFailure, printResult, stateDirectoryOption } from "./status.ts";

/** Readers Relay may run itself. The other sources are pushed with `relay usage ingest`. */
export type UsageReaders = Partial<Record<string, (now: number) => UsageSnapshot | undefined>>;

/** The provider each pull source reports on. */
const pullProviders: Partial<Record<string, string>> = { codex: "openai", t3_logs: "anthropic" };

export function defaultReaders(): UsageReaders {
  // Tests and other automated runs set this so routing never depends on the machine's real quota.
  if (process.env.RELAY_USAGE_READERS === "none") return {};
  return { codex: (now) => readCodexUsage(now), t3_logs: () => readT3LogUsage() };
}

/** Everything routing needs to know about availability: disables, usage effects and metered spend. */
export function availabilityFor(state: State, policy: Policy, now: number, decisionId?: string): Availability {
  const effects = usageEffects(policy, state.usage(), now);
  return {
    disabledUntil: state.disabledUntil(now),
    quotaUntil: effects.quotaUntil,
    demoted: effects.demoted,
    meteredSpent: state.meteredSpent(now, decisionId),
  };
}

export function usageReport(state: State, policy: Policy, now: number): ProviderUsage[] {
  return usageEffects(policy, state.usage(), now).providers;
}

/**
 * Runs each pull reader the policy trusts whose stored reading is older than `usage_max_age_minutes`. Readers
 * run outside any transaction because they can take a second. Any failure leaves the stored readings as they are.
 */
export function refreshUsage(policy: Policy, directory: string, now: number, readers = defaultReaders()): void {
  try {
    const wanted = new Set<UsageSource>();
    for (const [provider, config] of Object.entries(policy.providers)) {
      for (const source of config.usage ?? []) {
        if (pullProviders[source] === provider && readers[source]) wanted.add(source);
      }
    }
    if (!wanted.size) return;
    const stored = withState(directory, (state) => state.usage());
    const maxAge = usageMaxAge(policy);
    const fresh: UsageSnapshot[] = [];
    for (const source of wanted) {
      const last = stored.find((snapshot) => snapshot.source === source && snapshot.provider === pullProviders[source]);
      if (last && last.observedAt <= now && now - last.observedAt < maxAge) continue;
      let snapshot: UsageSnapshot | undefined;
      try {
        snapshot = readers[source]!(now);
      } catch {
        // One broken reader leaves the others' readings intact.
      }
      if (snapshot && snapshot.provider === pullProviders[source] && snapshot.source === source) fresh.push(snapshot);
    }
    if (fresh.length) withState(directory, (state) => fresh.forEach((snapshot) => state.saveUsage(snapshot)));
  } catch {
    // A failed read means no new reading, and routing goes on as before.
  }
}

const sources = { "claude-statusline": "claude_statusline", claude_statusline: "claude_statusline", json: "json" } as const;

/**
 * `relay usage ingest --source claude-statusline [--print]` reads Claude Code's status-line JSON from stdin and
 * stores its `rate_limits`. It always exits 0 and prints only the optional status text, so it can't break the
 * status line. `--source json` stores a snapshot in Relay's own shape and prints the result.
 */
export function runUsage(args: string[]): number {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({
      args, allowPositionals: true,
      options: { ...stateDirectoryOption, source: { type: "string" }, print: { type: "boolean" } },
    }));
  } catch {
    return printResult({ action: "stop", reason: "invalid_arguments" });
  }
  const source = values.source && Object.hasOwn(sources, values.source)
    ? sources[values.source as keyof typeof sources] : undefined;
  if (positionals.length !== 1 || positionals[0] !== "ingest" || !source) {
    return printResult({ action: "stop", reason: "invalid_arguments" });
  }
  const directory = values["state-dir"] ?? defaultStateDirectory();
  const now = Date.now();
  if (source === "claude_statusline") {
    let snapshot: UsageSnapshot | undefined;
    try {
      snapshot = statuslineSnapshot(JSON.parse(readFileSync(0, "utf8")), now);
      if (snapshot) withState(directory, (state) => state.saveUsage(snapshot!));
    } catch {
      // The status line keeps working without Relay.
    }
    if (values.print) console.log(statuslineText(snapshot));
    return 0;
  }
  try {
    let input: unknown;
    try {
      input = JSON.parse(readFileSync(0, "utf8"));
    } catch {
      return printResult({ action: "stop", reason: "usage_invalid" });
    }
    const snapshot = usageSnapshotSchema.safeParse(input);
    if (!snapshot.success || snapshot.data.source !== "json") return printResult({ action: "stop", reason: "usage_invalid" });
    withState(directory, (state) => state.saveUsage(snapshot.data));
    return printResult({ action: "recorded" });
  } catch (error) {
    return commandFailure(error, "invalid_arguments");
  }
}
