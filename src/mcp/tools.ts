import { realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { z } from "zod";
import { t3ReportSchema } from "../adapters/t3/outcome.ts";
import { checkSetup } from "../cli/check.ts";
import { projectId } from "../cli/checkout.ts";
import { readHostConfig } from "../cli/host-config.ts";
import { reportResult, reportSchema } from "../cli/report.ts";
import { routeRequest } from "../cli/route.ts";
import { readPolicy } from "../cli/policy-file.ts";
import { decisionId, failureResult, readStatus } from "../cli/status.ts";
import { requestSchema, type Request } from "../core/types.ts";

type Settings = { policyPath: string; directory: string; host: string };

export const reportInput = z.strictObject({ decisionId, report: z.union([reportSchema, t3ReportSchema]) });
export const checkInput = z.strictObject({ project: requestSchema.shape.project.optional() });
export const statusInput = z.strictObject({});

function canonical(path: string): string | undefined {
  if (!isAbsolute(path)) return undefined;
  try {
    return realpathSync.native(path);
  } catch {
    return undefined;
  }
}

function jsonResult(value: Record<string, unknown>, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }], structuredContent: value, isError };
}

const projectDenied = () => jsonResult({ action: "stop", reason: "project_not_allowed" }, true);

export function relayTools(settings: Settings) {
  const hostsPath = join(dirname(settings.policyPath), "hosts.toml");
  const allowedProjects = () => readHostConfig(hostsPath).allowedProjects.map(canonical)
    .filter((path) => path !== undefined);
  const allowsProject = (path: string) => {
    const project = canonical(path);
    return project !== undefined && allowedProjects().includes(project);
  };
  const allowsProjectId = (id: string) => allowedProjects().some((path) => projectId(path) === id);
  const allowsCheckout = ({ path }: { path: string }) => allowsProject(path);
  return {
    route(request: Request) {
      try {
        if (!allowsProject(request.project)) return projectDenied();
        const { result, error } = routeRequest(request, {
          ...settings,
          // Git status can invoke repository-configured clean filters. Use a shared slot for reads.
          clean: () => false,
          allowsCheckout,
        });
        return jsonResult(result, error !== undefined);
      } catch {
        return jsonResult({ action: "stop", reason: "route_unavailable" }, true);
      }
    },
    report({ decisionId: id, report }: z.infer<typeof reportInput>) {
      return jsonResult(reportResult(id, report, { ...settings, allowsProject, allowsProjectId }));
    },
    status() {
      try {
        let policy;
        try {
          policy = readPolicy(settings.policyPath);
        } catch {
          // Without a readable policy, status still shows slots and disables.
        }
        const status = readStatus(settings.directory, policy);
        const visibleProjects = new Set(allowedProjects().map(projectId));
        return jsonResult({ ...status, slots: status.slots.filter(({ checkoutId }) => visibleProjects.has(checkoutId)) });
      } catch (error) {
        return jsonResult(failureResult(error, "status_unavailable"), true);
      }
    },
    check({ project }: z.infer<typeof checkInput>) {
      try {
        if (project !== undefined && !allowsProject(project)) return projectDenied();
        return jsonResult(checkSetup({ ...settings, project, allowsCheckout }));
      } catch {
        return jsonResult({ ok: false, checks: [{ name: "hosts", status: "fail", detail: "Invalid hosts.toml configuration" }] }, true);
      }
    },
  };
}
