# Relay MCP setup for T3

Relay's local stdio server lets agents in T3's restricted permission modes use the same SQLite state as the CLI. The server returns routing decisions and dispatch arguments. The parent thread still runs `delegate_task` and verifies and reports the result.

## Install a reviewed build

Use Node 24. Build and test Relay in its development checkout, then copy the build and lockfile into a versioned directory outside every agent-writable workspace. Install the locked runtime dependencies there. Run these commands from the Relay checkout in your own shell.

```sh
npm ci
npm run check
install_dir="$HOME/.local/share/relay/0.1.0"
mkdir -p "$install_dir"
cp -R dist "$install_dir/"
cp package.json package-lock.json "$install_dir/"
npm --prefix "$install_dir" ci --omit=dev --ignore-scripts
```

Keep the install directory, policy, and state outside the projects. The examples use the existing user policy and state locations. Check that `hosts.toml`, next to `policy.toml`, has current billing attestations and lists only approved project roots. Supply a trusted executable search path for the server's Git and client-version commands.

## Register the server

Review the change and back up each file before updating it. Merge the new entry into the existing configuration. Use actual absolute paths for Node 24, the installed server, policy, and state.

Add the entry to the user-level Codex `config.toml`.

```toml
[mcp_servers.relay]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/relay/dist/mcp/main.js", "--policy", "/absolute/path/to/policy.toml", "--state-dir", "/absolute/path/to/model-routing"]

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
      "args": ["/absolute/path/to/relay/dist/mcp/main.js", "--policy", "/absolute/path/to/policy.toml", "--state-dir", "/absolute/path/to/model-routing"],
      "env": { "PATH": "/absolute/path/to/trusted/bin:/usr/bin:/bin" }
    }
  }
}
```

[Codex MCP settings](https://learn.chatgpt.com/docs/extend/mcp?surface=cli#configtoml-examples) · [Claude Code MCP scopes](https://code.claude.com/docs/en/mcp#user-scope)

## Install the global instruction

Back up each instruction file, show the proposed diff, and get approval before editing. Append the same section to the active Codex user instruction file (`~/.codex/AGENTS.md` by default) and to Claude Code's user instruction file (`~/.claude/CLAUDE.md` by default). Preserve existing text and imports. If the Codex home contains an active `AGENTS.override.md`, use that file instead. [Codex instruction discovery](https://learn.chatgpt.com/docs/agent-configuration/agents-md) · [Claude Code memory](https://code.claude.com/docs/en/memory)

```markdown
## Relay routing in T3 Code

In T3 Code, handle small tasks in the current thread. Before delegating a separate task, call the Relay MCP tool `relay_route` with the absolute checkout root. Honor explicit user model choices and project permissions.

- Send one `category` ID or try an experimental `profile` with `complexity` set to `simple`, `normal`, or `complex`. Use the tool description for available profiles and choose risk and independence separately. The profiles await the task 5.2 classification comparison.
- For `delegate`, pass the supplied dispatch arguments unchanged to `delegate_task`. Use the decision ID with `relay_report`. For writes, report `started` after confirming the launch, then report the outcome. For reads, send one final report. Verify the result, then call `task_status` for the child, because the completion message may not carry the executed model. Report `t3_result` with `result.status`, `result.executedModel` exactly as `task_status` returned it (send null if it is null, and note the model as unobserved), and `check`. A failed check also needs the original `request`, or Relay answers `request_required` and records nothing. A plain `passed` report carries no model, so Relay can't detect a substitution. Skip progress reports. To decline a proposed attempt, report kind `cancelled` with the next sequence and that attempt number to free the slot.
- For `stop` with `unknown_category`, correct the category using the returned `categories` list and call `relay_route` again.
- For `direct`, work in the current thread. For `manual`, show the recommendation. For other `stop` decisions, follow the stated reason and pause delegation. For `refresh_catalog`, ask for a catalog refresh before retrying.
- If the Relay tools are unavailable, continue in the current thread within its permissions and say routing was skipped.
```

The bullet about `profile` requires Relay 0.3.0 and policy version 2026-12-16.2. For earlier Relay versions, skip that bullet when installing the instruction.

In fresh T3 test threads, ask Codex and Claude to identify the instruction already loaded and confirm the two tools are visible. Keep the question free of the heading and tool names so the reply can demonstrate that each client loaded the rule.

## Use and verify

Import the T3 catalog from your own shell with `relay catalog import` before using the tools. Use the same state directory, host ID (the default is `local`), and checkout root. Catalogs expire after seven days. Reimport sooner if `relay check` reports a client version change or Relay asks for a refresh after a rejected dispatch. See [the catalog procedure](t3-live-checks.md#manual-procedure).

| Tool | Arguments |
|---|---|
| `relay_check` | Optional absolute `project` |
| `relay_route` | The same request object that `relay route` reads from stdin, with `category` or `profile` and `complexity` |
| `relay_report` | `decisionId` and `report`, with the same report object the CLI reads from stdin |
| `relay_status` | Empty object |

Use absolute paths to the allowlisted checkout roots for project inputs. The server uses a shared checkout for read tasks because testing Git cleanliness can invoke a checkout's configured clean filters. Shared readers and writers use Relay's existing slot rules. An explicit worktree request for a write still works. Both clients share provider disable times and can see and report decisions for any allowlisted project.

Open new test threads in T3. Check that both Codex permission modes (`auto-accept-edits` and `auto`) and Claude can see the tools. In each, call `relay_check` and check for a healthy state and a fresh catalog. Make one agreed read-only route, confirm its decision appears in `relay_status`, and send one final report with `sequence: 1` and `attempt: 1` after verifying the outcome. Verify the slot is released. The offline stdio test covers parallel route requests with two server processes sharing one state directory.

## Update and roll back

Install updates to a separate versioned directory and point both settings entries at the new build. Restart the clients to reconnect. To roll back a test installation, restore the original settings files from their backups after stopping the clients. If other settings changed during the pilot, remove only the Relay entries or change them back to the previous install path.

For the profile policy update, close open decisions, point both clients at Relay 0.3.0 or later, and restart them before installing a policy with `[profiles.*]`. Earlier builds reject that section. See the [installation order in the migration plan](../plans/2026-12-16-relay-simplification-and-opencode-go.md#delivery-order).

To update the instruction, review and replace the same section in both files, then use fresh threads to verify it. To roll back the instruction, restore the original files from their backups if they have no intervening edits. Otherwise, remove the appended section and its leading blank line while preserving the other edits.
