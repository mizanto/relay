# Model selection policy for software development

Draft for discussion, December 15, 2026. Use this policy when choosing an executor for a new task or selecting a model for an already authorized agent. Applying the table leaves the active chat on its current model. For search, formatting, and short writing tasks, start with the current executor's tools and context. Make a separate request only if it saves work or provides a needed independent check.

Relay 0.3.0 and later accept one of the 36 category IDs or an experimental task profile with `simple`, `normal`, or `complex` complexity. Earlier versions accept only category IDs. Each profile maps to these same policy rows. The profiles await the task 5.2 classification comparison. See the [task roles and mappings](README.md#task-roles).

## Models covered

| Name | Identifier | Source |
|---|---|---|
| Ember | `opencode-go/muse-ember-1.1` | [OpenCode Go](https://opencode.ai/docs/console/go/) |
| Luna | `gpt-6-luna` | [Model card](https://developers.openai.com/api/docs/models/gpt-6-luna) |
| Terra | `gpt-6.1-terra` | [GPT-6.1 Terra](https://openai.com/index/introducing-gpt-6-1-terra/) |
| Sol | `gpt-6.2-sol` | [GPT-6.2 Astra and Sol](https://openai.com/index/introducing-gpt-6-2-astra-sol/) |
| Astra | `gpt-6.3-astra` | [GPT-6.3 Astra](https://openai.com/index/introducing-gpt-6-3-astra/) |
| Haiku | `claude-haiku-5-5` | [Anthropic model catalog](https://platform.claude.com/docs/en/models/overview) |
| Sonnet | `claude-sonnet-5-5` | [Anthropic model catalog](https://platform.claude.com/docs/en/models/overview) |
| Opus | `claude-opus-5-5` | [Anthropic model catalog](https://platform.claude.com/docs/en/models/overview) |

L, M, and H stand for `low`, `medium`, and `high`. In this session, the Codex agent model list shows all three levels for all four OpenAI models. Anthropic documents all three levels for each of its 5.5 models. [Anthropic effort documentation](https://platform.claude.com/docs/en/build-with-claude/effort). Claude Code requires at least 2.1.280 for Opus 5.5 and 2.1.284 for Sonnet 5.5, and recommends 2.1.293 or later for Haiku 5.5. Older Haiku 4.5 models lack configurable effort. Verify allowed models and the actual version before making a selection because aliases change. Confirm subscription access and whether the client passes the effort setting separately from checking the API catalog. [Claude Code model configuration](https://code.claude.com/docs/en/model-config).

## Evidence and its limits

- **Review.** CodeReviewBench checks 245 known bugs across 30 PRs in Kodus. At the time of review, Astra had 74.2% precision and 58.8% recall, Opus had 75.3% precision and 29.8% recall, and Sonnet had 83.5% precision and 26.9% recall. Luna had 4.5% recall. This supports choosing Astra when missed findings are costly. Opus 5.5 is the judge, the sample is small, and the table lists Sol version 6.1. Even the best result misses a substantial share of bugs. Independent verification of findings is outside the scope of the benchmark. [CodeReviewBench](https://codereviewbench.com/leaderboard).
- **Code.** In OpenAI's comparison, Astra and Opus scored 67.3% and 65.8%, respectively, on Terminal-Bench 4.1 and 48.4% and 46.9% on FrontierCode-AA 2.0. Both models are candidates for trials on difficult tasks. The small gap and lack of an uncertainty estimate leave their relative performance at M unresolved. In Anthropic's separate comparison on Terminal-Bench **4.0**, Sonnet scored 70.6%, Haiku 39.2%, and Luna 16.4%. This supports choosing Sonnet over Haiku for multi-step work. A direct comparison with the 4.1 scores is invalid. [OpenAI comparison](https://openai.com/index/introducing-gpt-6-3-astra/). [Anthropic comparison](https://www.anthropic.com/claude-haiku-5-5).
- **Screens.** MMMU-Pro and OSWorld 2.1 support Terra's strengths in visual analysis and interface work. On OSWorld, Terra at M outperforms the previous Terra at maximum effort. Start with M for an ordinary screenshot. Try H for complex diagrams. [MMMU-Pro and OSWorld 2.1](https://openai.com/index/introducing-gpt-6-1-terra/).
- **Documents.** On AA-Briefcase v1.1, Sonnet, Haiku, and Luna scored 1824, 1578, and 1336 points, respectively. This is indirect evidence for choosing Haiku for narrowly scoped text processing. On Harvey Legal Agent Benchmark-AA v1.1, Astra scored 17.5% and Opus 4.2%. Try Astra for complex comparisons across sources and continue to require citation verification. Legal tasks are weak predictors of code documentation quality. [AA-Briefcase v1.1](https://www.anthropic.com/claude-haiku-5-5). [Harvey Legal Agent Benchmark-AA v1.1](https://openai.com/index/introducing-gpt-6-3-astra/).
- **Repositories.** SWE-QA evaluates answers to questions about a repository. A local counterpart should verify the call path, references to definitions, and completeness of the list of affected components. Comparable results for the seven specified versions at the specified effort levels remain unestablished. [SWE-QA](https://arxiv.org/abs/2509.14635).
- **Tools.** Berkeley Function Calling Leaderboard and CAREFUL-Bench provide a starting point for evaluating sequences of tool calls. Check arguments, unnecessary actions, and side effects even when the final state is correct. Function calling support alone provides insufficient evidence of reliable orchestration. [Berkeley Function Calling Leaderboard](https://gorilla.cs.berkeley.edu/leaderboard.html). [CAREFUL-Bench](https://arxiv.org/abs/2611.02978).
- **Reasoning.** On Humanity’s Last Exam without tools, Sonnet scored 56.9% and Haiku 45.9%. These results transfer poorly to architecture decisions. Evaluate against real constraints, counterexamples, and rollback costs. The recommendation to use Sol M as the baseline follows the user's preference and the role of Sol in the model selection guide. The exact effort level and any advantage over Sonnet still need to be measured. [Humanity’s Last Exam without tools](https://www.anthropic.com/claude-haiku-5-5). [Model selection guide](https://developers.openai.com/api/docs/guides/model-selection).

## Decision table

Confidence applies to the choice of primary model. **Medium** means a closely related, specialized evaluation covers this version. **Low** means indirect evidence or a working hypothesis. No choice currently has high confidence. All effort levels, fallback equivalence, and gains from escalation require local verification. The last column gives a result check or an escalation condition.

| No. | Task | Primary | Fallback from another provider | Escalation | Confidence | Basis and verification |
|---|---|---|---|---|---|---|
| 1 | Find files and symbols | Luna L | Haiku L | Terra M | Low | Repositories. Start with text search and the symbol index, then resolve ambiguous references |
| 2 | Find documentation | Haiku M | Terra M | Sonnet M | Low | Documents. Verify the version and primary source |
| 3 | Extract structured data | Haiku M | Luna L | Terra M or Sonnet M | Low | Documents. Check the schema and look for missing fields. For scans, see No. 11 |
| 4 | Write commit messages | Luna L | Haiku L | Terra L | Low | Check against the staged diff and project rules |
| 5 | Formatting | Luna L | Haiku L | Terra M | Low | Use the standard formatter first. Escalate only if rules conflict |
| 6 | Compact context | Terra M | Haiku M | Sol M | Low | Documents. Preserve decisions, constraints, and pending actions |
| 7 | Write a PR description | Terra L | Haiku M | Sol M | Low | Verify behavior, risks, and the tests actually run |
| 8 | Write Jira issues | Terra M | Sonnet L | Sol M | Low | Check acceptance criteria and identify unknown requirements |
| 9 | Technical documentation | Terra M | Sonnet M | Sol H | Low | Documents. Run the examples and verify the interfaces |
| 10 | Analyze documents | Terra M | Sonnet M | Astra M | Low | Documents. When sources conflict, require page references |
| 11 | Analyze images and screenshots | Terra M | Sonnet M | Terra H | Medium | Screens. Verify small labels and coordinates |
| 12 | Explore a codebase | Ember H | Terra M or Sonnet M | Sol H | Low | Repositories. Reconstruct the call chain with files and line numbers |
| 13 | Analyze dependencies | Sol M | Sonnet M | Sol H | Low | Repositories. Check against the build graph and lockfile |
| 14 | Make mechanical code changes | Terra M | Haiku M | Sol M | Low | Code. Check types and verify that behavior is preserved |
| 15 | Write simple unit tests | Terra M | Haiku M | Sol M | Low | Code. Verify that the test detects an introduced bug |
| 16 | Make localized fixes | Sol L | Sonnet L | Sol M | Low | Code. Reproduce the failure before the fix and verify the result afterward |
| 17 | Implement an API | Sol M | Sonnet M | Sol H | Low | Code. Verify the contract and backward compatibility |
| 18 | SQL and migrations | Sol M | Sonnet M | Astra M | Low | Verify integrity, locking, and rollback on a copy of the data |
| 19 | Integration tests | Sol M | Sonnet M | Sol H | Low | Tools. Verify isolation and repeatability |
| 20 | Implement a feature | Sol M | Sonnet M | Sol H | Low | Code. Run acceptance scenarios and regression tests |
| 21 | Complex refactoring | Sol H | Sonnet H | Astra M | Low | Code. Compare behavior before and after at module boundaries |
| 22 | Routine review | Sol M | Sonnet M | Astra M | Low | Review. Require a failure scenario. For high risk, go directly to No. 23 |
| 23 | In-depth review | Astra M | Opus M | Expert | Medium | Review. Check for missed findings and false positives |
| 24 | Verify review findings | Sonnet M | Sol M | Opus M | Low | Review. Independently reproduce each material finding |
| 25 | Analyze logs | Terra M | Haiku M | Sol M | Low | Reconstruct the timeline from events and request IDs |
| 26 | Debugging | Sol M | Sonnet M | Sol H | Low | Code. Find a minimal reproducible example |
| 27 | Complex debugging | Astra M | Opus M | Opus H, then expert | Medium | Code. Use an experiment to test competing hypotheses. The Opus H step is a hypothesis |
| 28 | Analyze performance | Sol H | Sonnet H | Astra M | Low | Confirm the bottleneck by profiling and repeating measurements |
| 29 | Defensive security review | Astra M | Opus M | Expert | Low | Review. Manually verify security properties and disputed findings |
| 30 | Break down a task | Sol M | Sonnet M | Sol H | Low | Reasoning. Check dependencies and where changes overlap |
| 31 | Design a component | Sol H | Sonnet H | Astra M | Low | Reasoning. Check interface boundaries and invariants |
| 32 | Architecture | Astra M | Opus M | Expert | Low | Reasoning. Record alternatives and the cost of changing the decision |
| 33 | Design a system | Astra M | Opus M | Expert | Low | Reasoning. Check load calculations and failure scenarios |
| 34 | Critique architecture | Opus M | Astra M | Expert | Low | Reasoning. Look for counterexamples to the initial assumptions |
| 35 | Plan a complex implementation | Sol H | Sonnet H | Astra M | Low | Repositories. Check delivery order, migrations, and rollback |
| 36 | Orchestrate a session | Sol M | Sonnet M | Sol H | Low | Tools. Escalate only the analysis of a difficult decision and keep the same coordinator |

## How to apply the table

When OpenCode Go is off or disabled for row 12, Terra Medium is the primary and Sonnet Medium is the fallback.

1. First check user constraints, subscription access without paid overages, permissions, data sharing, tools, and context size. Use standard speed, exclude Fable, and cap automatic Astra selection at M. If the required mode is unavailable, rule out the candidate and state the reason. Any substitution with a more expensive model must be explicit.
2. Use the fallback when the primary model is unavailable. Shift work in advance only between verified equivalents, taking into account the remaining quota and time to reset for both windows. When limits are unknown, keep the primary route until there is an explicit signal. API prices and benchmark results expressed in dollars do not measure subscription usage.
3. Escalate once if a specific check still fails after resolving environment errors. When a row lists two models, use the first one that is available and hasn't been tried at the same or higher effort. Pass along the original task, current diff, verification results, and unresolved question. If the escalation candidate is unavailable, has already been used, or offers no expected advantage after the fallback, stop and describe the unresolved problem. “Expert” marks the limit of automation and means handing the result to a person. For No. 27, Opus H provides one second opinion before human review. The cited code benchmarks show similar results for Opus and Astra, so any gain from this step still needs to be measured. A quota shortage alone is insufficient grounds to repeat a check with another provider under the escalation rule.
4. For Nos. 24 and 34, choose a provider different from the author's when an independent opinion is needed. If independence is required and a second provider is unavailable, make that explicit. A local test is sufficient for a simple clarification. Small design decisions fall under No. 31. Nos. 32–34 cover tasks with significant system-wide consequences.
5. First use your own examples to test the uncertain choices between Sol L and M for review, Terra M and H for code exploration, and Sonnet M and Sol M for orchestration. Use identical repository snapshots and instructions, and record client and model versions, available tools, quality, elapsed time, and measurable usage. Change one variable at a time. Reassess equivalence after a version or toolset change.
