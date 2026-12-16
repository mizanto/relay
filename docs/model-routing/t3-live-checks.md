# T3 live checks

Task 3.5 of the [implementation plan](../plans/2026-12-15-t3-router.md). The checks compare Relay's recommendations with the live T3 catalog. They don't delegate anything, and they never call `delegate_task`. The only quota they use is the parent thread that reads the catalog, so ask for approval before you open it.

Run everything in a temporary state directory and with the repository's `config/policy.toml`. Nothing here touches `~/.config/model-routing` or `~/.local/state/model-routing`.

## Offline check

`relay check` verifies the policy, `hosts.toml`, the state directory, the running Relay version, Node 24, and the T3, Codex, Claude Code, and OpenCode versions. It runs only `<client> --version` and makes no model request. It exits with 1 if any check fails. Missing clients and unconfirmed billing are warnings.

```sh
node /Users/sergeybendak/Documents/projects/relay/dist/cli/main.js check \
  --policy /Users/sergeybendak/Documents/projects/relay/config/policy.toml \
  --project /Users/sergeybendak/Documents/projects/relay \
  --state-dir "$STATE"
```

## Catalog refresh skill

For a normal refresh, use the [relay-catalog-refresh skill](../../skills/relay-catalog-refresh/SKILL.md) installed into the Claude Code and Codex user skill directories by `scripts/install.sh`. It triggers when the user asks to refresh the Relay catalog, when Relay returns `refresh_catalog`, or when `relay_check` reports an expired catalog or a changed client version. It calls `relay_check`, calls `orchestrator_capabilities` once without a search, saves the unchanged JSON to a new temporary directory, imports it through `$HOME/.local/share/relay/current/dist/cli/main.js` with the user policy, the default state directory, and the checkout root, searches and imports only the IDs in the import result's `search` array, calls `relay_check` again, and deletes the temporary files it created. It never calls `delegate_task`, never edits the JSON or the database, and stops with the exact error if an import fails. If `orchestrator_capabilities` is unavailable, it says that a T3 thread is required.

## Scripted procedure

`scripts/live-check.sh` wraps the live procedure below. `prepare` builds the project, runs `relay check`, and prints the one instruction for the T3 thread. After that thread saves `capabilities.json`, `run` imports it (and any `search-<MODEL>.json` files), then prints the models with their efforts and the five recommendations. The files live in `$TMPDIR/relay-live`, or in `$RELAY_LIVE_DIR` if set.

```sh
/Users/sergeybendak/Documents/projects/relay/scripts/live-check.sh prepare
/Users/sergeybendak/Documents/projects/relay/scripts/live-check.sh run
```

## Manual procedure

The script runs these steps.

1. Build and prepare the paths in a shell that has Node 24.

   ```sh
   cd /Users/sergeybendak/Documents/projects/relay && npm ci && npm run build
   export RELAY=/Users/sergeybendak/Documents/projects/relay/dist/cli/main.js
   export POLICY=/Users/sergeybendak/Documents/projects/relay/config/policy.toml
   export PROJECT=/Users/sergeybendak/Documents/projects/relay
   export LIVE="$(mktemp -d)"; export STATE="$LIVE/state"; echo "$LIVE"
   node "$RELAY" check --policy "$POLICY" --project "$PROJECT" --state-dir "$STATE"
   ```

2. Open one T3 thread in `$PROJECT` and send this instruction, replacing `<LIVE>` with the printed directory. Don't ask the agent to delegate.

   > Call `orchestrator_capabilities` once, with no search. Write the complete JSON result to `<LIVE>/capabilities.json` without changing it. Don't call `delegate_task`.

3. Import the result. Relay detects the installed clients and uses any version flags you supply as overrides.

   ```sh
   node "$RELAY" catalog import --policy "$POLICY" --project "$PROJECT" --state-dir "$STATE" \
     < "$LIVE/capabilities.json"
   ```

   The summary lists each provider, instance, coverage, and the policy models with their efforts and speed. Diagnostics on stderr name excluded drivers and instances.

4. Ask the same thread to search for each exact ID in the import result's `search` array. Save each response to `<LIVE>/search-<MODEL>.json` and import it. An empty array means no searches remain.

   For an ID containing a slash, create the intermediate directory before saving. For example, save an Ember search to `$LIVE/search-opencode-go/muse-ember-1.1.json`.

   ```sh
   node "$RELAY" catalog import --policy "$POLICY" --project "$PROJECT" --state-dir "$STATE" \
     --search <MODEL> < "$LIVE/search-<MODEL>.json"
   ```

