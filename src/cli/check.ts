import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import type { ClientVersions } from "../adapters/t3/catalog.ts";
import { attestationStatus } from "../core/billing.ts";
import { CATALOG_LIFETIME } from "../core/types.ts";
import { resolveCheckout } from "./checkout.ts";
import { defaultHost } from "./catalog-source.ts";
import { readHostConfig } from "./host-config.ts";
import { readPolicy } from "./policy-file.ts";
import { defaultStateDirectory, StateError, withState, type StoredCatalog } from "./state.ts";
import { printResult, stateDirectoryOption } from "./status.ts";

type Status = "ok" | "warn" | "fail";
type Check = { name: string; status: Status; detail: string };

export function checkNode(version: string): Check {
  const major = Number(version.split(".")[0]);
  return major === 24
    ? { name: "node", status: "ok", detail: version }
    : { name: "node", status: "fail", detail: `${version} (Node 24 is required)` };
}

/** Runs `<command> --version` and keeps only the version number. No model is contacted. */
export function clientVersion(command: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const result = spawnSync(command, ["--version"], { encoding: "utf8", timeout: 5000, env });
  if (result.error || result.status !== 0) return undefined;
  return /\d+\.\d+\.\d+[0-9A-Za-z.+_-]*/.exec(result.stdout)?.[0];
}

const clients = [["t3", "t3"], ["codex", "codex"], ["claude", "claude"]] as const;

export function runCheck(args: string[]): number {
  let values;
  try {
    values = parseArgs({ args, options: { ...stateDirectoryOption, policy: { type: "string" }, project: { type: "string" },
      host: { type: "string" } } }).values;
  } catch {
    console.error("Invalid check arguments");
    return 1;
  }
  if (!values.policy) {
    console.error("relay check requires a --policy path");
    return 1;
  }
  const result = checkSetup({
    policyPath: values.policy, project: values.project, host: values.host ?? defaultHost,
    directory: values["state-dir"] ?? defaultStateDirectory(),
  });
  printResult(result);
  return result.ok ? 0 : 1;
}

type CheckOptions = {
  policyPath: string;
  project?: string;
  host: string;
  directory: string;
  allowsCheckout?: (checkout: ReturnType<typeof resolveCheckout>) => boolean;
};

export function checkSetup(options: CheckOptions) {
  const checks: Check[] = [checkNode(process.versions.node)];
  const add = (name: string, status: Status, detail: string) => checks.push({ name, status, detail });
  const now = Date.now();

  try {
    const policy = readPolicy(options.policyPath);
    add("policy", "ok", `version ${policy.version}, ${Object.keys(policy.tasks).length} tasks`);
  } catch (error) {
    add("policy", "fail", error instanceof Error ? error.message : "invalid");
  }

  const hostsPath = join(dirname(options.policyPath), "hosts.toml");
  if (!existsSync(hostsPath)) {
    add("hosts", "warn", "hosts.toml not found, so every recommendation stays manual");
  } else {
    try {
      const hosts = readHostConfig(hostsPath);
      const statuses = Object.keys(hosts.instances).map((name) => [name, attestationStatus(hosts, name, now)] as const);
      const current = statuses.filter(([, status]) => status.current).length;
      add("hosts", current > 0 ? "ok" : "warn",
        `${Object.keys(hosts.instances).length} instances, ${current} with a current attestation, `
          + `${hosts.allowedProjects.length} allowed projects`);
      hosts.allowedProjects.forEach((entry, index) => {
        let detail = "ok";
        try {
          const root = resolveCheckout(entry);
          if (root.path !== realpathSync.native(entry)) detail = "not_a_checkout_root";
        } catch {
          detail = "unresolvable";
        }
        add(`allowed_project:${index + 1}`, detail === "ok" ? "ok" : "warn", `${entry} ${detail === "ok" ? "(checkout root)" : detail}`);
      });
      for (const [name, status] of statuses) {
        add(`billing:${name}`, status.current ? "ok" : "warn", status.current ? "current" : status.reason);
      }
    } catch (error) {
      add("hosts", "fail", error instanceof Error ? error.message : "invalid");
    }
  }

  const detected: ClientVersions = {};
  for (const [name, command] of clients) {
    const version = clientVersion(command);
    if (version) detected[name] = version;
    add(`client:${name}`, version ? "ok" : "warn", version ?? "not found on PATH");
  }

  let project: ReturnType<typeof resolveCheckout> | undefined;
  if (options.project) {
    try {
      const checkout = resolveCheckout(options.project);
      if (options.allowsCheckout && !options.allowsCheckout(checkout)) {
        add("project", "fail", "project_not_allowed");
      } else {
        project = checkout;
      }
    } catch {
      add("project", "fail", "cannot resolve the project directory");
    }
  }

  try {
    let stored: StoredCatalog | undefined;
    withState(options.directory, (state) => {
      state.disabledUntil(now);
      stored = project ? state.catalog(options.host, project.id) : undefined;
    });
    add("state", "ok", "readable and writable");
    if (project) {
      if (!stored) {
        add("catalog", "warn", "no stored catalog for this host and project");
      } else {
        const age = now - stored.catalog.observedAt;
        const expired = age >= CATALOG_LIFETIME;
        const changed = (Object.keys(detected) as Array<keyof ClientVersions>)
          .filter((name) => stored!.versions[name] !== undefined && stored!.versions[name] !== detected[name]);
        add("catalog", expired || changed.length ? "warn" : "ok",
          `${Math.floor(age / 3_600_000)} h old, ${stored.catalog.providers.length} providers`
            + (expired ? ", expired" : "") + (changed.length ? `, version changed: ${changed.join(", ")}` : ""));
      }
    }
  } catch (error) {
    add("state", "fail", error instanceof StateError ? error.message : "state_unavailable");
  }

  return { ok: checks.every(({ status }) => status !== "fail"), checks };
}
