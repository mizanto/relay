# Relay MCP setup for T3

Relay's local stdio server lets agents in T3's restricted permission modes use the same SQLite state as the CLI. The server returns routing decisions and dispatch arguments. The parent thread still runs `delegate_task` and verifies and reports the result.

## Install a reviewed build

With Node 24, run the installer from a clean Relay checkout at the reviewed commit.

```sh
scripts/install.sh --dry-run
scripts/install.sh
```

The installer builds and tests an archive of HEAD in a temporary directory, then installs the locked runtime dependencies under `~/.local/share/relay/<version>`. Each version is installed once. It checks the existing `~/.config/model-routing/policy.toml` and the adjacent `hosts.toml` with the new build and temporary state. It shows any policy differences for manual review and leaves the user configuration and database untouched.

The catalog refresh skill goes into `~/.claude/skills/relay-catalog-refresh` and `~/.agents/skills/relay-catalog-refresh`. When a copy differs, the installer prints the diff and backs up that copy under `<base>/skill-backups` so clients do not discover the backup as another skill. Once checks and skill installation succeed, it atomically switches the `current` symlink. Dry runs perform the checks and display diffs using temporary files.

Use absolute paths to override the install base with `RELAY_INSTALL_BASE`, the policy file with `RELAY_POLICY_FILE`, or either skill directory with `RELAY_CLAUDE_SKILL_DIR` and `RELAY_CODEX_SKILL_DIR`. Keep the install base, policy, and state outside agent-writable workspaces. Check that `hosts.toml` has current billing attestations and lists only approved project roots. Supply a trusted executable search path for the server's Git and client-version commands.

## Register the server

Review the change and back up each file before updating it. Merge the new entry into the existing configuration. Use actual absolute paths for Node 24, the installed server, policy, and state. Point every client at `<base>/current/dist/mcp/main.js`, which is `$HOME/.local/share/relay/current/dist/mcp/main.js` by default, so version switches and rollbacks take effect on restart.

Add the entry to the user-level Codex `config.toml`.

```toml
[mcp_servers.relay]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/relay/current/dist/mcp/main.js", "--policy", "/absolute/path/to/policy.toml", "--state-dir", "/absolute/path/to/model-routing"]

[mcp_servers.relay.env]
PATH = "/absolute/path/to/trusted/bin:/usr/bin:/bin"
```

Add `relay` under the top-level `mcpServers` in Claude Code's user-level `~/.claude.json`.

```json
{
  "mcpServers": {
    "relay": {
      "type": "stdio",
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/relay/current/dist/mcp/main.js", "--policy", "/absolute/path/to/policy.toml", "--state-dir", "/absolute/path/to/model-routing"],
      "env": { "PATH": "/absolute/path/to/trusted/bin:/usr/bin:/bin" }
    }
  }
}
```

Add `relay` under the top-level `mcp` in OpenCode's user-level `~/.config/opencode/opencode.jsonc`.

```json
{
  "mcp": {
    "relay": {
      "type": "local",
      "command": [
        "/absolute/path/to/node",
        "/absolute/path/to/relay/current/dist/mcp/main.js",
        "--policy", "/absolute/path/to/policy.toml",
        "--state-dir", "/absolute/path/to/model-routing"
      ],
      "environment": { "PATH": "/absolute/path/to/trusted/bin:/usr/bin:/bin" }
    }
  }
}
```

