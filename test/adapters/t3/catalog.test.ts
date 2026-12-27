import assert from "node:assert/strict";
import { test } from "node:test";
import { importCapabilities } from "../../../src/adapters/t3/catalog.ts";
import { buildDispatch } from "../../../src/adapters/t3/dispatch.ts";
import { routingCatalog } from "../../../src/cli/catalog-source.ts";
import { resolveCheckout } from "../../../src/cli/checkout.ts";
import { readPolicy } from "../../../src/cli/policy-file.ts";
import { parsePolicy } from "../../../src/core/policy.ts";
import { selectRoute } from "../../../src/core/route.ts";
import { catalogObservedFor } from "../../../src/core/types.ts";
import type { Request } from "../../../src/core/types.ts";
import { syntheticCapabilities } from "../../fixtures/synthetic-capabilities.ts";

const policy = readPolicy(new URL("../../../config/policy.toml", import.meta.url));
const now = Date.UTC(2026, 11, 15, 12);
const hosts = { attestationDays: 30, allowedProjects: [], instances: {} };
const checkout = { id: "project", path: "/project", git: true };
const request: Request = { category: "complex_debugging", size: "normal", risk: "normal", access: "read",
  needs: [], project: "/project", depth: 0 };
const route = (catalog: ReturnType<typeof importCapabilities>["catalog"], overrides: Partial<Request> = {}) =>
  selectRoute({ policy, request: { ...request, ...overrides }, catalog, now });

const ember = "opencode-go/muse-ember-1.1";
const flash = "opencode-go/deepseek-v4.1-flash";
const kimi = "opencode-go/kimi-k3.1-pro";
const metered = "anthropic/claude-sonnet-5-5";
const goPolicy: typeof policy = {
  ...policy,
  roles: {
    ...policy.roles,
    flash: { provider: "opencode-go", model: flash, max_effort: "high" },
    kimi: { provider: "opencode-go", model: kimi, max_effort: "high" },
  },
};

test("OpenCode import keeps exact policy IDs and normalizes variants at standard speed", () => {
  const raw = syntheticCapabilities("capabilities-opencode.json");
  const { catalog, diagnostics } = importCapabilities(raw, { policy: goPolicy, now });
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(catalog.providers, [{
    provider: "opencode-go", instance: "opencode", coverage: "complete",
    models: [ember, flash, kimi].map((model) => ({
      model, efforts: model === ember ? ["low", "medium", "high"] : ["low", "high"],
      standardSpeed: true, speedOption: false, access: "unknown",
    })),
  }]);

  const shipped = importCapabilities(raw, { policy, now });
  assert.deepEqual(shipped.diagnostics, []);
  assert.deepEqual(shipped.catalog.providers.map(({ models }) => models.map(({ model }) => model)), [[ember, kimi]]);

  const withoutGo = { ...policy, providers: { ...policy.providers } };
  delete withoutGo.providers["opencode-go"];
  const excluded = importCapabilities(raw, { policy: withoutGo, now });
  assert.deepEqual(excluded.catalog.providers, []);
  assert.deepEqual(excluded.diagnostics, ["provider_not_in_policy:opencode-go"]);
  assert.deepEqual(routingCatalog(catalog, hosts, checkout, now).providers, []);
});

test("the T3 adapter excludes metered and malformed Go role IDs from import and dispatch", () => {
  const raw = syntheticCapabilities("capabilities-opencode.json");
  const invalid = [metered, "opencode-go/", "opencode-go/nested/model", "opencode-go/model name", "opencode-go/model\n"];
  const roles = { ...policy.roles };
  for (const [index, model] of invalid.entries()) {
    roles[`invalid-${index}`] = { ...policy.roles.ember!, model };
    if (model !== metered) raw.providers[0].models.push({ ...raw.providers[0].models[0], id: model });
  }
  const { catalog } = importCapabilities(raw, { policy: parsePolicy({ ...policy, roles }), now });
  assert.deepEqual(catalog.providers[0]?.models.map(({ model }) => model), [ember, kimi]);
  const selected = route(catalog, { category: "explore_codebase" }).route;
  assert.ok(selected);
  for (const model of invalid) {
    assert.equal(buildDispatch({ route: { ...selected, model }, request, decisionId: "test", attempt: 1,
      isolation: "shared" }), undefined, JSON.stringify(model));
  }
});

