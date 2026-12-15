import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { applyBillingGate } from "../core/billing.ts";
import { readHostConfig } from "./host-config.ts";
import { parseArgs } from "node:util";
import { selectRoute } from "../core/route.ts";
import { catalogSchema, requestSchema, type Catalog, type Decision, type Request } from "../core/types.ts";
import { resolveCheckout } from "./checkout.ts";
import { defaultStateDirectory, withState } from "./state.ts";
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

function readCatalog(path: string): Catalog | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }

  const catalog = catalogSchema.safeParse(parseJson(text, "catalog"));
  if (!catalog.success) {
    const issues = catalog.error.issues.map(({ path, message }) => `${path.join(".") || "catalog"}: ${message}`);
    throw new Error(`Invalid catalog at ${path}: ${issues.join("; ")}`);
  }
  return catalog.data;
}

function printDecision(decision: Decision, decisionId = randomUUID()): void {
  console.log(JSON.stringify({ decisionId, ...decision }));
}

export function runRoute(args: string[]): number {
  try {
    const { values } = parseArgs({
      args, options: { policy: { type: "string" }, catalog: { type: "string" }, json: { type: "boolean" }, "state-dir": { type: "string" } },
    });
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
    try {
      const decision = withState(values["state-dir"] ?? defaultStateDirectory(), (state) => {
        const recommendation = selectRoute({ policy, request, catalog, now,
          availability: { disabledUntil: state.disabledUntil(now) } });
        const gated = applyBillingGate(recommendation, hosts, now);
        const dryRun: Decision = recommendation.action === "delegate"
          ? { ...gated, action: "manual", reasons: [...gated.reasons, "dry_run"] }
          : gated;
        return state.recordDecision({ id, checkout, now,
          category: Object.hasOwn(policy.tasks, request.category) ? request.category : "unknown",
          decision: dryRun });
      });
      printDecision(decision, id);
    } catch (error) {
      printDecision({ action: "stop", reasons: [(error as Error).message], excluded: [] }, id);
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