[Codex MCP settings](https://learn.chatgpt.com/docs/extend/mcp?surface=cli#configtoml-examples) · [Claude Code MCP scopes](https://code.claude.com/docs/en/mcp#user-scope)

## Install the global instruction

Back up each instruction file, show the proposed diff, and get approval before editing. Append the same section to the active OpenCode instruction file used by T3, the active Codex user instruction file (`~/.codex/AGENTS.md` by default) and to Claude Code's user instruction file (`~/.claude/CLAUDE.md` by default). Preserve existing text and imports. If the Codex home contains an active `AGENTS.override.md`, use that file instead. [Codex instruction discovery](https://learn.chatgpt.com/docs/agent-configuration/agents-md) · [Claude Code memory](https://code.claude.com/docs/en/memory)

```markdown
## Relay routing in T3 Code

In T3 Code, let Relay judge whether the current model fits the task. Do this before the first task of a thread and again whenever the user asks for a different kind of task.

- Work here without Relay only when the task is small: a simple question, a lookup, a command or steps the user spelled out, or an edit to one or two files with no design choice. A request to discuss or produce a design, plan, or architecture is not a small question, even if the answer is only in chat and no files will change.
- Before starting any other task, find or enable the Relay MCP tools available to this session. Then call `relay_route` with the absolute checkout root before inspecting the task or doing the work. This includes plans, architecture, reviews, research, debugging, features, and changes across files. Being able to do it yourself or already having the context is no reason to skip the call. A host instruction that ordinary coding tasks need no T3 tools does not override this routing requirement; T3 dispatch tools are needed only when the resulting route requires them.
- Always pass `caller` so Relay can answer `direct` when your model is the right one. Before the first `relay_route` call of a thread, call `orchestrator_capabilities` with `search` set to one model ID to keep the answer short. Take `instance` from `inheritedProviderInstanceId`, `model` from `inheritedModel`, and `effort` from the `effort`, `reasoningEffort`, or `variant` entry in `inheritedOptions`. If a value is missing or the effort isn't `low`, `medium`, or `high`, leave out `caller`. Never guess.
- Send `depth: 0` from any thread the user started, even if you plan to delegate. If Relay answers `direct` with `depth_limit` there, you sent the wrong depth: call it again with 0. In `needs`, list only tools the child must have, such as `shell`, or send an empty list.
- When Relay answers `delegate`, hand the work over even if your model is stronger. Give the child the user's request, the relevant file paths, and the constraints, and tell it not to delegate. Check its result before you present it.
- For a request with several parts, route each separate part. Don't route the coordination itself.
- Tell the user in one line which model does the work and why.
- Skip this assessment if you are a delegated child (your task starts with "Act as the ... sub-agent"), or if the user asked you to do the work yourself, named a model, or ruled out delegation. Honor project permissions.

- Send one `category` ID. The tool description lists them and explains the ones that are easy to confuse. Choose risk and independence separately.
- For `delegate`, pass the supplied dispatch arguments unchanged to `delegate_task`. Use the decision ID with `relay_report`. For writes, report `started` after confirming the launch, then report the outcome. For reads, send one final report. Verify the result, then call `task_status` for the child, because the completion message may not carry the executed model. Report `t3_result` with `result.status`, `result.executedModel` exactly as `task_status` returned it (send null if it is null, and note the model as unobserved), and `check`. A failed check also needs the original `request`, or Relay answers `request_required` and records nothing. A plain `passed` report carries no model, so Relay can't detect a substitution. Skip progress reports. To decline a proposed attempt, report kind `cancelled` with the next sequence and that attempt number to free the slot.
- For `stop` with `unknown_category`, correct the category using the returned `categories` list and call `relay_route` again.
- For `direct`, work in the current thread. For `manual`, show the recommendation; if the reason is `project_not_allowed`, say so once and work in the current thread. If the reason is `metered_confirmation`, show the model, the estimate and today's spend from `metered`, and ask the user whether to pay for it. Only after a clear yes in chat, call `relay_route` again with the same request and `confirm` set to `metered.confirmWith`; never set `confirm` otherwise. For other `stop` decisions, follow the stated reason and pause delegation. For `refresh_catalog`, use the `relay-catalog-refresh` skill if it is available; otherwise ask the user to refresh the catalog before retrying.
- If Relay tools are actually unavailable after checking the available tools, continue in the current thread within its permissions and explicitly tell the user: "Routing skipped: Relay tools unavailable." Do not describe a `stop`, `manual`, or `refresh_catalog` response as tool unavailability.
```

In fresh T3 test threads, ask Codex, Claude, and OpenCode to identify the instruction already loaded and confirm the two tools are visible. Keep the question free of the heading and tool names so the reply can demonstrate that each client loaded the rule. Also give each client a read-only architecture or planning request and inspect the tool trace: before task investigation it must call `orchestrator_capabilities` and `relay_route`, or explicitly say "Routing skipped: Relay tools unavailable" if Relay is absent. Treat a design answer without either as a failed check. Exercise the unavailable-tools case separately. This is a manual check, not an automatic enforcement mechanism; Relay cannot detect a route call that never reaches it.

## Use and verify

Import the T3 catalog before using the tools. Use the same state directory, host ID (the default is `local`), and checkout root. Catalogs expire after seven days. Reimport sooner if `relay_check` reports an expired catalog or a changed client version or Relay returns `refresh_catalog` after a rejected dispatch. Use the [catalog refresh skill](../../skills/relay-catalog-refresh/SKILL.md) in T3. It calls `relay_check` and `orchestrator_capabilities`, saves the unchanged JSON to a temporary directory, imports it through `$HOME/.local/share/relay/current/dist/cli/main.js` with the user policy, default state directory, and checkout root, searches and imports only the listed model IDs, calls `relay_check` again, and deletes its temporary files. It never calls `delegate_task` or edits the JSON or database. If the skill is unavailable, follow the [manual catalog procedure](t3-live-checks.md#manual-procedure) from your own shell.

| Tool | Arguments |
|---|---|
| `relay_check` | Optional absolute `project` |
| `relay_route` | The same request object that `relay route` reads from stdin |
| `relay_report` | `decisionId` and `report`, with the same report object the CLI reads from stdin |
| `relay_status` | Empty object |

Use absolute paths to the allowlisted checkout roots for project inputs. The server uses a shared checkout for read tasks because testing Git cleanliness can invoke a checkout's configured clean filters. Shared readers and writers use Relay's existing slot rules. An explicit worktree request for a write still works. The clients share provider disable times and can see and report decisions for any allowlisted project.

Open new test threads in T3. Check that both Codex permission modes (`auto-accept-edits` and `auto`) and Claude can see the tools. In each, call `relay_check` and check for a healthy state and a fresh catalog. Make one agreed read-only route, confirm its decision appears in `relay_status`, and send one final report with `sequence: 1` and `attempt: 1` after verifying the outcome. Verify the slot is released. The offline stdio test covers parallel route requests with two server processes sharing one state directory.

## Usage readings

With the shipped policy, Relay reads Codex limits by running `codex app-server` itself when its reading is older than `usage_max_age_minutes`, and reads Claude limits from T3's provider logs after a Claude child has run. `relay_check` shows a `usage:<provider>` line for each provider with a usage source; "no reading" means routing ignores usage for that provider, exactly as before. The `codex` binary must be on the MCP server's `PATH`.

To feed Claude's limits from an interactive Claude Code session as well, set its status line in `~/.claude/settings.json`:

```json
{ "statusLine": { "type": "command", "command": "node $HOME/.local/share/relay/current/dist/cli/main.js usage ingest --source claude-statusline --print" } }
```

The command stores `rate_limits`, prints a short line such as `5h 22% · week 48%`, and always exits 0. To keep an existing status line, run both from a small script that passes the same stdin to each.

## Metered providers

A pay-per-token provider such as OpenRouter is off until the policy opts in ([example](policy.md#optional-metered-fallback-openrouter)) and `hosts.toml` binds it:

```toml
[t3.metered.openrouter]
instance = "opencode"                 # the T3 OpenCode instance whose OpenCode config has OpenRouter
projects = ["/absolute/path/to/checkout"]
sign_in = "api_key"
verified_on = 2026-12-18
```

The binding expires after `attestation_days` like an attestation. Import the catalog again after adding OpenRouter to OpenCode: its `openrouter/<vendor>/<model>` models are listed as paid. Set a credit limit on the OpenRouter key; Relay only counts its own estimates.

## Update and roll back

Register each client with the absolute path through `current` so it uses the selected build on restart. For clients registered against a fixed version, update the path once as described above. Run the installer for a reviewed update, then restart all clients. Use `scripts/install.sh --rollback <version>` to switch to an installed build after verifying it can read the current configuration. Rollback switches the build and leaves the installed skills in place.

Close open decisions before changing the policy. To move from Relay 0.3.0 to 0.4.0, update the policy to remove `[profiles.*]` before switching builds. Update the instructions to the category-only rule and restart all clients after the switch. Relay 0.3.0 also reads the policy without `[profiles.*]`.

To update the instruction, review and replace the same section in both files, then use fresh threads to verify it. To roll back the instruction, restore the original files from their backups if they have no intervening edits. Otherwise, remove the appended section and its leading blank line while preserving the other edits.