test("an explicit Go catalog retains only subscription model IDs", () => {
  const { catalog } = importCapabilities(syntheticCapabilities("capabilities-opencode.json"), { policy, now });
  const provider = catalog.providers[0]!;
  provider.models.push({ ...provider.models[0]!, model: metered });
  const project = resolveCheckout(process.cwd());
  const eligible = { ...hosts, instances: { opencode: { provider: "opencode-go", signIn: "subscription" as const,
    billing: "included_only" as const, verifiedAt: now, projects: [project.path] } } };
  assert.deepEqual(routingCatalog(catalog, eligible, project, now).providers[0]?.models.map(({ model }) => model), [ember, kimi]);
});

test("an OpenCode model without the requested high variant is excluded", () => {
  const raw = syntheticCapabilities("capabilities-opencode.json");
  const { catalog } = importCapabilities(raw, { policy, now });
  assert.equal(route(catalog, { category: "explore_codebase" }).route?.model, ember);

  raw.providers[0].models[0].options[0].values = ["t3:default", "low", "medium", "xhigh", "max"];
  const reduced = importCapabilities(raw, { policy, now }).catalog;
  assert.deepEqual(route(reduced, { category: "explore_codebase" }).excluded[0],
    { role: "ember", reason: "effort_unavailable" });
});

test("a full list reduces to policy models and leaves unreported capabilities absent", () => {
  const raw = syntheticCapabilities("capabilities-full.json");
  raw.providers[0].displayName = "DISPLAY_MARKER";
  raw.providers[0].models[0].label = "LABEL_MARKER";
  raw.unexpected = "EXTRA_MARKER";
  const { catalog, diagnostics } = importCapabilities(raw, { policy, now });
  assert.deepEqual(diagnostics, []);
  assert.doesNotMatch(JSON.stringify(catalog), /MARKER/);
  assert.deepEqual(catalog.providers.map(({ provider, instance, coverage }) => [provider, instance, coverage]),
    [["openai", "codex", "complete"], ["anthropic", "claude", "complete"]]);
  const [openai, anthropic] = catalog.providers;
  assert.equal(openai!.models.length, 4);
  const sol = openai!.models.find(({ model }) => model === "gpt-6.2-sol")!;
  assert.deepEqual(sol, { model: "gpt-6.2-sol", efforts: ["low", "medium", "high"], standardSpeed: true,
    speedOption: true, access: "unknown" });
  assert.ok(!("tools" in sol) && !("inputs" in sol));
  const haiku = anthropic!.models.find(({ model }) => model === "claude-haiku-5-5")!;
  assert.equal(haiku.speedOption, false);
  assert.equal(haiku.standardSpeed, true);
  assert.equal(route(catalog).action, "delegate");
  assert.deepEqual(route(catalog, { needs: ["shell"] }).route?.unverified, ["tools"]);
});

test("a model whose speed option cannot be standard is excluded", () => {
  const raw = syntheticCapabilities("capabilities-full.json");
  raw.providers[0].models.find(({ id }: { id: string }) => id === "gpt-6.3-astra")
    .options.find(({ id }: { id: string }) => id === "serviceTier").values = ["fast"];
  const { catalog } = importCapabilities(raw, { policy, now });
  const decision = route(catalog);
  assert.deepEqual(decision.excluded.find(({ role }) => role === "astra"), { role: "astra", reason: "standard_speed_unavailable" });
  assert.equal(decision.route?.role, "opus");
});

