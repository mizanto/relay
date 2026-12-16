---
name: relay-catalog-refresh
description: Refresh the Relay catalog when the user asks, Relay returns refresh_catalog, or relay_check reports an expired catalog or changed client version.
---

# Refresh the Relay catalog

1. If `orchestrator_capabilities` is unavailable, say that a T3 thread is required and stop. Otherwise, resolve the absolute checkout root and call `relay_check` with that root as `project`.
2. Call `orchestrator_capabilities` once without `search`. Create a new temporary directory outside the checkout with `mktemp -d` and save the unchanged JSON result as `capabilities.json`. Use the client's tool-output-to-file support if available to avoid retyping it.
3. With Node 24, import the file. Omit `--state-dir` to use Relay's default state directory and set `PROJECT` and `TEMP` to the checkout root and temporary directory.

   ```sh
   node "$HOME/.local/share/relay/current/dist/cli/main.js" catalog import \
     --policy "$HOME/.config/model-routing/policy.toml" --project "$PROJECT" \
     < "$TEMP/capabilities.json"
   ```

4. Search only IDs in the import result's `search` array. For each, call `orchestrator_capabilities` with that exact ID as `search`, save the unchanged JSON to a separate file in the same directory, and import it with the same command plus `--search "$MODEL"` and the new file as stdin. Use the latest array to skip resolved IDs. Search each ID at most once and report any that remain. An empty array means the catalog is complete.
5. Call `relay_check` again for the same project and delete the temporary files and directory you created. If any import fails, clean up and stop with the exact error.

Never call `delegate_task` or edit the JSON or database.
