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
    projects?: string[];
  }>;
};

export type AttestationStatus =
  | { current: true }
  | { current: false; reason: "instance_unknown" | "provider_mismatch" | "not_verified" | "sign_in_not_subscription"
    | "billing_not_included_only" | "invalidated" | "verified_in_future" | "expired" };

/**
 * The only rule for a current billing attestation. The gate and `relay check` both use it.
 * Pass the provider to require that the instance belongs to it.
 */
export function attestationStatus(hosts: HostConfig, name: string, now: number, provider?: string): AttestationStatus {
  const instance = Object.hasOwn(hosts.instances, name) ? hosts.instances[name] : undefined;
  const no = (reason: Extract<AttestationStatus, { current: false }>["reason"]): AttestationStatus =>
    ({ current: false, reason });
  if (!instance) return no("instance_unknown");
  if (provider !== undefined && instance.provider !== provider) return no("provider_mismatch");
  if (instance.invalidated) return no("invalidated");
  if (instance.signIn !== "subscription") return no("sign_in_not_subscription");
  if (instance.billing !== "included_only") return no("billing_not_included_only");
  if (instance.verifiedAt === undefined) return no("not_verified");
  if (now < instance.verifiedAt) return no("verified_in_future");
  if (now - instance.verifiedAt >= hosts.attestationDays * 86_400_000) return no("expired");
  return { current: true };
}

export function applyBillingGate(decision: Decision, hosts: HostConfig, now: number): Decision {
  if (decision.action !== "delegate") return decision;
  const route = decision.route;
  if (route && attestationStatus(hosts, route.instance, now, route.provider).current) return decision;
  return { ...decision, action: "manual", reasons: [...decision.reasons, "billing_unconfirmed"] };
}