test("a model without the effort option is excluded rather than assumed", () => {
  const raw = syntheticCapabilities("capabilities-full.json");
  const astra = raw.providers[0].models.find(({ id }: { id: string }) => id === "gpt-6.3-astra");
  astra.options = astra.options.filter(({ id }: { id: string }) => id !== "reasoningEffort");
  const { catalog } = importCapabilities(raw, { policy, now });
  assert.deepEqual(route(catalog).excluded[0], { role: "astra", reason: "effort_unavailable" });
});

test("unknown drivers, disabled instances, and empty catalogs are excluded", () => {
  const raw = syntheticCapabilities("capabilities-full.json");
  raw.providers.push({ ...structuredClone(raw.providers[0]), providerInstanceId: "other", driverKind: "mystery" });
  raw.providers[1].canRunChildTask = false;
  const { catalog, diagnostics } = importCapabilities(raw, { policy, now });
  assert.deepEqual(catalog.providers.map(({ provider }) => provider), ["openai"]);
  assert.deepEqual(diagnostics, ["instance_disabled:claude", "unsupported_driver:mystery"]);

  const empty = importCapabilities({ providers: [{ ...raw.providers[0], models: [] }] }, { policy, now });
  assert.deepEqual(empty.catalog.providers, []);
  assert.deepEqual(empty.diagnostics, ["empty_catalog:codex"]);
  const decision = route(empty.catalog);
  assert.equal(decision.action, "stop");
  assert.ok(decision.excluded.every(({ reason }) => reason === "model_absent"));
});

test("the driver table also filters explicit catalogs", () => {
  const { catalog } = importCapabilities(syntheticCapabilities("capabilities-full.json"), { policy, now });
  const unknown = { ...catalog, providers: [{ ...catalog.providers[0]!, provider: "mystery" }] };
  assert.deepEqual(routingCatalog(unknown, hosts, checkout, now).providers, []);
});

test("two instances of one provider need the host configuration to choose", () => {
  const raw = syntheticCapabilities("capabilities-full.json");
  raw.providers.push({ ...structuredClone(raw.providers[0]), providerInstanceId: "codex-second" });
  const ambiguous = importCapabilities(raw, { policy, now });
  assert.deepEqual(ambiguous.catalog.providers.map(({ provider }) => provider), ["anthropic"]);
  assert.deepEqual(ambiguous.diagnostics, ["ambiguous_instances:openai"]);
  const chosen = importCapabilities(raw, { policy, now, instances: { openai: "codex-second" } });
  assert.equal(chosen.catalog.providers.find(({ provider }) => provider === "openai")?.instance, "codex-second");
});

test("a model hidden by a short list is not absent until a search confirms it", () => {
  const short = importCapabilities(syntheticCapabilities("capabilities-short.json"), { policy, now });
  assert.deepEqual(short.catalog.providers.map(({ coverage }) => coverage), ["short", "short"]);
  const hidden = route(short.catalog);
  assert.equal(hidden.action, "refresh_catalog");
  assert.deepEqual(hidden.reasons, ["catalog_short_list"]);
  assert.deepEqual(hidden.excluded.map(({ role }) => role), ["astra", "opus"]);

  const found = importCapabilities(syntheticCapabilities("capabilities-search.json"), {
    policy, now: now + 1000, search: "gpt-6.3-astra", previous: short.catalog });
  assert.deepEqual(found.catalog.providers[0]!.models.map(({ model }) => model), ["gpt-6.2-sol", "gpt-6.3-astra"]);
  assert.equal(found.catalog.providers[0]!.coverage, "short");
  const resolved = selectRoute({ policy, request, catalog: found.catalog, now: now + 1000 });
  assert.equal(resolved.action, "delegate");
  assert.equal(resolved.route?.role, "astra");

  const absent = importCapabilities(syntheticCapabilities("capabilities-search-absent.json"), {
    policy, now: now + 1000, search: "gpt-6.3-astra", previous: short.catalog });
  assert.deepEqual(absent.catalog.providers[0]!.absent, ["gpt-6.3-astra"]);
  const afterAbsent = selectRoute({ policy, request, catalog: absent.catalog, now: now + 1000 });
  assert.deepEqual(afterAbsent.reasons, ["catalog_short_list"]);
  assert.deepEqual(afterAbsent.excluded, [
    { role: "astra", reason: "model_absent" },
    { role: "opus", reason: "catalog_short_list" },
  ]);
  assert.ok(absent.catalog.providers[0]!.models.every(({ model }) => model !== "gpt-6.3-astra"));
});

