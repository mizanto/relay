import { z } from "zod";

export const effortSchema = z.enum(["low", "medium", "high"]);
export type Effort = z.infer<typeof effortSchema>;
export const effortRank: Record<Effort, number> = { low: 0, medium: 1, high: 2 };
export const complexitySchema = z.enum(["simple", "normal", "complex"]);

const id = z.string().regex(/^[a-z][a-z0-9._-]*$/);
const name = z.string().min(1);
const routeSchema = z.strictObject({ role: id, effort: effortSchema });
export type RouteSpec = z.infer<typeof routeSchema>;

const policySchema = z.strictObject({
  version: name,
  limits: z.strictObject({
    max_children: z.int().min(1).max(2),
    max_depth: z.literal(1),
    max_attempts: z.int().min(1).max(3),
    forbidden_models: z.array(name),
  }),
  providers: z.record(id, z.strictObject({})),
  roles: z.record(id, z.strictObject({
    provider: id,
    model: name,
    max_effort: effortSchema,
  })),
  // Category-only policies remain valid.
  profiles: z.record(id, z.strictObject({
    description: name,
    simple: id,
    normal: id,
    complex: id,
  })).optional(),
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
  for (const [profile, mapping] of Object.entries(policy.profiles ?? {})) {
    for (const complexity of complexitySchema.options) {
      if (!Object.hasOwn(policy.tasks, mapping[complexity])) {
        issue(["profiles", profile, complexity], "Unknown task category");
      }
    }
  }
  for (const [id, role] of Object.entries(policy.roles)) {
    if (!Object.hasOwn(policy.providers, role.provider)) {
      issue(["roles", id, "provider"], "Unknown provider");
    }
    if (policy.limits.forbidden_models.includes(role.model)) {
      issue(["roles", id, "model"], "Forbidden model");
    }
  }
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

export function parsePolicy(input: unknown): Policy {
  const result = validatePolicy(input);
  if (result.success) return result.data;
  throw new Error(result.error.issues.map(({ path, message }) =>
    `${path.join(".") || "policy"}: ${message}`).join("\n"));
}
