import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { UsageSnapshot, UsageWindow } from "../../core/usage.ts";

// Claude Code's documented status-line input. Only `rate_limits` is read.
const statusWindow = z.object({ used_percentage: z.number(), resets_at: z.number() });
const statusSchema = z.object({
  rate_limits: z.object({ five_hour: statusWindow.optional(), seven_day: statusWindow.optional() }).optional(),
});

const percent = (value: number) => Math.min(1000, Math.max(0, value));

export function statuslineSnapshot(input: unknown, now: number): UsageSnapshot | undefined {
  const parsed = statusSchema.safeParse(input);
  const limits = parsed.success ? parsed.data.rate_limits : undefined;
  if (!limits) return undefined;
  const windows: UsageWindow[] = [];
  if (limits.five_hour) {
    windows.push({ kind: "session", usedPercent: percent(limits.five_hour.used_percentage),
      resetsAt: Math.round(limits.five_hour.resets_at * 1000), minutes: 300 });
  }
  if (limits.seven_day) {
    windows.push({ kind: "weekly", usedPercent: percent(limits.seven_day.used_percentage),
      resetsAt: Math.round(limits.seven_day.resets_at * 1000), minutes: 10080 });
  }
  return windows.length ? { provider: "anthropic", source: "claude_statusline", observedAt: now, windows } : undefined;
}

/** A short status line for `relay usage ingest --print`. */
export function statuslineText(snapshot: UsageSnapshot | undefined): string {
  if (!snapshot) return "";
  return snapshot.windows.map(({ kind, usedPercent }) => `${kind === "session" ? "5h" : "week"} ${Math.round(usedPercent)}%`)
    .join(" · ");
}

// The Agent SDK's `rate_limit_event`, as T3 writes it to its provider logs. This format is internal to T3.
const sdkWindow = z.object({ utilization: z.number(), resetsAt: z.number() });
const rateLimitInfo = z.object({
  status: z.string().optional(),
  rateLimitType: z.string().optional(),
  resetsAt: z.number().optional(),
  unifiedWindows: z.object({ five_hour: sdkWindow.optional(), seven_day: sdkWindow.optional() }).optional(),
});

function findKey(value: unknown, key: string, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== "object") return undefined;
  if (Object.hasOwn(value, key)) return (value as Record<string, unknown>)[key];
  for (const child of Object.values(value)) {
    const found = findKey(child, key, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

export function t3LogLineSnapshot(line: string): UsageSnapshot | undefined {
  if (!line.includes("rate_limit_event") || !line.includes("claudeAgent")) return undefined;
  const stamp = /^\[([^\]]+)\]/.exec(line)?.[1];
  const observedAt = stamp ? Date.parse(stamp) : NaN;
  const start = line.indexOf("{");
  if (!Number.isFinite(observedAt) || start < 0) return undefined;
  let envelope: unknown;
  try {
    envelope = JSON.parse(line.slice(start));
  } catch {
    return undefined;
  }
  const info = rateLimitInfo.safeParse(findKey(envelope, "rate_limit_info"));
  if (!info.success) return undefined;
  const { unifiedWindows, status, rateLimitType, resetsAt } = info.data;
  const windows: UsageWindow[] = [];
  const add = (kind: UsageWindow["kind"], name: "five_hour" | "seven_day", minutes: number) => {
    const window = unifiedWindows?.[name];
    const rejected = status === "rejected" && rateLimitType === name;
    if (window) {
      windows.push({ kind, usedPercent: rejected ? 100 : percent(window.utilization * 100),
        resetsAt: Math.round(window.resetsAt * 1000), minutes });
    } else if (rejected && resetsAt) {
      windows.push({ kind, usedPercent: 100, resetsAt: Math.round(resetsAt * 1000), minutes });
    }
  };
  add("session", "five_hour", 300);
  add("weekly", "seven_day", 10080);
  return windows.length ? { provider: "anthropic", source: "t3_logs", observedAt, windows } : undefined;
}

export const defaultT3LogDirectory = () => join(homedir(), ".t3", "userdata", "logs", "provider");

function tail(path: string, bytes: number): string {
  const descriptor = openSync(path, "r");
  try {
    const size = statSync(path).size;
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(descriptor, buffer, 0, length, size - length);
    return buffer.toString("utf8");
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Reads the newest Claude rate-limit event from T3's provider logs. It looks only at the end of the most recently
 * changed files, never sends anything anywhere, and gives no reading on any error.
 */
export function readT3LogUsage(directory = defaultT3LogDirectory(), options = { files: 20, bytes: 1 << 20 }): UsageSnapshot | undefined {
  let files: Array<{ path: string; mtime: number }>;
  try {
    files = readdirSync(directory).filter((name) => /^events\..+\.log$/.test(name))
      .map((name) => ({ path: join(directory, name), mtime: statSync(join(directory, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime).slice(0, options.files);
  } catch {
    return undefined;
  }
  let newest: UsageSnapshot | undefined;
  for (const { path, mtime } of files) {
    if (newest && mtime < newest.observedAt) break;
    let text: string;
    try {
      text = tail(path, options.bytes);
    } catch {
      continue;
    }
    for (const line of text.split("\n").reverse()) {
      const snapshot = t3LogLineSnapshot(line);
      if (!snapshot) continue;
      if (!newest || snapshot.observedAt > newest.observedAt) newest = snapshot;
      break;
    }
  }
  return newest;
}
