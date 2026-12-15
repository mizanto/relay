import { z } from "zod";
import { effortSchema, type Policy } from "../../core/policy.ts";
import { catalogSchema, type Catalog } from "../../core/types.ts";
import { driverForKind, driverForProvider, type Driver } from "./drivers.ts";

const CATALOG_LIFETIME = 24 * 60 * 60 * 1000;

// Unknown fields are stripped on parse, so they can't reach storage or output.
const optionValue = z.union([z.string(), z.boolean(), z.number()]);
const capabilitiesSchema = z.object({
  providers: z.array(z.object({
    providerInstanceId: z.string().min(1),
    driverKind: z.string().min(1),
    models: z.array(z.object({
      id: z.string().min(1),
      options: z.array(z.object({ id: z.string(), values: z.array(optionValue) })).optional(),
    })),
    omittedModels: z.int().nonnegative().optional(),
    canRunChildTask: z.boolean(),
  })),
});

export const versionPattern = /^[0-9A-Za-z.+_-]{1,64}$/;
export type ClientVersions = { t3?: string; codex?: string; claude?: string };

export type ImportOptions = {
  policy: Policy;
  now: number;
  /** Exact model ID the capabilities were searched for. The result replaces the short list. */
  search?: string;
  /** Preferred instance per provider, normally from hosts.toml. */
  instances?: Record<string, string>;
  previous?: Catalog;
};

type CatalogProvider = Catalog["providers"][number];
type CatalogModel = CatalogProvider["models"][number];

function wantedModels(policy: Policy): Record<string, Set<string>> {
  const wanted: Record<string, Set<string>> = {};
  for (const provider of Object.keys(policy.providers)) wanted[provider] = new Set();
  for (const { provider, model } of Object.values(policy.roles)) wanted[provider]?.add(model);
  return wanted;
}

function reduceModel(id: string, options: Array<{ id: string; values: unknown[] }> | undefined, driver: Driver): CatalogModel {
  const values = new Map((options ?? []).map((option) => [option.id, option.values]));
  const reportedEfforts = values.get(driver.effort) ?? [];
  const speed = values.get(driver.speed.option);
  return {
    model: id,
    efforts: effortSchema.options.filter((effort) => reportedEfforts.includes(effort)),
    // tools and inputs stay absent: the source does not report them.
    standardSpeed: speed ? speed.includes(driver.speed.standard) : true,
    speedOption: speed !== undefined,
    access: "unknown",
  };
}

export function importCapabilities(raw: unknown, options: ImportOptions): { catalog: Catalog; diagnostics: string[] } {
  const parsed = capabilitiesSchema.safeParse(raw);
  if (!parsed.success) {
    const paths = parsed.error.issues.map(({ path }) => path.join(".") || "capabilities");
    throw new Error(`Invalid capabilities: ${[...new Set(paths)].join(", ")}`);
  }
  const { policy, now, search } = options;
  const wanted = wantedModels(policy);
  const diagnostics: string[] = [];
  const previous = options.previous && options.previous.observedAt <= now
    && now - options.previous.observedAt < CATALOG_LIFETIME ? options.previous : undefined;

  const candidates = new Map<string, typeof parsed.data.providers>();
  for (const entry of parsed.data.providers) {
    const driver = driverForKind(entry.driverKind);
    if (!driver) {
      diagnostics.push(`unsupported_driver:${entry.driverKind}`);
    } else if (!Object.hasOwn(wanted, driver.provider)) {
      diagnostics.push(`provider_not_in_policy:${driver.provider}`);
    } else if (!entry.canRunChildTask) {
      diagnostics.push(`instance_disabled:${entry.providerInstanceId}`);
    } else if (!search && entry.models.length === 0 && !entry.omittedModels) {
      diagnostics.push(`empty_catalog:${entry.providerInstanceId}`);
    } else {
      candidates.set(driver.provider, [...candidates.get(driver.provider) ?? [], entry]);
    }
  }

  const providers: CatalogProvider[] = [];
  for (const [provider, entries] of candidates) {
    const preferred = entries.find(({ providerInstanceId }) => providerInstanceId === options.instances?.[provider]);
    const entry = preferred ?? (entries.length === 1 ? entries[0] : undefined);
    if (!entry) {
      diagnostics.push(`ambiguous_instances:${provider}`);
      continue;
    }
    const driver = driverForKind(entry.driverKind)!;
    const wantedIds = wanted[provider]!;
    const listed = entry.models.filter(({ id }) => wantedIds.has(id))
      .map(({ id, options: modelOptions }) => reduceModel(id, modelOptions, driver));
    const omitted = entry.omittedModels ?? 0;

    if (!search) {
      providers.push({ provider, instance: entry.providerInstanceId, coverage: omitted > 0 ? "short" : "complete", models: listed });
      continue;
    }
    const base = previous?.providers.find((candidate) =>
      candidate.provider === provider && candidate.instance === entry.providerInstanceId);
    const found = new Set(listed.map(({ model }) => model));
    const absent = new Set((base?.absent ?? []).filter((id) => !found.has(id)));
    if (wantedIds.has(search) && !found.has(search) && omitted === 0) absent.add(search);
    const models = [...(base?.models ?? []).filter(({ model }) => !found.has(model)), ...listed];
    providers.push({
      provider, instance: entry.providerInstanceId, coverage: base?.coverage ?? "short", models,
      ...(absent.size ? { absent: [...absent].sort() } : {}),
    });
  }
  return { catalog: catalogSchema.parse({ observedAt: now, providers }), diagnostics };
}

/** Drops providers whose driver has no table entry, whatever the catalog's source. */
export function supportedCatalog(catalog: Catalog): Catalog {
  return { ...catalog, providers: catalog.providers.filter(({ provider }) => driverForProvider(provider)) };
}
