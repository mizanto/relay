import { z } from "zod";

export const effortSchema = z.enum(["low", "medium", "high"]);
export type Effort = z.infer<typeof effortSchema>;
export const effortRank: Record<Effort, number> = { low: 0, medium: 1, high: 2 };

const id = z.string().regex(/^[a-z][a-z0-9._-]*$/);
const name = z.string().min(1);
const routeSchema = z.strictObject({ role: id, effort: effortSchema });
export type RouteSpec = z.infer<typeof routeSchema>;
const percent = z.int().min(0).max(100);
const usd = z.number().positive().max(1000);

/** Where a provider's usage may come from. The readers, and the check of their names, live outside the core. */
export const usageSourceSchema = id;
export type UsageSource = string;

const providerSchema = z.strictObject({
  /** Usage sources to trust for this provider. Without one, usage never affects routing. */
  usage: z.array(usageSourceSchema).optional(),
  /** Disable the provider while less than this share of the session (5-hour) window is left. */
  session_reserve_percent: percent.optional(),
  /** Disable the provider while less than this share of the weekly window is left. */
  weekly_reserve_percent: percent.optional(),
  /** Demote the provider while weekly use runs more than this many points ahead of the week elapsed. */
  weekly_pace_margin_percent: percent.optional(),
  /** `metered` marks a pay-per-token provider. Only metered providers may run paid models. */
  billing: z.enum(["included", "metered"]).optional(),
  /** When a metered provider may be offered. The default is `when_included_unavailable`. */
  use: z.enum(["fallback", "when_included_unavailable"]).optional(),
  max_usd_per_decision: usd.optional(),
  max_usd_per_day: usd.optional(),
});
export type ProviderPolicy = z.infer<typeof providerSchema>;

