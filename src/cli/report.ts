import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { nextAttempt } from "../core/attempts.ts";
import { normalizeT3Report, observeModel, t3ReportSchema } from "../adapters/t3/outcome.ts";
import type { Dispatch } from "../adapters/t3/dispatch.ts";
import type { HostConfig } from "../core/billing.ts";
import { inspectCandidates, type RouteContext } from "../core/route.ts";
import { catalogObservedFor, requestSchema, type Decision, type ResolvedRoute } from "../core/types.ts";
import { resolveCheckout, type Checkout } from "./checkout.ts";
import { fingerprintCheckout } from "./git-fingerprint.ts";
import { readHostConfig } from "./host-config.ts";
import { readPolicy } from "./policy-file.ts";
import { gateDelegation } from "./delegation.ts";
import { defaultHost, explicitCatalog, routingCatalog, storedCatalog } from "./catalog-source.ts";
import { defaultStateDirectory, requestHash, withState, type Lifecycle, type State } from "./state.ts";
import { commandFailure, decisionId, failureResult, printResult, stateDirectoryOption } from "./status.ts";
import { availabilityFor, refreshUsage, type UsageReaders } from "./usage.ts";

const base = {
  sequence: z.int().positive(),
  attempt: z.int().positive(),
};
const retry = { ...base, request: requestSchema };
const expiry = z.int().positive();
export const reportSchema = z.union([
  z.strictObject({ ...base, kind: z.enum(["started", "in_progress", "approval_required", "wait_timeout",
    "passed", "cancelled", "unknown", "model_mismatch", "permission_denied", "invalid_request", "check_required"]) }),
  z.strictObject({ ...retry, kind: z.enum(["quality_failure", "catalog_refreshed"]) }),
  z.strictObject({ ...retry, kind: z.literal("dispatch_rejected"), cause: z.literal("model_unavailable") }),
  z.strictObject({ ...retry, kind: z.literal("dispatch_rejected"), cause: z.literal("provider_unavailable"), until: expiry }),
  z.strictObject({ ...retry, kind: z.literal("unavailable"), cause: z.enum(["provider_unavailable", "quota_exhausted"]),
    stopped: z.literal(true), until: expiry }),
]);

type Report = z.infer<typeof reportSchema>;
type Result = {
  action: string; reason: string; attempt?: number; route?: ResolvedRoute; reasons?: string[];
  dispatch?: Dispatch; dispatchPreview?: true; observedModel?: string;
};
type Context = Omit<RouteContext, "availability"> & { hosts: HostConfig; checkout: Checkout };

const stop = (reason: string): Result => ({ action: "stop", reason });
const finalOutcomes: Report["kind"][] = ["passed", "quality_failure", "unavailable", "model_mismatch"];

function startsOnOutcome(lifecycle: Lifecycle, kind: Report["kind"]): boolean {
  return finalOutcomes.includes(kind) && (lifecycle.phase === "offered"
    || (lifecycle.phase === "held" && lifecycle.hold === "unknown" && lifecycle.heldFrom === "offered"));
}

function ordered(lifecycle: Lifecycle, kind: Report["kind"]): boolean {
  switch (lifecycle.phase) {
    case "offered":
      return ["started", "dispatch_rejected", "invalid_request", "permission_denied", "cancelled", "unknown"].includes(kind);
    case "running":
      return !["started", "dispatch_rejected", "invalid_request", "catalog_refreshed"].includes(kind);
    case "refresh":
      return kind === "catalog_refreshed" || kind === "cancelled";
    case "held":
      return kind === "cancelled" || kind === "model_mismatch"
        || (lifecycle.hold === "unknown" && ["unavailable", "passed", "quality_failure", "permission_denied"].includes(kind))
        // The launch response was lost and the child was found later, so the same attempt starts once.
        || (lifecycle.hold === "unknown" && lifecycle.heldFrom === "offered"
          && ["started", "dispatch_rejected", "invalid_request"].includes(kind));
    default:
      return false;
  }
}

function checkoutCheck(lifecycle: Lifecycle, path: string): string | undefined {
  if (!lifecycle.fingerprint) return undefined;
  try {
    const after = fingerprintCheckout(path);
    if (!after) return "fingerprint_unavailable";
    if (JSON.stringify(after) !== JSON.stringify(lifecycle.fingerprint)) return "checkout_changed";
  } catch {
    return "fingerprint_unavailable";
  }
  return undefined;
}

