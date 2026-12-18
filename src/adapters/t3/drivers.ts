// T3 differences live in this table. A driver without an entry is excluded from every catalog.
export type Driver = {
  /** T3 `driverKind`. One kind can serve several providers, told apart by model prefix. */
  kind: string;
  provider: string;
  effort: string;
  speed?: { option: string; standard: string | boolean };
  optIn?: boolean;
  /** Pay-per-token: its models are paid and it needs a metered binding in hosts.toml. */
  metered?: boolean;
  modelPrefix?: string;
  /** Slash-separated segments after the prefix. Defaults to 1. */
  segments?: number;
};

const drivers: Driver[] = [
  { kind: "codex", provider: "openai", effort: "reasoningEffort", speed: { option: "serviceTier", standard: "default" } },
  { kind: "claudeAgent", provider: "anthropic", effort: "effort", speed: { option: "fastMode", standard: false } },
  { kind: "opencode", provider: "opencode-go", effort: "variant", optIn: true, modelPrefix: "opencode-go/" },
  // OpenRouter reaches T3 through OpenCode with slugs such as openrouter/deepseek/deepseek-v4-pro.
  { kind: "opencode", provider: "openrouter", effort: "variant", optIn: true, metered: true, modelPrefix: "openrouter/",
    segments: 2 },
];

export function allowsModelId({ modelPrefix, segments = 1 }: Driver, model: string): boolean {
  if (modelPrefix === undefined) return true;
  if (!model.startsWith(modelPrefix)) return false;
  const parts = model.slice(modelPrefix.length).split("/");
  return parts.length === segments && parts.every((part) => part.length > 0 && !/\s/.test(part));
}

export function driversForKind(kind: string): Driver[] {
  return drivers.filter((driver) => driver.kind === kind);
}

export function driverForProvider(provider: string): Driver | undefined {
  return drivers.find((driver) => driver.provider === provider);
}

export function supportedProviders(): string[] {
  return drivers.map(({ provider }) => provider);
}
