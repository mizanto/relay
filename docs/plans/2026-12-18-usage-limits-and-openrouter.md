# Provider usage limits and OpenRouter fallback

Approved and implemented 18 December 2026 · Relay 0.6.0, from 0.5.3 (`fb61a93`) · The live policy and build are unchanged

**Decisions.** The user chose both Claude sources (the status line, plus T3's logs as an experimental reader), metered routes only when every included route is unavailable, a confirmation for every metered launch, and implementation in this session. The user-facing rules are in [the policy](../model-routing/policy.md#provider-usage-limits) and [T3 setup](../model-routing/t3-setup.md#usage-readings).

**Differences from the draft below.** Each provider lists its trusted sources in `usage = [...]`, and thresholds without a source are invalid. The Codex reader runs a small helper process (`src/adapters/usage/codex-probe.ts`), because `codex app-server` answers only while stdin stays open and routing is synchronous. The shipped `config/policy.toml` enables usage gating for OpenAI and Anthropic; the OpenRouter example lives in the policy document only. Its roles are `deepseek-pro` and `deepseek-flash`. Tests set `RELAY_USAGE_READERS=none` so they never read the machine's real quota.

## Problem

Relay excludes a provider only while `disabledUntil` is in the future. That time comes from a `quota_exhausted` or `provider_unavailable` report carrying `until`, or from `relay provider disable`. Relay never reads remaining quota. Most task primaries are OpenAI roles (luna, terra, sol), so Relay kept proposing Codex while it had 3% of the 5-hour window left, and only stopped after a child failed.

There is also no way to use a pay-per-token provider such as OpenRouter. The billing gate (`core/billing.ts`) accepts only `sign_in = "subscription"` with `billing = "included_only"`, and `inspectCandidates` rejects `access = "paid"`.

## What the tools actually expose (verified today)

| Provider | Source | Supported? | What it returns | Credentials |
| --- | --- | --- | --- | --- |
| OpenAI / Codex | `codex app-server` JSON-RPC `account/rateLimits/read` (Codex CLI 0.178.0, method in the generated v2 schema) | Yes, experimental protocol | Per limit ID (`codex`, `premium`, …): `primary` and `secondary` windows with `usedPercent`, `windowDurationMins`, `resetsAt` (epoch s); also `ordinaryUsageAllowed` | Codex reads its own login. Relay sees none |
| OpenAI / Codex | `token_count` events in `~/.codex/sessions/**/rollout-*.jsonl` | Internal file format | Same windows, as of the last turn in that session | None |
| Anthropic / Claude | Claude Code status-line input, field `rate_limits` (documented in Claude Code 2.1.332) | Yes | `five_hour` and `seven_day`, each `used_percentage` and `resets_at`. Present only for subscribers, after the first API response | None. Claude Code pushes JSON to a command on stdin |
| Anthropic / Claude | Agent SDK `rate_limit_event`, which T3 writes to `~/.t3/userdata/logs/provider/events.*.log` | Internal T3 log format | `unifiedWindows.five_hour` / `seven_day` with `utilization` (0–1) and `resetsAt` | None |
| Anthropic / Claude | `GET /api/oauth/usage` (what `/usage` calls) | Undocumented | Full usage | Needs the OAuth token from the keychain. **Rejected** |
| OpenCode Go | `GET opencode.ai/inference/go/v1/usage` | Documented | rolling, weekly, monthly `percent` and `resetsAt` | Needs a bearer key. **Rejected**; Go behaves as today |
| OpenRouter | `GET /api/v1/key` | Documented | Key usage and credit limit | Needs the API key. **Rejected** |

A live probe of the Codex method returned `codex primary 100% / 300 min, resets 13:50` and `secondary 37% / 10080 min, resets 23 Dec 18:39`, `ordinaryUsageAllowed: false`. It took about one second and matched the current manual disable.

T3 Code's orchestrator MCP exposes no usage tool. T3 keeps cost caches (`usage-model-rates.json` already contains OpenRouter per-token prices from LiteLLM), but they are internal.

## Feature 1: check provider limits before routing

### Usage snapshots

A new core type, kept free of any client:

```ts
type UsageWindow = { kind: "session" | "weekly"; usedPercent: number; resetsAt: number; minutes: number };
type UsageSnapshot = { provider: string; source: string; observedAt: number; windows: UsageWindow[]; blocked?: boolean };
```

Readers live under `src/adapters/usage/` and only translate:

- **`codex`** (pull). Spawns `codex app-server`, sends `initialize`, `initialized` and `account/rateLimits/read`, and kills the process after the reply or a 5 s timeout. It takes `rateLimitsByLimitId.codex`, falling back to `rateLimits`. A window is classified by `windowDurationMins` (300 → session, 10080 → weekly), never by its position; any other window is ignored. `ordinaryUsageAllowed === false` sets `blocked`. The schema says clients must not infer recovery from percentages, so a blocked snapshot holds until a later reading says otherwise.
- **`claude-statusline`** (push). `relay usage ingest --source claude-statusline` reads the status-line JSON from stdin, stores `rate_limits.five_hour` and `seven_day`, and prints nothing, so the user can chain it into an existing status line. Nothing is read in the background.
- **`json`** (push, for tests and other tools). The same command accepts a snapshot in Relay's own shape.

Snapshots go into a new state table `provider_usage(provider, source, observed_at, data)`. An older snapshot never replaces a newer one. The Codex reader runs outside the SQLite transaction, like the fingerprint in `decideRoute`, and only when the stored Codex snapshot is older than `usage_max_age_minutes`. Any failure or timeout leaves no snapshot.

### Freshness rule

Usage only grows inside a window until it resets. A reading that is **at or below a reserve** therefore stays binding until its `resetsAt`, however old it is. A reading that shows **enough left** expires after `usage_max_age_minutes`, and then Relay behaves as today. With no snapshot at all, routing is exactly as today.

### Policy

Thresholds sit under each provider and are opt-in. A provider without them is never gated by usage.

```toml
[limits]
usage_max_age_minutes = 15          # optional, default 15, 1–1440

[providers.openai]
session_reserve_percent = 10        # disable when less than 10% of the 5-hour window is left
weekly_reserve_percent = 5          # disable when less than 5% of the week is left
weekly_pace_margin_percent = 10     # demote when weekly use runs >10 points ahead of the week elapsed

[providers.anthropic]
session_reserve_percent = 10
weekly_reserve_percent = 5
weekly_pace_margin_percent = 10
```

`core/policy.ts` validates each value as an integer 0–100 (the margin 0–100 as well) and `usage_max_age_minutes` as 1–1440. `[providers.x]` stops being an empty strict object.

### Routing

A pure function `usageEffects(policy, usage, now)` in `core/usage.ts` returns:

- **Disables.** For each provider with thresholds, if `blocked`, or `100 − usedPercent < reserve` for a window, the provider is unavailable until that window's `resetsAt` (the latest one when several bind). These merge with stored `disabledUntil` by maximum and are **not** written to `provider_disables`, so a fresh reading can lift them. The exclusion reason is `provider_quota_low`, separate from `provider_disabled`, so `relay_status` and the decision show why.
- **Demotions.** For the weekly window, `elapsed = 1 − (resetsAt − now) / (minutes · 60 000)`, clamped to 0–1. If `usedPercent − 100 · elapsed > margin`, the provider is demoted. Today's Codex numbers give 37 − 24 = 13 points ahead, so a margin of 10 demotes it.

`inspectCandidates` keeps its order of checks. After it builds `routes`, `selectRoute` moves routes of demoted providers behind the others (stable order), so a demoted primary yields to the first fallback from another provider. When every route is demoted, the order is unchanged. The decision gains the reason `usage_pace:<provider>` when the order changed. `primary_requires_provider` uses the merged disables. The retry paths in `core/attempts.ts` and `cli/report.ts` (`retryRoute`, the duplicate re-check) get the same merged availability and demotions.

### Visibility

- `relay_status` adds `usage`, one entry per provider with a snapshot: source, `observedAt`, each window's used percent and reset, and `state` (`ok`, `low`, `pace`, `blocked` or `stale`). It refreshes a stale Codex snapshot first, with the same timeout.
- `relay check` adds `usage:<provider>` lines. `ok` with the numbers, `warn` when low or ahead of pace, and `ok` with "no reading, routing ignores usage" when there is none, so a missing reader never fails the check.

## Feature 2: OpenRouter as an opt-in metered fallback

### How OpenRouter reaches T3

T3 has no OpenRouter driver. OpenCode supports OpenRouter, so its models come through the existing `opencode` driver with slugs `openrouter/<vendor>/<model>`, the same way Go models arrive as `opencode-go/<model>`. The driver table changes from one provider per driver to one provider per **driver and model prefix**: `opencode` serves `opencode-go` (prefix `opencode-go/`) and `openrouter` (prefix `openrouter/`). The catalog importer assigns each listed model to the provider whose prefix it matches. A catalog provider is then unique by provider, and two providers may share one instance.

### Policy

```toml
[providers.openrouter]
billing = "metered"                 # default "included"; only metered providers may have paid models
use = "when_included_unavailable"   # or "fallback"; see below
max_usd_per_decision = 0.50
max_usd_per_day = 3.00

[roles.or-deepseek-pro]
provider = "openrouter"
model = "openrouter/deepseek/deepseek-v4-pro"
max_effort = "high"
usd_per_task = 0.15                 # required for metered roles: the user's estimate for one child
```

Validation:

- A metered role can never be a task's `primary`, and `primary_requires_provider` can't point to one.
- A metered provider needs both caps and every metered role needs `usd_per_task ≤ max_usd_per_decision`.
- `use = "fallback"` allows metered routes in `fallback` and `escalation` lists. `use = "when_included_unavailable"` (the default) allows them only when every included-quota candidate of that list was excluded for availability (`provider_disabled`, `provider_quota_low`, `model_absent`), not for capability or policy reasons.

### Gates

1. **Catalog.** Models of a metered provider are imported with `access = "paid"`. `inspectCandidates` still rejects `paid_access` for every other provider.
2. **Billing attestation.** `hosts.toml` gains a metered binding, kept apart from the included-only attestation of the same instance:

   ```toml
   [t3.metered.openrouter]
   instance = "opencode"
   sign_in = "api_key"
   verified_on = 2026-12-18
   ```

   `attestationStatus` accepts a metered route only with a current metered binding for that provider and instance.
3. **Budget.** Relay can't see actual spend without the OpenRouter key, so it counts its own estimates. A metered route is allowed only if `usd_per_task` fits both `max_usd_per_decision` (including earlier metered attempts of that decision) and `max_usd_per_day` (all metered attempts started today, local midnight). A new `metered_spend` table records the estimate when an attempt is reported `started`. Otherwise the exclusion is `metered_budget`. The real hard cap is the credit limit set on the OpenRouter key; the docs tell the user to set one.
4. **Confirmation.** A metered route is never `delegate` on the first call. Relay answers `manual` with reason `metered_confirmation`, the dispatch preview (the existing manual path), the estimate and the budget left. After the user agrees in chat, the parent calls `relay_route` again with the same request plus `confirm: "<decisionId>"`. Relay accepts it only for a metered `manual` decision of the same request and project made in the last 10 minutes, rechecks every gate and the budget, then returns `delegate` and reserves the slot. The T3 setup instructions add one line for this.

### Documented example only

`config/policy.toml` and `docs/model-routing/policy.md` get the provider, two or three example roles, and fallback entries on a few rows (repo exploration, feature work, debugging), marked as examples. The parity test is extended to read them. The live `~/.config/model-routing/policy.toml` is not touched.

## Tests

- Codex reader against the generated schema fixture and a fake `app-server` script: success, `blocked`, unknown window, timeout, malformed reply.
- Status-line ingest: full input, input without `rate_limits`, expired window.
- `usageEffects`: reserve boundaries, stale-but-low stays binding, stale-and-high ignored, pace boundaries, all routes demoted.
- `selectRoute` property test: with no snapshot, every decision equals today's.
- Metered: policy validation errors, `when_included_unavailable` vs `fallback`, budget per decision and per day, confirmation replay (wrong request, expired, already used), catalog prefix split for one OpenCode instance.
- `relay check` and `relay_status` output.

## Not in scope

Reading Claude usage with the OAuth token, reading Go or OpenRouter usage with their keys, quota-headroom scoring across providers (the MVP excludes it), and automatic metered launches without confirmation.