/**
 * A fallback or escalation is a new launch, so it passes the same gate as a route: the allowlist, billing, the
 * catalog and provider disables (the caller checked the last two). If it no longer passes, the earlier task has
 * already stopped, so the decision closes and its slot is freed. Expiry never interrupts a task that is running.
 */
function offer(state: State, lifecycle: Lifecycle, route: ResolvedRoute, reason: string, context: Context,
  launch: { id: string; isolation: "shared" | "worktree" }): Result {
  const attempt = lifecycle.attempt + 1;
  const decision: Decision = { action: "delegate", route, reasons: [reason], excluded: [] };
  const gated = gateDelegation({ decision, hosts: context.hosts, checkout: context.checkout, request: context.request,
    catalog: context.catalog, decisionId: launch.id, attempt, isolation: launch.isolation, now: context.now });
  if (gated.decision.action !== "delegate") {
    lifecycle.phase = "closed";
    lifecycle.pending = undefined;
    // A metered fallback needs the user's agreement. The parent routes the same request again with this decision ID.
    if (gated.decision.reasons.at(-1) === "metered_confirmation") {
      state.saveMeteredOffer(launch.id, lifecycle.requestHash, route, context.now);
    }
    return { action: "manual", reason: gated.decision.reasons.at(-1) ?? reason, reasons: gated.decision.reasons,
      attempt: lifecycle.attempt, route, ...(gated.dispatch ? { dispatch: gated.dispatch, dispatchPreview: true as const } : {}) };
  }
  lifecycle.phase = "offered";
  lifecycle.route = route;
  lifecycle.pending = undefined;
  lifecycle.attempt = attempt;
  return { action: "delegate", reason, reasons: gated.decision.reasons, attempt, route, dispatch: gated.dispatch };
}

// Each transition of each attempt may refresh the catalog once. A second need ends the decision.
function refresh(lifecycle: Lifecycle, pending: NonNullable<Lifecycle["pending"]>, reason: string): Result {
  const key = `${lifecycle.attempt}:${pending}`;
  if (lifecycle.refreshed === key) {
    lifecycle.phase = "closed";
    lifecycle.pending = undefined;
    return stop("catalog_refresh_failed");
  }
  lifecycle.phase = "refresh";
  lifecycle.pending = pending;
  lifecycle.refreshRequested = key;
  return { action: "refresh_catalog", reason, attempt: lifecycle.attempt };
}

function retryRoute(state: State, id: string, lifecycle: Lifecycle,
  outcome: NonNullable<Lifecycle["pending"]>, context: Context): Result {
  const inputs = { ...context, availability: availabilityFor(state, context.policy, context.now, id) };
  const launch = { id, isolation: state.slot(id)?.isolation ?? "shared" as const };
  if (outcome === "invalid_request") {
    const previous = lifecycle.route;
    const { routes, refresh: reason } = inspectCandidates(inputs, [previous]);
    if (reason) return refresh(lifecycle, outcome, reason);
    const route = routes.find(({ model, instance, provider }) =>
      model === previous.model && instance === previous.instance && provider === previous.provider);
    if (route) return offer(state, lifecycle, route, "catalog_refreshed", context, launch);
    lifecycle.phase = "closed";
    return stop("original_route_unavailable");
  }
  const next = nextAttempt(inputs, state.attempts(id, "started"), { kind: outcome }, state.attempts(id, "rejected"));
  if (next.route) return offer(state, lifecycle, next.route, next.reason, context, launch);
  if (next.action === "refresh_catalog") return refresh(lifecycle, outcome, next.reason);
  lifecycle.phase = "closed";
  return stop(next.reason);
}

