# Subscription impact and validation plan

16 December 2026 · [Design](README.md) · [Evidence](evidence.md) · [Routing proposal](routes.md)

## What would make Plus sustainable?

The reported one intensive hour per five-hour allowance with Astra Medium and Sol implies a 50% reduction to work two such hours, 67% for three and 80% for five. This assumes steady burn and no intervening reset. Weekly, taking “almost four days left” as three days elapsed, 71% × 7/3 implies demand near 166% of capacity. From a fresh week the reduction required is about **40%**. With only 29% left for four days the required cut for the rest of this week is about **69%** (1 − (29/4)/(71/3)). At 3.25 days elapsed those targets fall to 35% and 65%. These are extrapolations from one observation. Uneven workdays, model mix and different window accounting can change both constraints.

## Scenarios, not forecasts

Use 100 baseline work items per illustrative month. Count one accepted objective including continuations as one item. The expensive-work column refers to the share of baseline Sol/Astra and Sonnet/Opus execution consumption targeted for transfer within that cohort. Gross columns instead estimate the displaced share of **all** consumption on each subscription. They are separate planning assumptions, requiring actual usage logs to replace. For example, 40% of tasks can remove 30% of Plus demand if transferred work uses three quarters of the average Plus debit per item. Never add providers' percentage points.

| Scenario | Items moved | Expensive work targeted | Gross Plus / Pro | Parent, checks and rework as share of displaced debit | Net Plus / Pro reduction | Go monthly points per 100 items |
|---|---:|---:|---|---|---|---:|
| Conservative, lookup and auxiliary text | 15–25% | 5–10% | 8–15% / 10–20% | 15–30% | 6–13% / 7–17% | 0.4–3 |
| Balanced, add tests, fixes and bounded implementation | 35–50% | 25–40% | 30–50% / 25–45% | 20–35% | 20–40% / 16–36% | 3–20 |
| Aggressive, most ordinary implementation | 60–75% | 50–70% | 55–75% / 45–65% | 25–45% | 30–56% / 25–49% | 18–90 |

Net saving = displaced share × (1 − return fraction), rounded. Assume each original subscription pays its own overhead. Split cross-provider reviews out in real runs. For example, on 40 points displaced, parent preparation and review costing 6 plus 10% full reruns costing 4 yield 30 points saved. Raising reruns to 30% leaves 22. If new checks concentrate on a lightly used Pro account, Pro consumption can increase. No Pro trace exists here.

