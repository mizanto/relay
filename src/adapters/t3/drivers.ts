// T3 differences live in this table. A driver without an entry is excluded from every catalog.
export type Driver = {
  provider: string;
  effort: string;
  speed?: { option: string; standard: string | boolean };
  optIn?: boolean;
  modelPrefix?: string;
};

const drivers: Record<string, Driver> = {
  codex: { provider: "openai", effort: "reasoningEffort", speed: { option: "serviceTier", standard: "default" } },
  claudeAgent: { provider: "anthropic", effort: "effort", speed: { option: "fastMode", standard: false } },
  opencode: { provider: "opencode-go", effort: "variant", optIn: true, modelPrefix: "opencode-go/" },
};

export function allowsModelId({ modelPrefix }: Driver, model: string): boolean {
  if (modelPrefix === undefined) return true;
  if (!model.startsWith(modelPrefix)) return false;
  const suffix = model.slice(modelPrefix.length);
  return suffix.length > 0 && !/[/\s]/.test(suffix);
}

export function driverForKind(kind: string): Driver | undefined {
  return Object.hasOwn(drivers, kind) ? drivers[kind] : undefined;
}

export function driverForProvider(provider: string): Driver | undefined {
  return Object.values(drivers).find((driver) => driver.provider === provider);
}

export function supportedProviders(): string[] {
  return Object.values(drivers).map(({ provider }) => provider);
}