function transition(state: State, id: string, lifecycle: Lifecycle, report: Report,
  checkoutIssue?: string, context?: Context): Result {
  const { kind } = report;
  // A launch that was never confirmed was rejected or refused after all, so the hold ends and the report is handled as usual.
  if (lifecycle.phase === "held" && lifecycle.heldFrom === "offered" && (kind === "dispatch_rejected" || kind === "invalid_request")) {
    lifecycle.hold = undefined;
    lifecycle.heldFrom = undefined;
  }
  if (kind === "started" || startsOnOutcome(lifecycle, kind)) {
    state.recordAttempt(id, report.sequence, "started", lifecycle.route);
    lifecycle.phase = "running";
    lifecycle.hold = undefined;
    lifecycle.heldFrom = undefined;
    if (kind === "started") return { action: "wait", reason: kind, attempt: lifecycle.attempt };
  }
  if (kind === "in_progress" || kind === "wait_timeout" || kind === "approval_required" || kind === "check_required") {
    return { action: "wait", reason: kind, attempt: lifecycle.attempt };
  }
  if (kind === "unknown" || (kind === "permission_denied" && lifecycle.phase !== "offered")) {
    if (lifecycle.phase === "offered" || lifecycle.phase === "running") lifecycle.heldFrom = lifecycle.phase;
    lifecycle.phase = "held";
    lifecycle.hold = kind;
    return stop(kind);
  }
  if (kind === "invalid_request") {
    if (lifecycle.optionsRejectedAt !== undefined) {
      lifecycle.phase = "closed";
      return stop("options_rejected");
    }
    lifecycle.optionsRejectedAt = Date.now();
    return refresh(lifecycle, kind, kind);
  }
  if (report.kind === "dispatch_rejected") {
    state.recordAttempt(id, report.sequence, "rejected", lifecycle.route, report.cause);
  }
  if ("until" in report) state.disableProvider(lifecycle.route.provider, report.until, "automatic");

  if (checkoutIssue) {
    lifecycle.phase = "closed";
    return stop(checkoutIssue);
  }

  if (context) {
    if (kind === "catalog_refreshed" && lifecycle.pending) {
      lifecycle.refreshed = lifecycle.refreshRequested;
      return retryRoute(state, id, lifecycle, lifecycle.pending, context);
    }
    if (kind === "dispatch_rejected" || kind === "unavailable" || kind === "quality_failure") {
      return retryRoute(state, id, lifecycle, kind, context);
    }
  }
  lifecycle.phase = "closed";
  return kind === "passed" ? { action: "close", reason: kind } : stop(kind);
}

type Replayed = Result & { duplicate: true };

/**
 * A repeated report returns its stored answer and changes nothing. A stored `delegate` is different, because it
 * grants a launch. It is repeated only while the same attempt is still offered with its slot, and only after the
 * allowlist, billing, catalog, and provider disables pass again. Otherwise it becomes a stop or a manual answer
 * without dispatch arguments. A manual answer keeps the slot, because the launch may have happened already.
 */
function replay(state: State, id: string, stored: Result, report: Report, loadContext: Loader): Replayed {
  if (stored.action !== "delegate") return { ...stored, duplicate: true };
  const inactive = (reason: string): Replayed => ({ ...stop(reason), duplicate: true });
  const hold = (reason: string): Replayed => ({ action: "manual", reason, duplicate: true });
  const lifecycle = state.lifecycle(id);
  const slot = state.slot(id);
  if (!lifecycle || !slot || lifecycle.phase === "closed" || lifecycle.phase === "released") return inactive("decision_not_active");
  if (lifecycle.attempt !== stored.attempt || lifecycle.phase === "running") return inactive("attempt_already_started");
  if (lifecycle.phase !== "offered") return inactive("decision_not_active");
  if (!("request" in report) || !stored.route || !stored.dispatch) return hold("report_context_invalid");
  try {
    const checkout = resolveCheckout(report.request.project);
    if (checkout.id !== slot.checkoutId) return hold("report_context_mismatch");
    const now = Date.now();
    const context = { ...loadContext(report.request, checkout, now, state), now };
    if (context.policy.version !== lifecycle.policyVersion) return hold("report_policy_changed");
    const inputs = { ...context, availability: availabilityFor(state, context.policy, now, id) };
    const { routes, excluded, refresh: refreshReason } = inspectCandidates(inputs, [stored.route]);
    if (refreshReason) return hold(refreshReason);
    const route = routes.find(({ model, instance, provider }) => model === stored.route!.model
      && instance === stored.route!.instance && provider === stored.route!.provider);
    if (!route) return hold(excluded[0]?.reason ?? "route_unavailable");
    const gated = gateDelegation({ decision: { action: "delegate", route, reasons: stored.reasons ?? [], excluded: [] },
      hosts: context.hosts, checkout, request: context.request, catalog: context.catalog, decisionId: id,
      // A stored delegation was confirmed when it was granted, if it needed to be.
      attempt: lifecycle.attempt, isolation: slot.isolation, now, confirmed: true });
    if (gated.decision.action !== "delegate") return hold(gated.decision.reasons.at(-1) ?? "route_unavailable");
    if (JSON.stringify(gated.dispatch) !== JSON.stringify(stored.dispatch)) return hold("dispatch_changed");
  } catch {
    return hold("report_context_invalid");
  }
  return { ...stored, duplicate: true };
}

