# Model selection policy for software development

Draft for discussion, December 15, 2026. Updated December 27, 2026 for Claude Opus 5.6 and Sonnet 5.6. Use this policy when choosing an executor for a new task or selecting a model for an already authorized agent. Applying the table leaves the active chat on its current model. For search, formatting, and short writing tasks, start with the current executor's tools and context. Make a separate request only if it saves work or provides a needed independent check.

Relay accepts one of the 36 category IDs. See the [decision to remove task roles](README.md#task-roles).

## Models covered

| Name | Identifier | Source |
|---|---|---|
| Ember | `opencode-go/muse-ember-1.1` | [OpenCode Go](https://opencode.ai/docs/console/go/) |
| Kimi | `opencode-go/kimi-k3.1-pro` | [OpenCode Go](https://opencode.ai/docs/console/go/) |
| Luna | `gpt-6-luna` | [Model card](https://developers.openai.com/api/docs/models/gpt-6-luna) |
| Terra | `gpt-6.1-terra` | [GPT-6.1 Terra](https://openai.com/index/introducing-gpt-6-1-terra/) |
| Sol | `gpt-6.2-sol` | [GPT-6.2 Astra and Sol](https://openai.com/index/introducing-gpt-6-2-astra-sol/) |
| Astra | `gpt-6.3-astra` | [GPT-6.3 Astra](https://openai.com/index/introducing-gpt-6-3-astra/) |
| Haiku | `claude-haiku-5-5` | [Anthropic model catalog](https://platform.claude.com/docs/en/models/overview) |
| Sonnet | `claude-sonnet-5-6` | [Anthropic model catalog](https://platform.claude.com/docs/en/models/overview) |
| Opus | `claude-opus-5-6` | [Anthropic model catalog](https://platform.claude.com/docs/en/models/overview) |

L, M, and H stand for `low`, `medium`, and `high`. In this session, the Codex agent model list shows all three levels for all four OpenAI models. Anthropic documents all three levels for Opus 5.6, Sonnet 5.6, and Haiku 5.5. [Anthropic effort documentation](https://platform.claude.com/docs/en/build-with-claude/effort). Anthropic recommends Claude Code 2.1.354 or later for Opus 5.6 and Sonnet 5.6, and 2.1.293 or later for Haiku 5.5. On December 27, 2026, one short `low` request to each model also succeeded on 2.1.352 with a subscription sign-in, but the CLI logged `unrecognized_model`; other effort levels and long sessions were not tested there. Whether T3 offers the 5.6 IDs has not been checked. Older Haiku 4.5 models lack configurable effort. Verify allowed models and the actual version before making a selection because aliases change. Confirm subscription access and whether the client passes the effort setting separately from checking the API catalog. [Claude Code model configuration](https://code.claude.com/docs/en/model-config).

## Evidence and its limits

Scores labelled 5.5 were measured on the previous Claude models. They are kept as history and do not carry over to 5.6.

- **Review.** CodeReviewBench checks 245 known bugs across 30 PRs in Kodus. At the time of review, Astra had 74.2% precision and 58.8% recall, Opus 5.5 had 75.3% precision and 29.8% recall, and Sonnet 5.5 had 83.5% precision and 26.9% recall. Luna had 4.5% recall. This supports choosing Astra when missed findings are costly. Opus 5.5 is the judge, the sample is small, and the table lists Sol version 6.1. Even the best result misses a substantial share of bugs. Independent verification of findings is outside the scope of the benchmark. On December 27, 2026 the board had no Opus 5.6 or Sonnet 5.6 result, so the review routes keep their order. Its recall figures were also 0.5 to 1.2 points lower for these three models: 57.6% for Astra, 29.2% for Opus 5.5, and 26.4% for Sonnet 5.5. [CodeReviewBench](https://codereviewbench.com/leaderboard).
- **Code.** On the Artificial Analysis Coding Agent Index v2.1, read on December 27, 2026, Opus 5.6 scored 58 at M, against 50 for Astra at M, 47 for Sol at H, and 45 for Sol at M. This supports trying Opus M first when a check fails. Sonnet 5.6 scored 48 at L against 37 for Sol at L, and 54 at H against 47 for Sol at H, which supports Sonnet as the primary in Nos. 16 and 21. Sonnet took longer and cost more per task at API prices in both pairs. Claude models ran in Claude Code and OpenAI models in Codex, so the harness is part of every difference. The source gives no uncertainty, and API dollars don't measure subscription usage. Nos. 28, 30, 31, 35, and 36 only borrow from these coding results. [Full table](opencode-go/evidence.md#claude-56-update-27-december-2026). [Artificial Analysis](https://artificialanalysis.ai/agents/coding-agents/comparisons/claude-code-vs-codex).
- **Code, earlier comparisons.** In OpenAI's comparison, Astra and Opus 5.5 scored 67.3% and 65.8%, respectively, on Terminal-Bench 4.1 and 48.4% and 46.9% on FrontierCode-AA 2.0. In Anthropic's separate comparison on Terminal-Bench **4.0**, Sonnet 5.5 scored 70.6%, Haiku 39.2%, and Luna 16.4%. This supports choosing Sonnet over Haiku for multi-step work. A direct comparison with the 4.1 scores is invalid. [OpenAI comparison](https://openai.com/index/introducing-gpt-6-3-astra/). [Anthropic comparison](https://www.anthropic.com/claude-haiku-5-5).
- **Screens.** MMMU-Pro and OSWorld 2.1 support Terra's strengths in visual analysis and interface work. On OSWorld, Terra at M outperforms the previous Terra at maximum effort. Start with M for an ordinary screenshot. Try H for complex diagrams. [MMMU-Pro and OSWorld 2.1](https://openai.com/index/introducing-gpt-6-1-terra/).
- **Documents.** On AA-Briefcase v1.1, Sonnet 5.5, Haiku, and Luna scored 1824, 1578, and 1336 points, respectively. This is indirect evidence for choosing Haiku for narrowly scoped text processing. On Harvey Legal Agent Benchmark-AA v1.1, Astra scored 17.5% and Opus 5.5 scored 4.2%. Anthropic's published Harvey LAB 2.0 Elo, a different benchmark, gives 2219 to Opus 5.6, 2109 to Sonnet 5.6, and 1996 to Astra. No. 10 therefore escalates to Opus M first and keeps Astra M second. This is weak evidence for general document work: it is a vendor figure for legal tasks, at each model's highest reported effort rather than M. Continue to require citation verification. Legal tasks are weak predictors of code documentation quality. [AA-Briefcase v1.1](https://www.anthropic.com/claude-haiku-5-5). [Harvey Legal Agent Benchmark-AA v1.1](https://openai.com/index/introducing-gpt-6-3-astra/). [Harvey LAB 2.0](https://www.anthropic.com/claude-opus-5-6).
- **Repositories.** SWE-QA evaluates answers to questions about a repository. A local counterpart should verify the call path, references to definitions, and completeness of the list of affected components. Comparable results for the seven specified versions at the specified effort levels remain unestablished. [SWE-QA](https://arxiv.org/abs/2509.14635).
- **Tools.** Berkeley Function Calling Leaderboard and CAREFUL-Bench provide a starting point for evaluating sequences of tool calls. Check arguments, unnecessary actions, and side effects even when the final state is correct. Function calling support alone provides insufficient evidence of reliable orchestration. [Berkeley Function Calling Leaderboard](https://gorilla.cs.berkeley.edu/leaderboard.html). [CAREFUL-Bench](https://arxiv.org/abs/2611.02978).
- **Reasoning.** On Humanity’s Last Exam without tools, Sonnet 5.5 scored 56.9% and Haiku 45.9%. These results transfer poorly to architecture decisions. Evaluate against real constraints, counterexamples, and rollback costs. The recommendation to use Sol M as the baseline follows the user's preference and the role of Sol in the model selection guide. The exact effort level and any advantage over Sonnet still need to be measured. [Humanity’s Last Exam without tools](https://www.anthropic.com/claude-haiku-5-5). [Model selection guide](https://developers.openai.com/api/docs/guides/model-selection).

## Decision table

Confidence applies to the choice of primary model. **Medium** means a closely related, specialized evaluation covers this version. **Low** means indirect evidence or a working hypothesis. No choice currently has high confidence. All effort levels, fallback equivalence, and gains from escalation require local verification. The last column gives a result check or an escalation condition.

| No. | Task | Primary | Fallback from another provider | Escalation | Confidence | Basis and verification |
|---|---|---|---|---|---|---|
| 1 | Find files and symbols | Luna L | Haiku L or Ember L | Terra M | Low | Repositories. Start with text search and the symbol index, then resolve ambiguous references |
| 2 | Find documentation | Haiku M | Terra M or Ember L | Sonnet M | Low | Documents. Verify the version and primary source |
| 3 | Extract structured data | Haiku M | Luna L or Ember M | Terra M or Sonnet M | Low | Documents. Check the schema and look for missing fields. For scans, see No. 11 |
| 4 | Write commit messages | Luna L | Haiku L or Ember L | Terra L | Low | Check against the staged diff and project rules |
| 5 | Formatting | Luna L | Haiku L or Ember L | Terra M | Low | Use the standard formatter first. Escalate only if rules conflict |
| 6 | Compact context | Terra M | Haiku M or Ember M | Sol M | Low | Documents. Preserve decisions, constraints, and pending actions |
| 7 | Write a PR description | Terra L | Haiku M or Ember M | Sol M | Low | Verify behavior, risks, and the tests actually run |
| 8 | Write Jira issues | Terra M | Sonnet L or Ember M | Sol M | Low | Check acceptance criteria and identify unknown requirements |
| 9 | Technical documentation | Terra M | Sonnet M or Ember H | Sol H | Low | Documents. Run the examples and verify the interfaces |
| 10 | Analyze documents | Terra M | Sonnet M or Ember H | Opus M or Astra M | Low | Documents. When sources conflict, require page references |
| 11 | Analyze images and screenshots | Terra M | Sonnet M or Ember H | Terra H | Medium | Screens. Verify small labels and coordinates |
| 12 | Explore a codebase | Ember H | Terra M or Sonnet M | Opus M or Sol H | Low | Repositories. Reconstruct the call chain with files and line numbers |
| 13 | Analyze dependencies | Sol M | Sonnet M or Ember H | Opus M or Sol H | Low | Repositories. Check against the build graph and lockfile |
| 14 | Make mechanical code changes | Terra M | Haiku M or Ember M | Sol M | Low | Code. Check types and verify that behavior is preserved |
| 15 | Write simple unit tests | Terra M | Haiku M or Ember H | Sol M | Low | Code. Verify that the test detects an introduced bug |
| 16 | Make localized fixes | Sonnet L | Sol L or Ember H | Opus M or Sol M | Low | Code. Reproduce the failure before the fix and verify the result afterward |
| 17 | Implement an API | Sol M | Sonnet M or Ember H | Opus M or Sol H | Low | Code. Verify the contract and backward compatibility |
| 18 | SQL and migrations | Sol M | Sonnet M | Opus M or Astra M | Low | Verify integrity, locking, and rollback on a copy of the data |
| 19 | Integration tests | Sol M | Sonnet M or Ember H | Opus M or Sol H | Low | Tools. Verify isolation and repeatability |
| 20 | Implement a feature | Sol M | Sonnet M or Ember H | Opus M or Sol H | Low | Code. Run acceptance scenarios and regression tests |
| 21 | Complex refactoring | Sonnet H | Sol H | Opus M or Astra M | Low | Code. Compare behavior before and after at module boundaries |
| 22 | Routine review | Sol M | Sonnet M or Kimi H | Astra M | Low | Review. Require a failure scenario. For high risk, go directly to No. 23 |
| 23 | In-depth review | Astra M | Opus M or Kimi H | Expert | Medium | Review. Check for missed findings and false positives |
| 24 | Verify review findings | Sonnet M | Sol M or Kimi H | Opus M | Low | Review. Independently reproduce each material finding |
| 25 | Analyze logs | Terra M | Haiku M or Ember M | Sol M | Low | Reconstruct the timeline from events and request IDs |
| 26 | Debugging | Sol M | Sonnet M or Ember H | Opus M or Sol H | Low | Code. Find a minimal reproducible example |
| 27 | Complex debugging | Astra M | Opus M | Opus H, then expert | Medium | Code. Use an experiment to test competing hypotheses. The Opus H step is a hypothesis |
| 28 | Analyze performance | Sol H | Sonnet H | Opus M or Astra M | Low | Indirect transfer from Code. Confirm the bottleneck by profiling and repeating measurements |
| 29 | Defensive security review | Astra M | Opus M | Expert | Low | Review. Manually verify security properties and disputed findings |
| 30 | Break down a task | Sol M | Sonnet M or Ember H | Opus M or Sol H | Low | Reasoning, and an indirect transfer from Code. Check dependencies and where changes overlap |
| 31 | Design a component | Sol H | Sonnet H | Opus M or Astra M | Low | Reasoning, and an indirect transfer from Code. Check interface boundaries and invariants |
| 32 | Architecture | Astra M | Opus M | Expert | Low | Reasoning. Record alternatives and the cost of changing the decision |
| 33 | Design a system | Astra M | Opus M | Expert | Low | Reasoning. Check load calculations and failure scenarios |
| 34 | Critique architecture | Opus M | Astra M | Expert | Low | Reasoning. Look for counterexamples to the initial assumptions |
| 35 | Plan a complex implementation | Sol H | Sonnet H | Opus M or Astra M | Low | Repositories, and an indirect transfer from Code. Check delivery order, migrations, and rollback |
| 36 | Orchestrate a session | Sol M | Sonnet M | Opus M or Sol H | Low | Tools, and an indirect transfer from Code. Escalate only the analysis of a difficult decision and keep the same coordinator |

## How to apply the table

When OpenCode Go is off or disabled for row 12, Terra Medium is the primary and Sonnet Medium is the fallback.

On 24 rows the last fallback is an OpenCode Go model (Ember, or Kimi for reviews 22–24). It runs only when the incumbent routes before it are unavailable or held back by usage. Ember is used rather than DeepSeek Flash 1214 because their coding scores are within a few points and Flash needs the Global region. Kimi has the second-highest recall on CodeReviewBench. Rows 12, 18, 21, 27–29 and 31–36 have no Go fallback, because no benchmark supports one there. [Evidence](opencode-go/evidence.md).

1. First check user constraints, subscription access without paid overages, permissions, data sharing, tools, and context size. Use standard speed, exclude Fable, and cap automatic Astra selection at M. If the required mode is unavailable, rule out the candidate and state the reason. Any substitution with a more expensive model must be explicit.
2. Use the fallback when the primary model is unavailable. Shift work in advance only between verified equivalents, taking into account the remaining quota and time to reset for both windows. When limits are unknown, keep the primary route until there is an explicit signal. API prices and benchmark results expressed in dollars do not measure subscription usage.
3. Escalate once if a specific check still fails after resolving environment errors. When a row lists two models, use the first one that is available and hasn't been tried at the same or higher effort. Pass along the original task, current diff, verification results, and unresolved question. If the escalation candidate is unavailable, has already been used, or offers no expected advantage after the fallback, stop and describe the unresolved problem. “Expert” marks the limit of automation and means handing the result to a person. For No. 27, Opus H provides one second opinion before human review. Opus 5.6 H scored 59 against 50 for Astra M on the Coding Agent Index, but no source measures a second opinion after Astra, so any gain from this step still needs to be measured. A quota shortage alone is insufficient grounds to repeat a check with another provider under the escalation rule.
4. For Nos. 24 and 34, choose a provider different from the author's when an independent opinion is needed. If independence is required and a second provider is unavailable, make that explicit. A local test is sufficient for a simple clarification. Small design decisions fall under No. 31. Nos. 32–34 cover tasks with significant system-wide consequences.
5. First use your own examples to test the uncertain choices between Sol L and M for review, Terra M and H for code exploration, and Sonnet M and Sol M for orchestration. Use identical repository snapshots and instructions, and record client and model versions, available tools, quality, elapsed time, and measurable usage. Change one variable at a time. Reassess equivalence after a version or toolset change.

## Provider usage limits

Relay can read how much of each subscription window is left and act on it before a child fails. Each `[providers.<id>]` table in `policy.toml` opts in separately:

```toml
[limits]
usage_max_age_minutes = 15          # a reading that leaves enough quota expires after this

[providers.openai]
usage = ["codex"]                   # trusted sources, see below
session_reserve_percent = 10        # unavailable while less than 10% of the 5-hour window is left
weekly_reserve_percent = 5          # unavailable while less than 5% of the week is left
weekly_pace_margin_percent = 10     # demoted while weekly use is >10 points ahead of the week elapsed
```

- **Below a reserve,** or when the provider itself says included use is not allowed, the provider is excluded with reason `provider_quota_low` until that window resets. A low reading binds until its reset however old it is, because use only grows inside a window. A reading that leaves enough quota expires after `usage_max_age_minutes`.
- **Ahead of pace,** the provider's routes yield to the next route from another provider, and the decision carries `usage_pace:<provider>`. If every route is demoted, the order stays as it is. Example: with 5 of 7 days left, 28.6% of the week has passed, so 40% used is 11.4 points ahead.
- **Without thresholds or a trusted reading,** routing is exactly as before.

| Source | Provider | How it arrives |
| --- | --- | --- |
| `codex` | openai | Relay runs `codex app-server` and calls `account/rateLimits/read` when its stored reading is stale. Codex uses its own sign-in; Relay never sees a credential. The 300-minute window is the session, the 10080-minute window the week |
| `claude_statusline` | anthropic | Claude Code's documented status-line input. Point the status line at `node ~/.local/share/relay/current/dist/cli/main.js usage ingest --source claude-statusline --print`, which stores `rate_limits` and prints a short usage line. It updates only while an interactive Claude Code session runs |
| `t3_logs` | anthropic | Experimental. The newest Claude `rate_limit_event` in T3's provider logs (`~/.t3/userdata/logs/provider`), written whenever a Claude child runs in T3. The format is internal to T3 and may change; a parse failure gives no reading |
| `json` | any | `relay usage ingest --source json` with a snapshot in Relay's own shape, for tests and other tools |

OpenCode Go and OpenRouter publish usage only behind their API keys, so Relay does not read them. `relay_status` and `relay check` show each reading, its age and state (`ok`, `low`, `pace`, `blocked` or `stale`).

## Optional metered fallback (OpenRouter)

Pay-per-token providers are off unless the policy opts in. OpenRouter models reach T3 through an OpenCode instance as `openrouter/<vendor>/<model>`, beside the `opencode-go/` models of the same instance. Add the provider, its roles and the fallback entries below, add `"openrouter/anthropic/claude-fable-5.2"` to `forbidden_models`, and bind the instance in `hosts.toml` (see [T3 setup](t3-setup.md#metered-providers)). Also set a credit limit on the OpenRouter key itself: it is the only hard cap, because Relay counts its own estimates and never sees actual spend.

```toml
[providers.openrouter]
billing = "metered"
use = "when_included_unavailable"   # or "fallback"
max_usd_per_decision = 1.00
max_usd_per_day = 3.00

[roles.deepseek-pro]
provider = "openrouter"
model = "openrouter/deepseek/deepseek-v4-pro"
max_effort = "high"
usd_per_task = 0.40

[roles.deepseek-flash]
provider = "openrouter"
model = "openrouter/deepseek/deepseek-v4-flash"
max_effort = "high"
usd_per_task = 0.05
```

Append each route to the end of that task's `fallback` list:

| Task | Appended fallback |
| --- | --- |
| explore_codebase | deepseek-pro high |
| mechanical_changes | deepseek-flash medium |
| localized_fix | deepseek-pro medium |
| implement_feature | deepseek-pro high |
| debugging | deepseek-pro high |

The rules for a metered provider:

1. It is never a primary, and its routes come after every included route of a list. With `use = "when_included_unavailable"` (the default) it is offered only when every included route of that list was excluded because its provider or model is unavailable (`provider_disabled`, `provider_quota_low`, `model_absent`, or the author's provider when independence is required). With `use = "fallback"` it may be chosen wherever it is listed.
2. Every role needs `usd_per_task`, the user's estimate for one child, at most `max_usd_per_decision`. A route is excluded with `metered_budget` when the estimates started today plus this one would pass `max_usd_per_day`, or the decision's would pass `max_usd_per_decision`. Spend is counted when an attempt is reported `started`.
3. It is never delegated on the first answer. Relay answers `manual` with reason `metered_confirmation`, a dispatch preview, and a `metered` object with the estimate, today's spend, the caps and `confirmWith`. Only after the user agrees in chat, the parent calls `relay_route` again with the same request and `confirm` set to that decision ID, within 10 minutes. Relay rechecks every gate and the budget, then delegates. The same applies when a fallback after a failure would be metered: that decision closes with the same manual answer.