5. Ask for five recommendations. Each command prints one JSON decision.

   ```sh
   route() { printf '%s' "$1" | node "$RELAY" route --policy "$POLICY" --state-dir "$STATE"; echo; }
   P='"project":"/Users/sergeybendak/Documents/projects/relay","depth":0'
   route '{"category":"find_files_and_symbols","size":"normal","risk":"low","access":"read","needs":["shell"],'"$P"'}'
   route '{"category":"implement_feature","size":"normal","risk":"normal","access":"write","needs":["shell"],'"$P"'}'
   route '{"category":"routine_review","size":"normal","risk":"low","access":"read","needs":["shell"],"independentFrom":"openai",'"$P"'}'
   route '{"category":"complex_debugging","size":"large","risk":"normal","access":"read","needs":["shell"],'"$P"'}'
   route '{"category":"analyze_images","size":"normal","risk":"low","access":"read","needs":[],"inputs":["image"],'"$P"'}'
   ```

   If any command returns `refresh_catalog`, follow its `refresh.search` list with step 4, then repeat that command once. A second `refresh_catalog` or a `catalog_refresh_failed` stop is a finding.

## What to compare

| Item | Expected | Where to look |
|---|---|---|
| Availability | All seven models appear with the efforts the policy needs (`low`, `medium`, `high`), and Sol and Astra are present even though T3's bundled manifest lists neither `gpt-6.2-sol` nor `gpt-6.1-terra` | The import summary, then T3's model picker |
| Actions | Every decision is `manual` (`project_not_allowed` while the allowlist is empty) and never `delegate` | `action` and `reasons` |
| Models and efforts | Luna Low, Sol Medium, Sonnet Medium (the independent review), Astra Medium, and Terra Medium for the five requests | `route.role`, `route.model`, `route.effort`, against [policy.md](policy.md) |
| Instances | `dispatch.target.providerInstanceId` is the instance ID that T3 reports | `providerInstanceId` in `capabilities.json` |
| Options | OpenAI routes carry `reasoningEffort` and `serviceTier: "default"`, Anthropic routes carry `effort` and `fastMode: false`. A model without a speed option carries only the effort | Option IDs and values in `capabilities.json` |
| Isolation | `worktree` for readers in a clean checkout, otherwise `shared`. `shared` for the writer | `dispatch.isolation`, and `git status` of `$PROJECT` |
| Capabilities | `route.unverified` lists `tools` for requests that need `shell` and `inputs` for the image request, because T3 reports neither | `route.unverified` |
| Schema | The import accepted the real result. A rejected import prints the failing path | stderr and the exit status |
| Versions | `relay check --project "$PROJECT" --state-dir "$STATE"` shows no version change for the catalog | The `catalog` entry |

## Results

Fill this in after the live run. Don't include task text or account data.

| Item | Result |
|---|---|
| T3, Codex, and Claude Code versions | 0.1.16, 0.177.3, 2.1.332 |
| Availability of the seven models and their efforts | All seven present with `low`, `medium`, and `high`. Coverage complete for both instances. Instances `codex` and `claudeAgent` |
| Recommendations for the five requests | Luna Low, Sol Medium (shared), Sonnet Medium (independent review), Astra Medium, Terra Medium. All `manual` with `project_not_allowed`. `unverified` lists `tools` or `inputs` as expected |
| Schema differences from the pinned revision | None. Seven further drivers were excluded. Sonnet and Haiku have no speed option, so their dispatch has only the effort. The Anthropic instance ID is `claudeAgent` |
| User decision on whether the recommendations are reasonable | Approved on 2026-12-15 |

## OpenCode Go catalog check

On 2026-12-16, after OpenCode was upgraded from 1.18.29 to 2.5.1, the OpenCode model list and T3 search confirmed Ember. T3 reported instance `opencode` with `canRunChildTask: true` and listed the three planned Go models. Each exposed only `variant`. The default `t3:default` sends no variant, so Relay always supplies an explicit value.

| Model ID | Advertised variants besides `t3:default` |
|---|---|
| `opencode-go/muse-ember-1.1` | `minimal`, `low`, `medium`, `high`, `xhigh`, `max` |
| `opencode-go/deepseek-v4.1-flash` | `low`, `high`, `max` |
| `opencode-go/kimi-k3.1-pro` | `low`, `high`, `max` |