type ReportSnapshot = {
  lifecycle: Lifecycle;
  slot: NonNullable<ReturnType<State["slot"]>>;
  effective: Report;
  observed?: Lifecycle["observedModel"];
};

type Loader = (request: Context["request"], checkout: Checkout, now: number, state?: State) => Omit<Context, "now">;
type Extra = { executed?: string | null; reason?: string };

function reportSnapshot(state: State, id: string, report: Report, digest: string, extra: Extra,
  loadContext: Loader, allowsProjectId?: (projectId: string) => boolean): ReportSnapshot | (Result & { duplicate?: true }) {
  const lifecycle = state.lifecycle(id);
  if (!lifecycle) return stop("decision_not_active");
  if (allowsProjectId) {
    const projectId = state.decisionProject(id);
    if (!projectId || !allowsProjectId(projectId)) return stop("project_not_allowed");
  }
  const previous = state.report(id, report.sequence);
  if (previous?.digest === digest) return replay(state, id, JSON.parse(previous.result) as Result, report, loadContext);
  const slot = state.slot(id);
  if (!slot || report.attempt !== lifecycle.attempt || report.sequence !== lifecycle.sequence + 1) {
    return stop("report_out_of_order");
  }
  // A completed task on a different model keeps the result but stops further automation.
  const observed = extra.executed === undefined ? undefined : observeModel(lifecycle.route.model, extra.executed);
  const effective: Report = observed === "mismatched" && ["passed", "quality_failure", "check_required"].includes(report.kind)
    ? { sequence: report.sequence, attempt: report.attempt, kind: "model_mismatch" } : report;
  if (!ordered(lifecycle, report.kind) && !startsOnOutcome(lifecycle, effective.kind)) return stop("report_out_of_order");
  return { lifecycle, slot, effective, observed };
}

function processReport(directory: string, id: string, report: Report, loadContext: Loader, extra: Extra,
  allowsProjectId?: (projectId: string) => boolean) {
  const digest = createHash("sha256")
    .update(JSON.stringify(extra.executed === undefined && !extra.reason ? report : { report, extra })).digest("hex");
  const snapshot = withState(directory, (state) => reportSnapshot(state, id, report, digest, extra, loadContext, allowsProjectId));
  if (!("lifecycle" in snapshot)) return snapshot;

  let context: Omit<Context, "now"> | undefined;
  if ("request" in report) {
    try {
      const checkout = resolveCheckout(report.request.project);
      if (checkout.id !== snapshot.slot.checkoutId || requestHash(report.request, checkout.id) !== snapshot.lifecycle.requestHash) {
        return stop("report_context_mismatch");
      }
      context = loadContext(report.request, checkout, Date.now());
      if (context.policy.version !== snapshot.lifecycle.policyVersion) return stop("report_policy_changed");
    } catch {
      return stop("report_context_invalid");
    }
  }

  const checkCheckout = startsOnOutcome(snapshot.lifecycle, snapshot.effective.kind)
    || (snapshot.lifecycle.phase !== "offered" && (finalOutcomes.includes(report.kind) || report.kind === "cancelled"));
  const checkoutIssue = checkCheckout ? checkoutCheck(snapshot.lifecycle, snapshot.slot.path) : undefined;

  return withState(directory, (state) => {
    const current = reportSnapshot(state, id, report, digest, extra, loadContext, allowsProjectId);
    if (!("lifecycle" in current)) return current;
    const { lifecycle, slot, effective, observed } = current;
    if (lifecycle.phase !== snapshot.lifecycle.phase || lifecycle.attempt !== snapshot.lifecycle.attempt
        || lifecycle.sequence !== snapshot.lifecycle.sequence || slot.checkoutId !== snapshot.slot.checkoutId
        || slot.path !== snapshot.slot.path) return stop("report_out_of_order");
    const now = Date.now();
    const maxDisableExpiry = now + 35 * 24 * 60 * 60 * 1000;
    if ("until" in report && (report.until <= now || report.until > maxDisableExpiry)) {
      return stop("invalid_disable_expiry");
    }
    if (context && "request" in report) {
      // Reread what a new launch depends on, because it may have changed since the first read.
      try {
        const checkout = resolveCheckout(report.request.project);
        if (checkout.id !== slot.checkoutId) return stop("report_context_mismatch");
        context = loadContext(report.request, checkout, now, state);
        if (context.policy.version !== lifecycle.policyVersion) return stop("report_policy_changed");
      } catch {
        return stop("report_context_invalid");
      }
    }
    if (report.kind === "catalog_refreshed" && lifecycle.pending === "invalid_request"
        && lifecycle.optionsRejectedAt !== undefined
        && (context?.catalog ? catalogObservedFor(context.catalog, lifecycle.route.model) : 0) <= lifecycle.optionsRejectedAt) {
      const result = stop(context?.catalog ? "catalog_predates_rejection" : "catalog_missing");
      lifecycle.phase = "closed";
      state.saveReport(id, { ...lifecycle, sequence: report.sequence }, report.kind, digest, result);
      return result;
    }
    let result = transition(state, id, lifecycle, effective, checkoutIssue, context && { ...context, now });
    if (observed) {
      lifecycle.observedModel = observed;
      result = { ...result, observedModel: observed };
    }
    if (extra.reason && result.action === "stop") result = { ...result, reason: extra.reason };
    state.saveReport(id, { ...lifecycle, sequence: report.sequence }, report.kind, digest, result);
    return result;
  });
}

