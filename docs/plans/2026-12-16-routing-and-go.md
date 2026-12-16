# Combine the routing boundary review with OpenCode Go

**Superseded by:** [Relay simplification and OpenCode Go plan](2026-12-16-relay-simplification-and-opencode-go.md).

Decision proposal · 16 December 2026 · [Audit and evidence](../model-routing/scope-review.md) · [Go pilot](../model-routing/opencode-go/pilot.md) · [36 candidate routes](../model-routing/opencode-go/routes.md)

**One sequence of small changes, two independent release decisions.** Approve a reusable selection path separately from enabling Go. The incumbent pilot can continue on a pinned build without waiting for Go credentials. Go catalog fixtures and provider billing research can proceed alongside the selection work. Keep one writer for shared interfaces. Defer retirement of safety state until there is evidence that it is redundant.

## Before and after

Today on the controlled branch, the CLI and MCP share route/report logic. Main stops at previews. Only the parent sends the actual task.

```mermaid
flowchart LR
  P[Parent] --> I[CLI or MCP]
  I --> R[Route and launch preparation]
  R --> C[Core selection]
  R --> G[Billing and dispatch gate]
  R <--> S[(SQLite)]
  P --> T[T3 child execution]
  T --> P
  P --> O[Report and lifecycle]
  O <--> S
  O --> A[Next attempt or replay]
  A --> C
  A --> G
  G --> P
```

Target dependency flow. The query path is usable without launch preparation. The optional controlled path preserves the current T3 interface.

```mermaid
flowchart LR
  H[Harness and parent] --> W[Host wrapper]
  D[Catalog and usage adapters] --> E[Normalized evidence]
  E --> C[Pure eligibility and selection]
  W --> C
  C --> Q[One recommendation or refusal]
  Q --> H
  Q --> G[T3 controlled offer checks]
  G <--> S[(Existing local safeguards)]
  G --> T[Translate target and options]
  T --> H
  H --> N[Normalize evidence for another query]
  N --> W
```

Only the harness can execute. A recommendation carries no launch authority. For a controlled offer, prepare isolation, re-read policy, scoped facts and billing, re-evaluate the exact candidate under the existing transaction, verify checkout epoch, construct parameters and reserve atomically before returning dispatch. If the selection changed, discard preparation and re-evaluate within current bounds. On replay require the same eligible route, live offer and identical dispatch. Never turn a duplicate report into a new attempt. No network calls inside a SQLite transaction.

## Smallest useful contract

Keep the existing [request and decision](../../src/core/types.ts) at CLI/MCP ingress. Project the fields consumed by selection internally. A second public protocol, service or plugin framework is unnecessary.

| Input | Where it belongs | Decision |
|---|---|---|
| category, risk, needs, inputs | Core | Keep caller classification and explicit requirements. Preserve high-risk routine review upgrade. Introduce a required context bound only for tasks that need one. An unknown required bound fails automatic eligibility. |
| size, depth, manualSelection, caller | Compatibility wrapper | Keep small-task shortcut, recursion ceiling, manual route and matching-caller behavior. Size is currently a shortcut, not an effort predictor. Avoid a second complexity scale. Check required independence before accepting direct execution. |
| access, isolation, project path | Host | Resolve approved real root and scoped catalog outside core. Keep permissions, writer checks and worktree decisions here. Map genuine tool needs explicitly. Never infer write permission from the selected role. |
| independentFrom and requested exclusions | Core | Preserve existing provider exclusion. Add family or execution exclusions only as needed. For independent review require different family and a fresh context. Resolve identities before filtering. Stop if required provenance is unknown. |
| policy version, catalog, clock, entitlement and availability | Trusted host supplies facts, core evaluates | Pass scoped, expiring evidence. Never accept caller assertions of paid access as proof. Separate subscription, execution instance and canonical model family. Keep current three effort labels while exact supported. |
| prior started and rejected routes, cause, requested selection mode | Only for a follow-up | Reuse [nextAttempt](../../src/core/attempts.ts) inputs. Keep normalized facts and policy binding. No logs, task text, repository data, prompts or raw tool errors. |

**Return one selection** with subscription, opaque instance, exact model, reasoning setting, source, policy version, reasons, exclusions and unknown evidence. Keep ranked alternatives internal. A diagnostics view may explain why candidates lost. Never return several ready-to-run fallbacks as their eligibility can change. Preserve `direct`, `manual`, `stop`, `refresh_catalog` and `delegate` on the existing wire. Only a controlled host may emit an executable `delegate`. For advisory output omit executable arguments. Retain legacy preview labeling for compatibility until consumers migrate.