test("a search that is cut off by the list limit does not confirm absence", () => {
  const raw = syntheticCapabilities("capabilities-search-absent.json");
  raw.providers[0].omittedModels = 5;
  const previous = importCapabilities(syntheticCapabilities("capabilities-short.json"), { policy, now }).catalog;
  const { catalog } = importCapabilities(raw, { policy, now: now + 1000, search: "gpt-6.3-astra", previous });
  assert.equal(catalog.providers[0]!.absent, undefined);
});

test("a search needs a current catalog to extend", () => {
  const short = importCapabilities(syntheticCapabilities("capabilities-short.json"), { policy, now });
  const later = now + 7 * 86_400_000;
  const search = (previous?: typeof short.catalog, at = later) => () => importCapabilities(
    syntheticCapabilities("capabilities-search.json"), { policy, now: at, search: "gpt-6.3-astra", previous });
  assert.doesNotThrow(search(short.catalog, later - 1));
  assert.throws(search(short.catalog), /current stored catalog/);
  assert.throws(search(undefined, now), /current stored catalog/);
});

test("a search keeps the catalog's age and records only the searched model", () => {
  const short = importCapabilities(syntheticCapabilities("capabilities-short.json"), { policy, now });
  const at = now + 7 * 86_400_000 - 1;
  const found = importCapabilities(syntheticCapabilities("capabilities-search.json"), {
    policy, now: at, search: "gpt-6.3-astra", previous: short.catalog });
  assert.equal(found.catalog.observedAt, now);
  assert.deepEqual(found.catalog.searched, { "gpt-6.3-astra": at });
  assert.equal(catalogObservedFor(found.catalog, "gpt-6.3-astra"), at);
  assert.equal(catalogObservedFor(found.catalog, "gpt-6.2-sol"), now);
  // The search does not extend the other data past its original expiry.
  const expired = selectRoute({ policy, request, catalog: found.catalog, now: now + 7 * 86_400_000 });
  assert.deepEqual(expired.reasons, ["catalog_stale"]);
});

test("a search result without a provider keeps that provider's earlier data", () => {
  const full = importCapabilities(syntheticCapabilities("capabilities-full.json"), { policy, now });
  const raw = syntheticCapabilities("capabilities-search.json");
  raw.providers = raw.providers.filter(({ driverKind }: { driverKind: string }) => driverKind === "codex");
  const found = importCapabilities(raw, { policy, now: now + 1000, search: "gpt-6.3-astra", previous: full.catalog });
  assert.deepEqual(found.catalog.providers.find(({ provider }) => provider === "anthropic"),
    full.catalog.providers.find(({ provider }) => provider === "anthropic"));
  assert.equal(found.catalog.providers.length, 2);
});

test("a stale stored catalog asks for a refresh", () => {
  const { catalog } = importCapabilities(syntheticCapabilities("capabilities-full.json"), { policy, now });
  const decision = selectRoute({ policy, request, catalog, now: now + 7 * 86_400_000 });
  assert.deepEqual([decision.action, decision.reasons], ["refresh_catalog", ["catalog_stale"]]);
});

test("invalid capabilities name the failing path and nothing else", () => {
  assert.throws(() => importCapabilities({ providers: [{ driverKind: "codex", secret: "SECRET_MARKER" }] }, { policy, now }),
    (error: Error) => /providers\.0\.providerInstanceId/.test(error.message) && !/SECRET_MARKER/.test(error.message));
});
