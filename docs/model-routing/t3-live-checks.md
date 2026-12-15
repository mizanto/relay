# T3 live checks

Task 3.5 of the [implementation plan](../plans/2026-12-15-t3-router.md). The checks compare Relay's recommendations with the live T3 catalog. They don't delegate anything, and they never call `delegate_task`. The only quota they use is the parent thread that reads the catalog, so ask for approval before you open it.

Run everything in a temporary state directory and with the repository's `config/policy.toml`. Nothing here touches `~/.config/model-routing` or `~/.local/state/model-routing`.

## Offline check

`relay check` verifies the policy, `hosts.toml`, the state directory, Node 24, and the T3, Codex, and Claude Code versions. It runs only `<client> --version` and makes no model request. It exits with 1 if any check fails. Missing clients and unconfirmed billing are warnings.

```sh
node /Users/sergeybendak/Documents/projects/relay/dist/cli/main.js check \
  --policy /Users/sergeybendak/Documents/projects/relay/config/policy.toml \
  --project /Users/sergeybendak/Documents/projects/relay \
  --state-dir "$STATE"
```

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

   > Call `orchestrator_capabilities` once, with no search. Write the complete JSON result to `<LIVE>/capabilities.json` without changing it. Don't call `delegate_task` or any other tool. Then print the output of `t3 --version`.

3. Import the result with the client versions that `relay check` printed.

   ```sh
   node "$RELAY" catalog import --policy "$POLICY" --project "$PROJECT" --state-dir "$STATE" \
     --t3-version <T3> --codex-version <CODEX> --claude-version <CLAUDE> < "$LIVE/capabilities.json"
   ```

   The summary lists each provider, instance, coverage, and the policy models with their efforts and speed. Diagnostics on stderr name excluded drivers and instances.

4. For each policy model that is missing and whose provider reports a short list, ask the same thread to search for the exact ID, save the result to `<LIVE>/search-<MODEL>.json`, and import it. The seven IDs are `gpt-6-luna`, `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.3-astra`, `claude-haiku-5-5`, `claude-sonnet-5-5`, and `claude-opus-5-5`.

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
