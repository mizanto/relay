import { effortRank, validatePolicy, type Policy, type RouteSpec } from "./policy.ts";
import {
  CATALOG_LIFETIME, requestSchema, type Availability, type Catalog, type CategoryRequest, type Decision, type Exclusion,
  type Request, type ResolvedRoute, type RouteSource,
} from "./types.ts";

type Inputs = {
  policy: unknown;
  request: unknown;
  catalog?: Catalog;
  availability?: Availability;
  now: number;
};

export type RouteContext = Omit<Inputs, "policy" | "request"> & { policy: Policy; request: Request };
export type Candidate = RouteSpec & { source: RouteSource };

export function resolveRequest(policy: Policy, request: Request): CategoryRequest | undefined {
  if ("category" in request) return request;
  const { profile, complexity, ...fields } = request;
  if (!policy.profiles || !Object.hasOwn(policy.profiles, profile)) return undefined;
  return { category: policy.profiles[profile]![complexity], ...fields };
}

export function taskForRequest(policy: Policy, request: CategoryRequest): Policy["tasks"][string] | undefined {
  if (!Object.hasOwn(policy.tasks, request.category)) return undefined;
  const task = policy.tasks[request.category];
  if (task?.row === 22 && request.risk === "high") {
    return Object.values(policy.tasks).find(({ row }) => row === 23);
  }
  return task;
}

export function inspectCandidates(context: RouteContext, candidates: Candidate[]): {
  routes: ResolvedRoute[];
  excluded: Exclusion[];
  refresh?: string;
} {
  const { policy, request, catalog, availability, now } = context;
  const excluded: Exclusion[] = [];
  const routes: ResolvedRoute[] = [];
  const eligible = candidates.filter((candidate) => {
    const role = Object.hasOwn(policy.roles, candidate.role) ? policy.roles[candidate.role] : undefined;
    if (role && role.provider === request.independentFrom) {
      excluded.push({ role: candidate.role, reason: "same_provider_as_author" });
      return false;
    }
    return true;
  });
  if (eligible.length === 0) return { routes, excluded };
  if (!catalog) return { routes, excluded, refresh: "catalog_missing" };
  if (catalog.observedAt > now || now - catalog.observedAt >= CATALOG_LIFETIME) {
    return { routes, excluded, refresh: "catalog_stale" };
  }

  let needsSearch = false;
  for (const candidate of eligible) {
    const role = Object.hasOwn(policy.roles, candidate.role) ? policy.roles[candidate.role] : undefined;
    const reject = (reason: string) => excluded.push({ role: candidate.role, reason });
    if (!role || policy.limits.forbidden_models.includes(role.model) ||
        effortRank[candidate.effort] > effortRank[role.max_effort]) {
      reject("policy_limit");
      continue;
    }
    if ((availability?.disabledUntil?.[role.provider] ?? 0) > now) {
      reject("provider_disabled");
      continue;
    }
    const provider = catalog.providers.find((entry) => entry.provider === role.provider);
    const model = provider?.models.find((entry) => entry.model === role.model);
    // A search or a complete list confirms absence. A short list only hides a model.
    if (provider?.coverage === "short" && !model && !provider.absent?.includes(role.model)) {
      reject("catalog_short_list");
      if (routes.length === 0) needsSearch = true;
      continue;
    }
    if (!provider || !model) {
      reject("model_absent");
      continue;
    }

    const before = excluded.length;
    if (model.access === "paid") reject("paid_access");
    if (!model.standardSpeed) reject("standard_speed_unavailable");
    if (!model.efforts.includes(candidate.effort)) reject("effort_unavailable");
    const { inputs, tools } = model;
    if (inputs && request.inputs?.some((input) => !inputs.includes(input))) reject("input_unavailable");
    if (tools && request.needs.some((tool) => !tools.includes(tool))) reject("tool_unavailable");
    if (excluded.length > before) continue;
    const route: ResolvedRoute = { ...candidate, provider: role.provider, instance: provider.instance, model: model.model };
    const unverified: NonNullable<ResolvedRoute["unverified"]> = [];
    if (!tools && request.needs.length) unverified.push("tools");
    if (!inputs && request.inputs?.length) unverified.push("inputs");
    if (unverified.length) route.unverified = unverified;
    routes.push(route);
  }
  if (needsSearch) return { routes: [], excluded, refresh: "catalog_short_list" };
  return { routes, excluded };
}

export function selectRoute(inputs: Inputs): Decision {
  const checkedPolicy = validatePolicy(inputs.policy);
  if (!checkedPolicy.success) return { action: "stop", reasons: ["invalid_policy"], excluded: [] };
  const policy = checkedPolicy.data;
  const decide = (action: Decision["action"], reasons: string[], excluded: Exclusion[] = []): Decision =>
    ({ action, reasons, excluded, policyVersion: policy.version });
  const checkedRequest = requestSchema.safeParse(inputs.request);
  if (!checkedRequest.success) return decide("stop", ["invalid_request"]);
  const request = resolveRequest(policy, checkedRequest.data);
  if (!request) return decide("stop", ["invalid_request"]);

  if (request.depth >= policy.limits.max_depth) return decide("direct", ["depth_limit"]);
  if (request.manualSelection) return decide("manual", ["user_selected_route"]);
  if (!Object.hasOwn(policy.tasks, request.category)) {
    return { ...decide("stop", ["unknown_category"]), categories: Object.keys(policy.tasks) };
  }
  if (request.size === "small" && request.risk === "low" && !request.independentFrom) {
    return decide("direct", ["small_low_risk"]);
  }

  const task = taskForRequest(policy, request);
  if (!task) return decide("stop", ["review_category_missing"]);
  const { catalog, availability, now } = inputs;
  const provider = policy.roles[task.primary.role]!.provider;
  // When the optional provider is off, the first incumbent gets the normal primary attempt budget.
  const useIncumbent = task.primary_requires_provider && catalog
    && (!catalog.providers.some((entry) => entry.provider === provider) || (availability?.disabledUntil?.[provider] ?? 0) > now);
  const [primary, ...fallback] = useIncumbent ? task.fallback : [task.primary, ...task.fallback];
  const { routes, excluded, refresh } = inspectCandidates({ ...inputs, policy, request }, [
    { ...primary!, source: "primary" },
    ...fallback.map((route): Candidate => ({ ...route, source: "fallback" })),
  ]);
  if (refresh) return decide("refresh_catalog", [refresh], excluded);
  const route = routes[0];
  if (!route) {
    return decide("stop", request.independentFrom ? ["independence_unavailable"] : ["no_eligible_route"], excluded);
  }

  const caller = request.caller;
  if (!request.independentFrom && caller?.instance === route.instance
      && caller.model === route.model && caller.effort === route.effort) {
    return { ...decide("direct", ["caller_matches"], excluded), route };
  }
  return {
    ...decide("delegate", [request.independentFrom ? "independence_required" : route.source], excluded),
    route,
  };
}
