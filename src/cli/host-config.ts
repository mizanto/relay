import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { parse, TomlDate } from "smol-toml";
import { z } from "zod";
import type { HostConfig } from "../core/billing.ts";

const projects = z.array(z.string().refine((path) => isAbsolute(path), "must be an absolute path"));

const instance = z.strictObject({
  provider: z.string().min(1),
  sign_in: z.enum(["subscription", "api_key", "unknown"]).optional(),
  billing: z.enum(["included_only", "unconfirmed"]).optional(),
  verified_on: z.instanceof(TomlDate).refine((date) => date.isDate() && Number.isFinite(date.getTime())).optional(),
  invalidated: z.boolean().optional(),
  projects: projects.optional(),
});

const verifiedOn = z.instanceof(TomlDate).refine((date) => date.isDate() && Number.isFinite(date.getTime()));

// A pay-per-token provider served by a T3 instance. It never reuses the instance's included-only attestation.
const metered = z.strictObject({
  instance: z.string().min(1),
  sign_in: z.enum(["api_key", "unknown"]).optional(),
  verified_on: verifiedOn.optional(),
  invalidated: z.boolean().optional(),
  projects: projects.optional(),
});

const schema = z.strictObject({
  attestation_days: z.int().positive().default(30),
  allowed_projects: projects.default([]),
  t3: z.strictObject({
    instances: z.record(z.string().min(1), instance).default({}),
    metered: z.record(z.string().min(1), metered).optional(),
  }).optional(),
});

export function readHostConfig(path: string | URL): HostConfig {
  let input: object = {};
  try {
    input = parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw new Error("Cannot read or parse hosts.toml");
    }
  }
  const result = schema.safeParse(input);
  if (!result.success) throw new Error("Invalid hosts.toml configuration");
  const { attestation_days, allowed_projects, t3 } = result.data;
  const entries = Object.entries(t3?.instances ?? {});
  if (new Set(entries.map(([, host]) => host.provider)).size !== entries.length) {
    throw new Error("hosts.toml allows only one instance per provider");
  }
  return {
    attestationDays: attestation_days,
    allowedProjects: allowed_projects,
    instances: Object.fromEntries(entries.map(([name, host]) => [name, {
      provider: host.provider, signIn: host.sign_in, billing: host.billing,
      verifiedAt: host.verified_on?.getTime(), invalidated: host.invalidated, projects: host.projects,
    }])),
    metered: Object.fromEntries(Object.entries(t3?.metered ?? {}).map(([provider, binding]) => [provider, {
      instance: binding.instance, signIn: binding.sign_in, verifiedAt: binding.verified_on?.getTime(),
      invalidated: binding.invalidated, projects: binding.projects,
    }])),
  };
}
