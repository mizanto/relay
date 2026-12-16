# T3 contract fixtures

Synthetic, minimal examples of the T3 Code orchestrator MCP contract. They contain no real threads, tasks, accounts, or model output. Strings such as `SYNTHETIC_SUMMARY_MARKER` and `SYNTHETIC_FAILURE_MESSAGE_MARKER` let tests prove that free text never reaches the database or the output.

**Source:** [pingdotgg/t3code at d935d28541c675ff3f28fe69c7f2470c747eb767](https://github.com/pingdotgg/t3code/tree/d935d28541c675ff3f28fe69c7f2470c747eb767), read only. Line numbers refer to that revision.

| Fixture | Source | Lines |
|---|---|---|
| `contract.json` `delegatedTaskStatuses` | `packages/contracts/src/orchestratorMcp.ts`, `OrchestratorMcpDelegatedTaskStatus` | 172-181 |
| `contract.json` `terminalStatuses` | same file, `OrchestratorMcpTerminalDelegatedTaskStatus` | 184-189 |
| `contract.json` `cancelStatuses` | same file, `OrchestratorMcpTaskCancelResult` | 326-331 |
| `contract.json` `failureCodes`, `failures.json` | same file, `OrchestratorMcpFailure` | 1190-1211 |
| `results.json` (delegation results) | same file, `OrchestratorMcpDelegateTaskResult`, `executedModel` | 266-312 |
| `capabilities-*.json` | same file, `OrchestratorMcpCapabilitiesResult`, `OrchestratorMcpProviderCapability`, `OrchestratorMcpModelOption`, `OrchestratorMcpCapabilitiesInput` | 723-775, 894-913 |
| Short list and `omittedModels` | `apps/server/src/mcp/OrchestratorMcpService.ts`, `listCapabilityModels`, `LISTED_MODEL_LIMIT = 8` | 363, 383-424, 3216-3240 |
| Unadvertised model and provider errors | same file, `requireAdvertisedModel` and target resolution | 530-548, 1925-2015 |

`capabilities-opencode.json` uses the OpenCode instance and variants observed on 2026-12-16. It also includes a synthetic metered model from another OpenCode provider and the similar Flash Fast ID returned by the Flash search. See [the catalog results](../../../docs/model-routing/t3-live-checks.md#opencode-go-catalog-check).

## Verification

The status and error lists in `contract.json` were compared with the pinned `orchestratorMcp.ts` on 2026-12-15. `test/adapters/t3/contract.test.ts` repeats the comparison when `T3_ORCHESTRATOR_MCP` points to that file, and always checks that each status and each failure code has exactly one fixture.

## What the contract does not report

These findings shape the adapter. Relay reads them as absent, never as defaults.

- **Tools and input formats.** A model entry has `id`, an optional `label`, `options`, and `favorite`. No field lists tools or accepted input types, so Relay leaves `tools` and `inputs` absent and routes become `unverified`.
- **Standard speed.** There is no flag. When the driver exposes a speed option, Relay checks for its standard value. OpenCode exposes no speed option.
- **Billing access.** No field reports the sign-in or billing type. Only the user's attestation in `hosts.toml` can.
- **Client versions.** `orchestrator_capabilities` returns no T3, Codex, Claude Code, or OpenCode version. `relay catalog import` detects them locally and accepts explicit overrides.
- **Effort levels.** Option values are reported per driver. Codex uses `reasoningEffort`, Claude uses `effort`, and OpenCode uses `variant`. Relay normalizes the advertised values to `low`, `medium`, and `high`.
- **Short list.** `omittedModels` counts visible models only. A model the user hid in T3 never appears, even in a search that finds nothing else. Relay therefore treats "not listed and `omittedModels` is zero after a search for its exact ID" as absent. This excludes the model, which is the safe direction.
- **Failures.** A failure carries only a `code` and a `message`. The message is free text. Relay discards it.
- **Result.** A delegation result has `status`, `executedModel` (nullable and optional), and free-text `summary` fields. Relay keeps only `status` and `executedModel`, and reads `executedModel` only to compare it with the requested model.
- **Statuses.** The design table doesn't mention `waiting`, `interrupted`, or `cancel_requested`. The adapter's mapping for them is recorded in the plan log.
