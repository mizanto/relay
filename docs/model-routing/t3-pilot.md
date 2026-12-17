# T3 pilot scorecard

One row per delegated task. No task text or account data. These rows count toward the [earlier pilot](../plans/2026-12-15-t3-router.md#iteration-5-pilot), which still needs image, document, and architecture examples.

## Iteration 1 of the [simplification plan](../plans/2026-12-16-relay-simplification-and-opencode-go.md)

| Task | Category | Expected route | Actual route | Observed model | First check passed | Escalations | Relay calls | Manual interventions | Elapsed |
|---|---|---|---|---|---|---|---|---|---|
| 1.1 | technical_documentation | Terra Medium | Terra Medium | gpt-6.1-terra | yes | 0 | route, started, passed | 0 | 2m42s |
| 1.2 | mechanical_changes | Terra Medium | Terra Medium | gpt-6.1-terra | yes | 0 | route, started, passed | 0 | 2m31s |
| 1.3 | localized_fix | Sol Low | Sol Low | gpt-6.2-sol | yes | 0 | route, started, passed | 0 | 3m46s |
| 1.4 | implement_feature | Sol Medium | Sol Medium | gpt-6.2-sol | yes | 0 | route, started, passed | 0 | 3m45s |
| Review | routine_review (independent of OpenAI) | Sonnet Medium | Sonnet Medium | claude-sonnet-5-5 | yes | 0 | route, started, passed | 0 | 2m32s |
| Fixes review | routine_review (independent of Anthropic) | Sol Medium | Sol Medium | gpt-6.2-sol (confirmed by Relay) | yes | 0 | route, started, t3_result | 0 | 2m08s |

Observed model and elapsed time come from the local Codex and Claude session logs, not from Relay. Relay did not receive the model: the parent sent a plain `passed` report without calling `task_status`, so no `executedModel` reached the model check, and the `starting` response from `delegate_task` always has `executedModel: null`. From the next run, the parent follows the `t3_result` rule in [the setup guide](t3-setup.md).

The fixes review is the first row where Relay received the model: `task_status` returned `executedModel: gpt-6.2-sol`, and Relay answered `observedModel: confirmed`.

## Iteration 2 of the simplification plan

| Task | Category | Expected route | Actual route | observedModel | Check passed | Escalations | Relay calls | Manual interventions | Elapsed |
|---|---|---|---|---|---|---|---|---|---|
| 2.1 | implement_feature | Sol Medium | Sol Medium (`gpt-6.2-sol`) | confirmed | yes | 0 | route, started, t3_result | Parent retried two rejected report payloads | 4m36s |
| 2.2 | implement_feature | Sol Medium | Sol Medium (`gpt-6.2-sol`) | confirmed | yes | 0 | route, started, t3_result | 0 | 4m58s |
| 2.3 | mechanical_changes | Terra Medium | Terra Medium (`gpt-6.1-terra`) | confirmed | no | 1 | route, started, t3_result | 0 | 2m10s |
| 2.3 escalation | mechanical_changes | Sol Medium | Sol Medium (`gpt-6.2-sol`) | confirmed | yes | 0 | started, t3_result | 0 | 2m18s |
| Review | in_depth_review (independent of OpenAI) | Opus Medium | Opus Medium (`claude-opus-5-5`) | confirmed | yes | 0 | route, started, t3_result | 0 | 2m09s |

Elapsed times are child runtimes from T3. The parent used `task_status` to obtain each executed model. Relay 0.1.0 accepted `started` at sequence 1 and `t3_result` at sequence 2. The escalation reused the 2.3 decision at sequences 3 and 4. Relay confirmed all five models and reported zero occupied slots after the review.

The first 2.3 check found nine fixture failures after Ember entered the shipped policy. The Sol escalation updated both fixtures and the full check passed. The review found no opt-in bypass. It found a missing Sonnet retry with Go off and a path for misconfigured paid model IDs. It also flagged project path aliases. The parent reproduced and fixed all three, then verified the fixes offline. This iteration used five children, bringing the total to 11 of 12.

## Iteration 3 of the simplification plan

| Task | Parent | Category | Expected route | Actual route | observedModel | Check passed | Escalations | Relay calls | Manual interventions | Elapsed |
|---|---|---|---|---|---|---|---|---|---|---|
| 3.1, run 1 | DeepSeek V4.1 Flash High in OpenCode | explore_codebase | Ember High | Ember High (`opencode-go/muse-ember-1.1`) | unobserved | yes, with one omission | 0 | route, t3_result | Expired Go key replaced before the run | 22s |
| 3.1, run 2 | GPT-6.2 Sol Medium in Codex | explore_codebase | Ember High | Ember High (`opencode-go/muse-ember-1.1`) | unobserved | no, incomplete trace | Sol High offered, not launched | route, t3_result, cancelled | User committed unrelated documents before launch | 26s |
| 3.1, run 3 | DeepSeek V4.1 Flash High in OpenCode | explore_codebase | Ember High | Ember High (`opencode-go/muse-ember-1.1`) | unobserved | no, old naming criterion | Sol High offered, declined | route, t3_result, cancelled | 0 | 36s |
| 3.1, run 4 | Claude Sonnet Medium in Claude Code | explore_codebase | Ember High | Ember High (`opencode-go/muse-ember-1.1`) | unobserved | yes | 0 | route, t3_result | 0 | 15s |

### Run 1

T3 returned `executedModel: null` for the finished OpenCode child, so Relay could not check the model. The local OpenCode session database shows `opencode-go/muse-ember-1.1` with variant `high` on every assistant message of the child. The parent's session shows only `opencode-go/deepseek-v4.1-flash` with `high`. No other OpenCode session was created during the run. T3's own title and summary requests are not covered by this evidence.

The request log exported from the Go console covers the whole run: 21 requests, all on the Go product and path, with no model substitution. Token totals match both local sessions exactly. One request in the parent's session asked Go for `gpt-6-luna` and was refused with 403, because that model is disabled in the workspace. A small Flash request followed, so this was probably OpenCode's title helper. The local session database did not show the refused request, so it can't prove on its own that no other model was tried.

Both sessions had full access, not the planned `auto` mode, so this run says nothing about approval pauses. The child used only read and search tools, and the checkout was unchanged.

A check outside the parent thread confirmed Ember's path, line references, and the place of the fingerprint comparison. Ember described two transactions and missed a conditional third: when a report carries a `request` and the catalog comes from the state, the loader opens its own `withState` at `src/cli/report.ts:367` between them. The parent missed this too.

The log values the run at $0.0181 of Go usage: $0.0035 for Ember and $0.0146 for the Flash parent. No request used a non-Go product. The balance was not read before and after, but the user had confirmed that balance use and auto-recharge are off and that there is no spendable balance. OpenCode stores a cost of 0 for both sessions, so use the console log for later runs.

### Run 2

The local OpenCode session shows Ember with variant `high` and only read and search tools. T3 again returned `executedModel: null`. The Go request log for 2026-12-16 17:00–20:14 UTC covers this run: 13 Ember requests costing $0.0053, all on the Go product, with no model substitution and Ember tokens matching the local session database.

Both the parent and the child had full access again, so approval pauses remain untested. The parent found uncommitted documents, stopped, and continued after the user committed them. Relay took its fingerprint from the new commit and found no change when the result was reported.

The parent failed the answer because it omitted calls that the task had asked for. A check outside the parent thread found every main conclusion correct: the answer is `direct` with `unknown_category`, the decision is stored without a slot, and neither `independentFrom` nor high risk changes it. One placement was wrong: `caller_matches` is checked in `selectRoute`, not in `inspectCandidates`.

Run 1 passed with a comparable omission, so the two checks used different standards. The criterion for task 3.2 and later is: a check fails if a main conclusion is wrong or the question is left unanswered; missed helper functions and minor inaccuracies are a pass with notes. Past ratings stay unchanged. The task told the parent not to launch an escalation but didn't say how to decline it, so the slot stayed occupied until a `cancelled` report for attempt 2 closed the decision.

### Run 3

The parent was DeepSeek V4.1 Flash High in OpenCode with full access, and the child ran as Ember High in 36s. Both threads had full access rather than the planned mode. The decision closed, and Sol High was offered and declined through `cancelled`. The check failed because the criterion required naming every function while the answer was limited to 600 words. The main conclusions were correct. Two errors appeared: the fingerprint is stored only for reading, not for writing, and the statement about the slot when the gate refuses was contradictory. Ember found a gap that the tests added for rejected failure reports close. The parent and mode were not those planned.

### Run 4

The parent was Claude Sonnet Medium, with both threads in `auto`, and the child ran as Ember High in 15s. The check passed, and the decision closed with one report. There were 0 permission requests. Ember used only read and search tools. OpenCode set `ask` for `shell`, editing, and external folders, so passing a permission request remains unverified. In none of the four runs did Ember use a terminal.

### Evidence and billing for runs 3 and 4

In all four runs `observedModel` was `unobserved` because T3 returned `executedModel: null`. The local OpenCode database shows `opencode-go/muse-ember-1.1` with variant `high`. The Go request log for 2026-12-16 17:00–20:14 UTC lists 183 requests, all on the Go product, with no model substitution. Ember tokens match the local database. Ember made 8, 13, 13, and 8 requests across the four runs, costing $0.0035, $0.0053, $0.0079, and $0.0031. Ember totaled $0.0197, Flash $0.2034, and both together $0.2232. Five `gpt-6-luna` requests, one in each Flash session, were rejected with 403 and no charge; they were probably the title generator. Ember sessions had none. Two Flash requests ended with 429 after seven attempts. The user reported a balance of 0 with token purchase off; readings of the three windows before and after were not recorded. Accepted deviations: one Claude parent, one Codex parent, and two Flash parents instead of two Claude and one Codex; and the local OpenCode database and Go request log accepted instead of `confirmed`.

### Permission requests while closing 3.1

A Flash parent in OpenCode in `auto` mode made 13 permission requests while closing 3.1: 8 for `shell` and 5 for `edit`. All completed, and individual requests waited up to three minutes. A permission request from a child task remains unverified, so the rule in 3.2 stays.

<a id="task-32-ember-and-terra-comparisons-3-of-10"></a>
### Task 3.2: Ember and Terra comparisons (4 of 10)

Questions 1–3 each ran twice with the same text: Ember High through Relay and Terra Medium launched directly without Relay. Question 4 ran only on Ember High through Relay. The parent was DeepSeek V4.1 Flash High in T3 Code with full access. No child requested permission, the checkout stayed unchanged, and every Relay decision closed with one `t3_result`. Go and Plus usage were not read for the separate runs.

| Task | Parent | Category | Expected route | Actual route | observedModel | Check passed | Escalations | Relay calls | Manual interventions | Elapsed | Go usage | Plus usage |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 3.2, question 1, Ember | DeepSeek V4.1 Flash High in T3 Code | explore_codebase | Ember High | Ember High (`opencode-go/muse-ember-1.1`) | unobserved | yes, with notes | 0 | route, t3_result | 0 | 22s | unknown | unknown |
| 3.2, question 1, Terra | DeepSeek V4.1 Flash High in T3 Code | explore_codebase | Ember High | Terra Medium (direct comparison, not routed) | `gpt-6.1-terra` from `task_status` | yes, with notes | 0 | none (direct launch) | 0 | 32s | unknown | unknown |
| 3.2, question 2, Ember | DeepSeek V4.1 Flash High in T3 Code | explore_codebase | Ember High | Ember High (`opencode-go/muse-ember-1.1`) | unobserved | yes, with notes | 0 | route, t3_result | 0 | 19s | unknown | unknown |
| 3.2, question 2, Terra | DeepSeek V4.1 Flash High in T3 Code | explore_codebase | Ember High | Terra Medium (direct comparison, not routed) | `gpt-6.1-terra` from `task_status` | yes, with notes | 0 | none (direct launch) | 0 | 24s | unknown | unknown |
| 3.2, question 3, Ember | DeepSeek V4.1 Flash High in T3 Code | explore_codebase | Ember High | Ember High (`opencode-go/muse-ember-1.1`) | unobserved | yes, with notes | 0 | route, t3_result | 0 | 26s | unknown | unknown |
| 3.2, question 3, Terra | DeepSeek V4.1 Flash High in T3 Code | explore_codebase | Ember High | Terra Medium (direct comparison, not routed) | `gpt-6.1-terra` from `task_status` | yes, with notes | 0 | none (direct launch) | 0 | 38s | unknown | unknown |
| 3.2, question 4, Ember | DeepSeek V4.1 Flash High in T3 Code | explore_codebase | Ember High | Ember High (`opencode-go/muse-ember-1.1`) | unobserved | yes, with notes | 0 | route, t3_result | 0 | 20s | unknown | unknown |

T3 returned `executedModel: null` for each OpenCode child, so Relay reported `observedModel: unobserved`. Every Ember run used only read and search tools, and Terra could not verify the commit with its read-only tools. The checks followed the 3.2 criterion: fail only for a wrong main conclusion or an unanswered part; helper omissions and minor inaccuracies pass with notes.

**Question 1 (slot lifetime).** Ember: correct main conclusions, including no time-based release, the closing report paths, held outcomes, and recovery by the parent or `relay release`; it missed that a `cancelled` report while still `offered` skips the fingerprint check (`src/cli/report.ts:291-292`). Terra: correct main conclusions, including the two slot-deletion mechanisms and explicit release; it summarized closing categories without listing every reason and left some stuck-case actions implicit (`held` `permission_denied`, out-of-order or policy-mismatch recovery, lost launch).

**Question 2 (quota disable).** Ember: correct trace through storage, `max` extension, CLI overwrite and enable, `provider_disabled`, and the primary-provider shift for `primary_requires_provider`; it omitted that `invalid_disable_expiry` returns before `saveReport` and keeps the slot (`src/cli/report.ts:303`). Terra: correct main trace and manual override; it missed rejection of a past `until` (`invalid_disable_expiry`, slot kept), the stored columns, and the fallback-budget shift when a primary provider is disabled.

**Question 3 (changes before the final report).** Ember: correct table with results and slot outcomes, including replay holds and `model_mismatch`; `report_policy_changed` applies only to reports that carry `request`, and it did not name `human_review` or opt-in attestation filtering through `routingCatalog`. Terra: correct main paths for context, fingerprint, catalog, attestation, and executed-model mismatch, plus the unchanged-version inference; it omitted `catalog_refresh_failed`, `report_out_of_order`, `report_invalid`, replay `manual` holds, and mis-cited the catalog-predates check as `src/cli/report.ts:310` instead of `315`.

**Question 4 (refresh cancellation and expiry limit).** Ember: correct main conclusions and risks, naming the `ordered()` gate, the `until` check before state changes, stored-state and replay effects, T3 translation, and tests and documentation to update. Notes: it did not separately mention the policy-version check that rejects `catalog_refreshed` during refresh or the `t3_failure` expiry schema. Questions 1 and 2 led to two Relay fixes, released in 0.5.1: accepting `cancelled` while a decision awaits a catalog refresh, and rejecting a reported `until` more than 35 days ahead with `invalid_disable_expiry` while the manual provider disable command stays unlimited.

## Iteration 5 of the simplification plan

| Task | Category | Expected route | Actual route | observedModel | Check passed | Escalations | Relay calls | Manual interventions | Elapsed |
|---|---|---|---|---|---|---|---|---|---|
| 5.1 | localized_fix | Sol Low | Sol Low (`gpt-6.2-sol`) | confirmed | yes | 0 | route, started, t3_result | 0 | 2.7 min |
| 5.1 review | routine_review (independent of OpenAI) | Sonnet Medium | Sonnet Medium (`claude-sonnet-5-5`) | confirmed | yes | 0 | route, t3_result | 0 | 3.6 min |
| 5.3 | implement_feature | Sol Medium | Sol Medium (`gpt-6.2-sol`) | confirmed | yes | 0 | route, started, t3_result | 0 | 7.5 min |
| 5.3 review | routine_review, high risk (independent of OpenAI) | Opus Medium | Opus Medium (`claude-opus-5-5`) | confirmed | yes | 0 | route, t3_result | 0 | 3.0 min |
| 5.3 branch review | routine_review, high risk (independent of Anthropic) | Astra Medium | Astra Medium (`gpt-6.3-astra`) | confirmed | yes | 0 | route, t3_result | 0 | 1.0 min |
| 0.4.0 removal | implement_feature | Sol Medium | Sol Medium (`gpt-6.2-sol`) | confirmed | yes | 0 | route, started, t3_result | 0 | unknown |
| 0.4.0 review | routine_review (independent of OpenAI) | Sonnet Medium | Sonnet Medium (`claude-sonnet-5-5`) | confirmed | yes | 0 | route, started, t3_result | 0 | unknown |

Elapsed times are child task runtimes from T3. Task 5.1 was delegated through the Relay MCP route from OpenCode. Relay confirmed the executed model and reported no occupied slots after the result report. The 5.1 review found no defects. Task 5.3 ran on branch `feat/task-roles` before the 5.2 comparison by the user's deliberate exception; roles stayed experimental until that comparison was recorded below, and Relay 0.4.0 removed them. The 5.3 review found no defects. The 5.3 branch review covered `fd8276c` and the commits after it, was confirmed by Relay, and found one documentation issue: `docs/model-routing/policy.md` described profiles without a version limit. The parent reproduced and fixed it for Relay 0.3.0 and later. The reviewer did not modify files or run the full test suite.

### Task 5.2 classification comparison

The comparison used 12 tasks in four new T3 threads, one run each, with GPT-6.2 Sol Medium and Claude Sonnet 5.5 Medium parents, without tools and without child tasks. The user approved the acceptable rows in advance.

Categories were accepted 22 of 24 times: Codex 11/12 and Claude 11/12. Roles were accepted 23 of 24 times: Codex 12/12 and Claude 11/12. No complexity was rated too low. The errors were: Codex found no category for outside research (expected row 10); Claude chose row 24 instead of 22; Claude chose `engineer` simple for data extraction (expected row 3 or 25).

Roles had descriptions and a rule for choosing complexity; categories had only IDs. A difference of one answer proves nothing. The user decided to remove task roles, and Relay 0.4.0 implements that decision. The `0.4.0 removal` and `0.4.0 review` rows above cover that work; elapsed times were not recorded.
