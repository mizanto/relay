# Global model routing across two subscriptions

Research and proposed design • December 15, 2026 • for one user across all projects

**Recommendation.** Keep a regular chat with a default model in each application and use a shared user policy to choose which model handles a task. In Claude Code, install a user-level Mod that can select a model within Anthropic before a request is sent. Start with T3 Code for cross-provider delegation. Add automatic continuation after coordinator failure separately, only for runs controlled by an external process.

**Limits of transparent routing.** None of the five standard interfaces has a confirmed universal user-level handler that can see an arbitrary task before the first model call and assign any provider, model and effort. Rules and tools can be made available globally. An adapter can control request parameters when it owns the run or receives the request before dispatch, as with Claude Code Mods. Server-side substitution or subsequent internal delegation may still fall outside its control. The full requirements are currently unattainable if both unchanged interfaces and enforced routing for every message are mandatory.

[Codex and App Server verification](codex.md) · [Claude Code and subscription access](claude.md) · [T3 Code with source references](t3.md) · [36 categories and benchmarks](policy.md) · [Plan and evaluation criteria](mvp.md) · [T3 Code router design](t3-router.md)

[Proposed responsibility boundaries](scope-review.md) · [Joint routing and Go migration plan](../plans/2026-12-16-routing-and-go.md)

## What it would look like

* The current agent handles a regular question or short commit message. If the route can be selected before a separate task starts, Luna Low is suitable for a commit message. After the first request, sending the diff again may cost more than it saves.
* The default coordinator is Sol Medium in Codex and Sonnet Medium in Claude Code. In T3, choose between them based on the actual catalog. For an architectural decision where mistakes would be costly, delegate analysis to Astra Medium or Opus Medium. The parent checks and integrates the result. If delegation is unavailable under the applicable permissions, the parent handles the task within its capabilities.
* The user invokes their usual review skill. The skill keeps its own sequence and resource access. When the risk is significant, the parent can send only the disputed findings, a diff excerpt and the reproduction criteria to a second provider. If project rules prohibit transfer, verify locally and disclose that the review did not have independent verification.
* If the parent stops, a regular chat can resume after quota resets or use a manual handoff. For a managed run, an external process can select a fallback even when the parent has no next turn.

## Client capabilities

“Built in” indicates that a mechanism exists, with policy enforcement to be verified separately. “External” requires a controlled run. “Unconfirmed” means the MVP cannot depend on the capability.

| Environment | Available globally and within a session | Model assignment before dispatch | Quota | Other provider and parent failure |
|---|---|---|---|---|
| [Codex CLI](codex.md) | AGENTS, config, roles, skills, hooks | CLI flags for a new process and App Server for a managed turn | account/rateLimits/read and notifications | A native role inherits the provider. External routing uses a second process |
| [Codex Desktop](codex.md) | User rules, model selection, agents, worktrees | User selection. Interception of arbitrary requests is unconfirmed | UI and a separate App Server for the same account | Automatic substitution in an open chat is unconfirmed |
| [Claude Code CLI](claude.md) | CLAUDE, settings, agents, hooks, workflows | The Mod turn.step changes model and effort within Anthropic. CLI and SDK for runs the integration starts | Mod session.usage() and session.measure, statusLine after a response, SDK events | Built-in fallback is limited. StopFailure can signal a supervisor |
| [Claude Code Desktop](claude.md) | Local Code settings and supported engine features. Verify remote environments separately | Mod turn.step in a local Code tab when the engine supports it | Mod signals after a response. Verify the engine version | Resuming with the same provider leaves cross-provider switching uncovered |
| [T3 Code](t3.md) | Provider instances, delegate_task, server-side workflows | CLI or external MCP for controlled threads | UI. A stable shared export is unconfirmed | Native delegation while the parent is active. Switching in a stopped thread is manual or external |

## Comparing options

Every execution path requires verified subscription sign-in and protection against paid overages. Sending data to another party also requires transfer authorization. Each guarantee must be verified for the chosen path.

