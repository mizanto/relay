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

## Use and verify

Import the T3 catalog from your own shell with `relay catalog import` before using the tools. Use the same state directory, host ID (the default is `t3`), and checkout root. Refresh the catalog through the same command if Relay asks for it. See [the catalog procedure](t3-live-checks.md#manual-procedure).

| Tool | Arguments |
|---|---|
| `relay_check` | Optional absolute `project` |
| `relay_route` | The same request object that `relay route` reads from stdin |
| `relay_report` | `decisionId` and `report`, with the same report object the CLI reads from stdin |
| `relay_status` | Empty object |

Use absolute paths to the allowlisted checkout roots for project inputs. The server uses a shared checkout for read tasks because testing Git cleanliness can invoke a checkout's configured clean filters. Shared readers and writers use Relay's existing slot rules. An explicit worktree request for a write still works. Both clients share provider disable times and can see and report decisions for any allowlisted project.

Open new test threads in T3. Check that both Codex permission modes (`auto-accept-edits` and `auto`) and Claude can see the tools. In each, call `relay_check` and check for a healthy state and a fresh catalog. Make one agreed read-only route, confirm its decision appears in `relay_status`, and report the child outcome. Verify the slot is released. The offline stdio test covers parallel route requests with two server processes sharing one state directory.

## Update and roll back

Install updates to a separate versioned directory and point both settings entries at the new build. Restart the clients to reconnect. To roll back a test installation, restore the original settings files from their backups after stopping the clients. If other settings changed during the pilot, remove only the Relay entries or change them back to the previous install path.
