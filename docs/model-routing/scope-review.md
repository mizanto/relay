# Where Relay should stop

**Superseded by:** [Relay simplification and OpenCode Go plan](../plans/2026-12-16-relay-simplification-and-opencode-go.md).

Architecture review · 16 December 2026 · Proposed, no runtime changes

[Joint migration plan](../plans/2026-12-16-routing-and-go.md) · [Go research](opencode-go/README.md) · [Existing architecture](README.md) · [T3 design](t3-router.md)

**Combine the work at the selection boundary.** Use the controlled-delegation branch as the compatibility baseline. First make the same eligibility check usable for selection, another attempt and replay. Introduce Go as an offline third candidate through that path. Keep T3's existing safety checks in place. Removing them, finishing a general execution framework or rewriting the CLI before testing a third subscription would all delay the useful experiment.

The parent decides whether a separate task or review is warranted. Relay selects one eligible model and setting for a task the parent has already defined. The harness owns what actually runs. A Relay refusal can prevent a new offer but cannot certify that an existing child has stopped.

## Two implementations in this checkout

| Evidence | What it establishes | Limit |
|---|---|---|
| [Main f13f7d4](https://github.com/mizanto/relay/tree/f13f7d46c42e79b3a63097e15c53d48eb2cf82e0), [plan](../plans/2026-12-15-t3-router.md), [live checks](t3-live-checks.md) | Iterations 1–3. Local route, check, catalog import, provider enable/disable, report, status and release exist. Catalog and recommendation checks ran against T3 0.1.16. CLI route and retry offers convert delegation to manual previews. | The core can say delegate. Main's ordinary preview never creates the active reservation required by report. Lifecycle and concurrency tests seed active state. A checked box or plan's intended result alone is insufficient. |
| [Controlled delegation 66adaa8](https://github.com/mizanto/relay/tree/66adaa868e7231df1dd4b94d230c200587c080a5), [branch log](https://github.com/mizanto/relay/blob/66adaa868e7231df1dd4b94d230c200587c080a5/docs/model-routing/t3-live-checks.md) | Separate branch implements allowlisted offers, rechecks, checkout epochs, effective-model comparison, MCP and installation. Recorded live CLI trials cover both directions, duplicate request IDs, worktree base, timeout/cancel and a shared write with competing Relay offer refused. | MCP trials checked offers and cancellation reports without launching children. Effective effort, a live outage, dirty-parent isolation and cancellation during approval remain unverified. The comparison pilot remains pending. |
| Local build check during this review | An isolated build from the branch archive matched every file in the existing local `dist` by recursive comparison. This explains the dry-run test mismatch against main. | This says nothing about which executable an external host currently runs. Pin revision and build for every trial. No new live tasks were launched. |

[Policy](../../config/policy.toml) has 36 categories, seven roles, ordered fallback and escalation, two children, depth one and three started attempts. [Host defaults](../../config/hosts.example.toml) authorize no projects. Only two drivers are wired. Quota filtering exists in [core](../../src/core/route.ts#L30-L41) but both revisions supply only provider disables from CLI state. [T3 fixtures](../../test/fixtures/t3/SOURCE.md) demonstrate missing tool, input and billing evidence. Missing capabilities can be marked unverified, which is weaker than proving a required capability. No Go execution, predictive balancing, autonomous recovery, native Codex/Claude routing adapter or managed supervisor is established by either revision.

## Harness evidence

D means documented or inspected in source. L means recorded Relay live evidence above. U means unresolved for this integration. A feature in a standalone app does not imply the same guarantee for a T3 child.

| Harness | Delegation, planning and parallelism | Selection, isolation and context | Lifecycle, retries, signals and extension points |
|---|---|---|---|
| T3 Code | D/L parent supplies a task, T3 launches across provider instances. [Orchestrator service](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/apps/server/src/mcp/OrchestratorMcpService.ts#L3297-L3353) checks active parent, receipt, target and modes. A batch or list limit does not establish a global concurrency cap. | D/L [contract](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/contracts/src/orchestratorMcp.ts#L193-L312) accepts instance, model, options and shared/worktree. Child gets task text. Worktree excludes uncommitted changes. U effective effort, enforced read-only reviewer and cross-session writer exclusion. | D/L status, wait, cancel and scoped deduplication. [Task ownership](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/apps/server/src/mcp/OrchestratorMcpService.ts#L2078-L2125) limits recovery from another thread. D [CLI, MCP, workflows, skills, handoff and usage UI](t3.md). U common quota feed and automatic safe failover. |
| Codex | D [native subagents](https://developers.openai.com/codex/subagents/) split and synthesize parallel work. [Configuration](https://developers.openai.com/codex/config-reference/) includes per-session concurrency, agent settings and provider HTTP retries. U cross-subscription child routing and cross-parent lock. | D model and reasoning settings, agent context, [app worktrees](https://developers.openai.com/codex/app/worktrees/). Parallel edits still need coordination. U isolation for every native child. | D [App Server](https://developers.openai.com/codex/app-server/) offers thread/turn control, interruption, events, model listing and account rate limits. [Hooks](https://developers.openai.com/codex/hooks/) and [skills](codex.md) extend workflows. HTTP retry does not establish safe task replay. L as a T3 participant only here. |
| Claude Code | D [subagents](https://code.claude.com/docs/en/sub-agents) and [teams](https://code.claude.com/docs/en/agent-teams) cover separate contexts, parallel work, communication and task dependencies. U shared cross-harness child limit. | D configurable model, effort, permissions, skills and temporary worktree. Verify effective effort overrides and worktree base separately. U same isolation through T3. | D background results, [fallback chains](https://code.claude.com/docs/en/model-config), [StopFailure](https://code.claude.com/docs/en/hooks), [Mods](https://code.claude.com/docs/en/mods), [SDK, usage and auto-continue](claude.md). U safe cross-subscription retry. L as T3 participant only here. |
| OpenCode | D [agents](https://opencode.ai/docs/agents/) run background children with fresh context and idle reports. Agent selection accepts provider/model and optional variant. U actual cross-account execution, concurrency ceiling and required skill visibility through T3. | D [server API](https://opencode.ai/docs/build/api) exposes worktree operations and session events. U automatic worktree per child, single writer and guaranteed variant. | D scheduled retries, session management, [plugins](https://opencode.ai/docs/plugins/), [skills](https://opencode.ai/docs/skills/) and [Go usage](opencode-go/README.md). U entitlement enforcement and child billing provenance. No live Go test. |

Do not build a replacement scheduler for a missing guarantee. If a parent cannot determine whether native retry or auto-resume is pending, withhold another offer. No inspected contract proves an exclusive writer across all four harnesses.

## Responsibility matrix

Current owner includes the branch where indicated. “T3 guard” below means the existing local checks around a T3 offer. It is a responsibility of integration code, with no new process or package implied.

| Capability | Current owner | Recommended owner | Rationale | Proposed action |
|---|---|---|---|---|
| Understand, classify, split, plan and sequence work | Parent supplies category and metadata | Parent / harness | Requires task content and dependencies | Delegate to harness |
| Decide whether to delegate | Parent invokes Relay, core has direct shortcuts | Parent with compatibility wrapper | Small task, matching caller and depth are launch considerations | Move shortcuts to wrapper, preserve precedence |
| Decide if review is needed and judge findings | Parent, core upgrades high-risk row 22 to 23 | Parent requests review, policy chooses strength | Risk can require deeper selection without scheduling review | Keep rule, replace numeric row dependency with category mapping |
| Independent reviewer eligibility | Core compares provider | Core | Separate bill can hide same family | Keep and extend exclusions |
| Model metadata, capability and context limits | Policy and partial T3 catalog | Core consumes normalized facts, adapter discovers | Catalog evidence and local permission differ | Keep, add only required constraints |
| Benchmarks and task preferences | Docs and TOML | Maintainers and policy | Scores inform reviewed settings | Keep evidence offline |
| Availability, quota group and reset | Core plus global CLI disables | Core evaluates scoped snapshots | A model rejection should spare siblings | Simplify scope and freshness handling |
| Billing and project approval | Host config, core gate, branch allowlist | Core eligibility and host enforcement | Billing must affect ranking, project refusal must block dispatch | Keep both checks |
| Instance, effort, variants and speed translation | T3 drivers and dispatch | Adapter | Wire keys differ | Keep exact translation |
| Role inference from category, isolation and request ID | Dispatch regex, launch and CLI | Parent via T3 wrapper | A role can affect tools and behavior | Simplify to explicit validated intent with old defaults |
| Agent creation, parallel scheduling and lifecycle | Harness plus Relay report phases | Harness | Only harness sees running work | Delegate lifecycle, retain offer state |
| Slot limit and shared checkout reservations | SQLite | T3 guard for participating callers | No equivalent cross-process exclusion shown | Keep temporarily |
| Git worktree creation, base and cleanup | Relay suggests, T3 creates | Harness | Actual checkout and dirty context matter | Delegate operations, keep preflight refusal |
| Concurrent writers and Git fingerprints | Local guard and parent | T3 guard plus harness | Fingerprints detect changes after a shared read, never prevent writes | Keep until equivalent isolation proven |
| Depth and recursion | Core checks caller-supplied depth | Parent and wrapper | Cannot police unreported children | Preserve bound outside ranking |
| Started attempts and rejected dispatches | Core and SQLite | Core checks bounded history, wrapper records | Avoid repeats and escalation loops | Keep compact history |
| Retry decision, timing, cancellation | Parent and T3, Relay offers alternative | Parent and harness | Native retry may still be active | Delegate execution |
| Fallback and quality escalation selection | Core nextAttempt | Core | Different triggers and budgets | Keep deterministic selection |
| Dispatch result parsing and mismatch | T3 adapter and branch report | Adapter | Harness status semantics differ | Keep normalization |
| Completion, verification and integration | Parent reports a check, CLI tracks phases | Parent | Completion can still fail acceptance | Remove need for routine progress writes after compatibility tests |
| Context, prompts, tools, skills and checkpoints | Harness and parent | Harness and parent | Sensitive content unnecessary for ranking | Keep outside Relay |
| Recovery, managed launches and stopped parent | Future supervisor in MVP | Harness or manual operator | Another owner risks duplicate effects | Remove from Relay roadmap |
| Routing telemetry versus execution traces | Decisions, reports and native logs | Relay records choices, harness records runs | Evaluate without duplicating conversations | Minimize and bound retention |
| CLI and MCP | CLI on main, branch adds stdio | Thin host interfaces | Narrow sandbox stopped CLI state writes in real trials | Keep both on same selection path |

## State inventory

[State schema and transactions](../../src/cli/state.ts#L38-L90) and [branch additions](https://github.com/mizanto/relay/blob/66adaa868e7231df1dd4b94d230c200587c080a5/src/cli/state.ts) distinguish durable records from in-memory preparation. “Use” identifies why Relay needs the data. A guard-only item has no place in generic ranking.

| State | Owner and overlap | Use and disposition |
|---|---|---|
| Policy TOML, role limits, host bindings, allowed roots, verification date and invalidation | User configuration, distinct from harness sign-in | Selection, authorization and billing. Keep secrets in harness. |
| catalogs and versions, explicit catalog file | Harness authoritative, host/project cache | Selection. Keep observation time, exact searches, absence and partial coverage. A search must not renew unrelated models. |
| catalog_refreshes signature and time | Relay host | Bound refresh loops. Retain while consumer cannot carry refresh evidence. |
| provider_disables with expiry | Relay operator and reported incidents | Selection. Keep manual provider-wide override. Separate automatic scope so a single account or model failure cannot disable all hosts. Current table stores no cause. |
| Quota snapshots | Optional core input today, no dedicated table | Selection only. Prefer caller snapshot with provenance and clock. Persist only if needed across calls. No proof of billing. |
| decisions, category, project hash, timestamp and decision JSON | Relay | Active correlation and minimal audit. Closed history optional. Avoid unbounded full JSON retention. |
| attempts, started/rejected routes and cause | Relay, overlaps native attempts | Selection on retry. Keep ordered, bounded facts including rejected options separate from runs. |
| slots, real paths, access, shared flag and outside-Git flag | T3 guard, local process coordination | Guard only. Preserve path overlap, global cap and atomic reservation. No credential authority. |
| epochs on branch | T3 guard | Guard only. Detect a writer entering and leaving during preparation. Retain with reservations. |
| lifecycles, phase, previous hold, pending cause, refresh times, request hash, policy version, sequence, observed model and optional fingerprint | T3 guard partly mirrors task status | Retain binding, uncertainty and replay protections. Collapse progress states only after proving equivalent transitions. |
| reports, sequence, digest, kind and cached result including dispatch | T3 guard, overlaps native events | Deduplication. Revalidate replay. Eventually compact terminal data to bounded receipts after defining a replay horizon. Never prune active holds on time alone. |
| Parsed request, raw capability/result input, check outputs, clock, checkout identity, clean flag, file buffers, dispatch and retry context | Transient host and adapter | Discard raw content. [Fingerprint code](../../src/cli/git-fingerprint.ts) reads tracked and nonignored untracked files, index and HEAD. Only digests belong in guard state. |
| Sessions, implementation progress, task graph, worktree contents and recovery checkpoints | Native harness | No corresponding Relay execution store required. Keep absent. |

The most expensive duplication is **interpreting progress twice**. [Report handling](../../src/cli/report.ts) interleaves ordering, Git checks, refresh, persistence, retry choice and transport responses. The branch adds replay authorization as a third path beside first offer and retry. A provider change copied into all three is easy to miss. Extract one eligibility calculation first. Preserve separate checks at ingress, before offer and on replay because evidence can change.

[Launch planning](../../src/cli/launch.ts) can inspect Git before a direct answer. Branch [MCP tools](https://github.com/mizanto/relay/blob/66adaa868e7231df1dd4b94d230c200587c080a5/src/mcp/tools.ts#L39-L60) deliberately force shared reads to avoid repository-configured Git filters. That increases fingerprint work and changes isolation. Do not unify these paths by enabling more Git execution. Skip unnecessary preparation only after authorization and with equivalent race checks. The largest user-facing gain is fewer setup and reporting steps for advisory use, while controlled offers retain safety state.

## Scope text for contributors

> Relay recommends an eligible model and reasoning configuration for a caller-defined task. Keep policy, capability checks, availability, billing eligibility and bounded alternative selection independent of the harness. Adapters translate evidence and parameters. The parent owns delegation, prompts, planning, verification and recovery. Preserve required host safeguards until equivalent protection is demonstrated. New providers must work without a new executor, task store or supervisor. If safety cannot be established, withhold automatic dispatch.

Proposed for the architecture index and AGENTS.md after review. Existing instructions remain in force.
