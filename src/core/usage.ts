import { z } from "zod";
import { usageSourceSchema, type Policy } from "./policy.ts";

export const DEFAULT_USAGE_MAX_AGE_MINUTES = 15;

const time = z.int().nonnegative();

/** One quota window as a provider reports it. Times are epoch milliseconds. */
export const usageWindowSchema = z.strictObject({
  kind: z.enum(["session", "weekly"]),
  usedPercent: z.number().min(0).max(1000),
  resetsAt: time,
  minutes: z.int().positive(),
});
export type UsageWindow = z.infer<typeof usageWindowSchema>;

export const usageSnapshotSchema = z.strictObject({
  provider: z.string().min(1),
  source: usageSourceSchema,
  observedAt: time,
  windows: z.array(usageWindowSchema),
  /** The provider itself says ordinary included use is not allowed now. */
  blocked: z.boolean().optional(),
});
export type UsageSnapshot = z.infer<typeof usageSnapshotSchema>;

export type UsageState = "ok" | "low" | "pace" | "blocked" | "stale";

export type ProviderUsage = {
  provider: string;
  source: UsageSnapshot["source"];
  observedAt: number;
  state: UsageState;
  /** Set while the reading keeps the provider unavailable. */
  until?: number;
  /** Weekly points used ahead of the share of the week elapsed. */
  ahead?: number;
  windows: Array<UsageWindow & { left: number }>;
};

export type UsageEffects = {
  /** Providers unavailable because of a usage reading, until the time given. */
  quotaUntil: Record<string, number>;
  /** Providers whose routes yield to other providers' routes. */
  demoted: string[];
  providers: ProviderUsage[];
};

export function usageMaxAge(policy: Policy): number {
  return (policy.limits.usage_max_age_minutes ?? DEFAULT_USAGE_MAX_AGE_MINUTES) * 60_000;
}

/** The newest snapshot of each provider among the sources its policy trusts. */
export function trustedSnapshots(policy: Policy, snapshots: readonly UsageSnapshot[]): UsageSnapshot[] {
  const newest = new Map<string, UsageSnapshot>();
  for (const snapshot of snapshots) {
    const provider = Object.hasOwn(policy.providers, snapshot.provider) ? policy.providers[snapshot.provider] : undefined;
    if (!provider?.usage?.includes(snapshot.source)) continue;
    const current = newest.get(snapshot.provider);
    if (!current || snapshot.observedAt > current.observedAt) newest.set(snapshot.provider, snapshot);
  }
  return [...newest.values()];
}

/**
 * Turns usage readings into routing effects. Use only grows inside a window until it resets, so a reading at or
 * below a reserve binds until that window resets however old it is. A reading that leaves enough expires after
 * `usage_max_age_minutes`. A provider without thresholds, or without a trusted reading, is left as it is.
 */
export function usageEffects(policy: Policy, snapshots: readonly UsageSnapshot[], now: number): UsageEffects {
  const maxAge = usageMaxAge(policy);
  const effects: UsageEffects = { quotaUntil: {}, demoted: [], providers: [] };
  for (const snapshot of trustedSnapshots(policy, snapshots)) {
    const config = policy.providers[snapshot.provider]!;
    const stale = snapshot.observedAt > now || now - snapshot.observedAt > maxAge;
    const windows = snapshot.windows.filter(({ resetsAt }) => resetsAt > now)
      .map((window) => ({ ...window, left: Math.max(0, 100 - window.usedPercent) }));
    const reserve = (kind: UsageWindow["kind"]) =>
      kind === "session" ? config.session_reserve_percent : config.weekly_reserve_percent;

    let until = 0;
    for (const window of windows) {
      const limit = reserve(window.kind);
      if (limit !== undefined && (window.left < limit || window.left <= 0)) until = Math.max(until, window.resetsAt);
    }
    let blocked = false;
    if (snapshot.blocked && (config.session_reserve_percent !== undefined || config.weekly_reserve_percent !== undefined)) {
      // The provider gave no reset for the block. It holds until an exhausted window resets, or until the reading expires.
      const exhausted = windows.filter(({ left }) => left <= 0).map(({ resetsAt }) => resetsAt);
      const blockedUntil = exhausted.length ? Math.max(...exhausted) : snapshot.observedAt + maxAge;
      if (blockedUntil > now) {
        blocked = true;
        until = Math.max(until, blockedUntil);
      }
    }

    let ahead: number | undefined;
    const weekly = windows.find(({ kind }) => kind === "weekly");
    if (weekly && !stale) {
      const elapsed = Math.min(1, Math.max(0, 1 - (weekly.resetsAt - now) / (weekly.minutes * 60_000)));
      ahead = Math.round((weekly.usedPercent - 100 * elapsed) * 10) / 10;
    }
    const pace = !until && ahead !== undefined && config.weekly_pace_margin_percent !== undefined
      && ahead > config.weekly_pace_margin_percent;

    if (until) effects.quotaUntil[snapshot.provider] = until;
    if (pace) effects.demoted.push(snapshot.provider);
    effects.providers.push({
      provider: snapshot.provider, source: snapshot.source, observedAt: snapshot.observedAt,
      state: blocked ? "blocked" : until ? "low" : pace ? "pace" : stale ? "stale" : "ok",
      ...(until ? { until } : {}), ...(ahead !== undefined ? { ahead } : {}), windows,
    });
  }
  effects.demoted.sort();
  effects.providers.sort((a, b) => a.provider.localeCompare(b.provider));
  return effects;
}
