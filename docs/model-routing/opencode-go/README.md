# OpenCode Go as a third subscription

Proposal for review · 16 December 2026 · Relay `f13f7d4` · No configuration change

[Model catalog and benchmarks](evidence.md) · [36 proposed routes](routes.md) · [Savings, implementation and evaluation](pilot.md)

**Decision requested.** Approve an offline adapter and billing investigation first. Retain T3 as executor and the deterministic core as selector. Trial Ember on bounded repository questions, then Flash 1214 on isolated fixes where data policy permits, and Kimi on shadow reviews. Keep automatic Go launches disabled. A successful usage lookup proves neither the billing settings nor which credentials will execute a child.

**Implementation order under review.** The [scope audit](../scope-review.md) also examines the controlled-delegation branch. Follow the [joint plan](../../plans/2026-12-16-routing-and-go.md) for proposed sequencing and preserve the provider-specific gates below.

## What was verified

Read the [architecture](../README.md), [MVP](../mvp.md), [T3 design](../t3-router.md), [previous live results](../t3-live-checks.md), active configuration, source and synthetic contracts. Inspected T3 at the fixture revision and OpenCode source separately. Fetched the public model list. No authenticated probe, model call, credential inspection, permission change or live child was used. The existing T3 0.1.16 results establish seven incumbent models only.

**Build provenance matters.** During this review the pre-existing local compiled CLI contained a live delegation path, while the tracked source produced dry-run previews. The assessment below describes the source revision. Verify the executing binary and build from a pinned checkout in isolation before any pilot. Never rely on a dry-run assumption from documentation alone.

### Subscription contract