Go requirements assume 1–4, 3–13 and 10–40 equivalents of the [Flash base workload](evidence.md#catalog-and-rates) per transferred item respectively, including repeated calls. At 0.0297 monthly points per equivalent, multiply by moved items, then by actual volume / 100. These are size sensitivities, with no measured token distribution. At 100 items, 40 transfers × 8 equivalents cost about 9.5 points monthly, nearly half the five-hour capacity if clustered. At peak prices that approaches 19 points. Losing 900k cached reads to fresh input raises one equivalent to 0.162 points. One Kimi review at the reference size consumes about 0.97 points before writes. Price the mix individually. At 300 items the aggressive high case far exceeds Go. Cap work at 20 points per five hours, 50 per week and 100 per billing month with a reserve. Go Plus roughly halves the Flash percentages. Try regular Go first only if access is confirmed.

If net Plus savings apply evenly to the intensive hour, the three ranges yield roughly 1.06–1.15, 1.25–1.67 and 1.43–2.27 hours of original work per window. Conservative protects short bursts with little quality exposure. Balanced approaches the weekly target only at its upper edge and needs reliable test oracles. Aggressive can sustain a fresh week in some mixes but risks repeated context loading, regressions and Go exhaustion. None reliably rescues the current week. A parent-heavy workload or restrictions on Global processing erode the upside. Queue low-priority work near reset rather than moving sensitive or high-risk work to hit a target.

## Delivery sequence

Each step depends on the previous evidence. Stop at the first unmet safety gate. No production change is part of this proposal.

1. **Freeze contracts.** Extend [synthetic fixtures](../../../test/fixtures/t3/SOURCE.md) and [live checklist](../t3-live-checks.md) with a pinned OpenCode 2.x and T3 build. Capture sanitized short, full and searched catalogs, instance ambiguity, project overrides, Go and non-Go slugs, missing variant, hidden models, results and usage shapes. Compare with upstream schemas. Require zero secrets, prompts and account identifiers in outputs.
2. **Offline preview.** Add scoped registry, optional speed, exact variant and version handling in T3 adapter and CLI. Exercise catalog, dispatch, check and contract tests with synthetic policy only. Prove no paid sibling, stale alias, unsupported variant, unverified input or missing tool can launch. Old hosts and policies must produce the same seven-model decisions. Keep existing parity test tied to the active policy.
3. **Prove billing and availability.** Add host proof checks, optional window labels and sanitized usage import for route and report. Test OAuth, covered and uncovered keys, balance fallback, credential changes, expired evidence, mixed accounts, all three exhausted windows, stale snapshots, reset boundaries and concurrent reservations. Simulate exhaustion offline. Require documented or independently enforceable refusal of overage, including auxiliary calls. If unavailable, end at preview.
4. **Exercise behavior.** Add domain exclusions and three-way fallback fixtures in core route, attempts, properties, CLI lifecycle and concurrency tests. Simulate rejection, provider loss, duplicate reports, unknown child, changed checkout, cancellation, approval, parent failure and partial work. Require one writer per checkout, at most two children, depth one, at most three attempts, no second fallback, no duplicated effects and zero lost edits. Run npm run check and the pinned contract comparison.
5. **Controlled pilot after approval.** Verify one read-only child per approved host, effective model and variant, tool and skill access, isolation, billing evidence and return path before paired trials. Use the existing T3 workflow, no automatic forwarding. If promotion succeeds, version policy, docs and parity cases together under explicit user opt-in. Test static routing before considering adaptive shadow decisions.

Keep new fields optional for old catalogs and configuration. Stale Go entries require reimport. Preserve prior policy versions for open decisions. To roll back, disable new Go offers, reconcile outstanding children and fingerprints, drain reservations, then restore the previous policy and host settings. Invalidate scoped caches. Retain the audit trail and user changes. Re-run incumbent dry runs. No global OpenCode downgrade is implied.

## Paired evaluation

Extend the [MVP sample](../mvp.md#measuring-impact) with the cases below. Reuse matching saved tasks, preserve its visual, design, skills and non-Git controls, and add two distinct examples per new task type across at least two repositories. Freeze commit, dependency lock, clean worktree, brief, tool permissions, time budget, fixtures and hidden checks. Alternate order, isolate caches or report warm and cold separately and blind reviewers. Use actual T3 children for all arms when safe. Treat unrelated harness results as screening evidence only.

| Case | Go challenger | Plus / Pro comparison | Oracle |
|---|---|---|---|
| Locate a dispatch path | Ember H | Terra M / Sonnet M | Exact files, symbols and ordered edges against a maintainer trace |
| Trace a shared schema change | Flash H | Sol M / Sonnet M | All affected consumers and tests, false edges counted |
| Document a CLI option | Ember H | Terra M / Sonnet M | Execute examples and check defaults and links |
| Unit test a reset boundary | Flash H | Terra M / Haiku M | Kills seeded mutation, passes clean tree |
| Test import through dispatch | Flash H | Sol M / Sonnet M | Repeatable offline fixture, no global state |
| Fix a localized regression | Flash H | Sol L / Sonnet L | Red before, green after, minimal scope |
| Add one backward-compatible flag | Flash H | Sol M / Sonnet M | Hidden positive, invalid and legacy cases |
| Diagnose an intermittent failure | Flash H | Sol M / Sonnet M | Reproduce and disprove competing explanation |
| Review a seeded and a clean diff | Kimi H | Sol M / Sonnet M | Blind precision, recall and severity, Astra M adjudication with human confirmation |
| Extract fields from mixed records | Ember M | Luna L / Haiku M | Schema, exact values, nulls and invented fields |
| Summarize a handoff | Ember M | Terra M / Haiku M | Decisions, unresolved risks and no invented completion |

For each case collect first-pass and final acceptance, blind rubric and severity, active/wait/verification time, tokens by input/cache/output/reasoning, invalid and redundant tool calls, retry and escalation cause, parent turns, handoff size, manual edits and interventions. Measure each provider and window before and after the entire accepted objective including failures. Exclude overlapping activity and reset crossings from debit estimates only. Batch small jobs when rounding obscures usage. Report uncertainty or unknown for unobservable debits. Compare paired total debit per accepted outcome, elapsed median and range, later p90. Keep only pseudonymous case ID, versions, route, reason codes, numeric readings and check outcomes.

**Proposed promotion rule per category and version.** Two examples screen only. After at least 30 distinct paired cases across two repositories require zero critical omissions, billing, privacy, permission or concurrency incidents, first-pass acceptance within five percentage points of the incumbent, final acceptance at least as high, no increase in manual corrections, at least 20% net saving on the constrained window and median verified time within 1.25× baseline. Require no lost critical findings and no reduction in precision or recall for reviews. Require reproducible quota measurements and Go headroom. Report paired confidence intervals and expand the sample if meaningful harm or no saving remains plausible. Treat thresholds as proposed decision criteria. Recheck after model, pricing, harness, region or credential changes. Demote immediately on safety failures.

## Questions before live work

Can the workspace enforce included-only use across all child requests and supply proof tied to the effective credential? Can the installed T3 build expose reliable account-bound usage, effective variants and billing source? Which projects permit Ember's region and DeepSeek Global processing? How much demand is actually movable after counting the coordinator and independent checks? Resolve the first three before relevant live trials and the last through paired telemetry.
