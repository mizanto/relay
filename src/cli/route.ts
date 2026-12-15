import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { applyBillingGate } from "../core/billing.ts";
import { readHostConfig } from "./host-config.ts";
import { parseArgs } from "node:util";
import { selectRoute } from "../core/route.ts";
import { catalogSchema, requestSchema, type Catalog, type Decision, type Request } from "../core/types.ts";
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

function printDecision(decision: Decision): void {
  console.log(JSON.stringify({ decisionId: randomUUID(), ...decision }));
}

export function runRoute(args: string[]): number {
  try {
    const { values } = parseArgs({
      args, options: { policy: { type: "string" }, catalog: { type: "string" }, json: { type: "boolean" } },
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
    const recommendation = selectRoute({ policy, request, catalog, now });
    const hosts = readHostConfig(join(dirname(values.policy), "hosts.toml"));
    const decision = applyBillingGate(recommendation, hosts, now);
    printDecision(recommendation.action === "delegate"
      ? { ...decision, action: "manual", reasons: [...decision.reasons, "dry_run"] }
      : decision);
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