| Option | Transparency and skills | Control and cross-provider switching | Subscriptions and limits | Context, reliability and maintenance |
|---|---|---|---|---|
| Global instructions + file | High, with no skill edits | Advisory and can be skipped | Current session, with no separate quota signal | Short rule, low complexity and no recovery after failure |
| Native roles | High when delegating. Check skill availability | The profile fixes some parameters and the parent decides whether to invoke it, usually within one provider | Inherits the environment, with no shared balance | Separate context and little code. Track profile versions |
| Separate skill | Requires invocation or recognition and may compete with an existing skill | Advisory after a turn starts | Inherits the session, with quota available via a tool | Extra instructions, limited recovery and low complexity |
| Plugins | Easy to install with existing skills in place | Package tools and hooks. Their own control does not cover every turn | Require adapters | Small metadata footprint in context, two formats to support and medium complexity |
| Claude Code Mod | User-level installation. Preserve explicit skill parameters | Intercepts each step in supported sessions, within Anthropic | Adapter data, with no shared quota | No extra request. Early Access. Check type version and Mod conflicts |
| Hooks | Transparent to the user. May conflict with other hooks | Can inspect selected events and signal failures. No general model selection | Available events and external snapshots only | Low context overhead, coverage varies by version and medium complexity |
| MCP with a routing function | Invoked by instruction, with existing skills in place | Deterministic for the same inputs. Its answer can be ignored. An execution tool controls only its own calls | Reads permitted sources through adapters | Schemas and calls take up context, with moderate complexity. Parent failure requires a supervisor |
| T3 delegation and workflows | Native delegation. Individual scenarios require setup | Built-in cross-provider delegation. Labs and schemas depend on version | Verify each instance. Internal UI data is unstable | Short task payload, saved workflow steps and medium complexity |
| Independent core + execution adapter | Shared policy with enforcement limited to managed paths | Control over parameters and a separate supervisor for failover | Adapters filter by billing source and collect signals | Small core and more complex full supervision. Run contract tests on updates |

For the MVP, combine instructions and roles with a small shared routing function, a Claude Code Mod and native T3 delegation. Add MCP to reuse the function across multiple clients. The MVP can use the existing interfaces and documented integration points, with no custom UI, traffic proxy, internal database parsing, OAuth token extraction or T3 fork.

## One policy per user

The proposed paths below are for the planned solution. Clients need to be configured to use them. Adding another repository requires no installation.

1. Store the policy version, categories, model roles, levels, fallback, escalation, thresholds, permitted transfer destinations and concurrency limits in `~/.config/model-routing/policy.toml`. A separate section maps roles to specific IDs and available capabilities. Keep adapter field names out of the task table. Personal client configs load a short instruction and one tool if needed. Keep the full shared file out of requests.
2. On the current host, adapters normalize the catalog, sign-in method, availability, tools, image support, context size, speed, effective limits and quota freshness. Store state separately from policy in the user data directory, scoped by host, account, workspace and task. Use the session ID for chats without files. T3 requires a project the server can access. Use an actual project for routing.
3. The shared function receives a task description and a capability snapshot. Classification comes from a running parent or a known action type. Before the first turn, use only the explicit run type and simple local signals. Keep ambiguous tasks on the default model. Assess risk by reversibility, the number of component boundaries, uncertainty, verification difficulty and input size. Apply the intersection of user, organization, project and skill restrictions. A repository file cannot expand the list of data recipients.
4. The function returns a decision to execute directly, delegate, suggest a manual switch or stop. Record the category, selected ID, effort, speed mode, rationale, reasons alternatives were excluded and policy version. Track the recommended, requested and observed routes. Confirm the observed route before marking a recommendation as executed.
5. For runs the integration starts, recheck parameters immediately before dispatch. Allow only listed models and standard speed. Cap automated Astra at Medium and exclude Fable. Move to a more expensive option only through an explicitly approved branch with a visible reason. Automated execution is available only when the client can rule out unexpected paid modes. Policy and thresholds can change without code changes.

## Accounting for subscriptions

