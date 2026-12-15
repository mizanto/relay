import type { Decision } from "./types.ts";

export type HostConfig = {
  attestationDays: number;
  allowedProjects: string[];
  instances: Record<string, {
    provider: string;
    signIn?: "subscription" | "api_key" | "unknown";
    billing?: "included_only" | "unconfirmed";
    verifiedAt?: number;
    invalidated?: boolean;
  }>;
};

export function applyBillingGate(decision: Decision, hosts: HostConfig, now: number): Decision {
  if (decision.action !== "delegate") return decision;
  const route = decision.route;
  const instance = route && Object.hasOwn(hosts.instances, route.instance)
    ? hosts.instances[route.instance] : undefined;
  if (instance?.provider === route?.provider && instance?.signIn === "subscription"
      && instance.billing === "included_only" && !instance.invalidated && instance.verifiedAt !== undefined
      && now >= instance.verifiedAt && now - instance.verifiedAt < hosts.attestationDays * 86_400_000) {
    return decision;
  }
  return { ...decision, action: "manual", reasons: [...decision.reasons, "billing_unconfirmed"] };
}