const policySchema = z.strictObject({
  version: name,
  limits: z.strictObject({
    max_children: z.int().min(1).max(2),
    max_depth: z.literal(1),
    max_attempts: z.int().min(1).max(3),
    forbidden_models: z.array(name),
    /** How long a usage reading that leaves enough quota stays valid. A low reading binds until its reset. */
    usage_max_age_minutes: z.int().min(1).max(1440).optional(),
  }),
  providers: z.record(id, providerSchema),
  roles: z.record(id, z.strictObject({
    provider: id,
    model: name,
    max_effort: effortSchema,
    /** The user's cost estimate for one child on this role. Required for, and limited to, metered providers. */
    usd_per_task: usd.optional(),
  })),
  tasks: z.record(id, z.strictObject({
    row: z.int().positive(),
    label: name,
    primary: routeSchema,
    primary_requires_provider: z.boolean().optional(),
    fallback: z.array(routeSchema),
    escalation: z.array(routeSchema),
    human_review: z.boolean(),
  })),
}).superRefine((policy, context) => {
  const issue = (path: Array<string | number>, message: string) => {
    context.addIssue({ code: "custom", path, message });
  };
  for (const [id, provider] of Object.entries(policy.providers)) {
    const thresholds = provider.session_reserve_percent !== undefined || provider.weekly_reserve_percent !== undefined
      || provider.weekly_pace_margin_percent !== undefined;
    if (thresholds && !provider.usage?.length) issue(["providers", id, "usage"], "Usage thresholds need a usage source");
    if (provider.usage && new Set(provider.usage).size !== provider.usage.length) {
      issue(["providers", id, "usage"], "Duplicate usage source");
    }
    if (provider.billing === "metered") {
      if (provider.max_usd_per_decision === undefined) issue(["providers", id, "max_usd_per_decision"], "A metered provider needs a cap");
      if (provider.max_usd_per_day === undefined) issue(["providers", id, "max_usd_per_day"], "A metered provider needs a cap");
      if (provider.max_usd_per_decision !== undefined && provider.max_usd_per_day !== undefined
          && provider.max_usd_per_decision > provider.max_usd_per_day) {
        issue(["providers", id, "max_usd_per_decision"], "The decision cap exceeds the daily cap");
      }
    } else {
      for (const key of ["use", "max_usd_per_decision", "max_usd_per_day"] as const) {
        if (provider[key] !== undefined) issue(["providers", id, key], "Only a metered provider takes this setting");
      }
    }
  }
  for (const [id, role] of Object.entries(policy.roles)) {
    const provider = Object.hasOwn(policy.providers, role.provider) ? policy.providers[role.provider] : undefined;
    if (!provider) {
      issue(["roles", id, "provider"], "Unknown provider");
    }
    if (policy.limits.forbidden_models.includes(role.model)) {
      issue(["roles", id, "model"], "Forbidden model");
    }
    if (provider?.billing === "metered") {
      if (role.usd_per_task === undefined) issue(["roles", id, "usd_per_task"], "A metered role needs a cost estimate");
      else if (provider.max_usd_per_decision !== undefined && role.usd_per_task > provider.max_usd_per_decision) {
        issue(["roles", id, "usd_per_task"], "The estimate exceeds the decision cap");
      }
    } else if (role.usd_per_task !== undefined) {
      issue(["roles", id, "usd_per_task"], "Only a metered role takes a cost estimate");
    }
  }
  const metered = (route: RouteSpec) => {
    const role = Object.hasOwn(policy.roles, route.role) ? policy.roles[route.role] : undefined;
    return role !== undefined && Object.hasOwn(policy.providers, role.provider)
      && policy.providers[role.provider]?.billing === "metered";
  };
  const rows = new Set<number>();
  for (const [id, task] of Object.entries(policy.tasks)) {
    if (rows.has(task.row)) issue(["tasks", id, "row"], "Duplicate row number");
    rows.add(task.row);

    const check = (route: RouteSpec, path: Array<string | number>) => {
      const role = Object.hasOwn(policy.roles, route.role) ? policy.roles[route.role] : undefined;
      if (!role) issue(["tasks", id, ...path, "role"], "Unknown role");
      else if (effortRank[route.effort] > effortRank[role.max_effort]) {
        issue(["tasks", id, ...path, "effort"], "Effort exceeds the role limit");
      }
      return role;
    };

    const primary = check(task.primary, ["primary"]);
    if (task.primary_requires_provider && task.fallback.length === 0) {
      issue(["tasks", id, "fallback"], "A conditional primary needs a fallback");
    }
    if (metered(task.primary)) issue(["tasks", id, "primary", "role"], "A primary cannot use a metered provider");
    if (task.primary_requires_provider && task.fallback[0] && metered(task.fallback[0])) {
      issue(["tasks", id, "fallback", 0, "role"], "A conditional primary's first fallback cannot be metered");
    }
    for (const list of ["fallback", "escalation"] as const) {
      const first = task[list].findIndex(metered);
      if (first >= 0 && task[list].slice(first).some((route) => !metered(route))) {
        issue(["tasks", id, list], "Metered routes must follow every included route");
      }
    }
    for (const [index, route] of task.fallback.entries()) {
      const role = check(route, ["fallback", index]);
      if (role && role.provider === primary?.provider) {
        issue(["tasks", id, "fallback", index, "role"], "Fallback must use a different provider");
      }
    }
    for (const [index, route] of task.escalation.entries()) check(route, ["escalation", index]);
  }
});

export type Policy = z.infer<typeof policySchema>;
export const validatePolicy = (input: unknown) => policySchema.safeParse(input);

export function isMeteredProvider(policy: Policy, provider: string): boolean {
  return Object.hasOwn(policy.providers, provider) && policy.providers[provider]?.billing === "metered";
}

export function parsePolicy(input: unknown): Policy {
  const result = validatePolicy(input);
  if (result.success) return result.data;
  throw new Error(result.error.issues.map(({ path, message }) =>
    `${path.join(".") || "policy"}: ${message}`).join("\n"));
}
