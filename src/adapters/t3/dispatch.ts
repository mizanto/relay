import { allowsModelId } from "../../core/policy.ts";
import type { Catalog, Request, ResolvedRoute } from "../../core/types.ts";
import { driverForProvider } from "./drivers.ts";

export type Dispatch = {
  target: { providerInstanceId: string; model: string; options: Record<string, string | boolean> };
  role: "implementation" | "research" | "review" | "design" | "test" | "general";
  isolation: "shared" | "worktree";
  mode: "async";
  clientRequestId: string;
};

const readRoles: Array<[RegExp, Dispatch["role"]]> = [
  [/review|critique/, "review"],
  [/design|architecture|plan|break_down/, "design"],
  [/test/, "test"],
  [/find|explore|analy|debug|extract|documentation|logs|performance|dependencies|compact/, "research"],
];

function taskRole(request: Request): Dispatch["role"] {
  if (/test/.test(request.category)) return "test";
  if (request.access === "write") return "implementation";
  return readRoles.find(([pattern]) => pattern.test(request.category))?.[1] ?? "general";
}

export function catalogModel(catalog: Catalog | undefined, route: ResolvedRoute) {
  return catalog?.providers.find(({ provider, instance }) => provider === route.provider && instance === route.instance)
    ?.models.find(({ model }) => model === route.model);
}

/**
 * Builds `delegate_task` arguments for a core route, or nothing if the route's provider has no driver entry.
 * The instance and model come from the route, so they come from the catalog. Effort is always sent. Standard
 * speed is sent whenever the model may expose a speed option, because a child inherits the parent's options.
 * The same decision and attempt always give the same `clientRequestId`, and a new attempt gives a new one.
 */
export function buildDispatch(input: {
  route: ResolvedRoute; request: Request; catalog?: Catalog; decisionId: string; attempt: number;
  isolation: Dispatch["isolation"];
}): Dispatch | undefined {
  const { route, request, decisionId, attempt, isolation } = input;
  const driver = driverForProvider(route.provider);
  if (!driver || !allowsModelId(route.provider, route.model)) return undefined;
  const options: Dispatch["target"]["options"] = { [driver.effort]: route.effort };
  if (driver.speed && catalogModel(input.catalog, route)?.speedOption !== false) {
    options[driver.speed.option] = driver.speed.standard;
  }
  return {
    target: { providerInstanceId: route.instance, model: route.model, options },
    role: taskRole(request),
    isolation,
    mode: "async",
    clientRequestId: `relay:${decisionId}:${attempt}`,
  };
}
