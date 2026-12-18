import { z } from "zod";
import { effortSchema, type Policy } from "../../core/policy.ts";
import { CATALOG_LIFETIME, catalogModelNeedsSearch, catalogSchema, type Catalog } from "../../core/types.ts";
import { allowsModelId, driverForProvider, driversForKind, type Driver } from "./drivers.ts";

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
export type ClientVersions = { t3?: string; codex?: string; claude?: string; opencode?: string };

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
  for (const { provider, model } of Object.values(policy.roles)) {
    const driver = driverForProvider(provider);
    if (driver && allowsModelId(driver, model)) wanted[provider]?.add(model);
  }
  return wanted;
}

export function catalogSearchIds(catalog: Catalog, policy: Policy): string[] {
  const wanted = wantedModels(policy);
  const hidden = catalog.providers.flatMap((provider) => [...wanted[provider.provider] ?? []]
    .filter((model) => !policy.limits.forbidden_models.includes(model) && catalogModelNeedsSearch(provider, model)));
  return [...new Set(hidden)].sort();
}

function reduceModel(id: string, options: Array<{ id: string; values: unknown[] }> | undefined, driver: Driver): CatalogModel {
  const values = new Map((options ?? []).map((option) => [option.id, option.values]));
  const reportedEfforts = values.get(driver.effort) ?? [];
  const speed = driver.speed && values.get(driver.speed.option);
  return {
    model: id,
    efforts: effortSchema.options.filter((effort) => reportedEfforts.includes(effort)),
    // tools and inputs stay absent: the source does not report them.
    standardSpeed: driver.speed && speed ? speed.includes(driver.speed.standard) : true,
    speedOption: speed !== undefined,
    // A metered driver bills every token, so its models are paid whatever the listing says.
    access: driver.metered ? "paid" : "unknown",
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
  if (search && !previous) throw new Error("A search needs a current stored catalog to extend");

  type Entry = (typeof parsed.data.providers)[number];
  const candidates = new Map<string, Array<{ entry: Entry; driver: Driver }>>();
  for (const entry of parsed.data.providers) {
    const kindDrivers = driversForKind(entry.driverKind);
    const inPolicy = kindDrivers.filter(({ provider }) => Object.hasOwn(wanted, provider));
    if (!kindDrivers.length) {
      diagnostics.push(`unsupported_driver:${entry.driverKind}`);
    } else if (!inPolicy.length) {
      diagnostics.push(`provider_not_in_policy:${kindDrivers[0]!.provider}`);
    } else if (!entry.canRunChildTask) {
      diagnostics.push(`instance_disabled:${entry.providerInstanceId}`);
    } else if (!search && entry.models.length === 0 && !entry.omittedModels) {
      diagnostics.push(`empty_catalog:${entry.providerInstanceId}`);
    } else {
      // Each provider the kind serves takes only the models with its prefix.
      for (const driver of inPolicy) {
        candidates.set(driver.provider, [...candidates.get(driver.provider) ?? [], { entry, driver }]);
      }
    }
  }

  const providers: CatalogProvider[] = [];
  const searchedProviders = new Set<string>();
  for (const [provider, entries] of candidates) {
    const preferred = entries.find(({ entry }) => entry.providerInstanceId === options.instances?.[provider]);
    const chosen = preferred ?? (entries.length === 1 ? entries[0] : undefined);
    if (!chosen) {
      diagnostics.push(`ambiguous_instances:${provider}`);
      continue;
    }
    const { entry, driver } = chosen;
    const wantedIds = wanted[provider]!;
    const listed = entry.models.filter(({ id }) => wantedIds.has(id))
      .map(({ id, options: modelOptions }) => reduceModel(id, modelOptions, driver));
    const omitted = entry.omittedModels ?? 0;

    if (!search) {
      const coverage = omitted > 0 ? "short" : "complete";
      const absent = coverage === "complete"
        ? [...wantedIds].filter((id) => !listed.some(({ model }) => model === id)).sort()
        : [];
      providers.push({ provider, instance: entry.providerInstanceId, coverage, models: listed,
        ...(absent.length ? { absent } : {}) });
      continue;
    }
    const base = previous!.providers.find((candidate) => candidate.provider === provider);
    if (!base || base.instance !== entry.providerInstanceId) {
      // Another instance can't extend the stored data, so the stored provider stays as it was.
      diagnostics.push(`search_instance_mismatch:${provider}`);
      continue;
    }
    searchedProviders.add(provider);
    const found = new Set(listed.map(({ model }) => model));
    const absent = new Set((base.absent ?? []).filter((id) => !found.has(id)));
    if (wantedIds.has(search) && !found.has(search) && omitted === 0) absent.add(search);
    providers.push({
      provider, instance: base.instance, coverage: base.coverage,
      models: [...base.models.filter(({ model }) => !found.has(model)), ...listed],
      ...(absent.size ? { absent: [...absent].sort() } : {}),
    });
  }
  if (!search) return { catalog: catalogSchema.parse({ observedAt: now, providers }), diagnostics };

  // A search changes only what it searched for. Other providers keep their data, and the catalog keeps its age.
  const ordered = previous!.providers.map((stored) => providers.find(({ provider }) => provider === stored.provider) ?? stored);
  const searched = { ...previous!.searched,
    ...([...searchedProviders].some((provider) => wanted[provider]?.has(search)) ? { [search]: now } : {}) };
  return {
    catalog: catalogSchema.parse({ observedAt: previous!.observedAt, providers: ordered,
      ...(Object.keys(searched).length ? { searched } : {}) }),
    diagnostics,
  };
}