type ReportOptions = {
  usageReaders?: UsageReaders;
  policyPath?: string;
  catalogPath?: string;
  host: string;
  directory: string;
  allowsProject?: (path: string) => boolean;
  allowsProjectId?: (projectId: string) => boolean;
};

export function reportResult(id: string, input: unknown, options: ReportOptions) {
  if (!decisionId.safeParse(id).success) return stop("invalid_arguments");
  let report = reportSchema.safeParse(input);
  let extra: Extra = {};
  if (!report.success) {
    // T3 results and failures are translated before the lifecycle sees them.
    const t3 = t3ReportSchema.safeParse(input);
    if (!t3.success) return stop("report_invalid");
    const normalized = normalizeT3Report(t3.data);
    if ("stop" in normalized) return stop(normalized.stop);
    report = reportSchema.safeParse(normalized.report);
    if (!report.success) return stop("report_invalid");
    extra = { executed: normalized.executed, reason: normalized.reason };
  }
  const { policyPath, catalogPath, directory, host, allowsProject, allowsProjectId } = options;
  if (policyPath && "request" in report.data) {
    try {
      refreshUsage(readPolicy(policyPath), directory, Date.now(), options.usageReaders);
    } catch {
      // An unreadable policy is reported by the lifecycle below.
    }
  }
  try {
    if (allowsProject && "request" in report.data && !allowsProject(report.data.request.project)) {
      return stop("project_not_allowed");
    }
    return processReport(directory, id, report.data, (request, checkout, now, held) => {
      if (!policyPath) throw new Error("Missing routing context");
      if (allowsProject && !allowsProject(checkout.path)) throw new Error("Project is not allowed");
      const scope = { host, projectId: checkout.id };
      const source = catalogPath ? explicitCatalog(catalogPath)
        : held ? storedCatalog(held, scope) : withState(directory, (state) => storedCatalog(state, scope));
      const hosts = readHostConfig(join(dirname(policyPath), "hosts.toml"));
      const catalog = source.catalog && routingCatalog(source.catalog, hosts, checkout, now);
      return { request, policy: readPolicy(policyPath), catalog, checkout, hosts };
    }, extra, allowsProjectId);
  } catch (error) {
    return failureResult(error, "invalid_arguments");
  }
}

export function runReport(args: string[]): number {
  try {
    const { values, positionals } = parseArgs({
      args, options: { ...stateDirectoryOption, policy: { type: "string" }, catalog: { type: "string" }, host: { type: "string" } },
      allowPositionals: true,
    });
    const [id] = positionals;
    if (!id || positionals.length !== 1 || !decisionId.safeParse(id).success) {
      return printResult(stop("invalid_arguments"));
    }
    let input: unknown;
    try {
      input = JSON.parse(readFileSync(0, "utf8"));
    } catch {
      return printResult(stop("report_invalid"));
    }
    return printResult(reportResult(id, input, {
      policyPath: values.policy, catalogPath: values.catalog, host: values.host ?? defaultHost,
      directory: values["state-dir"] ?? defaultStateDirectory(),
    }));
  } catch (error) {
    return commandFailure(error, "invalid_arguments");
  }
}
