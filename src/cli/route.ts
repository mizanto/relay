import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { applyBillingGate } from "../core/billing.ts";
import { parseArgs } from "node:util";
import { selectRoute } from "../core/route.ts";
import { catalogSchema, requestSchema, type Catalog, type Decision, type Request } from "../core/types.ts";
import { resolveCheckout } from "./checkout.ts";
import { readHostConfig } from "./host-config.ts";
import { defaultStateDirectory, StateError, withState } from "./state.ts";
import { readPolicy } from "./policy-file.ts";

function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Invalid ${label} JSON`);
  }
}

function readRequest(): Request {
  const request = requestSchema.safeParse(parseJson(readFileSync(0, "utf8"), "request"));
  if (!request.success) {
    throw new Error(`Invalid request: ${request.error.issues.map(({ path }) => path.join(".") || "request").join(", ")}`);
  }
  return request.data;
}

export function readCatalog(path: string): Catalog | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw new Error("Cannot read catalog");
  }

  const catalog = catalogSchema.safeParse(parseJson(text, "catalog"));
  if (!catalog.success) {
    const issues = catalog.error.issues.map(({ path, message }) => `${path.join(".") || "catalog"}: ${message}`);
    throw new Error(`Invalid catalog: ${issues.join("; ")}`);
  }
  return catalog.data;
}

function printDecision(decision: Decision, decisionId = randomUUID()): void {
  console.log(JSON.stringify({ decisionId, ...decision }));
}

export function asDryRun(decision: Decision): Decision {
  return { ...decision, action: "manual", reasons: [...decision.reasons, "dry_run"] };
}

function routeOptions(args: string[]) {
  try {
    return parseArgs({
      args, options: { policy: { type: "string" }, catalog: { type: "string" },
        json: { type: "boolean" }, "state-dir": { type: "string" } },
    }).values;
  } catch {
    throw new Error("Invalid route arguments");
  }
}

export function runRoute(args: string[]): number {
  try {
    const values = routeOptions(args);
    if (!values.policy || !values.catalog) throw new Error("relay route requires --policy and --catalog paths");

    const request = readRequest();
    let policy;
    try {
      policy = readPolicy(values.policy);
    } catch (error) {
      printDecision({ action: "stop", reasons: ["invalid_policy"], excluded: [] });
      throw error;
    }

    const catalog = readCatalog(values.catalog);
    const now = Date.now();
    const hosts = readHostConfig(join(dirname(values.policy), "hosts.toml"));
    const id = randomUUID();
    let checkout;
    try {
      checkout = resolveCheckout(request.project);
    } catch {
      printDecision({ action: "stop", reasons: ["checkout_unavailable"], excluded: [] }, id);
      return 0;
    }
    let recommendation: Decision | undefined;
    try {
      const decision = withState(values["state-dir"] ?? defaultStateDirectory(), (state) => {
        recommendation = selectRoute({ policy, request, catalog, now,
          availability: { disabledUntil: state.disabledUntil(now) } });
        const gated = applyBillingGate(recommendation, hosts, now);
        const dryRun = recommendation.action === "delegate" ? asDryRun(gated) : gated;
        return state.recordDecision({ id, checkout, now,
          category: Object.hasOwn(policy.tasks, request.category) ? request.category : "unknown",
          decision: dryRun });
      });
      printDecision(decision, id);
    } catch (error) {
      const local = recommendation ?? selectRoute({ policy, request, catalog, now });
      if (local.action === "direct") {
        printDecision({ ...local, reasons: [...local.reasons, "state_unavailable"] }, id);
      } else {
        const reason = error instanceof StateError ? error.message : "state_unavailable";
        printDecision({ action: "stop", reasons: [reason], excluded: [] }, id);
      }
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