Access status, permission to consume only included quota and candidate preference are three separate signals. Subscription sign-in can still result in charges. Available OpenAI credits may be consumed automatically. Plus may have two windows, while Pro may have only a weekly window for the overall limit. [OpenAI credit usage](https://help.openai.com/en/articles/12642688-using-credits-for-flexible-usage-in-chatgpt-personal-plans)

For Claude, check Usage Credits, the authentication source and the environment variables for the specific process. Keep API usage, purchases, auto-top-ups and spending reset credits disabled. When billing is unclear, give a recommendation only. For personal use, let official clients handle authentication. Avoid building a service with shared user authentication. [Claude subscription access](claude.md)

**Preliminary algorithm** to validate against local data.

- Filter out ineligible options first. For advance redistribution, use only pairs verified for the category and equipped with the right tools. A fallback listed in the table still requires validation for equivalence.
- For each applicable window, calculate the remaining quota fraction r and the time-to-reset fraction t relative to the window length. Use the minimum r − t across windows as a trial headroom score. Higher values indicate more quota relative to the time remaining. The heuristic assumes an even workload. Disable it for rolling windows with no known full reset and for irregular workloads.
- Consider the same verified task. A has 25% left with 70% of its window to go. B has 20% left with 5% of its window to go. With a nonbinding weekly window, A's headroom is −45 percentage points and B's is +15 percentage points. Choose B even though its absolute remaining quota is lower. If B has −60 percentage points of weekly headroom, keep A. Defer large new tasks when remaining quota falls below the reserve for finishing active work.
- Start testing with a 10% reserve, a 15-percentage-point switching gap and a 5-minute snapshot lifetime. Apply the gap to upcoming tasks only. When the scores are close, keep the current session and consider measured execution time and the cost of transferring context. Treat each provider's tokens as distinct from the others' quota units.
- Distinguish an unknown window from one the plan does not have. With limited data, use a timed manual disable and respond to confirmed failures. Require a fresh snapshot to authorize usage. When a limit is reached, block use of the affected quota and recheck after the reset time. If availability drops temporarily with no reset time, pause and check availability once without rerunning the task.

## Continuing work and preserving context

**While the parent is active**, it tracks accepted assignments by ID. Start with at most two concurrent child tasks per user across managed runs, a delegation depth of one and one writer per checkout. A shared local registry of occupied slots is needed to enforce a global limit across sessions. A wait timeout leaves an open assignment in place. Give independent reviewers read-only access. Split change areas in advance for parallel worktrees and block integration when files overlap until the changes are reconciled.

**Checkpoint.** Save a local checkpoint after each completed stage. Include the task ID, goal, constraints, allowed paths, base commit if present, preexisting user changes, the current diff or a link to it, new files, verified findings with sources, test results, unfinished operations and the next step. Exclude secrets, full history and neighboring project content from transfers. Verify that the recipient can access any links. Outside Git, use snapshots of affected files. For transferable tasks, retain only approved excerpts. Start with a transfer budget of 1,000–2,000 tokens and expand it on request.

**Skills** stay in the original client until the skill’s name, version, invocation method on the target side, instructions, linked files, MCP, permissions and execution mode are verified. Respect any prohibition on automatic skill activation when replaying a user invocation. If no equivalent exists, hand off only the portion that can run independently. Keep a checkpoint even when the history is compacted or cached.

**On failure**, distinguish quota exhaustion, overload, approval requests, manual cancellations, authentication errors and failed quality checks. Allow one fallback switch only after confirming unavailability. Respect access errors, policy restrictions and human approval waits. For an unsatisfactory result, allow one escalation from the table using the evidence already gathered. Cap the chain at three total attempts and prevent loops. Account for native retries and automatic continuation separately.

**If the coordinator stops**, the supervisor must already be running. It verifies terminal status, rules out competing resumption, waits for the writer to stop, checks the actual changes and hands off unfinished work to an authorized fallback. If an external action has an unknown outcome, check it by ID first and stop if verification is impossible. The new coordinator takes responsibility for verification. In T3, prefer a new, narrowly scoped task because switching providers in the same thread may transfer more history. Automatic handoff after the last response requires a supervisor and remains unguaranteed without one. If both providers are unavailable, leave a local summary for resumption.
