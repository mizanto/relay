# T3 Code router design

Draft for review • December 15, 2026 • [Architecture](README.md) · [Routing policy](policy.md) · [MVP plan](mvp.md) · [T3 Code research](t3.md)

**Proposal.** Build Relay as a local command, `relay`, around a pure routing function. An agent running in a T3 thread supplies the task classification and risk. Relay returns either "do it yourself" or ready-to-use arguments for T3's `delegate_task`. The agent dispatches the task, reports the outcome, and verifies the result. Relay has no background service, makes no network calls, and never sees the task text.

**What this guarantees.** The same inputs always produce the same route, and every route Relay issues respects the policy limits. Whether the agent asks Relay, and whether it uses the answer, depends on the agent following its instructions. Relay does not manage launches or enforce routing outside its own offers.

## Scope

| In the first release | Deferred |
|---|---|
| Delegation from an active T3 thread, in both provider directions | Changing the model of the parent thread |
| All 36 policy rows, one fallback and one escalation | Recovery after the parent stops |
| Billing gate, writer slots, and local decision log | Automatic quota-based redistribution |
| Manual provider disable | Linked T3 environments, T3 Workflows, and a custom frontend |
| Usage reserves and weekly pace from [provider usage readings](policy.md#provider-usage-limits) | Ranking providers by remaining quota |
| An opt-in [metered fallback](policy.md#optional-metered-fallback-openrouter) with budgets and confirmation | Automatic metered launches |

## T3 behavior that shapes the design

These findings extend [the T3 research](t3.md). They come from reading the code at the same [pinned revision](https://github.com/pingdotgg/t3code/tree/d935d28541c675ff3f28fe69c7f2470c747eb767). The catalog findings were checked against the live 0.1.16 server on December 15, 2026, as described in [Live findings](#live-findings). The delegation findings haven't been tested.

| Finding | Design consequence |
|---|---|
| The Codex catalog is loaded from the CLI's [`model/list`](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/apps/server/src/provider/CodexProvider.ts#L521-L540). The bundled manifest lists neither `gpt-6.2-sol` nor `gpt-6.1-terra` | Check these models in the live catalog. Their absence from the manifest doesn't make them unavailable |
| `orchestrator_capabilities` can return a [shortened model list](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/apps/server/src/mcp/OrchestratorMcpService.ts#L405-L424) and reports the rest as `omittedModels` | Treat a missing model as unavailable only after searching for its exact ID |
| T3 [resolves the target](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/apps/server/src/mcp/OrchestratorMcpService.ts#L1911-L2073) at dispatch and rejects unadvertised models and invalid options. If the model is omitted, T3 chooses one. An instance that lists no models [accepts any ID](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/apps/server/src/mcp/OrchestratorMcpService.ts#L530-L548) | Always send the instance and model. Exclude instances with an empty catalog, then use T3's check as the final availability test |
| The child inherits the parent's options when both use the [same instance and model](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/apps/server/src/mcp/OrchestratorMcpService.ts#L2044-L2068). This can include a fast mode | Always send effort, and send standard speed whenever the model has a speed option |
| The result includes [`executedModel`](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/contracts/src/orchestratorMcp.ts#L266-L312), which may be null. It has no equivalent for effort | Record the observed model as confirmed, mismatched, or unobserved. Record effort only as requested |
| [`clientRequestId`](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/apps/server/src/mcp/OrchestratorMcpService.ts#L3304-L3311) makes a repeated call safe within one provider session | Derive it from the decision ID. After a session restart, look up the existing task before dispatching again |
| Narrow `runtimeMode` values [pause for approval and aren't read-only](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/packages/contracts/src/orchestratorMcp.ts#L217-L223) | T3 can't enforce the read-only reviewer required by the architecture. Use a worktree or detect changes |
| A failed task returns a status and an optional summary, with no structured cause | Never infer quota exhaustion from `failed` alone |

## Components

```mermaid
flowchart LR
  A[Agent in a T3 thread] -->|category, risk, access| C[relay CLI]
  P[(policy.toml)] --> C
  S[(Local state)] <--> C
  C --> K[Pure routing core]
  K --> C
  C -->|direct, manual, stop, or delegate_task arguments| A
  A -->|delegate_task| T[T3 server]
  T --> X[Child thread on either provider]
  X -->|result| A
  A -->|outcome| C
```

| Component | Responsibility | Must not |
|---|---|---|
| Core | Choose a route from policy, request, catalog, limits, and clock | Read files, run processes, or contain T3 field names |
| T3 adapter | Normalize the T3 catalog, build `delegate_task` arguments, and interpret T3 results | Choose models |
| CLI | Load and validate files, manage state and slots, and take Git fingerprints | Call a provider or T3 |
| User-level instruction | Tell the agent when to call Relay and how to act on each answer | Duplicate the routing table |

**CLI instead of MCP.** A CLI adds no tool schemas to each conversation, works for both providers, and can be tested without T3. Its main risk is the agent's shell sandbox, which may block writes to Relay's state directory. If that happens, Relay refuses to delegate. If the pilot shows this is common, wrap the same core in a local stdio MCP server.

**TypeScript on Node 24.** The Claude Code Mod uses TypeScript, so it can import the core directly. A Go binary would remove the Node dependency but couldn't share the core with the Mod. Node is installed through nvm on this machine, so the shell that T3 starts may not find `node` or `relay`. Check this before enabling delegation, and use absolute paths if needed.

```text
src/core/          policy types, route selection, attempt rules
src/adapters/t3/   catalog, dispatch arguments, outcomes
src/cli/           commands, configuration, state, Git fingerprint
test/              policy table, contracts, recorded T3 fixtures
```

## Adding providers

The first release supports OpenAI and Anthropic. Three choices keep the core open to others:

- **Provider IDs are data.** The policy declares them, and the core only checks whether two IDs are equal. It has no provider names or provider-specific branches.
- **Fallbacks are an ordered list.** Each row has one entry today. A third provider adds an entry without changing the schema or the limit of one fallback attempt.
- **T3 differences live in one table.** For each T3 driver, the adapter maps the effort option and the standard-speed setting. Relay excludes a driver that has no entry.

```ts
const drivers = {
  codex: { provider: "openai", effort: "reasoningEffort", speed: { option: "serviceTier", standard: "default" } },
  claudeAgent: { provider: "anthropic", effort: "effort", speed: { option: "fastMode", standard: false } },
};
```

To add a provider available in T3:

1. Document its subscription access, billing risks, and effort levels.
2. Add the provider, its models, and the chosen table rows to the policy. This also approves it as a recipient of task data.
3. Add its driver entry and catalog fixtures.
4. Add its instance and billing attestation to `hosts.toml`, then run the live checks.

The core should need no changes. A test with a fictional third provider verifies this. The first release has no plugin system, automatic provider discovery, or model scoring, and supports one instance per provider. A provider that T3 doesn't support needs a separate execution adapter, which is outside this design.

## Request and decision

The agent runs `relay route --json` and passes the request on stdin. The request contains no prompt, code, or file contents.

```json
{
  "category": "routine_review",
  "size": "normal",
  "risk": "low",
  "access": "read",
  "needs": ["shell"],
  "independentFrom": "openai",
  "caller": { "instance": "codex", "model": "gpt-6.2-sol", "effort": "medium" },
  "project": "/path/to/checkout",
  "depth": 0
}
```

`size` describes the scope of the task. Assess `risk` separately from the need for independence, and use `independentFrom` to name the author's provider when an independent opinion is required. Set `access` to `read` for inspection or `write` for changes, and use the absolute path to the allowlisted checkout root as `project`. Use `needs` to list only tools the child must have, such as `shell`, or send an empty list. Use the optional `inputs` array for formats such as `image`. Pass your own instance, model, and effort from `orchestrator_capabilities` as `caller` so Relay can answer `direct` when your model fits. Set `manualSelection` to preserve an explicit user choice and suppress an automated route.

`depth` defaults to `0`. Send `0` from a thread the user started, even if you plan to delegate, and send `1` only from a delegated child. If a user-started thread gets `direct` with `depth_limit`, retry with `0`. Omitting `depth` and sending `depth: 0` produce the same request hash for reports. MCP clients can read the field descriptions in `tools/list`.

```json
{
  "decisionId": "01JF...",
  "action": "delegate",
  "route": { "role": "sonnet", "effort": "medium", "source": "fallback" },
  "reasons": ["independence_required"],
  "excluded": [{ "role": "sol", "reason": "same_provider_as_author" }],
  "policyVersion": "2026-12-27.1",
  "dispatch": {
    "target": {
      "providerInstanceId": "claudeAgent",
      "model": "claude-sonnet-5-6",
      "options": { "effort": "medium", "fastMode": false }
    },
    "role": "review",
    "isolation": "worktree",
    "mode": "async",
    "clientRequestId": "relay:01JF...:1"
  },
  "briefSections": ["goal", "constraints", "paths", "findings", "checks", "no_delegation"]
}
```

The agent adds `task` and `title` to `dispatch`, then calls `delegate_task`. Instance IDs in these examples are placeholders. The real values come from the catalog. The live server uses `codex` and `claudeAgent`.

`delegate` needs all of these at once: the project is in `allowed_projects`, the selected instance has a current billing attestation, the catalog is fresh, the slot is reserved, and the dispatch arguments exist. Relay checks the allowlist first and billing second. A refusal is `manual` with `project_not_allowed` or `billing_unconfirmed`, and it takes no slot. A `manual` decision with a route also carries `dispatch` and `dispatchPreview: true`. The preview shows what a delegation would send and doesn't authorize a launch. A `delegate` decision carries `dispatch` without a preview flag and without the `dry_run` reason. Fallback and escalation offers from `relay report` pass the same gate again, and the decision stores its lifecycle so `relay report` can follow it.

- **Allowlist.** `allowed_projects` in `hosts.toml` is empty by default and holds absolute paths. Relay resolves each entry and compares it with the real root of the request's checkout. An entry covers that checkout only, not a nested repository, another worktree, or a subfolder entry of a repository. A request from a subfolder resolves to its checkout root.
- **OpenCode Go opt-in.** Set `projects` on the exact OpenCode Go instance from the catalog. List an absolute path that resolves to each approved checkout root and also include it in `allowed_projects`. Relay filters Go out of stored and explicit catalogs whenever the instance binding, project entry, or current billing attestation is missing. This applies to first offers, follow-ups, and report replays. If a previously offered Go dispatch loses its opt-in, replay returns `manual` without dispatch arguments. The T3 adapter enforces the `opencode-go/` namespace during catalog import, routing, and dispatch.
- **Storing the decision.** The slot, decision, and lifecycle are written in one transaction before `delegate` is printed. If the state can't be written, the answer is never `delegate`.
- **Rechecking in the transaction.** Isolation and the shared reader's fingerprint are prepared outside SQLite, because they read the checkout. The transaction rereads the policy, `hosts.toml`, catalog, provider disables, clock, and checkout identity. It accepts the preparation only if no shared writer took or released the checkout since the preparation began. Otherwise Relay prepares again. After three rounds it returns `stop` with `checkout_changed`.

- **Isolation** is chosen once, and the dispatch and the slot reservation both use the result. A reader gets `worktree` in a clean Git checkout (nothing modified, staged, or untracked) and `shared` otherwise. A writer gets `shared` unless the request sets `"isolation": "worktree"`. A worktree outside Git isn't possible, so that request stops with `worktree_unavailable`.
- **Options** always include the effort and, when the model may expose a speed option, its standard value. The option IDs come from the driver table. A model that the catalog marks without a speed option gets no speed value.
- **`clientRequestId`** is `relay:<decisionId>:<attempt>`. Repeating the same attempt repeats the ID, and a new attempt gets a new one.
- **Instance IDs** come from the catalog. A provider without a driver entry is excluded from the catalog and never dispatched.

| Action | Meaning for the agent |
|---|---|
| `direct` | Do the work in the current thread |
| `delegate` | Call `delegate_task` with the supplied arguments unchanged |
| `refresh_catalog` | Read the live T3 catalog, import it, and repeat the request |
| `manual` | Show the recommendation to the user. Relay can't confirm that automatic execution is allowed |
| `stop` | Explain the block, or hand off manually with a short summary of the task state, or request human review |

### Running the local router

Use Node 24 and run `npm ci` and `npm run build` from the repository. The built command takes the request above on stdin. Pass the policy path, and pass a normalized catalog explicitly with `--catalog` or let the command use the catalog stored by `relay catalog import`.

```sh
./dist/cli/main.js route --policy config/policy.toml --catalog /path/to/catalog.json < request.json
```

The catalog lists each provider's instance and models, including available efforts, standard-speed support, and access type. The tool and input arrays may be omitted when the source provides no information. Empty arrays confirm that none are available. The `observedAt` field uses Unix milliseconds. Catalog timestamps expire after seven days. [Synthetic catalog example](../../test/fixtures/catalog.json)

The command writes JSON decisions to stdout and errors to stderr. A proposed delegation becomes `delegate` only when the gate above passes. Otherwise it is `manual` with its reason, a resolved model, instance, and effort. A missing catalog file returns `refresh_catalog` when the request needs catalog data. Invalid policy data produces a `stop` decision and a failing exit status. Invalid request or catalog data produce diagnostics with a failing exit status.

Agents in T3's restricted permission modes can use the [local stdio MCP server](t3-setup.md). The server uses the same policy, state, and routing logic as the CLI and accepts project inputs only for allowlisted checkout roots.

## Route selection

The core applies these steps in order and records a reason for every exclusion.

1. Validate the policy and request. The request requires a `category`. The MCP `relay_route` description lists category IDs from the policy at startup.
2. Return `direct` when `depth` is greater than zero. Then return `manual` for an explicit user selection. For an unknown category, return `stop` with `unknown_category` and the valid policy IDs in `categories`. Correct the category and call Relay again. For a valid category, return `direct` for a small, low-risk task that requires no independence.
3. Load the category row. Change a high-risk routine review (No. 22) to an in-depth review (No. 23).
4. Build the candidate list from the primary route and the ordered fallbacks. If the task sets `primary_requires_provider` and the primary's provider is absent from the routing catalog or disabled, use the first fallback as the primary. When independence is required, exclude the author's provider.
5. Return `refresh_catalog` if the catalog is missing or stale. For a current catalog, apply policy limits and provider disables before checking each candidate in order. A candidate hidden by a shortened list triggers a refresh if no earlier candidate is eligible. Exclude candidates that are absent from the catalog or confirmed to lack a required effort, tool, or input type. For a required tool or input type whose catalog field is absent, keep the candidate and mark the resolved route with `unverified` containing `tools`, `inputs`, or both. This also applies to fallback and escalation routes.
6. Exclude providers disabled until a future reset, including those disabled by a confirmed quota exhaustion report, and providers held back by a usage reading below a reserve (`provider_quota_low`). Move routes of a provider whose weekly use runs ahead of pace behind the others (`usage_pace:<provider>`). Offer a metered route only as the policy allows, within its budgets.
7. If the caller already matches the selected route and independence isn't required, return `direct`.
8. Check the project allowlist and billing. Return `manual` if the project is outside the allowlist or billing is unverified. A metered route needs its own binding in `hosts.toml` and returns `manual` with `metered_confirmation` until the request carries `confirm` with the ID of that offer. For a shared writer, return `stop` if another writer holds its checkout slot.
9. Return `delegate`.

If no candidate remains, return `stop`. When an independent opinion was requested, report that an independent route is unavailable so the parent can offer a local check.

Hard limits are validated when the policy loads and again for the final route. Fable, Astra above Medium, paid APIs, and nonstandard speed can't be enabled by a table row; a paid model runs only through a provider the policy marks `billing = "metered"`. Quota-headroom scoring is out of scope: usage readings only apply fixed reserves and a pace margin, and never rank providers by what is left.

For a follow-up attempt, the core consumes normalized outcomes. A passing check closes the decision. An active task, approval request, or wait timeout leaves it pending. Confirmed unavailability permits the ordered fallback after the primary. A failed quality check permits the first eligible escalation. Cancellation, permission denial, and an unknown outcome stop the chain. Relay allows one fallback and one escalation within the three-attempt cap, and skips models already tried at the same or higher effort. A row marked for human review stops there once its escalation is used or no eligible escalation remains. When the next candidate needs a missing, stale, or fuller catalog, Relay returns `refresh_catalog` with `catalog_missing`, `catalog_stale`, or `catalog_short_list`. Refresh the catalog and report the same outcome with the same started and rejected routes. A refresh consumes no attempt.

## Catalog

The T3 adapter stores a catalog per host and project for seven days, together with the T3, Codex, Claude Code, and OpenCode versions. The agent obtains it through `orchestrator_capabilities` and imports it with `relay catalog import`. Relay keeps only the instances and models named in the policy and drops every other field.

```sh
relay catalog import --policy PATH --project PATH [--host ID] [--search MODEL] \
  [--t3-version V] [--codex-version V] [--claude-version V] [--opencode-version V] [--state-dir PATH] < capabilities.json
```

The command reads the raw `orchestrator_capabilities` result from stdin and prints a short summary. `--host` defaults to `local`, and the stored catalog is keyed by host and by the project's checkout. Relay detects client versions by running each client with `--version` and uses explicit version flags as overrides. Missing clients have unknown versions. The import summary's `search` array gives the exact policy model IDs still hidden by short lists. An empty array means no searches remain. Missing policy models in complete lists appear under the provider's `absent` field. Relay relies on `hosts.toml` for billing and omits unreported `tools` and `inputs`. `route` and `report` use the stored catalog for the request's project. `--catalog PATH` replaces it explicitly.

- **Reduction.** A T3 driver without an entry in the adapter's table is excluded, and so is an instance that can't run child tasks or lists no models. If one provider has several instances, `hosts.toml` picks one. Otherwise Relay drops the provider and reports `ambiguous_instances`. The effort and speed options come from the driver table. A model without the effort option has no efforts. A model with a speed option qualifies only if the option offers its standard value.
- **Short list.** A result with `omittedModels` marks the provider's coverage as short. A policy model omitted from a short list may still be available. If a hidden candidate precedes all eligible candidates, Relay returns `refresh_catalog` with `catalog_short_list` and `refresh.search` listing all hidden candidate models that pass the policy, independence, and provider availability checks. Import each search result with `--search MODEL`. The result merges into the stored catalog, and only a search that finds nothing and has no omitted matches confirms absence. A search needs a current stored catalog and changes only the searched model. It never moves the catalog's `observedAt` or the stored import time, so it doesn't extend the life of other data. It records the search time per model in `searched`. Providers missing from the search result keep their stored data. A search counts as a refresh only for the model it searched for, whether that is a hidden model in a short list or the route of an options rejection.
- **Bounded refresh.** Each distinct problem allows one refresh. If a catalog was imported after the request and the same problem remains, `route` returns `stop` with `catalog_refresh_failed`. In `report`, each transition of each attempt allows one refresh, and a second need closes the decision with `catalog_refresh_failed`. A catalog that predates an options rejection closes it with `catalog_predates_rejection`.

A stored catalog avoids repeating this output for every task. Since the agent copies the data, Relay treats it as a hint and relies on T3's validation at dispatch. If one refresh doesn't resolve the problem, Relay returns `stop`. Refresh it after a version change, expiry, or a `model_unavailable` response. A Relay-owned MCP client with read-only access could later remove the copying step, but it would need separate user authorization.

### Checking the setup

`relay check --policy PATH [--project PATH] [--host ID] [--state-dir PATH]` verifies the policy, `hosts.toml`, state access, the running Relay version in the `relay` check, Node 24, and the T3, Codex, Claude Code, and OpenCode versions. With `--project`, it also reports the stored catalog's age and any version change since the import. It also lists each `hosts.toml` instance as `billing:<instance>` with `current` or the reason its attestation isn't current, using the same rule as the billing gate. It prints one JSON document, runs only `<client> --version`, and makes no model request. A failure exits with 1, and missing clients, missing `hosts.toml`, and an expired catalog are warnings. The [live checks](t3-live-checks.md) describe the manual comparison with a real T3 server.

## Dispatch and outcomes

For writes, send `kind: "started"` after confirming the launch, then report the outcome. For reads, send one final report after verifying the outcome. Skip progress reports. Relay still accepts them for running tasks. After the child finishes, call `task_status` (the `delegate_task` response has `executedModel: null` while the child is `starting`, and the completion message may omit the model), then report `t3_result` with `result.status`, `result.executedModel` as returned, and `check`. If the model is still null, send the null and record it as unobserved. A plain `passed` report carries no model, so a substituted model goes undetected. Use `relay report <decisionId>` with a JSON object on stdin, or use `relay_report` over MCP.

Each active decision starts with attempt number 1. Submit `sequence: 1` for the first report and increment the sequence by one per accepted report. Include the current `attempt` on every report. A newly offered route advances the attempt number. To decline a proposed attempt and free its slot, report kind `cancelled` with the next sequence and the proposed attempt number. When an offer or a launch held as `unknown` from an offer receives `passed`, `quality_failure`, `unavailable`, or `model_mismatch`, Relay records the start and applies the outcome in one transaction. The usual checkout fingerprint check still applies.

A repeated report returns its recorded response with `duplicate: true` and changes nothing. A recorded `delegate` is repeated only while the same attempt is still offered with its slot, and only after the allowlist, billing, catalog, and provider disables pass again. Then the arguments and `clientRequestId` are the same. If the attempt started, or the decision closed, was released, or moved on, the repeat is a `stop` with `attempt_already_started` or `decision_not_active` and no `dispatch`. If the decision is still offered but a condition fails, the repeat is `manual` with its reason and no `dispatch`, and the slot stays, because the launch may have happened and the response been lost. Relay rejects reports for an earlier attempt or out-of-order sequence.

Retry and catalog refresh reports carry the original routing `request` and take `--policy PATH --catalog PATH`. Use `dispatch_rejected` with `cause: "model_unavailable"` or `cause: "provider_unavailable"`. Confirmed provider unavailability needs an expiry in `until` as Unix milliseconds. For a started run with quota exhaustion or provider unavailability, report `unavailable` with `cause`, `stopped: true`, and `until`. Report expiries must be in the future and at most 35 days ahead. Relay returns `invalid_disable_expiry` for an expiry outside that range. The provider disable state, slot, and sequence stay as they were, so the parent can retry with a corrected expiry and the same sequence.

While a decision awaits a refresh, Relay accepts `catalog_refreshed` or `cancelled` and rejects other outcomes as `report_out_of_order`. Cancellation closes the decision and frees its slot even if the policy version changed. A refresh consumes no attempt. A fallback or escalation checks the allowlist, billing, catalog, and provider disables again and returns `delegate` with the dispatch of the new attempt. If the launch is no longer allowed, it returns `manual` with the reason and a dispatch preview, closes the decision, and frees the slot, because the earlier task has already stopped. An expired attestation never interrupts a task that is running.

### Reporting T3 results

Instead of translating T3 output itself, the agent can pass the relevant fields of a T3 status or failure. The adapter normalizes them and drops everything else, including summaries and error messages.

```json
{ "sequence": 1, "attempt": 1, "kind": "t3_result", "result": { "status": "completed", "executedModel": "gpt-6.2-sol" }, "check": "passed" }
{ "sequence": 1, "attempt": 1, "kind": "t3_failure", "failure": { "code": "model_unavailable" }, "request": { } }
```

| T3 input | Outcome |
|---|---|
| `queued`, `starting`, `running`, `cancel_requested` | `in_progress` |
| `waiting` | `approval_required` |
| `completed` with no `check` | `check_required`. The decision stays open, because completion isn't a pass |
| `completed` with `check: "passed"` or `"failed"` | `passed` or `quality_failure` (the latter needs `request`) |
| `failed` with `cause`, `stopped: true`, `until`, and `request` | `unavailable`. The parent confirmed the cause and stopped the task |
| `failed` without a confirmed cause | `unknown`. The slot stays held |
| `interrupted` without `stopped: true` | `unknown`. The slot stays held. A later report for the same attempt can refine it |
| `interrupted` with `stopped: true` and no `cause` | `cancelled`. The decision closes, the slot is freed, and there is no fallback |
| `interrupted` with `cause`, `stopped: true`, `until`, and `request` | `unavailable`, handled like `failed`: the provider is disabled and the fallback applies |
| `interrupted` with a `cause` but no `until` or no `request` | `unknown`. The slot stays held |
| `cancelled` | `cancelled` |
| An unknown status or failure code | `unknown` with `unknown_status` or `unknown_failure` |
| `model_unavailable`, `provider_unavailable` | `dispatch_rejected`. A model rejection excludes the model at every effort, and a provider rejection excludes the provider, for the rest of the decision. A provider rejection needs `until` |
| `invalid_request` | `invalid_request` |
| `capability_denied`, `runtime_mode_escalation_denied`, `interaction_mode_escalation_denied`, `thread_credential_required` | `permission_denied` |
| `parent_not_active`, `task_not_found`, `task_not_cancellable`, `thread_not_found`, `run_not_found`, `thread_not_sendable`, `thread_not_interruptible`, `orchestration_error`, `target_required` | `unknown` |

After `task_cancel`, T3 reports the task as `interrupted`, not `cancelled`, and a plain `cancelled` status doesn't occur in that case. The agent sends `stopped: true` only after `task_cancel`, once `task_status` shows a terminal status and no active runs. An `interrupted` task without that confirmation stays `unknown`, because T3 also uses the status when something other than the parent stopped it. A T3 result that maps to `cancelled` closes the decision and frees the slot, including during a pending catalog refresh.

A `t3_result` response includes `observedModel`: `confirmed` when `executedModel` equals the requested model, `mismatched` when it differs, and `unobserved` when it is null, absent, or blank. A mismatch on a completed task keeps the result, closes the decision, and stops further automation. Missing `request` or `until` returns `stop` with `request_required` or `expiry_required` and changes nothing. T3 types and statuses stay in `src/adapters/t3`, and `src/core` never sees them.

| Event | Response |
|---|---|
| T3 returns `model_unavailable` or `provider_unavailable` | Record a rejected dispatch. Continue through fallback after a rejected primary or fallback, or through escalation after a rejected escalation |
| T3 rejects an option as `invalid_request` | Allow one catalog refresh per decision. Its observation time must be later than the rejection. Re-offer only the original route and options. A second rejection closes the decision with `options_rejected` |
| The response to `delegate_task` is lost | Repeat the identical call with the same `clientRequestId` in the same session. If the attempt was reported `unknown` while still offered and the child is found later, report its verified final outcome if available. If it is still running, report `started` for the same attempt to record the start and keep the slot. Report a confirmed `dispatch_rejected` or `invalid_request` if T3 declined the launch. A rejection or an options error consumes no attempt and keeps the slot for the follow-up route |
| A wait times out | The child is still running. Keep the task open |
| Task is `waiting` | Surface the question or approval. Don't reroute |
| `completed`, and `executedModel` differs from the request | Keep the result, mark the route mismatched, and stop further automation for this task |
| `completed`, and checks pass | Close the decision and release the slot |
| `completed`, and a specific check fails | Escalate once with the original task, diff, evidence, and open question |
| `failed` with confirmed quota exhaustion or outage | Cancel the task, confirm it stopped, then record a temporary provider disable and use the fallback once |
| `failed` with an unclear cause | Stop. The agent may inspect the child thread and report a confirmed cause |
| Cancelled by the user, or blocked by authentication or policy | Stop. Never route around the decision |

Cancellation matters before fallback because T3 or Claude may resume the original run after a quota reset. [`task_cancel`](https://github.com/pingdotgg/t3code/blob/d935d28541c675ff3f28fe69c7f2470c747eb767/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L123-L136) is documented to stop later runs in the child thread. Verify this for a failed run that is waiting to resume.

A task gets at most three started attempts, including one fallback and one escalation. Relay never repeats a model at the same or lower effort. The `escalation` list is ordered, and Relay uses the first eligible entry. If the list is empty or has no eligible entry, or if the escalation also fails its check, Relay returns `stop` with human review. [policy.md](policy.md) is the source for every row. For example, complex debugging (No. 27) allows Opus High once, while in-depth review and architecture go directly to a person. Track rejected dispatches separately from started attempts, in the order they were rejected. A rejection consumes no attempt or fallback or escalation allowance. Skip each rejected provider, model, and effort combination for the rest of the decision. If the remaining escalation candidates are exhausted on a row marked for human review, return `stop` with `human_review`.

## Checkout safety

- **Slots.** Relay allows two concurrent children per user. In a Git checkout, two shared readers can coexist. A shared writer requires exclusive shared access. Conflicts return `checkout_in_use`. Worktree tasks count only against the user limit. Slots are reserved atomically when Relay returns `delegate`. Relay uses the real Git worktree root as the checkout identity. Nested directories and symlinks resolve to the same checkout, while linked worktrees have separate identities. Dry-run decisions are recorded without reserving a slot. If SQLite is unavailable, direct work can proceed with `state_unavailable` added to its reasons. Other decisions stop.
- **Stale slots.** A writer slot never expires automatically. `relay status` lists the decision ID, canonical checkout path and hash, reservation time, and phase for occupied slots. The decision log stores only the checkout hash. Use `relay release <decisionId>` to clear the slot after confirming that the task stopped.
- **Writers.** Use `shared` isolation unless the request asks for `worktree`. A shared writer holds its checkout slot, and the parent waits until the child finishes before editing. A worktree writer counts only toward the two-child limit.
- **Reviewers.** Use `worktree` in a clean Git checkout. Otherwise use `shared`, and compare Git fingerprints before and after. The fingerprint covers HEAD, index entries, and the paths and contents of tracked and non-ignored untracked files. It records symlink targets without opening them. A changed fingerprint invalidates the read-only claim and is shown to the user. Relay reads the checkout outside SQLite transactions. Before applying a report, it verifies that the phase, attempt, sequence, and slot still match. Relay never reverts the changes.
- **Outside Git.** Allow one child across a directory and its ancestors or descendants. Compare components of canonical paths, including the filesystem’s casing, so adjacent directory names can use separate slots. A shared task outside Git also conflicts with a shared task in a Git checkout that overlaps its path, in either acquisition order, and returns `checkout_in_use`. Worktree tasks never conflict. Relay can't verify read-only behavior there and says so in the decision.
- **Depth.** Every brief forbids further delegation. No depth limit was found in T3's `delegate_task` handler, so this remains an instruction.

## Billing gate

T3 doesn't expose enough information to prove that a run will stay within a subscription. Each provider instance therefore needs a user attestation in the local configuration. It records the sign-in type, confirmation that paid overages are disabled, and the verification date. It is valid for 30 days by default. Set `attestation_days` in `hosts.toml` to change this. Relay reads this file beside the selected policy and matches the provider and instance to the selected catalog route. Dates start at midnight UTC. An attestation expires at the start of the UTC day reached by adding the configured duration.

Without a current attestation, Relay returns `manual` for new tasks routed to Codex or Claude. OpenCode Go must pass the attestation check before it can enter route selection. Expiry doesn't interrupt tasks that are already running. An account change, API-key sign-in, or reported paid usage invalidates it immediately. Set `invalidated = true` or remove the verification date when any of these occur. The attestation is the user's statement and can't detect a later account change on its own. See the [Codex](codex.md) and [Claude](claude.md) billing findings for what to check.

## Policy and state

The policy stays at `~/.config/model-routing/policy.toml`. Machine-specific instances and attestations go in `hosts.toml` beside it, so the policy remains portable and independent of clients.

```toml
version = "2026-12-27.1"

[limits]
max_children = 2
max_depth = 1
max_attempts = 3
forbidden_models = ["fable", "claude-fable-5-2"]

[providers.openai]
[providers.anthropic]

[roles.sol]
provider = "openai"
model = "gpt-6.2-sol"
max_effort = "high"

[roles.astra]
provider = "openai"
model = "gpt-6.3-astra"
max_effort = "medium"

[roles.sonnet]
provider = "anthropic"
model = "claude-sonnet-5-6"
max_effort = "high"

[roles.opus]
provider = "anthropic"
model = "claude-opus-5-6"
max_effort = "high"

[tasks.implement_feature]
row = 20
label = "Implement a feature"
primary = { role = "sol", effort = "medium" }
fallback = [{ role = "sonnet", effort = "medium" }]
escalation = [{ role = "opus", effort = "medium" }, { role = "sol", effort = "high" }]
human_review = false
```

```toml
# hosts.toml
attestation_days = 30
allowed_projects = []

[t3.instances.codex]
provider = "openai"
sign_in = "subscription"
billing = "included_only"
verified_on = 2026-12-15
```

State lives in `relay.sqlite` under `~/.local/state/model-routing/`, accessed through the built-in Node SQLite module. Use `--state-dir PATH` to select an isolated directory. If state is unwritable, corrupt, or locked beyond the SQLite busy timeout, Relay adds `state_unavailable` to a direct decision and returns `stop` for other decisions. Transactions handle concurrent commands and crash recovery. The database contains catalogs, slots, provider disables and a decision log. The log stores IDs, category, versions, route, reasons, timing, and check results. It excludes prompts, code, summaries, and credentials. A project path is stored as a hash in the log. Slot records keep the real path so the user can resolve conflicts.

Relay reads usage itself where a provider's tool exposes it, as described in [provider usage limits](policy.md#provider-usage-limits). `relay status --policy PATH` and `relay_status` add each reading with its state and today's estimated metered spend. Use `relay provider disable <provider> --until <time>` when a limit is reached and no reading covers it. The command accepts any future ISO 8601 timestamp with a time zone, including dates more than 35 days ahead. An explicit disable replaces the expiry, while a disable from a report can only extend it. `relay provider enable <provider>` clears the disable early. Both commands accept `--policy PATH` and return `unknown_provider` if the provider is absent from the selected policy.

## User-level instruction

Install the same [T3 routing instruction](t3-setup.md#install-the-global-instruction) in both providers' user-level files. It tells agents to call `relay_route` before delegation and use `relay_report` for the outcome.

User model choices, including an `@model` mention, take precedence. Relay records them as manual selections and doesn't replace them. Project and organization restrictions still apply.

## Verification

Automated tests use a fixed clock and make no model requests.

- All 36 rows cover the primary route, unavailability, and quality failure.
- A fictional third provider works as a fallback and as an independent reviewer without core changes.
- Property tests confirm that no input can produce a forbidden model, effort, speed, or fourth attempt.
- Catalog tests cover shortened lists, unknown IDs, missing effort, and stale versions.
- Fixture tests cover every T3 error and task status in the pinned contract.
- Concurrency tests confirm that two simultaneous requests can't reserve the same writer slot.
- Failure tests cover an unwritable state directory, invalid policy, and a missing or expired attestation.

Live checks use a test project after the user confirms billing for both instances:

1. Confirm that all seven policy models and their effort levels appear in the live catalog.
2. Run one read-only task in each provider direction. Compare the requested and executed models.
3. Confirm that the child receives only the brief, and that repeating a request creates no second child.
4. Run the CLI from both providers in each permission mode used in practice. Confirm that the T3 shell finds `relay` and Node 24.
5. Let a wait time out, then cancel the child and confirm that it stays stopped.

## Delivery order

The [implementation plan](../plans/2026-12-15-t3-router.md) breaks these steps into tasks for a coding agent.

| Step | Result | Exit condition |
|---|---|---|
| 1 | Policy schema, 36 rows, and core | Table and property tests pass |
| 2 | CLI, state, slots, and billing gate | Concurrency and failure tests pass |
| 3 | T3 adapter in recommendation-only mode | Live catalog check passes and routes match manual review |
| 4 | Delegation enabled in a test project | All live checks pass |
| 5 | User-level instruction and pilot | The 12-task evaluation in [the MVP plan](mvp.md#measuring-impact) is complete |

## Live findings

The recommendation-only adapter was checked on December 15, 2026 against T3 0.1.16, Codex 0.177.3, and Claude Code 2.1.332. The check made no delegation and no model request beyond the parent thread that read the catalog.

- All seven policy models appear with `low`, `medium`, and `high`, and both instances report a complete list. Sol and Terra are present although the bundled manifest lists neither, which confirms that availability must come from the live catalog.
- The server reports seven other drivers (`cursor`, `opencode`, `antigravity`, `fx`, `kiro`, `muse`, and `pi`). They have no entry in the driver table, so Relay excludes them.
- The Anthropic instance is `claudeAgent`, not `claude`. Name it that way in `hosts.toml`.
- Sonnet and Haiku expose no speed option, so their dispatch carries only the effort. The other models expose one, and their dispatch carries the standard value.
- The real result matched the adapter's schema. No tool or input-format fields appear, so every route that needs them is `unverified`, as designed.
- The recommendations for five varied tasks matched the policy table, and the user confirmed them.

Delegation checks on the same versions (Codex 0.177.4) added these findings:

- `executedModel` is a plain string equal to the model ID in both directions, so it gave no false mismatch. It appears in `task_status`, not always in the completion message.
- A worktree child starts from the parent's current commit, including a local commit that is not on the default branch.
- A repeated `delegate_task` with the same `clientRequestId` returns the same task.
- `task_cancel` ends as `interrupted`, never `cancelled`, and the status stays stable afterwards.
- T3 returns no isolation field and no effort confirmation, and it leaves `t3/` branches, checkpoint refs, and worktrees in the parent repository.

The details and the comparison are in [T3 live checks](t3-live-checks.md).

Managed launches, a supervisor and checkpoint storage are out of scope. If the parent stops, use a manual handoff after confirming any writer has stopped.

## Alternatives

| Alternative | Why it isn't first |
|---|---|
| Instructions with the policy table only | No deterministic limits, slots, or record of decisions |
| Local MCP server | Adds schemas to conversations. Keep it as the solution for sandbox problems |
| T3 Workflows | Experimental, and intended for repeatable processes instead of ordinary chat delegation |
| Custom frontend or T3 fork | Excluded from the MVP and expensive to maintain |
