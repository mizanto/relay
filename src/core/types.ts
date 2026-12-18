import { z } from "zod";
import { effortSchema, type RouteSpec } from "./policy.ts";

export const CATALOG_LIFETIME = 7 * 24 * 60 * 60 * 1000;

const name = z.string().min(1);
const time = z.int().nonnegative();

export const requestSchema = z.strictObject({
  category: name,
  size: z.enum(["small", "normal", "large"]),
  risk: z.enum(["low", "normal", "high"]),
  access: z.enum(["read", "write"]),
  needs: z.array(name),
  inputs: z.array(name).optional(),
  independentFrom: name.optional(),
  manualSelection: z.boolean().optional(),
  isolation: z.literal("worktree").optional(),
  caller: z.strictObject({ instance: name, model: name, effort: effortSchema }).optional(),
  project: name,
  depth: z.int().nonnegative().default(0),
  /** The decision ID of a metered offer the user agreed to. Never part of the request's identity. */
  confirm: z.uuid().optional(),
});
export type Request = z.infer<typeof requestSchema>;

const modelSchema = z.strictObject({
  model: name,
  efforts: z.array(effortSchema),
  tools: z.array(name).optional(),
  inputs: z.array(name).optional(),
  standardSpeed: z.boolean(),
  speedOption: z.boolean().optional(),
  access: z.enum(["subscription", "paid", "unknown"]),
});

const providerSchema = z.strictObject({
  provider: name,
  instance: name,
  coverage: z.enum(["complete", "short"]),
  absent: z.array(name).optional(),
  models: z.array(modelSchema).refine(
    (models) => new Set(models.map(({ model }) => model)).size === models.length,
    "Duplicate model IDs",
  ),
});

export const catalogSchema = z.strictObject({
  /** When the whole catalog was last read in full. A search never moves it. */
  observedAt: time,
  /** When a single model was last searched for. It proves nothing about other models. */
  searched: z.record(name, time).optional(),
  providers: z.array(providerSchema).refine(
    // One instance may serve several providers, told apart by model prefix.
    (providers) => new Set(providers.map(({ provider }) => provider)).size === providers.length,
    "Providers must be unique",
  ),
});
export type Catalog = z.infer<typeof catalogSchema>;

/** A short list hides a model until it appears or a search confirms its absence. */
export function catalogModelNeedsSearch(provider: Catalog["providers"][number], model: string): boolean {
  return provider.coverage === "short" && !provider.absent?.includes(model)
    && !provider.models.some((entry) => entry.model === model);
}

/** The latest time the catalog was observed for one model: a full import or a search for it. */
export function catalogObservedFor(catalog: Catalog, model: string): number {
  return Math.max(catalog.observedAt, catalog.searched?.[model] ?? 0);
}

export const availabilitySchema = z.strictObject({
  disabledUntil: z.record(name, time).optional(),
  /** Providers held back by a usage reading, until the time given. */
  quotaUntil: z.record(name, time).optional(),
  /** Providers whose routes yield to other providers' routes because weekly use runs ahead of pace. */
  demoted: z.array(name).optional(),
  /** Estimated metered spend in USD already started, per provider: today, and in this decision. */
  meteredSpent: z.strictObject({
    day: z.record(name, z.number().nonnegative()).optional(),
    decision: z.record(name, z.number().nonnegative()).optional(),
  }).optional(),
});
export type Availability = z.infer<typeof availabilitySchema>;

export type RouteSource = "primary" | "fallback" | "escalation";
export type ResolvedRoute = RouteSpec & {
  source: RouteSource;
  provider: string;
  instance: string;
  model: string;
  unverified?: Array<"tools" | "inputs">;
  /** The policy's cost estimate, present only on a metered route. */
  usd?: number;
};

export type Exclusion = { role: string; reason: string };

export type Decision = {
  action: "direct" | "delegate" | "refresh_catalog" | "manual" | "stop";
  route?: ResolvedRoute;
  reasons: string[];
  excluded: Exclusion[];
  policyVersion?: string;
  categories?: string[];
};
