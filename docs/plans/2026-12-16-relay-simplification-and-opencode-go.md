# Simplify Relay and add OpenCode Go

- **Status:** Approved on 2026-12-16. Iterations 1 and 2 are complete on `main`. Relay 0.4.0 is installed with policy 2026-12-16.3 and was verified from Codex in T3. Go is on for this repository. Task 2.4 is complete. Task 3.1 is complete with accepted deviations. Iteration 5 was added later. Task 5.1 is complete on `main`. Task 5.2 is complete. Task 5.3 was merged into `main` and installed, then cancelled by the removal of task roles in 0.4.0. Task 5.4 is deferred until the first real complex outside-research task. Relay 0.3.0 was checked from Codex in T3 and Claude Code Desktop with no errors
- **Created:** 2026-12-16
- **Baseline:** `main` at `66adaa8`. The installed Relay 0.1.0 is byte-identical to a build of this commit, and `npm run check` passes on it
- **Branch:** `main`. The user chose to commit there directly from iteration 2 on. Iteration 1 was fast-forwarded from `refactor/relay-scope`. Pushing is a separate decision
- **Replaces:** the delivery order in [the joint proposal](2026-12-16-routing-and-go.md) and the sequence in [the Go pilot](../model-routing/opencode-go/pilot.md#delivery-sequence). Their research stays as the evidence base

## Goal

Relay does one job: it picks an eligible model and effort for a task the caller has already defined. It does that with less code and fewer calls per delegation. OpenCode Go becomes a third subscription that can be switched on per project, and the two-subscription behavior is unchanged whenever Go is off.

## What the code review changed

The earlier proposals were partly written against `f13f7d4`, before controlled delegation was merged. These facts were checked against the baseline.

| Finding | Evidence | Consequence |
|---|---|---|
| The shared eligibility path already exists. First offer, fallback, escalation, option retry, and replay all use `inspectCandidates`, and every offer passes `gateDelegation` | Callers of both functions: `selectRoute`, `nextAttempt`, `retryRoute`, `replay`, `offer`, `decideRoute` | Drop stages 1 and 2 of the joint proposal. `selectRoute` is also already pure, so no new request projection is needed |
| A provider missing from the catalog is skipped, and the incumbents keep their order | Probe: Ember as primary with no Go in the catalog gives Terra Medium with `model_absent` | "Go is off" can mean "Go is not in the catalog". No new eligibility state is needed |
| A hidden model in a short list blocks the route even when an earlier candidate is eligible, and even when its provider is disabled | Probe: both cases return `refresh_catalog` | Must be fixed before Go, because OpenCode can list more models than T3's limit of eight |
| Quota snapshots have no producer | `quota`, `account`, and `quotaGroup` are only set in tests | Remove them |
| Go's models share one allowance | [Go contract](../model-routing/opencode-go/README.md#subscription-contract) | The existing provider-wide disable has the right scope. No quota import is needed |
| OpenCode can run children in T3 since the user enabled it on December 16. T3 lists 8 of its models and omits 32. Ember and Kimi are hidden and appear only in an exact search, while Flash is listed | Live catalog from T3 0.1.16 with OpenCode 2.5.1 | Each import needs a search for every policy model T3 hides. Without task 1.3, a hidden Go fallback would block routes to the incumbents |
| OpenCode is connected to Go. The old 1.18.29 cached a list without the three planned models until it was refreshed | Local check on December 16. OpenCode 2.5.1 now lists Ember, V4.1 Flash, and Kimi K3.1 Pro among 32 Go models and 11 other OpenCode models | Check OpenCode's own list before every catalog import. Expect T3 to shorten the list, so task 1.3 is required |
| T3 calls OpenCode 1.x support limited and supports 2.x from 2.0.18. It advertises the `variant` option for both | Pinned [`status.ts`](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/provider-opencode/src/server/status.ts) and [user guide](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/docs/user/providers-opencode.md) | OpenCode was upgraded to 2.5.1 before any live check, so the checks don't have to be repeated |
| No child has been launched through the MCP route yet | [MCP verification](../model-routing/t3-live-checks.md#local-mcp-verification-iteration-5-task-51) | Building this plan through T3 tests that path on real work |

## Decisions

| Topic | Decision |
|---|---|
| Responsibility | The parent decides what to delegate, writes the brief, verifies, and recovers. T3 runs the child. Relay selects, gates, and reserves |
| Safety state | Keep slots, epochs, fingerprints, replay checks, and the attempt limit. T3 has no known cross-thread writer lock, so removing them now would lose protection |
| Reporting | One report per finished read task is enough. `started` stays recommended for writes. Progress reports stay accepted but are no longer asked for |
| Catalog lifetime | Seven days instead of 24 hours, as an upper limit. Reimport earlier after a client update, which `relay check` reports, or after a rejected dispatch. A stale entry normally costs one rejected dispatch, which uses no attempt. A daily refresh costs a catalog call, a file, an import, and up to one search per hidden model. Revisit if the scorecard shows more than one rejection caused by a stale catalog |
| Turning Go on | An `opt_in` driver is visible only when `hosts.toml` binds its instance, lists the project in `projects`, and has a current attestation. Otherwise Relay behaves as if Go didn't exist |
| Billing proof | The same user attestation as the other providers, plus a Go checklist and a balance comparison in the live check. A cryptographic link between credential, workspace, and child isn't available, so it isn't a requirement |
| Independence | Keep comparing providers. The chosen Go models come from families the other two subscriptions don't offer. Add family rules only if a GPT or Claude model is ever routed through Go |
| Policy size | Four primary routes in three waves: rows 12, then 15 and 16, then 22. Leave the other 32 rows alone |
| Request interface | Relay 0.4.0 accepts only one of the 36 category IDs. Task roles with a complexity level were tried in 0.3.0 and removed after task 5.2. See [the task roles decision](../model-routing/README.md#task-roles) |
| Effort | Keep `low`, `medium`, and `high`. Every proposed Go route fits |

**Safety invariants.** Every task preserves these: no launch without an allowlisted project and a current included-only attestation, manual choices win, the same inputs give the same route, one shared writer per checkout, at most two children and three attempts, and no automatic retry after an unclear outcome.

## Delivery order

```mermaid
flowchart LR
  G0{{Gate 0: prepare T3}} --> I1[1. Simplify]
  I1 --> G1{{Gate 1: Go account}}
  G1 --> I2[2. Go adapter, offline]
  I2 --> G2{{Gate 2: install and enable}}
  G2 --> I3[3. Live check and first route]
  I3 --> G3{{Gate 3: expand?}}
  G3 --> I4[4. Later waves]
  G2 --> I5[5. Task roles]
```

- **Iteration 1 is useful alone.** It ships even if Go is never enabled.
- **Minimum viable delivery is iterations 1 to 3**, with Go handling only codebase exploration (row 12). This proves the path, not the savings. Real relief for ChatGPT Plus can only come from wave B, which moves fixes and tests.
- **Iteration 1 comes first** because the short-list fix is a prerequisite for Go, and the smaller report contract changes the same files and instructions.
- **Iteration 5 needs only gate 2.** It doesn't depend on Go results. Finish the runs in 3.1 before installing anything from it. Don't release it together with a route change from iteration 4, or a change in results can't be traced to either one.

## How to run this plan in T3

The current T3 (0.1.16) and the installed Relay 0.1.0 execute this plan, so the work doubles as a test of both. The installed copy, its policy, and its state stay unchanged until gate 2. Code under development can't affect the router that schedules it.

**Parent.** Open a T3 thread on Claude Sonnet Medium in `auto` mode, with the Relay checkout as the project. Claude can run the catalog import in this mode, while Codex's sandbox can't write Relay's state. Use one fresh thread per iteration.

**Start of a thread**

1. Read [AGENTS.md](../../AGENTS.md), this section, the decisions above, the current iteration, and the [log](#log).
2. Call `relay_check` with the checkout root. If the catalog is missing or expired, refresh it:
   - Call `orchestrator_capabilities` and save the unchanged result outside the repository.
   - Run `node ~/.local/share/relay/0.1.0/dist/cli/main.js catalog import --policy ~/.config/model-routing/policy.toml --project "$PWD" < FILE`, adding the client version flags from `relay_check`. Use the absolute path to Node 24 if the shell can't find it.
3. Call `relay_status`. Stop if a slot is already held for this checkout.

**Each task**

1. Call `relay_route` with the task's `Route` values, `size: "normal"`, `needs: ["shell"]`, `depth: 0`, and the checkout root. Compare the answer with the expected route. If they differ, record it and follow Relay's answer, not the table.
2. On `delegate`, call `delegate_task` with the arguments unchanged plus the brief below. Report `started`.
3. Don't edit, commit, or start other work in the checkout while the child runs. Two writers would conflict, and a change during a review invalidates its fingerprint.
4. When the child finishes, read the diff, run the task's check and `npm run check` yourself. Then call `task_status` for the child, because the completion message may not carry the executed model, and the `starting` response always has `executedModel: null`. Report `kind: "t3_result"` with `result.status`, `result.executedModel` exactly as `task_status` returned it, and `check: "passed"` or `check: "failed"`. If `task_status` still returns null, send the null anyway and record the model as `unobserved` in the scorecard. A plain `passed` report carries no model, so Relay can't detect a substitution. A failed check also needs the original `request`. Follow Relay's escalation and send only the unresolved part.
5. After the report is accepted, commit the task, tick its checkbox, and add a scorecard row.

**Brief for a child**

> Work in the current checkout on `main`. Read `AGENTS.md`, then "Decisions" and task `<number>` in `docs/plans/2026-12-16-relay-simplification-and-opencode-go.md`. Do only that task. Write the tests first. Use graft to find code. Run `npm run check`. Don't commit, don't delegate, don't edit the plan, and don't read or change anything under `~/.config/model-routing` or `~/.local`. If the code contradicts the task, stop and say so. Return the changed files, the check result, and open questions in under 200 words.

**If routing fails.** For `manual`, `stop`, or an unavailable tool, record the reason and do the task in the parent thread if that is safe. Never edit the installed Relay, its policy, or its state to get past a refusal. Release a slot only after confirming that its child stopped.

**Scorecard.** Create `docs/model-routing/t3-pilot.md` with one row per task: category, expected and actual route, `observedModel`, first check passed or not, escalations, Relay calls, manual interventions, and elapsed time. Don't record task text or account data. These rows count toward the [earlier pilot](2026-12-15-t3-router.md#iteration-5-pilot), which still needs image, document, and architecture examples.

**The run is a success** when every delegated child ran on the requested model, no slot was left behind, no child was duplicated, no second writer was admitted, and the parent never had to bypass Relay. Anything else is a finding to log, not a reason to stop unless safety is affected.

## Gate 0: Prepare (user)

- [x] **0.1 Approve and prepare the first run**
  - Review this plan and the [open questions](#open-questions).
  - Commit the research files and this plan to `refactor/relay-scope`, or approve the parent doing so. Approve one commit per finished task on the feature branches. Pushing and merging stay separate decisions.
  - Add this checkout to `allowed_projects` in `~/.config/model-routing/hosts.toml`. This allows OpenAI and Anthropic children to receive this repository's content.
  - Agree on a limit of 12 child tasks for iterations 1 and 2. The plan needs nine: seven implementation tasks and two reviews. The rest is room for escalations.
  - Verify: `relay_check` shows the project and both attestations as current. Passed on December 16. The first T3 thread imports the missing catalog, as described in [How to run this plan in T3](#how-to-run-this-plan-in-t3).

## Iteration 1: Simplify

**Result:** the scope is written down, unused code is gone, and delegation needs fewer calls and refreshes. Routes for all 36 rows stay the same.

- [x] **1.1 Write down the scope**
  - Route: `technical_documentation`, normal risk, write. Expected: Terra Medium
  - Files: `AGENTS.md`, `README.md`, `docs/model-routing/README.md`, `docs/model-routing/mvp.md`, `docs/model-routing/t3-router.md`, `docs/model-routing/scope-review.md`, `docs/plans/2026-12-16-routing-and-go.md`
  - Change: Add the scope text from [the review](../model-routing/scope-review.md#scope-text-for-contributors) to `AGENTS.md` and the architecture page. Mark managed launches, the supervisor, checkpoint storage, and quota-headroom scoring as out of scope and remove their design text. Keep the manual handoff. Add a "Superseded by" line to the two proposals without changing their content, and link this plan from the README.
  - Verify: No page still presents `relay run` or the supervisor as planned work. Relative links resolve. `npm run check` passes, including policy parity.

- [x] **1.2 Remove unused code**
  - Route: `mechanical_changes`, normal risk, write. Expected: Terra Medium
  - Files: `src/core/route.ts`, `src/core/types.ts`, `src/cli/state.ts`, `src/cli/route.ts`, their tests, `test/fixtures/*`, `docs/model-routing/t3-router.md`
  - Change: Remove `quotaExhausted`, `QUOTA_LIFETIME`, the quota schema, and the `account` and `quotaGroup` catalog fields. Move `recordReservation` from `state.ts` into test support, because only two fixtures call it. Drop the `readCatalog` re-export from `route.ts`. Keep the `quota_exhausted` report cause, which still disables a provider until its reset.
  - Verify: Run `graft callers` on each symbol before removing it. Catalogs written by 0.1.0 still load, because its importer never sets the removed fields. The lifecycle test that uses `account` as a credential marker still proves that secrets are not stored. No test other than the quota test is deleted.

- [x] **1.3 Ask for fewer catalog refreshes**
  - Route: `localized_fix`, normal risk, write. Expected: Sol Low
  - Files: `src/core/route.ts`, `src/core/types.ts`, `src/adapters/t3/catalog.ts`, `src/cli/check.ts`, matching tests, `docs/model-routing/t3-router.md`, `docs/model-routing/t3-setup.md`
  - Change: In `inspectCandidates`, merge the short-list pass into the main loop. Check policy limits and provider disables first. A hidden model asks for a refresh only if no earlier candidate is eligible, and then the answer still lists every hidden model that isn't excluded for another reason. Export one `CATALOG_LIFETIME` of seven days from `types.ts` and use it in all three places that define 24 hours today.
  - Verify: New tests cover an eligible primary with a hidden fallback (routes to the primary), a hidden primary with an eligible fallback (refresh), and a hidden model of a disabled provider (no refresh). Fixed-clock tests cover both sides of seven days. The "never loops" tests still pass.

- [x] **1.4 Accept one final report**
  - Route: `implement_feature`, normal risk, write. Expected: Sol Medium
  - Files: `src/cli/report.ts`, `test/cli/lifecycle.test.ts`, `test/cli/delegation.test.ts`, `test/mcp/stdio.test.ts`, `docs/model-routing/t3-router.md`, `docs/model-routing/t3-setup.md`
  - Change: In the `offered` phase, also accept `passed`, `quality_failure`, `unavailable`, and `model_mismatch`. Record the started attempt first, in the same transaction, then apply the outcome as if the task were running. Do the same for a decision held as `unknown` from `offered`. By reading the code, a failed check reported there stops with `no_attempt` today instead of escalating, so reproduce that first. Run the fingerprint check for these reports too, since it is currently skipped while a decision is `offered`. Update the instruction text: report `started` for writes, one final report for reads, and no progress reports.
  - Verify: For each of the four outcomes, one report gives the same final state, attempts, slot, and next offer as `started` followed by that outcome. A reader that changed the checkout still ends with `checkout_changed`. Duplicate and out-of-order reports behave as before. Every old report sequence still passes.

**Finish:** Delegate a `routine_review` (read, normal risk, `independentFrom: "openai"`, expected Sonnet Medium) of the branch diff, focused on 1.3 and 1.4. Reproduce each finding before fixing it. Show the user the scorecard and ask whether to merge.

**Rollback:** Revert the affected commit. Nothing is installed yet and the database schema doesn't change.

## Gate 1: Go account (user)

Stop here if any answer is no. Iteration 1 stands alone, and no adapter is written for a provider that can't be used.

- [x] **1.5 Confirm the account and read the live catalog**
  - Done on December 16: the user connected a Go subscription, and OpenCode was upgraded from 1.18.29 to 2.5.1. The Go key is still stored, and the three planned models are listed. No model request has tested the key yet.
  - OpenCode stores the Go credential as an API key, which doesn't prove by itself that the subscription pays. The user's check below is the basis for `sign_in = "subscription"` at gate 2.
  - Done on December 16: OpenCode is enabled in T3. Instance `opencode` has `canRunChildTask: true`. The only option is `variant`, with the default `t3:default`, which sends no variant, so Relay must always send one. There is no speed option.

    | Model | `variant` values besides `t3:default` |
    |---|---|
    | `opencode-go/muse-ember-1.1` | `minimal`, `low`, `medium`, `high`, `xhigh`, `max` |
    | `opencode-go/deepseek-v4.1-flash` | `low`, `high`, `max` |
    | `opencode-go/kimi-k3.1-pro` | `low`, `high`, `max` |

    A search for Flash also returns `opencode-go/deepseek-v4.1-flash-fast`. The importer must keep only exact policy IDs.
  - Confirmed by the user in the Go console on December 16: the plan is individual and not Teams, the key belongs to it, Use balance and automatic recharge are off, there is no spendable balance, and requests are blocked at the limit. Repeat this check if the plan, key, or workspace changes.
  - Approved on December 16 for this repository: Ember, and DeepSeek Flash with global processing. Any other project needs its own entry in the Go instance's `projects`, which is also the approval to send its content to Go.
  - Use OpenCode 2.5.1. Don't run 1.x beside it, because both use the same database. The 2.x adapter can drop an outdated variant silently, so import a fresh catalog before each Go live session.
  - Before a later import, run `opencode models` and confirm that Ember is listed. Then repeat the catalog call and the search for Ember from one T3 thread. This uses only the parent's quota.
  - Verify: Both parts passed on December 16. Task 2.1 copies the catalog result to `docs/model-routing/t3-live-checks.md`.

## Iteration 2: Go adapter, offline

**Result:** Relay can route to Go, but no configuration enables it. With Go off, decisions match iteration 1.

- [x] **2.1 Teach the T3 adapter about OpenCode**
  - Route: `implement_feature`, normal risk, write. Expected: Sol Medium
  - Files: `src/adapters/t3/drivers.ts`, `src/adapters/t3/catalog.ts`, `src/adapters/t3/dispatch.ts`, `src/cli/catalog.ts`, `src/cli/check.ts`, `scripts/live-check.sh`, `test/fixtures/t3/capabilities-opencode.json`, `test/fixtures/t3/SOURCE.md`, `docs/model-routing/t3-live-checks.md`, matching tests
  - Change: Add `opencode: { provider: "opencode-go", effort: "variant", optIn: true }`. Make `speed` optional in `Driver`: without it, import reports standard speed and dispatch sends no speed option. Create a minimal synthetic fixture with the shape recorded at gate 1, including a metered model from another OpenCode provider. Add the `opencode` client to `relay check` and `--opencode-version` to the import.
  - Verify: Dispatch is exactly `{ variant: "high" }` with the full `opencode-go/…` ID. The importer keeps only model IDs named by the policy, so the metered model never reaches the catalog. A missing `high` variant gives `effort_unavailable`. Dispatch snapshots for OpenAI and Anthropic don't change.

- [x] **2.2 Make Go opt-in per project**
  - Route: `implement_feature`, normal risk, write. Expected: Sol Medium
  - Files: `src/cli/catalog-source.ts`, `src/cli/host-config.ts`, `src/core/billing.ts` (type only), `src/cli/route.ts`, `src/cli/report.ts`, `config/hosts.example.toml`, `test/cli/host-config.test.ts`, `test/cli/delegation.test.ts`, `docs/model-routing/t3-router.md`
  - Change: Add an optional `projects` list of absolute paths to an instance in `hosts.toml`. Replace the `supportedCatalog` filter with one function that takes the catalog, hosts, checkout, and time. It removes an `optIn` provider unless its exact instance is bound, its attestation is current, and `projects` contains the checkout root. Call it wherever `route` and `report` load a catalog, so first offers, follow-ups, and replays are all covered. Leave `gateDelegation` unchanged as the second check.
  - Verify: A table test turns off each condition in turn: no binding, another instance, another project, expired, invalidated, `api_key`, and unconfirmed billing. In every case the result is the next eligible incumbent, with no Go dispatch and no catalog refresh. Repeat the same cases for a follow-up and for a replayed Go offer, which must return `manual` without dispatch arguments. Incumbents with an expired attestation still return `manual`, as today.

- [x] **2.3 Add the first Go route to the policy**
  - Route: `mechanical_changes`, normal risk, write. Expected: Terra Medium
  - Files: `config/policy.toml`, `docs/model-routing/policy.md`, `AGENTS.md`, `test/policy-parity.test.ts`, `test/core/route.test.ts`, `package.json`, `package-lock.json`
  - Change: Add provider `opencode-go` and role `ember` (`opencode-go/muse-ember-1.1`, at most `high`). Set row 12 to Ember High, with fallbacks Terra Medium then Sonnet Medium, and keep the Sol High escalation. Write the fallback cell as `Terra M or Sonnet M`, which the parity parser already accepts. Change the expected model count from seven to eight. Set a new policy version and package version 0.2.0.
  - Verify: Parity passes for 36 rows and eight models. With Go absent, all 36 selected routes equal the previous policy's. With Go present, only row 12 changes. An unavailable Ember leads to Terra once, and a failed check leads to Sol High.

**Finish:** Delegate an `in_depth_review` (read, high risk, `independentFrom: "openai"`, expected Opus Medium) of every commit since the start of iteration 2. Give the reviewer the exact base commit. Ask for any path that can launch Go without all three conditions, reach a metered model, or change a two-provider route. Resolve confirmed findings before gate 2.

**Rollback:** Revert this iteration's commits. Nothing is enabled.

## Gate 2: Install and enable (user)

- [x] **2.4 Install 0.2.0 and turn Go on for one project**
  - Finish open work first: `relay_status` must show no slots. An open decision can't be retried after the policy version changes.
  - Show exact diffs and back up each user-level file. Follow [the setup guide](../model-routing/t3-setup.md#install-a-reviewed-build) to install into a new `0.2.0` directory.
  - Point **both** the Codex and Claude MCP entries to 0.2.0 and restart both clients. Confirm that no Relay 0.1.0 process is still running before installing the new policy and the shorter instruction. Version 0.1.0 rejects the new policy because it does not recognize `primary_requires_provider`. Edit `hosts.toml` last because 0.1.0 also rejects the `projects` key.
  - First run with no Go instance in `hosts.toml` and confirm that row 12 still recommends Terra. Then add the Go instance, its attestation, and one project, and import the catalog.
  - Verify: `relay_check` passes from both clients, shows 0.2.0's policy version, and reports the Go attestation as current.

**Rollback:** To stop Go at once, remove the project from the Go instance's `projects`. New decisions ignore Go immediately. To go back to 0.1.0, let children finish and remove the Go instance from `hosts.toml`. Restore the previous policy and instruction before repointing both MCP entries to 0.1.0, then restart both clients. The database needs no migration in either direction.

## Iteration 3: Live check and first route

**Result:** evidence that Go runs the requested model inside the subscription, and a decision about using it.

- [x] **3.1 Run three Go children — user approval before the first launch**
  - Complete on 2026-12-16 with accepted deviations: parents were one Claude, one Codex, and two Flash instead of two Claude and one Codex; the local OpenCode database and Go request log were accepted instead of `confirmed`. The four runs are recorded in the [scorecard](../model-routing/t3-pilot.md#iteration-3-of-the-simplification-plan).
  - Files: `docs/model-routing/t3-live-checks.md`
  - Run `explore_codebase` (read, normal risk) three times on this repository: twice from Claude and once from Codex. Before and after each child, the user notes the balance and the three Go usage windows from the console.
  - Check that `observedModel` is `confirmed`, the checkout is unchanged, and one report closes the decision and frees the slot.
  - Check in OpenCode or T3 which variant the child used. If it can't be seen, record effort as requested but unconfirmed, as for the other providers.
  - Check that title, summary, and other helper requests also stay on Go. They may use a different model from the one Relay selected.
  - Note every approval pause. T3 documents that OpenCode's `auto` behaves like `supervised`, so children may wait for the user. If read-only work can't finish without constant approvals, Go isn't useful here yet. Don't widen permissions to get past it.
  - Verify: The balance didn't change and no non-Go usage appeared. **Any balance change or other model is an immediate stop:** set `invalidated = true`, remove the project, and report it.

- [ ] **3.2 Use row 12 for real work**
  - Files: `docs/model-routing/t3-pilot.md`
  - Change: Use Ember for the next ten real exploration tasks. For the first three, also run Terra Medium on the same question and commit. The parent checks cited files, lines, and missing callers against graft.
  - Check criterion: fail a run if a main conclusion is wrong or the question is left unanswered; missed helper functions and minor inaccuracies are a pass with notes.
  - Until a permission request has been verified, use only read and search tools, with no terminal.
  - Verify: Record the scorecard columns plus Go and Plus usage where it can be read. Mark unknown values as unknown.

## Gate 3: Expand, keep, or stop (user)

Keep a Go route if at least nine of ten tasks pass their check, nothing critical was missed, no billing, privacy, or write incident occurred, and the parent's extra work didn't cancel the benefit. Otherwise restore the previous row. Ten tasks can reveal a bad route but can't prove equal quality, so the result is provisional and worth rechecking after a model or client change.

## Iteration 4: Later waves

Each wave is one policy change, one install, and the same ten-task check. Reuse tasks 2.3, 2.4, and 3.2 as the template.

| Wave | Rows | Route | Extra conditions |
|---|---|---|---|
| B | 15 Simple unit tests, 16 Localized fixes | Flash High (`opencode-go/deepseek-v4.1-flash`), then the current primary and fallback. Escalation stays Sol Medium | Global processing is approved for this repository only. The test must fail before the change and pass after. Finish all ten tasks in one disposable repository first. After a failed or stopped writer, the parent inspects the diff before any next attempt |
| C | 22 Routine review | Kimi High (`opencode-go/kimi-k3.1-pro`), then Sol Medium, Sonnet Medium. Escalation stays Astra Medium | Run beside the current reviewer for ten reviews before making it primary. Compare confirmed and missed findings. One review costs about 1% of the monthly Go allowance |

Wave B decides whether Go is worth paying for. The [impact estimate](../model-routing/opencode-go/pilot.md#what-would-make-plus-sustainable) puts the Plus reduction needed at about 40%, which its balanced scenario reaches only at the upper edge.

## Iteration 5: Task roles

**Result:** a mistyped category no longer turns routing off. Task 5.2 found that roles and categories were about equally accurate, and Relay 0.4.0 removed task roles, so `relay_route` accepts only category IDs. The [task roles decision](../model-routing/README.md#task-roles) records the comparison and the removal. Routes for the 36 categories stay the same.

- [x] **5.1 Return an error for an unknown category**
  - Route: `localized_fix`, normal risk, write. Expected: Sol Low. The limit of 12 children covered iterations 1 and 2, so agree on a new one first or do this in the parent
  - Files: `src/core/route.ts`, `src/cli/route.ts`, `src/mcp/main.ts`, `package.json`, `package-lock.json`, matching tests, `docs/model-routing/t3-router.md`, `docs/model-routing/t3-setup.md`
  - Problem: `category` is a free string, and neither the MCP tool nor the global instruction lists valid values. An unknown one returns `direct` before independence is considered. A probe on December 16 sent `code_review`, `security_review`, and `architecture_review` with high risk, and all three returned `direct` with `unknown_category`. A misspelled name therefore turns routing off, and the parent sees an ordinary answer to do the work itself. The installed 0.2.0 was built from the same code.
  - Change: Return `stop` with `unknown_category` and the valid category IDs. Keep the earlier depth and manual-selection answers. List the category IDs from the policy in the `relay_route` schema description. Update the instruction so that the parent corrects the category and asks again. Set package version 0.2.1.
  - Verify: An unknown category never returns `direct` at depth zero without a manual selection, including for a small low-risk task and with `independentFrom`. It reserves no slot. Every valid category keeps its current decision. The MCP stdio test finds all 36 IDs in the schema.
  - Install with user approval. This is useful even if roles are rejected. The policy and database don't change.

- [x] **5.2 Compare roles with categories before writing code**
  - Files: `docs/model-routing/t3-pilot.md`
  - Change: Choose 12 real tasks: at least one per role, two of complex outside research, and one that fits no role well. The user writes down the acceptable policy rows for each task first. Then a Codex parent and a Claude parent classify every task twice in fresh threads, once with the category list and once with the role table. Launch no children.
  - Verify: Record per method how often the chosen row is acceptable, how often complexity is too low, and which tasks needed a category. Don't record task text.
  - Decide with the user: Continue if roles are at least as accurate as categories and don't underrate complexity more often. Otherwise keep categories, which 5.1 already makes visible to the parent, and skip 5.3. Twelve tasks can expose a bad design but can't prove a small difference.
  - Result: Categories were accepted 22/24 times (Codex 11/12, Claude 11/12); roles 23/24 (Codex 12/12, Claude 11/12). No complexity was rated too low. The user decided to remove task roles; Relay 0.4.0 implements that decision. See [the decision](../model-routing/README.md#task-roles) and [the scorecard](../model-routing/t3-pilot.md#iteration-5-of-the-simplification-plan).

- [x] **5.3 Accept a role in the request**
  - Depends on: 5.2 and a decision to continue
  - Route: `implement_feature`, normal risk, write. Expected: Sol Medium
  - Files: `config/policy.toml`, `src/core/policy.ts`, `src/core/types.ts`, `src/cli/route.ts`, `src/cli/report.ts`, `src/mcp/main.ts`, `src/mcp/tools.ts`, matching tests, `docs/model-routing/policy.md`, `docs/model-routing/t3-router.md`, `docs/model-routing/t3-setup.md`, `AGENTS.md`
  - Change: Add `[profiles.*]` with a description and the categories for `simple`, `normal`, and `complex`. Accept either `category` or `profile` with `complexity`, never both. Resolve a profile to its category before route selection, so that selection and attempt rules don't change. Resolve the request sent with a failed check the same way. Return the profile and the resolved category with the decision. List profiles in the MCP schema. Set new policy and package versions.
  - Verify: For every cell, a role request gives the same decision as its category, including fallback, escalation, high risk, and independence. Policy validation rejects a profile that names a missing category. An unknown role, a missing complexity, or both inputs together return an error and reserve nothing. All existing category requests keep their decisions.
  - Before installing: Earlier versions reject a policy with `profiles`, because the schema is strict. Follow the order in gate 2: close open decisions, repoint and restart both clients, then install the policy.
  - When installing: Restore the `profile` paragraph in `AGENTS.md`.
  - Removed on 2026-12-16: Relay 0.4.0 removed task roles after task 5.2. See [the decision](../model-routing/README.md#task-roles).

- [ ] **5.4 Try complex outside research (user approval before the first launch)**
  - Files: `docs/model-routing/t3-pilot.md`, then `docs/model-routing/policy.md` and `config/policy.toml` if the result supports a change
  - Change: Run the two complex research tasks from 5.2 on Terra Medium, Sol High, and Astra Medium with the same brief. This is six children and needs a new child limit.
  - Verify: The parent checks every cited source and looks for missing evidence. Propose a new policy row only if a stronger model fixes a failure that Terra Medium shows. Two tasks give a provisional signal.
  - Deferred on 2026-12-16 until the first real complex outside-research task. It tests models, not roles.

**Rollback:** Go back to category requests and the previous build and policy, using the order in gate 2. Open decisions must be closed first.

## Deferred

| Item | Revisit when |
|---|---|
| Quota import, window labels, and predictive balancing | A supported reader exists, and manual disables have proved too coarse |
| Go for the other 32 rows | A wave succeeds on a neighboring category. Rows 1 and 2 already use cheap models, and small tasks stay in the parent |
| Third-place Go fallbacks | Both incumbents are exhausted often enough to matter |
| The 12 "manual advisory" Go cells | Not planned. They need a new route type and serve high-risk rows |
| Removing progress reports, epochs, or fingerprints | The scorecard shows they never fire, or T3 offers an equivalent guarantee |
| Moving the row 22 to row 23 upgrade into policy data | The policy schema changes for another reason. An older policy file could silently lose the upgrade |
| Decision models (`jev-1.14`, `gemini-decision-1`, `gpt-6-luna-decision`) | The scorecard shows that parents often choose the wrong category or risk. See [below](#decision-models) |
| Hook that refuses a `delegate_task` call without a matching Relay offer | Parents bypass Relay in practice. First confirm that the hook fires in both clients under T3. It must check calls, not rewrite them |
| Routing for native Claude and Codex agents | The user has personal agents to route. Neither client has a user-level agent today, and these launches can't change provider |
| MCP tool for catalog import | Not planned for now: chose the CLI with the `relay-catalog-refresh` skill so the whole catalog is not passed through tool arguments. Revisit if weekly refreshes still interrupt work |
| Family and execution-domain independence, opaque effort levels, multiple accounts, other harnesses | A real route or client needs one |

### Decision models

Go's [decision models](https://opencode.ai/docs/console/go/) answer typed questions about a supplied text: yes or no, one of several choices, or a score. They return values and probabilities, not text. They use their own endpoint, so T3 can't launch them with `delegate_task`, and they can't fill any of the 36 rows.

They cost $0.042 to $0.10 per million input tokens, with free output. Go gives no discount on them and caps them at the plan price per month. For example, 1,000 classifications of 2,000 tokens each cost about $0.08 with Jev. Their latency isn't documented.

| Possible use | Assessment |
|---|---|
| Choose the category and risk for `relay_route` | The closest fit, but the parent already does this with the task in its context. Inside Relay it would add a network call, a key, and access to task text, and routes would depend on a model's answer |
| Sort many logs, issues, or records, or check short reports against fixed criteria | Promising for bulk work. It belongs in a separate script or tool that the parent calls, not in Relay |
| Decide whether code is correct or a review is complete | Not suitable. Tests and a reviewer remain the check |

If misclassification proves to be a real problem, first compare one decision model with the parent's choices on the scorecard tasks, outside Relay. Sending task text to a new vendor such as TypeSafe AI (Jev) needs separate approval.

## Risks

| Risk | Response |
|---|---|
| Go spends money after its limit | Use balance off, no spendable balance, manual attestation, usage comparison in 3.1, and an immediate stop. The attestation can't detect a later settings change |
| OpenCode children stall on approvals | Measured in 3.1 before any wider use |
| Benchmarks don't transfer. Most Go scores were measured at maximum effort in other harnesses | Four routes only, each with its own check and one-line rollback |
| The Flash ID is an alias that can move to a new model | Record the resolved version when wave B starts. Recheck when the catalog or price changes |
| A seven-day catalog is out of date | T3 rejects missing models. An OpenCode variant could be dropped silently, so reimport before each Go live session |
| A single final report weakens recovery after a lost launch response | Writes still report `started`. Repeated offers keep the same `clientRequestId`, which T3 deduplicates within a session |
| Building this plan uses scarce Plus quota, since implementation routes go to OpenAI | Limit of 12 children. With `relay provider disable openai --until <time>`, Relay uses the Anthropic fallbacks |
| A parent underrates complexity and gets a weaker model | Concrete criteria in the role table, measured in 5.2. A failed check still escalates, and high risk still deepens a routine review |
| A Codex child's sandbox blocks part of `npm run check` | The parent always reruns the full check before reporting |

## Open questions

None block the start. Gate 2 still needs approval for each user-level change, and task 3.1 needs approval before the first Go launch.

**Answered on December 16**

- Go is connected, and its console shows included-only use. Ember and DeepSeek Flash may process this repository.
- When Go is off, exhausted, or no longer attested, Relay uses the incumbents. Confirmed limit exhaustion already leads to the fallback for every provider. An expired OpenAI or Anthropic attestation still returns `manual`, because it raises a billing question, not a capacity one.
- The catalog lifetime was left to the plan, which uses seven days for the reasons in [Decisions](#decisions).

## Log

<!-- Add dated notes about deviations, decisions, delegated work, and blockers. Don't include task text or account data. -->

- 2026-12-16. Planning only. The baseline check and routing probes ran in a temporary copy of `66adaa8`. No configuration, installed build, or Relay state was changed, and no model evaluation was run.
- 2026-12-16. The user answered the open questions. `opencode models --refresh` updated OpenCode's local model cache. No Go model was called.
- 2026-12-16. With the user's approval, OpenCode was upgraded from 1.18.29 to 2.5.1 through npm. The previous data, configuration, and state are in `~/opencode-1x-backup`, which contains credentials. To go back, remove `@opencode/cli`, restore those folders, and install `opencode-ai@1.18.29`. No Go model was called.
- 2026-12-16. The catalog part of gate 1 passed. One Claude Haiku Low thread in T3 called `orchestrator_capabilities` four times and launched no children. The values are the agent's copy of the tool results. No Go model was called.
- 2026-12-16. The user confirmed the Go billing points in the console, so gate 1 is closed. This is the user's statement. Task 3.1 still compares the balance before and after the first Go children. `hosts.toml` wasn't changed.
- 2026-12-16. The user approved the plan. This checkout was added to `allowed_projects`, with the previous file kept as `hosts.toml.bak-2026-12-16`. The plan and research were committed to `refactor/relay-scope`.
- 2026-12-16. Iteration 1 ran through T3 with the installed Relay 0.1.0: four implementation children (Terra Medium, Terra Medium, Sol Low, Sol Medium) and one review child (Sonnet Medium). All routes matched the plan. The catalog was missing and was imported by the parent. Auto mode twice gave no verdict on a `relay_route` call batched with a commit, and the call was resent alone. The review found no bug. Its gaps are noted in the scorecard thread and not fixed.
- 2026-12-16. Follow-up fixes to iteration 1: the report rule now requires `task_status` and `t3_result`, three tests were added, the credential-leak test was rebuilt, the scorecard models were filled from session logs, and the checkpoint advice was removed. One Sol Medium review child (independent of Anthropic) found three issues: a reader test that didn't prove the offer was held, a credential test that ignored `report` stderr, and a setup snippet without the `request` needed for a failed check. All three were reproduced by reading the code, then fixed. Relay confirmed the observed model for this child.
- 2026-12-16. Iteration 1 was checked independently and fast-forwarded into `main`. Codex and Claude session logs confirm the model of all six children. Eight deliberate code faults in a scratch copy were each caught by the tests. Six of the 12 child tasks are used, and iteration 2 needs four.
- 2026-12-16. Iteration 2 ran on `main` from `47fce4e` with a Codex parent in T3 and the existing Relay 0.1.0 catalog. The catalog needed no refresh. Each task had its own commit. The first 2.3 check failed in nine tests because two earlier fixtures assumed Go was absent from the shipped policy. A Sol Medium escalation fixed those fixtures. All five child runs, including the escalation and Opus Medium review, were confirmed by Relay. Eleven of 12 child tasks have been used. See the [scorecard](../model-routing/t3-pilot.md#iteration-2-of-the-simplification-plan).
- 2026-12-16. The independent review covered `47fce4e..46476a9`. The parent reproduced its two findings and path alias note, then fixed them. Row 12 uses Terra as primary when Go is absent or disabled, preserving the Sonnet retry. Go model IDs must belong to the `opencode-go/` namespace. The per-instance project list uses the same checkout-root matching as the global allowlist. The parent verified all 36 decisions and their unavailability and quality-failure follow-ups against the baseline with Go off. With Go on, only row 12 changed. Offline checks used an OpenCode version stub. `gateDelegation` matches the baseline. Gate 2 and live Go verification remain pending.
- 2026-12-16. One post-review run failed the existing parallel-slot assertion. A complete rerun on the review fixes and a full check of `47fce4e` in a temporary directory passed. The assertion failure did not reproduce.
- 2026-12-16. Follow-up fixes accept `state_busy` in the parallel-slot test while preserving the exact delegation and slot counts. The T3 driver table now owns Go's model ID prefix, which is enforced during catalog import, routing, and dispatch. The expanded core boundary test reproduced the provider reference before the move. The 0.1.0 baseline rejected the new policy's `primary_requires_provider` key in a temporary directory, so Gate 2 now records the required installation and rollback order. The live-check guide lists all eight policy IDs. Gate 2 remains pending.
- 2026-12-16. Gate 2, with the user's approval. Relay 0.2.0 was built from `96c8e4b` and installed beside 0.1.0. Both MCP entries point to it, and after a restart no 0.1.0 process remained. With the new policy and no Go instance, row 12 still chose Terra Medium. Go was then added to `hosts.toml` for this checkout only, and a fresh catalog was imported from the raw T3 results with a search for Ember. Row 12 now chooses Ember High here, and `relay check` passes with three current attestations. The routes were read against a copy of the state, so no decision was stored. Backups sit beside each changed file. The user-level instructions are unchanged, so task 2.4 stays open. No Go model has been called.
- 2026-12-16. With the user's approval, the `delegate` rule in `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md` was replaced with the one in the setup guide, and nothing else in those files changed. `relay_check` passed through the installed 0.2.0 MCP server from a Claude session. The same check from Codex runs with the first Codex child in task 3.1 and then closes 2.4.
- 2026-12-16. The user chose OpenCode for the parent of the first Go run in task 3.1: DeepSeek V4.1 Flash High, selected by hand. It replaces one of the two Claude parents, and the Codex run stays. The policy for session orchestration is unchanged. The Relay 0.2.0 MCP server was added to the user's OpenCode configuration with their approval, after a temporary OpenCode 2.5.1 server connected to it. Balance and usage readings for this run cover both the parent and the Ember child. The answer also gets a separate check outside the Flash thread.
- 2026-12-16. Role-based routing was reviewed as an alternative to the 36 categories. The user chose to separate code exploration from outside research and asked to record the design. Roles become a proposed input that maps to existing rows. The review found that unknown categories return `direct`, which is now task 5.1. Only documentation changed, and no routed children were launched.
- 2026-12-16. Two Go runs from 3.1 are done, with parents in OpenCode and Codex. `relay_check` passed from Codex with policy version 2026-12-16.1, which closes 2.4. Relay reported the model as `unobserved` both times, because T3 returns no executed model for OpenCode. The Go request log confirmed the first run. Its export for the second run, a run in `auto` mode, and the Claude parent are still open. See the [scorecard](../model-routing/t3-pilot.md#iteration-3-of-the-simplification-plan).
- 2026-12-16. Iteration 5 started from `f54e440` with the user away and a new limit of eight child tasks. The user made two deliberate exceptions to the plan: stage 2 runs on branch `feat/task-roles` from `main`, and task 5.3 starts before the 5.2 comparison. Task 5.1 ran as Sol Low (`gpt-6.2-sol`) and was confirmed by Relay. Its check passed and the 36-category decisions matched the baseline digest, including fallbacks and escalations with Go present and absent. Package version is 0.2.1; the policy and database schema are unchanged. The independent review ran as Sonnet Medium (`claude-sonnet-5-5`) and found no defects.
- 2026-12-16. Task 5.3 ran on `feat/task-roles` as Sol Medium (`gpt-6.2-sol`) and was confirmed by Relay. Relay 0.3.0 adds experimental profiles for the seven task roles and policy version 2026-12-16.2. All 21 profile cells matched their category decisions, including fallbacks, escalation, high risk and independence; category requests kept the baseline digest. Invalid role requests reserve no slot. Roles remain experimental and await the 5.2 comparison. The independent review ran as Opus Medium (`claude-opus-5-5`) with high risk and independence from OpenAI, and found no defects.
- 2026-12-16. The 5.3 branch review covered `fd8276c` and the commits after it through `73395c2`. It ran as Astra Medium (`gpt-6.3-astra`) on Codex through Relay with high risk and independence from Anthropic. `task_status` returned the executed model, the check passed, and Relay confirmed the model. Request validation and schema consistency passed, the merge preserved facts from both sides, and `AGENTS.md` no longer describes profiles. The review found one low-severity documentation issue: `docs/model-routing/policy.md` advertised profiles without a version qualification, although Relay 0.2.0 rejects them. The parent reproduced the issue and fixed it in `9fcda1d` by limiting profiles to Relay 0.3.0 and later. The reviewer did not modify files or run the full test suite.
- 2026-12-16. Task 3.1 closed with accepted deviations: one Claude parent, one Codex parent, and two Flash parents instead of two Claude and one Codex, and the local OpenCode database and Go request log accepted instead of `confirmed`. All four children routed to Ember High, with `observedModel` unobserved because T3 returned `executedModel: null`. The Go log showed 183 requests, all on the Go product, with no model substitution; Ember cost $0.0197 and Flash $0.2034. The new criterion for 3.2 applies from there, and earlier ratings are unchanged. Tests for rejected quality-failure reports closed the gap Ember found. See the [scorecard](../model-routing/t3-pilot.md#iteration-3-of-the-simplification-plan).
- 2026-12-16. Relay 0.3.0 was installed with the user's approval. The Claude, Codex and OpenCode entries already pointed to 0.3.0, and only 0.3.0 server processes were running. The user policy was replaced with `config/policy.toml` (version 2026-12-16.2 with the seven profiles), then the `Relay routing in T3 Code` section in `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md` was replaced with the setup guide text. Backups with the suffix `.bak-before-relay-0.3.0` sit beside each changed file. `relay_check` passed with policy version 2026-12-16.2. A trial `relay_route` with profile `code-explorer`, normal complexity, size and risk, read access, `shell` and depth 0 returned `explore_codebase` and Ember High; an immediate `cancelled` report with sequence 1 and attempt 1 closed the decision without launching a child and left no slot occupied. The `profile` paragraph was restored in `AGENTS.md`. Task 5.2 remains open, roles remain experimental, and verification of the updated instruction from Codex and Claude has not been done yet.
- 2026-12-16. While closing task 3.1, a Flash parent in OpenCode in `auto` mode made 13 permission requests: 8 for `shell` and 5 for `edit`. All completed; individual requests waited up to three minutes. A permission request from a child task remains unverified, so the rule in 3.2 stays. During the 0.3.0 installation OpenCode had a general outage, and stage 2 was done with a Claude parent. Relay 0.3.0 was checked from Codex in T3 and from Claude Code Desktop: `relay_check` passed with no errors, a trial route was cancelled, and no slot remained.
- 2026-12-16. Task 5.2 completed with 12 tasks, four new T3 threads, one run each, parents GPT-6.2 Sol Medium and Claude Sonnet 5.5 Medium, without tools and without child tasks. The user approved the acceptable rows in advance. Categories were accepted 22/24 times (Codex 11/12, Claude 11/12); roles 23/24 (Codex 12/12, Claude 11/12). No complexity was rated too low. Errors: Codex found no category for outside research (expected row 10); Claude chose row 24 instead of 22 and chose `engineer` simple for data extraction (expected row 3 or 25). Roles had descriptions and a rule for choosing complexity; categories had only IDs. A difference of one answer proves nothing. See the [scorecard](../model-routing/t3-pilot.md#iteration-5-of-the-simplification-plan).
- 2026-12-16. The user decided to remove task roles: task 5.1 solved the original problem, accuracy was the same, categories are still needed for six rows, and the second request form complicates the schema, instructions and support. The user will return to roles if own agents with roles appear or parents often choose the wrong category. Task 5.4 is deferred until the first real complex outside-research task because it tests models, not roles. Relay 0.4.0 in the repository accepts only categories and policy version 2026-12-16.3; 0.4.0 is not installed, while 0.3.0 with policy 2026-12-16.2 remains installed. Relay 0.3.0 reads the new policy, and 0.4.0 rejects a policy with `[profiles.*]`. The 36-category decision digest stays the same. The independent review confirmed the code and tests and flagged the documentation updates completed with this change.
- 2026-12-16. Relay 0.4.0 was verified from Codex in T3 after installation. All observed Relay MCP processes ran from 0.4.0, and `relay_check` passed with policy 2026-12-16.3. The `relay_route` schema omitted `profile` and `complexity` and described when to use `analyze_documents`. An `explore_codebase` request with normal size and risk, read access, `shell` and depth 0 returned Ember High. The immediate cancellation was accepted and left no occupied slots. The smoke check ended before dispatch.
- 2026-12-16. The catalog was refreshed after Codex moved to 0.178.0. The import ran with installed Relay 0.4.0, T3 0.1.16, Codex 0.178.0, Claude Code 2.1.332, and OpenCode 2.5.1. All eight policy models were present, so no search was needed. `relay_check` showed a fresh catalog with no version change.
- 2026-12-16. smol-toml was updated from 1.6.1 to 1.9.1 because of GHSA-7w5x-hrqm-74c2 and GHSA-r4xh-jqrq-34v2. The installed Relay 0.4.0 still uses 1.6.1 and reads only the user's local files with it.
- 2026-12-16. Catalog refresh and installation were automated. `relay catalog import` detects T3, Codex, Claude Code, and OpenCode versions, lists the exact hidden policy models in `search`, and reports confirmed absences separately. The `relay-catalog-refresh` skill documents the refresh procedure through `$HOME/.local/share/relay/current/dist/cli/main.js`. `scripts/install.sh` builds a clean HEAD archive, checks the user policy and `hosts.toml` with temporary state, installs the versioned runtime and skill, switches `current` atomically, and supports rollback and dry run. An independent Sonnet Medium review found two confirmed defects: a search import dropped stored client versions, and skill backups sat inside scanned skill directories. Both were fixed with regression tests, and the installer now reads the checkout that contains the script. Package version is 0.5.0; the policy is unchanged and Relay was not installed.
- 2026-12-16. Task 3.2 is 3 of 10 done. Three code-exploration questions ran on Ember High through Relay and Terra Medium directly, with no permission requests. All six checks passed with notes, and no Relay defect was found. T3 returned `executedModel: null` for each Ember run, so Relay reported `observedModel: unobserved`; Terra returned `gpt-6.1-terra`. Go and Plus usage were not read. See the [scorecard](../model-routing/t3-pilot.md#task-32-ember-and-terra-comparisons-3-of-10).
- 2026-12-17. Task 3.2 is 4 of 10 done. Question 4 ran on Ember High through Relay, with no permission requests and no manual intervention; the check passed with notes. T3 returned `executedModel: null`, so Relay reported `observedModel: unobserved`. This corrects the earlier entry: questions 1 and 2 did find two Relay defects, fixed in 0.5.1. A `cancelled` report is now accepted while a decision awaits a catalog refresh, closing it and freeing the slot, and a reported `until` more than 35 days ahead is rejected with `invalid_disable_expiry` before any state is saved while manual disables stay unlimited. Go and Plus usage were not read. See the [scorecard](../model-routing/t3-pilot.md#task-32-ember-and-terra-comparisons-4-of-10).
- 2026-12-17. In the first real use of the instruction, the orchestrator wrote a plan itself and did not ask Relay, because it judged the task small. The rule in `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` and the setup guide now requires an assessment through `relay_route` with `caller` before the first task of a thread and when the kind of task changes; only small tasks are exempt. Code and policy are unchanged.
- 2026-12-17. Agents did not know their own instance and effort, so they could not fill `caller`. The rule in `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` and the setup guide now has them read both from `orchestrator_capabilities` (`inheritedProviderInstanceId`, `inheritedModel`, `inheritedOptions`) once per thread, and omit `caller` when a value is missing. The `project_not_allowed` case moved into the `manual` sentence. Code and policy are unchanged.
- 2026-12-17. The first check of the updated routing rule found that an agent in a user-started thread sent `depth: 1` and received `direct` with `depth_limit`. The MCP request schema lacked a description of `depth`. Relay 0.5.2 defaults it to `0` and describes both values in `tools/list`. The rule now tells agents to send `depth: 0` in user-started threads, retry with `0` after `depth_limit`, and list only required child tools in `needs`. It also clarifies when to look up `caller`. The two global instruction files and the setup guide have matching Relay sections.