[OpenCode Go](https://opencode.ai/docs/console/go/) lists $10/month Go and $40/month Go Plus. Both cover the subscriber's personal key or workspace service account key. Other members' personal keys can use different billing. Go Teams has per-member limits, excludes service accounts and starts with Use balance enabled. Exclude Teams from the initial scope. Console sign-in through OpenCode's `/connect` and direct bearer keys are supported paths. Do not copy any key into Relay.

All included paid models share one allowance per covered subscription. The five-hour window begins on first usage and covers 20% of monthly capacity. Weekly covers 50%, resetting Monday 00:00 UTC. Monthly resets on the billing cycle. Model-dependent rates are in the [catalog](evidence.md). Treat other Console budgets as additional restrictions. Switching Go models cannot recover exhausted capacity. Use balance can spend workspace funds once any limit binds. Buying a subscription with credit is a separate setting.

External coding agents are explicitly contemplated. Custom clients should send ordinary coding traffic, an identifying user agent and stable conversation header `x-opencode-session`. Preserve the native harness and verify header continuity with a mock. No load testing against live subscriptions. Default Europe and US processing excludes Flash 1214, DeepSeek V4 Pro and LongCat where Global is required. Never broaden region or training permissions. Check Ember against Meta's geographic policy linked on Go, and enforce workspace retention, country, model eligibility and project disclosure rules at launch. No account-specific eligibility verified.

### Observation versus authorization

The [documented usage API](https://opencode.ai/docs/console/go/#usage) accepts a bearer token on `GET https://opencode.ai/inference/go/v1/usage`. Its documented shape, illustrated with synthetic values, is

```json
{"usage":{
  "rolling":{"status":"ok","percent":24,"resetsAt":"2026-12-16T18:00:00Z"},
  "weekly":{"status":"rate-limited","percent":100,"resetsAt":"2026-12-21T00:00:00Z"},
  "monthly":{"status":"ok","percent":51,"resetsAt":"2027-01-03T00:00:00Z"}
}}
```

These are whole percentages **used**. Before first use the rolling reset can be five hours ahead of the query. A 401 indicates invalid authentication and a usage 403 indicates no coverage for that key. The example schema exposes no plan, stable subscription or account identifier, overage switch, model breakdown or inference health. [OpenCode's reader](https://github.com/anomalyco/opencode/blob/bf60a25c6f87632ead00ead8838f5ffce7b09ab5/packages/core/src/usage-limits.ts#L55-L76) obtains workspace identity separately. Its [Go request](https://github.com/anomalyco/opencode/blob/bf60a25c6f87632ead00ead8838f5ffce7b09ab5/packages/core/src/usage-limits.ts#L159-L200) uses OAuth access or a key, workspace header and older `/zen/go/v1/usage` path. Test compatibility explicitly. Do not forward credentials through arbitrary redirects.

[Inference responses](https://opencode.ai/docs/console/api/inference) can report `opencode.billing_source` (go, go-plus, free, balance or byok), `allowance`, `list_cost` and token details. These support after-the-fact auditing where visible. A zero cost alone is ambiguous. Neither their propagation through T3 nor atomic settlement was established. Treat any unexpected source as an incident and suspend routing.

### T3 execution path

Source links pin [T3 d935d28](https://github.com/pingdotgg/t3code/tree/d935d28541c675ff3f28fe69c7f2470c747eb767). Recheck the installed build before relying on them.

* [Setup](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/docs/user/providers-opencode.md) supports 1.14.19+ with limited support and 2.0.18+. Target 2.x managed local first. Pin binary, workspace and effective project configuration. External server passwords authenticate the server connection only. Avoid side-by-side upgrades because 2.x migrates shared state.
* The [driver](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/provider-opencode/src/server/driver.ts#L96) is `opencode`. Read the configured instance ID from `orchestrator_capabilities`. Require `canRunChildTask`, search omitted IDs exactly and pin the approved instance. [Model construction](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/provider-opencode/src/server/status.ts#L906-L933) retains provider/model slugs. The same driver can reach metered providers. Reject custom aliases, remapped endpoints and unapproved project overrides.
* An illustrative `delegate_task` target is `{"providerInstanceId":"<observed>","model":"opencode-go/muse-ember-1.1","options":{"variant":"high"}}`. [Options](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/provider-opencode/src/server/status.ts#L219-L259) can include default. [The 2.x adapter](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/provider-opencode/src/server/v2/adapter.ts#L807-L831) can omit a stale variant. Validate the exact advertised pair again immediately before launch. Require effective setting evidence during certification. Nullable `executedModel` cannot prove variant or billing.
* [Delegation](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/contracts/src/orchestratorMcp.ts#L193-L312) sends task text without parent history. Include authorized paths, constraints, conclusions, remaining work and checks. Shared uses the parent checkout. Worktree starts at the commit and excludes dirty edits. Protect shared reads with fingerprints. Role and Auto mode do not enforce read-only access. Require scoped permissions and preserve approval pauses.
* [Workspace discovery](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/provider-opencode/src/server/driver.ts#L527-L553) lists skills. Verify actual invocation with a harmless fixture in the child location. Keep the original skill in the parent when unavailable. The [MCP fixtures](../../../test/fixtures/t3/SOURCE.md) expose neither effective tools nor attachment support. Test both separately. Disable or constrain background summaries, auxiliary models, plugins and nested calls before certification.
* [Usage access](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/provider-opencode/src/server/driver.ts#L577-L612) is consent gated and can fall back to local credentials. [T3 reader for OpenCode 2.x](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/provider-opencode/src/server/v2/usageLimits.ts#L129-L151) maps three Go windows separately from spend budgets. Require same-account provenance. No stable usage export in the reviewed orchestrator contract. Prefer sanitized host import until a supported read interface is confirmed.
* Use a fresh child for an approved switch. [Portable handoff](../t3.md) is a separate user workflow. Preserve parent ownership, task IDs and checkpoints. Never assume a stopped coordinator can invoke its own fallback.

## Identity and independence

Keep core `provider` as subscription domain (`openai`, `anthropic`, `opencode-go`). Use the existing account and quota group for a local pseudonymous entitlement and shared pool. Bind the execution driver and instance separately. Derive canonical model, developer and family from a reviewed mapping keyed by exact slug and revision. For Ember the tuple is Go / OpenCode / Meta Muse. For Go Luna the bill is Go but the family remains OpenAI GPT. Do not derive family from `owned_by`, which can be OpenCode.

Preserve string `independentFrom` as subscription exclusion. Add optional author execution domain and family exclusions, enforced before direct execution, fallback and escalation. Compare execution by harness/backend trust domain, not instance name. Require a different family and fresh child for independent review, plus separate subscription or execution domain when requested. Unknown required identity stops the route. Same-family aliases also count as repeats of the same canonical model when checking retries.

## Minimum implementation delta

| Current boundary | Reuse and proposed change |
|---|---|
| [Policy](../../../src/core/policy.ts) and [configuration](../../../config/policy.toml) | Provider records, model strings and ordered fallback arrays already fit. Validate distinct fallback subscriptions pairwise. Keep low/medium/high and max caps for the pilot. Only admit exact matching variants. Defer opaque variants until a separate per-role mapping and retry ordering exist. Apply bans and caps to canonical aliases too. |
| [Drivers](../../../src/adapters/t3/drivers.ts), [import](../../../src/adapters/t3/catalog.ts), [dispatch](../../../src/adapters/t3/dispatch.ts) | Only codex and claudeAgent registered. Add a scoped opencode driver restricted to the Go allowlist. Make speed descriptor optional, omit speed option and confirm standard service separately. Reuse short-list merge, project scope, role, isolation and request IDs. Require exact configured instance even when only one other instance exists. |
| [Types](../../../src/core/types.ts) and [selection](../../../src/core/route.ts) | Keep capability filters and catalog freshness. Intersect service modalities with proven child inputs and effective tools. Existing unknowns are flagged unverified. Block automatic Go when required evidence is missing. Filter disabled pilots before short-list refresh so optional Go cannot stall incumbents. |
| [Host parser](../../../src/cli/host-config.ts), [example](../../../config/hosts.example.toml), [gate](../../../src/core/billing.ts) | Keep one instance per provider, project allowlist and expiring included-only attestation. Add optional account alias, approved scope and verification reference. Keep authentication method separate from entitlement. Never turn generic api_key into subscription. |
| [CLI route](../../../src/cli/route.ts), [report](../../../src/cli/report.ts), [attempts](../../../src/core/attempts.ts) | Both initial and retry offers are dry-run previews. Route passes disabledUntil only. Feed the same verified availability into both paths. Preserve single fallback, attempt cap, writer checks, pending holds and separate quality path. |
| [Catalog CLI](../../../src/cli/catalog.ts), check, status and state | Add OpenCode version to import and persisted metadata. Show coverage, stale windows, variant, denied scope and reason codes. Accept sanitized numeric usage through an optional local import. Reuse existing storage and checkout locks. Keep prompts, summaries, keys, raw account IDs and free-text errors out of state. |

**Billing invariant.** Today only recent, non-invalidated subscription sign-in plus included-only billing on the matching instance passes. For Go require additional scoped proof even for OAuth. A trusted host check must bind the actual credential, workspace, plan, exact endpoint, effective child and auxiliary configuration to a provider-enforced no-spend restriction covering exhaustion and lost entitlement. Require Use balance off and no alternative balance, BYOK or metered fallback. Disable automatic recharge as defense in depth. A user assertion, empty balance, quota snapshot or local configuration flag alone cannot establish that restriction. Bind proof to the configuration revision and recheck before every attempt. Invalidate on changes, expiry or identity mismatch. Without a reliable enforcement mechanism keep Go manual and withhold executable dispatch. A manual recommendation authorizes no spending.

## Availability and recovery

Normalize valid windows to remaining percentage points and UTC epoch milliseconds. The existing array already accepts monthly. The latest matching provider/account/group snapshot younger than five minutes blocks on any zero with future reset. Add optional window kind and preserve source status for explanation. Map limited to zero even with rounding. Treat 100% as exhausted conservatively. Refresh at reset. Never infer full capacity from elapsed time. Pin confirmed holds until their reset even if a snapshot ages out, rechecking all windows. For concurrent exhausted windows use the latest binding reset. Missing, stale, future or contradictory readings supply no positive headroom. Keep deterministic order for independently safe routes and require fresh complete readings for the Go pilot.

| Signal | Action |
|---|---|
| Rolling, weekly or monthly exhausted | Exclude the whole Go group, consider the next eligible subscription. Do not disable unrelated workspace budgets. |
| Missing model, changed revision or invalid option | Refresh once within existing bounds, quarantine affected pair if unresolved. Never retry by silently changing effort. Invalid request stops. |
| Authentication, entitlement or billing ambiguity | Invalidate proof. Stop that launch, explain and require re-verification. Never route around a permission refusal. |
| Confirmed outage or pre-launch model rejection | Apply scoped exclusion and expiry where required. Reuse existing fallback selection with fresh checks. |
| Bare 429, failed, interrupted, timeout or unknown launch | No quota inference. Hold slot and reconcile child state. Waiting keeps approval pending. Respect denial and cancellation. |
| Stopped writer with partial work | Preserve changed and new files, tests and outstanding effects. A changed fingerprint requires manual reconciliation. Resume remaining work once after confirming stop and no auto-resume. |
| Completed child or exhausted parent | Require parent verification before pass. Escalate only failed checks. If parent cannot continue, leave a minimal authorized checkpoint for manual recovery and preserve locks. |

Defer predictive routing. Once telemetry is reliable, estimate each eligible task's upper-range debit including retries, verification and parent work in each subscription's own units. Subtract active reservations, planned demand until that window resets and a coordinator reserve. Require sufficient slack in every window. Compare candidates by expected accepted work displaced before reset, breaking ties by policy order. A fifth left for one hour can cover one short job while the same fraction over four days may be fully reserved. With sparse data retain static order. No new daemon, database, gateway or execution engine is needed.
