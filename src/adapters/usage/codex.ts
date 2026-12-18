import { spawnSync } from "node:child_process";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { UsageSnapshot, UsageWindow } from "../../core/usage.ts";

// Codex app-server protocol v2, `account/rateLimits/read`. Unknown fields are ignored.
const windowSchema = z.object({
  usedPercent: z.number(),
  windowDurationMins: z.int().nullish(),
  resetsAt: z.int().nullish(),
});
const bucketSchema = z.object({ primary: windowSchema.nullish(), secondary: windowSchema.nullish() });
const responseSchema = z.object({
  rateLimits: bucketSchema,
  rateLimitsByLimitId: z.record(z.string(), bucketSchema).nullish(),
  ordinaryUsageAllowed: z.boolean().nullish(),
});

const kinds: Record<number, UsageWindow["kind"]> = { 300: "session", 10080: "weekly" };

/** Translates a rate-limit read. Windows are told apart by duration, never by position. */
export function codexSnapshot(raw: unknown, now: number): UsageSnapshot | undefined {
  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const bucket = parsed.data.rateLimitsByLimitId?.codex ?? parsed.data.rateLimits;
  const windows: UsageWindow[] = [];
  for (const window of [bucket.primary, bucket.secondary]) {
    const minutes = window?.windowDurationMins;
    const kind = minutes ? kinds[minutes] : undefined;
    if (!window || !kind || !minutes || !window.resetsAt) continue;
    windows.push({ kind, usedPercent: Math.min(1000, Math.max(0, window.usedPercent)), resetsAt: window.resetsAt * 1000, minutes });
  }
  const blocked = parsed.data.ordinaryUsageAllowed === false;
  if (!windows.length && !blocked) return undefined;
  return { provider: "openai", source: "codex", observedAt: now, windows, ...(blocked ? { blocked } : {}) };
}

export type CodexReadOptions = { command?: string[]; timeoutMs?: number };

/**
 * Asks Codex for its own rate limits. Codex uses its own sign-in, and Relay never sees a credential. Any failure,
 * including a missing `codex` on PATH or a timeout, gives no reading.
 */
export function readCodexUsage(now: number, options: CodexReadOptions = {}): UsageSnapshot | undefined {
  const command = options.command ?? ["codex", "app-server"];
  const timeout = options.timeoutMs ?? 5000;
  const probe = fileURLToPath(new URL(`./codex-probe${extname(fileURLToPath(import.meta.url))}`, import.meta.url));
  const result = spawnSync(process.execPath, [probe, JSON.stringify(command), String(timeout)], {
    encoding: "utf8", timeout: timeout + 2000, stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.status !== 0 || !result.stdout) return undefined;
  try {
    return codexSnapshot(JSON.parse(result.stdout), now);
  } catch {
    return undefined;
  }
}