**Evaluate eligibility before ranking.** First honor project, user selection, independence and data-transfer restrictions. Then check provider and account scope, model revision, capabilities, standard speed, effort cap, billing evidence, freshness and quota. Distinguish an optional disabled pilot from a missing required catalog entry. Bound exact searches. For automatic candidates require a positive included-only decision. Unconfirmed routes may appear as diagnostic exclusions. Preserve current manual refusal on a selected incumbent with uncertain billing during migration. Silently selecting another provider on a billing refusal would change user-visible behavior. Enable skipping an unverified optional Go candidate only under an explicitly approved policy. Never bypass denial or substitute a manual choice.

**A second query replaces a second execution model.** The parent asks for an availability alternative or quality escalation after checking safety. Reuse the same selector, with a different candidate set. A custom harness can supply history directly for advice. Controlled T3 derives it from trusted receipts to prevent resets, reordered reports or fabricated success. Keep one started fallback, one escalation and three total starts. Rejected dispatches exclude the relevant scope without consuming a start. A route first chosen from the fallback list already counts as a fallback once started. Rejection of an escalation stays on the escalation list.

Example with the proposed row 16. The parent requests a localized fix. Flash High is eligible only with exact variant, Global processing permission and included-only proof. If its whole Go group is exhausted before selection, consider Sol Low and then Sonnet Low. If Flash starts and becomes unavailable, the parent first confirms termination, reconciles edits and rules out native resume. One approved fallback may then run. If that fallback also becomes unavailable, stop. A failed acceptance check instead permits a stronger eligible escalation such as Sol Medium for the remaining defect. No new task is created by the selector.

## Failure ownership

The harness detects execution events and controls native retries. The adapter translates structured evidence. The parent decides whether to seek a new route, cancels through the harness, verifies termination, preserves edits and checks side effects. These responsibilities apply to every row below. A missing confirmation means hold or manual reconciliation, never speculative relaunch.

| Signal and classifier | Minimal facts for Relay | Selection response | Required host action |
|---|---|---|---|
| Quota reader confirms exhaustion | Subscription, account, group, window, observation and reset | Exclude binding group until refresh, consider another subscription | Confirm identity and no auto-resume before switching active work |
| Adapter confirms model absent or pre-launch rejection | Exact model, instance, revision, rejection scope | Bound catalog refresh or exclude model across efforts | Establish no accepted launch |
| Harness reports bad option | Rejected pair and newer exact observation | Refresh once, revalidate original target or stop | Never downgrade variant silently |
| Auth failure or uncertain billing | Invalidated scope and reason | Withhold eligible dispatch, require renewed proof | Owner resolves sign-in and overage settings |
| Tool/input mismatch | Required and observed capabilities | Exclude incompatible candidate, unknown required evidence blocks automatic Go | Parent verifies actual access. Denied permission ends retry |
| Confirmed outage | Scope, expiry, rejected or stopped evidence | One bounded alternative if eligible | Check active work and provider retry state |
| Generic failure, bare 429 or timeout | Unknown or pending status | No automatic alternative | Inspect original task ID. Wait or reconcile |
| Waiting, refusal or cancellation | Approval state, denial or confirmed stop | Wait, hold or close respectively | Respect original decision. Interrupted alone is ambiguous |
| Completed or mismatched model | Observed identity and parent verdict | Require check, stop on mismatch | Inspect actual result before accepting |
| Insufficient quality | Failed check and route history | One escalation, no provider disable | Parent supplies only unresolved work to next child |
| Partial write or unexpected change | Safe-to-reoffer evidence in host, no diff in core | No further offer while unresolved | Reconcile tracked and new files, external effects and ownership manually |
| Parent outage | No reliable new request | No background action | Harness or user resumes from its own state and reconciles slots |

**Gap to close before automated writes.** A shared Git fingerprint applies to readers. A writer slot prevents another participating writer while occupied but cannot establish whether a failed writer changed files. A confirmed stop is insufficient evidence of safe replay. Require an explicit host reconciliation check before offering another writer or stay manual. Never infer safety from a released slot, a clean parent when the child used a worktree, or a request ID alone.

## Joint delivery order

