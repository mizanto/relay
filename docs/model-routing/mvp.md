# MVP plan and impact evaluation

[Architecture](README.md) · [Routing table](policy.md)

Proposed sequence after approval. Global settings and skills have yet to be changed.

## First release

**1. Record the baseline.** Check the local engine versions, model catalogs, authentication sources and billing modes for each instance. Confirm the permitted destinations for data transfers. Leave credentials and billing settings alone. Use temporary profiles to observe a regular conversation, an explicitly invoked skill, /review and delegation. Use two different working folders, a directory outside Git and a clean session without a project where the client supports it.

Acceptance requires a capability map for all five interfaces. For each one, record what was verified on the machine, what comes from documentation and what is disabled. An unknown billing mode blocks automated runs.

**2. Build a local core with no background service.** Use one version of the table and a small function with no network access. The inputs are task type, risk level, context, tool requirements, current selection, limits and permissions. The function returns a route with its rationale or declines to select one. Start by logging recommendations for observed events without sending copies of tasks to models. Set an expiration time when manually disabling a provider. Validate the configuration before loading it and disable automation on validation failure.

Acceptance requires tests for the primary route, unavailability and quality failure for all 36 rows. With a fixed clock, the same snapshot yields the same result. Separately test stale data, one window in place of two, an account switch, unavailable effort, missing image input at the model, an unknown ID and a limit shared across clients. Exclude paid routes, Fable, automated Astra above Medium and implicit speed increases.

**3. Set up user-level integrations.** Load short rules once per user. Keep the setup independent of per-repository files or a new slash command. Show the changes before installation and back up only the affected settings. Keep existing imports, hooks and instructions in place.

| Order | Minimal integration | Checks before enabling |
|---|---|---|
| Claude Code | A user-level Mod uses turn.start and turn.step and records the decision by session, turn and agent. Honor explicit skill settings and manual selection. Leave the existing choice in place if precedence is unclear | Verify the effective model and effort independently in CLI and local Desktop for the first and next requests, a child agent and resume. Check type compatibility, operation without the Mod and load failure |
| Codex | Use global instructions and roles aligned with user preferences. Call the routing function when delegation is allowed. Use App Server only for runs the integration starts and for reading quota | Verify that the actual ID and effort match the decision and that a role override leaves the policy effective. Clearly label routing in a standard chat as advisory |
| T3 | For permitted subtasks, check the catalog and create a separate child thread through delegate_task. For external access, use either CLI or MCP | Run one read-only task in each direction. Verify that history stays private, a timeout creates no duplicate and the parent can see the result. Verify that a Mod or another adapter inside T3 preserves the existing decision |

The first usable release ends here. A live session can use a fallback through permitted delegation when the tool is available. If the coordinator stops, hand off manually from a checkpoint. To switch from a standalone client, add a user-level connection to T3 only after verifying permissions, working folder mapping and subscription billing. Require an explicit project when creating a thread, even if a recent project is open.

## Expansion after the pilot

**4. Add a supervisor for runs it controls.** Start with T3 CLI and wrap only the runs the supervisor initiates. Record the stage and ID before handing over control. Monitor completion independently of the model, reconcile the state and select the fallback exactly once. Restore the registry of unfinished tasks after a restart. Start with fault simulations using recorded, anonymized events. The test can run within the subscription quota.

| Scenario | Expected result |
|---|---|
| Little quota remains, reset is far away and an equivalent is available | Route the next task elsewhere if the gap is large enough and let the current task finish |
| Unqualified 429, timeout or lost connection | Check the state and error type before attributing the failure to the weekly limit |
| Coordinator runs out of quota after a partial write | Confirm the writer stopped, account for changed and new files and hand off the remaining work once |
| Writer is still active or the client is waiting to continue automatically | Hold the second run until a single writer can be guaranteed |
| Permission request, manual cancellation or access denial | Save state and respect the decision without forwarding the task to bypass it |
| Quality check fails while the provider remains available | Escalate only the affected stage, preserve the evidence and keep the provider marked as available |
| Both providers are out of quota or the outcome of publishing is uncertain | Stop, save a checkpoint and avoid repeating the external action |

Acceptance requires exactly one expected outcome per reproducible scenario, zero duplicated side effects and zero lost user edits. If the original process has yet to confirm it stopped, reconcile the state manually. The supervisor covers runs launched under its control.

## Measuring impact

Start with 12 anonymized, completed tasks, two from each group covering search and extraction, writing and skills, fixes and tests, reviews, image or document analysis, and architecture. Include multiple repositories and one task outside Git. Run the synthetic failure scenarios above separately. Use the current manual choice as the baseline. Compare it with the recommended route on the same snapshot and alternate run order. Evaluate saved results first and limit new paired runs to verified included quota. Reserve second reviews for selected live requests.

| Metric | Measurement |
|---|---|
| Quality | First-attempt and final acceptance rates. Use tests for code, accuracy and completeness on known defects for reviews, fact and link checks for documents, and blind assessment of constraints and risks for design |
| Time | Time from request to verified result, with wait time and active time measured separately. Report the median and range for the small pilot and p90 later |
| Subscription | The change in usedPercent before and after the task for each window, with the source recorded. Exclude runs that cross a reset or coincide with parallel activity. Report the measurement limit when values are rounded and mark missing measurements as unknown |
| Overhead | Number of child runs, time spent selecting and handing off, input size, files read again and integration time. Track tokens and cache separately from quota |
| Resilience | Successful continuations among eligible failures, recovery time and duplicated operations. Report simulated and real failures separately and identify cases without coverage |
| Escalation | Share of tasks escalated and share recovered by escalation. Count quota-driven switches separately |
| Intervention | Share of tasks needing a manual route correction, repeated context entry or recovery. Count mandatory safety confirmations separately |

Store only the case ID, category, versions, route and reason, timing, numeric quota signals and check results locally. Exclude full prompts, file contents, authorization tokens and responses from logs. Store checkpoints separately and delete them after completion according to the chosen retention period.

**Decision to expand.** The first set must produce zero new critical omissions, permission violations, unrequested charges or write conflicts. Enable automatic early switching for a pair only after finding comparable quality in the specific category and a measurable improvement in time or preservation of scarce quota, with no increase in manual corrections. Two examples per category provide an initial signal. Keep equivalence unconfirmed until it is reproduced on a larger sample. After a model or client update, rerun the contract tests and the relevant task group.

**Rollback.** Disable the integration at user level, wait for active writers to finish and restore only the settings changed during installation. Leave projects and skills in place. Defer centralized statistics, adaptive budgeting and automatic policy tuning until separate measurements have been collected.
