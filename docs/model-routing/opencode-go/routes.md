# Three-subscription routing proposal

Review draft · 16 December 2026 · [Current policy](../policy.md) · [Evidence](evidence.md) · [Promotion gates](pilot.md)

This is the target for controlled comparisons. Keep the current policy until each change passes its own gate. For a disabled or ineligible Go route, remove that cell and preserve the relative order of the two incumbents. Keep original escalation rules until promotion. Small, low-risk tasks stay local unless independence is required. Respect explicit selections and project transfer restrictions. Avoid moving a task when reconstructing parent context costs more than the expected saving.

L/M/H mean low/medium/high. Luna, Terra, Sol and Astra use ChatGPT Plus. Haiku, Sonnet and Opus use Claude Pro. Exact incumbent IDs are in the [model key](../policy.md#models-covered). Go uses Ember (`opencode-go/muse-ember-1.1`), Flash (`opencode-go/deepseek-v4.1-flash`, 1214 only) and Kimi (`opencode-go/kimi-k3.1-pro`). Each Go level is an experiment contingent on the exact lowercase T3 variant and effective configuration. No inferred medium, silent default, fast alias, Fable, paid path or Astra above M.

Fallback columns rank available subscriptions before dispatch. After launch allow one confirmed availability switch total. A failed check permits one stronger eligible escalation for the unresolved part only, skipping prior equal or higher settings. Preserve the three-attempt ceiling. Expert means stop for human review. A dagger marks a manual advisory alternative only. If both incumbents are unavailable on those rows, wait or obtain expert review. Never transfer control of a running parent.

Evidence keys point into [the comparison](evidence.md). QA, TB and FC are the three A components, R is balanced review, D is baseline evidence or a gap, and cost uses the catalog workload. Confidence applies to primary choice. Medium indicates relevant specialized evidence. Low includes all Go transfers because harness and effort differ. Fall back to the existing primary for unbounded, high-risk or uncheckable variants of a proposed Go pilot.

| No. | Task | Primary | Fallback 1 | Fallback 2 | Escalation | Confidence | Evidence and rationale | Verification |
|---|---|---|---|---|---|---|---|---|
| 1 | Find files and symbols | Ember L | Luna L | Haiku L | Terra M | Low | QA, cheap symbol lookup | Start with text search and the symbol index, then resolve ambiguous references |
| 2 | Find documentation | Ember L | Haiku M | Terra M | Sonnet M | Low | QA, bounded source search | Verify the version and primary source |
| 3 | Extract structured data | Haiku M | Luna L | Ember M | Terra M or Sonnet M | Low | D, keep known schema baseline | Check the schema and look for missing fields. For scans, see No. 11 |
| 4 | Write commit messages | Luna L | Haiku L | Ember L | Terra L | Low | Cost, avoid handoff | Check against the staged diff and project rules |
| 5 | Formatting | Luna L | Haiku L | Ember L | Terra M | Low | Cost, deterministic tools first | Use the standard formatter first. Escalate only if rules conflict |
| 6 | Compact context | Terra M | Haiku M | Ember M | Sol M | Low | D, lost constraints are costly | Preserve decisions, constraints, and pending actions |
| 7 | Write a PR description | Ember M | Terra L | Haiku M | Sol M | Low | QA, diff-grounded prose | Verify behavior, risks, and the tests actually run |
| 8 | Write Jira issues | Terra M | Sonnet L | Ember M | Sol M | Low | D, ambiguous requirements | Check acceptance criteria and identify unknown requirements |
| 9 | Technical documentation | Terra M | Sonnet M | Ember H | Sol H | Low | D, interface accuracy | Run the examples and verify the interfaces |
| 10 | Analyze documents | Terra M | Sonnet M | Ember H | Astra M | Low | D, cross-source grounding | When sources conflict, require page references |
| 11 | Analyze images and screenshots | Terra M | Sonnet M | Ember H | Terra H | Medium | D, visual benchmark | Verify small labels and coordinates |
| 12 | Explore a codebase | Ember H | Terra M | Sonnet M | Sol H | Low | QA, strong repository signal | Reconstruct the call chain with files and line numbers |
| 13 | Analyze dependencies | Sol M | Sonnet M | Flash H | Sol H | Low | QA, verify graph completeness | Check against the build graph and lockfile |
| 14 | Make mechanical code changes | Flash L | Terra M | Haiku M | Sol M | Low | TB, deterministic diff | Check types and verify that behavior is preserved |
| 15 | Write simple unit tests | Flash H | Terra M | Haiku M | Sol M | Low | TB, mutation oracle | Verify that the test detects an introduced bug |
| 16 | Make localized fixes | Flash H | Sol L | Sonnet L | Sol M | Low | TB, bounded red-to-green change | Reproduce the failure before the fix and verify the result afterward |
| 17 | Implement an API | Sol M | Sonnet M | Flash H | Sol H | Low | FC, contract risk | Verify the contract and backward compatibility |
| 18 | SQL and migrations | Sol M | Sonnet M | Flash H † | Astra M | Low | D, irreversible data risk | Verify integrity, locking, and rollback on a copy of the data |
| 19 | Integration tests | Sol M | Sonnet M | Flash H | Sol H | Low | TB, stateful tools | Verify isolation and repeatability |
| 20 | Implement a feature | Sol M | Sonnet M | Flash H | Sol H | Low | FC, stronger implementation evidence | Run acceptance scenarios and regression tests |
| 21 | Complex refactoring | Sol H | Sonnet H | Flash H † | Astra M | Low | FC, multi-file invariants | Compare behavior before and after at module boundaries |
| 22 | Routine review | Kimi H | Sol M | Sonnet M | Astra M | Low | R, high recall candidate | Reproduce findings and audit missed defects. Use 23 for high risk |
| 23 | In-depth review | Astra M | Opus M | Kimi H † | Expert | Medium | R, strongest recall signal | Check for missed findings and false positives |
| 24 | Verify review findings | Sonnet M | Sol M | Kimi H | Opus M | Low | R, separate reproduction | Independently reproduce each material finding |
| 25 | Analyze logs | Ember M | Terra M | Haiku M | Sol M | Low | QA, bounded timeline | Reconstruct the timeline from events and request IDs |
| 26 | Debugging | Sol M | Sonnet M | Flash H | Sol H | Low | TB, interactive diagnosis | Find a minimal reproducible example |
| 27 | Complex debugging | Astra M | Opus M | Flash H † | Opus H, then expert | Medium | TB, multiple hypotheses | Use an experiment to test competing hypotheses. The Opus H step is a hypothesis |
| 28 | Analyze performance | Sol H | Sonnet H | Flash H † | Astra M | Low | D, measurement design | Confirm the bottleneck by profiling and repeating measurements |
| 29 | Defensive security review | Astra M | Opus M | Kimi H † | Expert | Low | R, security coverage unknown | Manually verify security properties and disputed findings |
| 30 | Break down a task | Sol M | Sonnet M | Flash H | Sol H | Low | QA, cross-file dependencies | Check dependencies and where changes overlap |
| 31 | Design a component | Sol H | Sonnet H | Kimi H † | Astra M | Low | D, interface trade-offs | Check interface boundaries and invariants |
| 32 | Architecture | Astra M | Opus M | Kimi H † | Expert | Low | D, durable decisions | Record alternatives and the cost of changing the decision |
| 33 | Design a system | Astra M | Opus M | Kimi H † | Expert | Low | D, failure analysis | Check load calculations and failure scenarios |
| 34 | Critique architecture | Opus M | Astra M | Kimi H † | Expert | Low | D, independent counterargument | Look for counterexamples to the initial assumptions |
| 35 | Plan a complex implementation | Sol H | Sonnet H | Flash H † | Astra M | Low | FC, sequencing risk | Check delivery order, migrations, and rollback |
| 36 | Orchestrate a session | Sol M | Sonnet M | Flash H † | Sol H | Low | D, preserve parent context | Escalate only the analysis of a difficult decision and keep the same coordinator |

## Trial order

Start with 1, 2 and 12 on already separate read-only jobs. Add 7 and 25 on approved, sanitized inputs. For 14–16 require a clean isolated snapshot, a machine-checkable result and explicit permission for Global processing. Keep 22 in blind shadow comparison until recall and false-positive gates pass. Never make a review independent merely by switching who pays. If a candidate authored the change, filter by the [independence rule](README.md#identity-and-independence) before ranking.
