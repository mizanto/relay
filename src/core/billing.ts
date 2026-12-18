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
  /** Pay-per-token bindings, kept apart from the included-only attestation of the same instance. */
  metered?: Record<string, {
    instance: string;
    signIn?: "api_key" | "unknown";
    verifiedAt?: number;
    invalidated?: boolean;
    projects?: string[];
  }>;
};

export type AttestationStatus =
  | { current: true }
  | { current: false; reason: "instance_unknown" | "provider_mismatch" | "not_verified" | "sign_in_not_subscription"
    | "billing_not_included_only" | "invalidated" | "verified_in_future" | "expired"
    | "metered_binding_missing" | "metered_instance_mismatch" | "sign_in_not_api_key" };

/**
 * The only rule for a current billing attestation. The gate and `relay check` both use it.
 * Pass the provider to require that the instance belongs to it.
 */
export function attestationStatus(hosts: HostConfig, name: string, now: number, provider?: string,
  metered = false): AttestationStatus {
  const no = (reason: Extract<AttestationStatus, { current: false }>["reason"]): AttestationStatus =>
    ({ current: false, reason });
  const fresh = (verifiedAt: number | undefined): AttestationStatus => {
    if (verifiedAt === undefined) return no("not_verified");
    if (now < verifiedAt) return no("verified_in_future");
    if (now - verifiedAt >= hosts.attestationDays * 86_400_000) return no("expired");
    return { current: true };
  };
  if (metered) {
    // A metered route never borrows the included-only attestation of its instance, and the reverse holds too.
    const binding = provider !== undefined && hosts.metered && Object.hasOwn(hosts.metered, provider)
      ? hosts.metered[provider] : undefined;
    if (!binding) return no("metered_binding_missing");
    if (binding.instance !== name) return no("metered_instance_mismatch");
    if (binding.invalidated) return no("invalidated");
    if (binding.signIn !== "api_key") return no("sign_in_not_api_key");
    return fresh(binding.verifiedAt);
  }
  const instance = Object.hasOwn(hosts.instances, name) ? hosts.instances[name] : undefined;
  if (!instance) return no("instance_unknown");
  if (provider !== undefined && instance.provider !== provider) return no("provider_mismatch");
  if (instance.invalidated) return no("invalidated");
  if (instance.signIn !== "subscription") return no("sign_in_not_subscription");
  if (instance.billing !== "included_only") return no("billing_not_included_only");
  return fresh(instance.verifiedAt);
}

export function applyBillingGate(decision: Decision, hosts: HostConfig, now: number, metered = false): Decision {
  if (decision.action !== "delegate") return decision;
  const route = decision.route;
  if (route && attestationStatus(hosts, route.instance, now, route.provider, metered).current) return decision;
  return { ...decision, action: "manual", reasons: [...decision.reasons, "billing_unconfirmed"] };
}