The Flash search also returned `opencode-go/deepseek-v4.1-flash-fast`. Relay imports only model IDs that match the policy exactly. The check covered catalog visibility. Live dispatch and billing results are recorded in the [task 3.1 summary](#live-go-check-task-31) and the [pilot scorecard](t3-pilot.md#iteration-3-of-the-simplification-plan). [Gate 1 record](../plans/2026-12-16-relay-simplification-and-opencode-go.md#gate-1-go-account-user)

## Live Go check (task 3.1)

Four Go child runs completed the live check. All routed to Ember High, but T3 returned `executedModel: null`, so `observedModel` stayed `unobserved`; the local OpenCode database and the Go request log were accepted as evidence. Parents were Claude Sonnet Medium once, Codex once, and DeepSeek V4.1 Flash twice, instead of two Claude parents and one Codex parent. One run used `auto` with no permission requests and read and search tools only; permission approval, terminal use, editing, and external folders remain unverified. The Go log showed 183 requests, all on the Go product, with no model substitution; Ember cost $0.0197 and Flash $0.2034. See the [scorecard](t3-pilot.md#iteration-3-of-the-simplification-plan) for the run results and the tests that closed the gap Ember found.

## Live delegation checks (iteration 4, task 4.3)

Run on 2026-12-15 with T3 0.1.16, Codex 0.177.4, and Claude Code 2.1.332, in a disposable local repository with one commit on `main`, no remote, and an allowlist of that one project. Both instances were attested as `subscription` and `included_only` by the user. The threads were opened by the user, and every child was started through T3. The runs recorded no task text and no account data. Five child tasks were used, and the limit was six. No charge outside the subscriptions was reported.

| Check | Result |
|---|---|
| OpenAI parent, Anthropic child, small read-only review, clean checkout | Sonnet Medium on `claudeAgent`. `executedModel` was a plain string equal to the requested ID, so `observedModel` was `confirmed`. The child ran in a separate T3 worktree. The decision ran `started`, then `passed`, and the slot was freed |
| Anthropic parent, OpenAI child, same task | Sol Medium on `codex`, with the same result and the same shape of `executedModel`. The parent read `executedModel` with `task_status`, because the completion message omitted it |
| Worktree base | Both worktrees were created from the parent's current commit, including a commit that exists only on a local branch and isn't on `main`: the child HEAD equaled the branch HEAD, not `main`. Uncommitted edits stay out of a worktree, as the contract says. Not covered: a parent checkout with uncommitted changes next to a worktree child |
| Repeated `delegate_task` with identical arguments | T3 returned the same task and thread IDs. The thread had one child, and Relay recorded one `started` attempt |
| Wait timeout, then cancel | `t3_thread_wait` with a 10 s timeout returned `timedOut` while the child was running, and Relay answered `wait`. The slot was `running` during the wait. `task_cancel` returned `cancel_requested`, and `task_status` then showed `interrupted` with a result available and never `cancelled`. Five minutes later the status was unchanged, with one run and no pending runs. No child process was left, the worktree was clean, and Relay offered no fallback |
| Write in a shared checkout | Terra Medium with `shared` isolation. A second write route during the run returned `stop` with `checkout_in_use` and reserved nothing. The slot was a writer in phase `running`. After completion, HEAD was unchanged, only the intended file was modified, and the diff was exactly one added line. The edit was left uncommitted. `passed` freed the slot |
| Permission modes `auto-accept-edits` and `auto`, `relay check` and `relay status` only | Node 24 was available in every run, and no run reported a permission prompt or a refused command. For the Anthropic instance (`claudeAgent`), both modes passed every check, including `state`. For Codex, both modes failed the `state` check with `state_unwritable`, and `relay status` stopped with the same reason. A repeat of Codex in `auto-accept-edits` was interrupted and wasn't rerun. In `full-access`, `route` and `report` worked for both providers in the first two checks |
| Final state | `relay status` listed no occupied slots after each run, and the test repository was clean except for the intentional edit |

### Findings

- **`task_cancel` ends as `interrupted`.** T3 never reported `cancelled` for a task stopped by the parent. The design mapped `interrupted` to `unknown`, which held the slot until `relay release`. A report with `stopped: true` now maps it to `cancelled`, as described in [the design](t3-router.md#reporting-t3-results). A plain `cancelled` report already closed the decision.
- **Child effort is requested but not confirmed.** The dispatch carries the effort option, but `task_status` returns only `executedModel`. Nothing confirms the effort the child used.
- **No isolation field.** T3 returns no isolation in its responses. The only evidence of a worktree is the child's working directory and its Git state.
- **T3 adds Git state to the parent repository.** Each worktree child created a branch under `t3/` and checkpoint refs under `refs/t3/`. The worktrees stay on disk after the task finishes. The working tree and HEAD were unaffected.
- **A hook can dirty the checkout.** A user-level code-navigation hook wrote cache files into the checkout, so the parent's clean-status check stopped the first thread, before Relay ran. Relay would also treat an untracked file as a dirty checkout and use a shared reader instead of a worktree. For the pilot, add the hook's directory to the project's local `.git/info/exclude`, or configure the hook to write outside the checkout. Don't change global Git settings for this.
- **Codex can't write the state directory in the narrow modes.** In `auto-accept-edits` and `auto`, T3 gives Codex a `workspaceWrite` sandbox with no extra writable folders (`codexRuntimeModeTurnDefaults` in T3's `CodexAdapter.ts`), and the state directory is outside the working folder. `route` and `report` can't run there, so Codex can't delegate in these modes. Claude has no such limit. Relay must not require `full-access` as the fix.
- **A narrow Codex execution rule fixed the plain commands but not the pipeline.** A rule allowing only `node` with the absolute path to Relay's `main.js` passed `codex execpolicy check` for the allowed and refused commands. In `auto-accept-edits` and `auto`, `relay check` then reported `state` as `ok`, and `relay status` worked. The real request form, `printf … | node … route`, still returned `direct` with `state_unavailable`: the route found no state, and no decision was stored. The most likely cause is that the `printf` part of the pipeline matches no rule, so the whole command stays in the sandbox. This wasn't confirmed, because the tool can't evaluate a shell pipeline. The rule was removed. Allowing `printf` as well would widen the rule beyond Relay, so it needs a separate decision. A local MCP server for Relay would avoid the shell and the sandbox rule.

### Not verified

- A parent checkout with uncommitted changes next to a worktree child.
- Whether a delegated task that is still waiting for approval can be cancelled the same way.
- Fallback and escalation with a real provider outage. They are covered only by fixtures, because a safe live reproduction would need a real quota or outage.
- The effort the child actually used.
- Permission modes other than `auto-accept-edits`, `auto`, and `full-access`, and `approval-required`.
- Codex without sandbox escalation for the Relay command in a pipeline. See the finding on the execution rule.

## Local MCP verification (iteration 5, task 5.1)

On December 15, 2026, the installed stdio server passed the same test in T3 0.1.16 with Codex 0.177.4 in `auto-accept-edits` and `auto`, and Claude Code 2.1.332 in `auto`. Each parent completed `relay_check`, received `delegate` from `relay_route`, saw its offered slot in `relay_status`, and confirmed the slot was released after `relay_report` returned `stop` with `cancelled`. Codex in `auto-accept-edits` surfaced one-time MCP tool approval prompts. The three turns used the disposable allowlisted project and launched no children.

The offline stdio test confirmed that two server processes sharing one SQLite directory cannot both reserve a writer slot for the same checkout. Reversing the approved registration edits reproduced the original Codex and Claude configuration bytes. Private backups were retained. See [installation and rollback](t3-setup.md).

## Live profile schema check (iteration 5, task 5.3)

On 2026-12-16, the uninstalled Relay 0.3.0 build from `feat/task-roles` was tested with policy version 2026-12-16.2 in a temporary empty Git project, temporary policy, hosts file, and state directory. Each client connected to that temporary server for one run instead of its installed Relay. `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` were removed from the client environment. The request used `profile: "reviewer"`, `complexity: "normal"`, `size: "normal"`, `risk: "normal"`, `access: "read"`, `needs: []`, `depth: 0`, and the temporary project.

| Client | Version | Model and effort | Result | Evidence |
|---|---|---|---|---|
| Claude Code | 2.1.332 | `claude-haiku-5-5`, low | Accepted the schema and called `relay_route`. Returned `profile: "reviewer"`, `category: "routine_review"`, and `refresh_catalog` with `catalog_missing`. | The temporary SQLite `decisions` table stored the returned `decisionId` with category `routine_review` |
| Codex | 0.177.4 | `gpt-6-luna`, low | Not checked. The model selected `relay_route`, but `codex exec` rejected the MCP tool call with `interactive approval is unavailable in exec mode`. The single retry with `approval_policy="never"` returned `MCP tool call requires approval, but approval policy is never`. No schema rejection was observed. | No Codex decision was stored in the temporary database |
| OpenCode | 2.5.1 | `opencode-go/deepseek-v4.1-flash` | Accepted the schema and called `relay_route`. Returned `profile: "reviewer"`, `category: "routine_review"`, and `refresh_catalog` with `catalog_missing`. | The temporary SQLite `decisions` table stored the returned `decisionId` with category `routine_review` |