| Change | Dependencies and avoided rework | Preserve, test and accept | Risk and rollback |
|---|---|---|---|
| 0. Pin the baseline | Reconcile [iteration 4 and MCP](https://github.com/mizanto/relay/tree/66adaa868e7231df1dd4b94d230c200587c080a5) before editing shared files. Review independently of enabling any integration. | Clean build per revision. Freeze CLI and MCP examples for manual, direct, dry-run, controlled, denied, retry and duplicate offers. Record binary provenance and allowlist. | Mixing main and branch silently changes behavior. Keep the existing deployment and prior build available. |
| 1. Separate decision inputs | After 0, project existing request inside the host. Keep action mapping and policy defaults. Move depth and small shortcuts out of model ranking only with parity. | Replay 36 rows, manual choices, same caller, high risk, independence, missing tools and catalog. A pure selection test must run without Git, SQLite or a harness. | Ordering changes can bypass constraints. Diff old and new decisions, retain existing path until explained. |
| 2. Share eligibility and evidence | After 1, use one pure evaluator for initial, fallback, escalation, refreshed option and replay. Feed both route and report from the same scoped availability loader. Keep reauthorization at offer time. | Test expiry between selection and dispatch, revoked project, stale proof, forbidden aliases, disabled account, monthly-only exhaustion, clock skew and unrelated searches. No invalid route gains dispatch. | Existing global disables lack provenance. Preserve them as broad restrictions until expiry. Revert new inputs as a unit. |
| 3. Add offline Go evidence | Catalog capture and proof research can start at 0. Wire fixtures after 2. Extend the existing T3 driver and usage normalization once. No direct Go executor. | [Go contract gates](../model-routing/opencode-go/README.md) plus a synthetic third provider. Reject wrong prefix, account, region, endpoint, hidden alias, missing variant, unverified billing or mixed usage. Two-provider outputs remain stable with Go off. | Catalog presence can look like authorization. Keep configuration inactive. Remove fixture selection without touching accounts. |
| 4. Contain execution state | After parity on 2, isolate existing reservation and report checks in the T3 host. Independent of Go model quality. Make advisory selection skip launch preparation. No schema deletion yet. | Preserve epochs, fingerprints, mixed paths, non-Git overlap, two-process writer race, hold/release, replays, changed checkout and partial-write refusal. Same stable request ID on replay. Zero second writers or duplicated effects. | Older receipts may be replayed. Keep old readers through drain and compare transition traces before switching. |
| 5. Pilot by subscription and category | Two-provider baseline can run after 0 under existing approvals. Go requires 3 and safety parity, then explicit approval and billing proof. Reuse [paired cases and thresholds](../model-routing/opencode-go/pilot.md). | Start with read-only exploration. For writes require 4 and reconciliation evidence. Count parent overhead and all subscription windows. Promote only approved rows with safe measurable gains. | If proof unavailable stop at offline advice. Disable new Go offers, reconcile outstanding work, then restore policy and cached evidence. |
| 6. Remove redundant progress state only if justified | After real traces and an agreed replay horizon. No dependency from first Go catalog or pilot on this cleanup. | Prove identical outcomes for every legal event sequence, lost response, stale duplicate, crash, late start and approval hold. Reduce no-op progress persistence only if ordering and replay survive. | Unknown child state must remain recoverable. Keep current tables if evidence is weak. Never auto-release by age. |

Use the same fixture corpus in stages 1–5. Add a table-driven cross-product of first offer, follow-up and replay against each gate. Prioritize regression tests in core boundary, properties, route and attempts, T3 contract, CLI delegation, lifecycle and concurrency, and MCP stdio. Compare policy and host files before and after each offline run. Do not mix a policy promotion, state migration and adapter rollout in one release.

## Roadmap decisions

* **Keep** the existing CLI, narrow stdio MCP transport, static policy, local SQLite and current workflow. Branch evidence establishes a sandbox need for MCP. No second MCP server or storage engine.
* **Simplify** report handling toward receipt validation and a selection query. Keep safety transitions where the host cannot establish equivalent protection. Leave skill contents, planning, verification and execution telemetry native.
* **Defer** adaptive quota forecasts until reliable measurements, multi-account routing until a real second account, and opaque effort ordering until a supported model needs it. Keep optional window labels, not a new monthly quota subsystem.
* **Remove from Relay's roadmap** managed launches, watchdogs, task graphs, background recovery, context checkpoint storage and automatic coordinator replacement. Retain documented manual handoff. Replace the supervisor expansion in the [MVP](../model-routing/mvp.md) only after approval.
* **Future integrations** can feed the same facts from Codex App Server, a Claude Mod, OpenCode or a custom caller. Add a translator when a real client needs one. A harness lacking safe execution guarantees receives advice only. No required base class or duplicate lifecycle engine.

### Open decisions

1. Which revision will be the deployment baseline? The local compiled output matches the controlled branch. Verify the actual installed host separately before rollout.
2. Can T3 prove an authoritatively stopped writer with reconciled changes and no pending retry? Until then require manual acknowledgement before another write.
3. Can the Go workspace enforce included-only operation for every effective call and disclose matching account evidence? Until then leave Go out of executable routes.
4. What replay horizon and retention policy do actual clients require? Keep active receipts and locks until answered. A shorter database is insufficient reason to weaken idempotency.
