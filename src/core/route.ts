import { effortRank, validatePolicy, type Policy, type RouteSpec } from "./policy.ts";
import {
  requestSchema, type Availability, type Catalog, type Decision, type Exclusion,
  type Request, type ResolvedRoute, type RouteSource,
} from "./types.ts";

const CATALOG_LIFETIME = 24 * 60 * 60 * 1000;
const QUOTA_LIFETIME = 5 * 60 * 1000;

type Inputs = {
  policy: unknown;
  request: unknown;
  catalog?: Catalog;
  availability?: Availability;
  now: number;
};

export type RouteContext = Omit<Inputs, "policy" | "request"> & { policy: Policy; request: Request };
export type Candidate = RouteSpec & { source: RouteSource };

export function taskForRequest(policy: Policy, request: Request): Policy["tasks"][string] | undefined {
  if (!Object.hasOwn(policy.tasks, request.category)) return undefined;
  const task = policy.tasks[request.category];
  if (task?.row === 22 && request.risk === "high") {
    return Object.values(policy.tasks).find(({ row }) => row === 23);
  }
  return task;
}

function quotaExhausted(
  availability: Availability | undefined, now: number, provider: string, account?: string, group?: string,
): boolean {
  if (!account || !group) return false;
  const snapshots = (availability?.quota ?? []).filter((snapshot) =>
    snapshot.provider === provider && snapshot.account === account && snapshot.group === group
      && snapshot.observedAt <= now && now - snapshot.observedAt < QUOTA_LIFETIME,
  );
  const latest = Math.max(-Infinity, ...snapshots.map(({ observedAt }) => observedAt));
  return snapshots.some(({ observedAt, windows }) => observedAt === latest
    && windows.some(({ remaining, resetAt }) => remaining === 0 && resetAt > now));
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

  const entries = eligible.map((candidate) => {
    const role = Object.hasOwn(policy.roles, candidate.role) ? policy.roles[candidate.role] : undefined;
    const provider = catalog.providers.find((entry) => entry.provider === role?.provider);
    const model = provider?.models.find((entry) => entry.model === role?.model);
    return { candidate, role, provider, model };
  });

  for (const { candidate, role, provider, model } of entries) {
    // A search or a complete list confirms absence. A short list only hides a model.
    if (provider?.coverage === "short" && !model && !(role && provider.absent?.includes(role.model))) {
      excluded.push({ role: candidate.role, reason: "catalog_short_list" });
    }
  }
  if (excluded.some(({ reason }) => reason === "catalog_short_list")) {
    return { routes, excluded, refresh: "catalog_short_list" };
  }

  for (const { candidate, role, provider, model } of entries) {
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
    if (quotaExhausted(availability, now, role.provider, provider.account, model.quotaGroup)) {
      reject("quota_exhausted");
      continue;
    }
    const route: ResolvedRoute = { ...candidate, provider: role.provider, instance: provider.instance, model: model.model };
    const unverified: NonNullable<ResolvedRoute["unverified"]> = [];
    if (!tools && request.needs.length) unverified.push("tools");
    if (!inputs && request.inputs?.length) unverified.push("inputs");
    if (unverified.length) route.unverified = unverified;
    routes.push(route);
  }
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
  const request = checkedRequest.data;

  if (request.depth >= policy.limits.max_depth) return decide("direct", ["depth_limit"]);
  if (request.manualSelection) return decide("manual", ["user_selected_route"]);
  if (!Object.hasOwn(policy.tasks, request.category)) return decide("direct", ["unknown_category"]);
  if (request.size === "small" && request.risk === "low" && !request.independentFrom) {
    return decide("direct", ["small_low_risk"]);
  }

  const task = taskForRequest(policy, request);
  if (!task) return decide("stop", ["review_category_missing"]);
  const { routes, excluded, refresh } = inspectCandidates({ ...inputs, policy, request }, [
    { ...task.primary, source: "primary" },
    ...task.fallback.map((route): Candidate => ({ ...route, source: "fallback" })),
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
