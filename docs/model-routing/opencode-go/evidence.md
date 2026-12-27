# OpenCode Go model evidence

Research snapshot · 16 December 2026 · Claude 5.6 results added 27 December 2026 · [Design](README.md) · [Proposed routes](routes.md) · [Evaluation](pilot.md)

## Catalog and rates

A credential-free GET of the [OpenCode Go catalog](https://opencode.ai/inference/go/v1/models) returned 39 entries. The table covers all 32 chat IDs. Exclude decision models (`jev-1.14`, `gemini-decision-1`, `gemini-decision-2`, `gpt-6-luna-decision`) and embeddings (`text-embedding-3-small`, `qwen3-embedding-8b`, `gemini-embedding-2`) from delegation. A public listing says nothing about a particular workspace's access.

Use the exact ID after `opencode-go/`. Both DeepSeek V4.1 aliases resolve to `deepseek/deepseek-v4.1-flash-1214` today. Record canonical ID and last update on refresh. All chat entries advertise tools and text input. I, V, A and P add image, video, audio and PDF. S indicates advertised structured output. Check individual MIME types at dispatch. Reasoning codes are none, minimal, low, medium, high, xhigh and max abbreviated N, Mi, L, M, H, X and Max. ± indicates a toggle, B a budget control, and “unspecified” means reasoning support without enumerated levels. These are service capabilities. T3 must independently advertise each selected variant.

Prices in USD per million text tokens are uncached input / cache read / output at base rates. Limits are model-only monthly list dollars on Go / Go Plus. Last column estimates Go monthly percentage for an illustrative 100k uncached + 900k cached reads + 20k output across turns, without peak, write or context surcharges.

| ID | Context / output tokens | Extra inputs | S | Reasoning | Prices | Limits | Go % |
|---|---:|---|---|---|---|---|---:|
| `deepseek-v4.1-flash` | 1000000 / 384000 | I | yes | L H Max | 0.15 / 0.003 / 0.6 | 100 / 200 | 0.030 |
| `deepseek-v4-pro` | 1000000 / 384000 | — | yes | H Max | 0.66 / 0.022 / 1.98 | 15 / 60 | 0.836 |
| `glm-5.3` | 1000000 / 131072 | — | yes | L H Max | 1.4 / 0.26 / 4.4 | 200 / 400 | 0.231 |
| `grok-4.7` | 500000 / 500000 | I | yes | L M H X | 2 / 0.5 / 6 | 15 / 60 | 5.133 |
| `muse-spark-1.2-contributor` | 1048576 / 131072 | I V A P | yes | Mi L M H X | 0.1 / 0.002 / 0.2 | 60 / 120 | 0.026 |
| `muse-spark-1.3-contributor` | 1048576 / 131072 | I V A P | yes | Mi L M H X | 0.1 / 0.002 / 0.2 | 60 / 120 | 0.026 |
| `glm-5.3-flash` | 1000000 / 131072 | I V | yes | L H Max | 0.15 / 0.03 / 0.5 | 60 / 180 | 0.087 |
| `gpt-5.6-luna` | 1050000 / 128000 | I P | yes | N L M H X Max | 0.2 / 0.02 / 1.2 | 15 / 60 | 0.413 |
| `gpt-6-luna` | 1050000 / 128000 | I P | yes | N L M H X Max | 0.1 / 0.01 / 0.5 | 15 / 60 | 0.193 |
| `claude-haiku-5-5` | 1000000 / 128000 | I P | yes | L M H X Max ± | 0.1 / 0.01 / 0.5 | 15 / 60 | 0.193 |
| `kimi-k3` | 1048576 / 1048576 | I V | yes | Max | 3 / 0.3 / 15 | 15 / 60 | 5.800 |
| `mimo-v2.6-flash` | 1048576 / 131072 | I V A | — | unspecified | 0.14 / 0.0028 / 0.28 | 60 / 120 | 0.037 |
| `mimo-v2.6-pro` | 1048576 / 131072 | I V A | — | unspecified | 0.435 / 0.003625 / 0.87 | 15 / 60 | 0.428 |
| `minimax-m3` | 1000000 / 131072 | I V | — | ± | 0.3 / 0.06 / 1.2 | 60 / 180 | 0.180 |
| `minimax-m3.1-flash` | 1000000 / 524288 | I V | — | L M H X Max | 0.15 / 0.015 / 0.6 | 20 / 80 | 0.202 |
| `qwen3.8-max` | 1000000 / 131072 | I V | yes | L M X ± B | 2 / 0.25 / 6 | 15 / 60 | 3.633 |
| `qwen3.8-flash` | 1000000 / 131072 | I V | yes | L M X ± B | 0.15 / 0.016 / 0.47 | 30 / 90 | 0.129 |
| `qwen3.7-plus` | 1000000 / 65536 | I V | — | ± B | 0.4 / 0.04 / 1.6 | 60 / 180 | 0.180 |
| `kimi-k3.1-pro` | 1048576 / 1048576 | I V | yes | L H Max | 2 / 0.2 / 10 | 60 / 120 | 0.967 |
| `iceman-contributor-free` | 262144 / 131072 | — | — | unspecified | 0 / 0 / 0 | free | — |
| `gemini-4-argon` | 1048576 / 65536 | I V A P | yes | L M H | 4 / 0.2 / 20 | 15 / 60 | 6.533 |
| `hy4` | 1048576 / 65536 | I | — | N H | 0.834 / 0.042 / 2.501 | 60 / 240 | 0.285 |
| `qwen4-max` | 1000000 / 262144 | I V | yes | L H X ± B | 1.5 / 0.075 / 4.5 | 15 / 60 | 2.050 |
| `longcat-2.5` | 1000000 / 262144 | I | — | ± | 0.3 / 0.006 / 1.2 | 60 / 240 | 0.099 |
| `step-5` | 1000000 / 65536 | I V | yes | L M H X Max | 1 / 0.1 / 2.7 | 60 / 180 | 0.407 |
| `hy4-flash` | 1048576 / 65536 | I | yes | N H | 0.07 / 0.003 / 0.281 | 100 / 200 | 0.015 |
| `beam-contributor` | 1048576 / 131072 | — | yes | L M H X Max | 0 / 0 / 0 | free | — |
| `glm-5.4` | 1000000 / 131072 | I P | yes | L H Max | 1.4 / 0.26 / 4.4 | 15 / 60 | 3.080 |
| `minimax-m4` | 1000000 / 262144 | I V | — | L M H X Max | 0.8 / 0.05 / 3.1 | 15 / 60 | 1.247 |
| `subq-savant-1.4-free` | 4194304 / 4194304 | I P | yes | L H Max | 0 / 0 / 0 | free | — |
| `muse-ember-1.1` | 1048576 / 270000 | I V P | yes | Mi L M H X Max | 0.07 / 0.002 / 0.35 | 60 / 240 | 0.026 |
| `deepseek-v4.1-flash-fast` | 1000000 / 384000 | I | yes | L H Max ± | 0.3 / 0.006 / 1.2 | 20 / 80 | 0.297 |

For list cost C and model limit L, estimate monthly percentage points as 100 C/L. Sum across calls using each call's L. One Go list dollar on GLM-5.3 consumes 0.5 points, versus 6.67 on GLM-5.4. Go Plus quadruples the fee but only doubles Flash 1214 capacity. Recompute from the current catalog. DeepSeek pricing includes a 2× multiplier weekdays 01–04 and 06–10 UTC. Apply context overrides per request, including the 100k Haiku and 272k Luna thresholds. Account for separately priced cache writes (e.g. K3.1 Pro $2/M), media and misses after handoff. [Inference accounting](https://opencode.ai/docs/console/api/inference) includes reasoning within output. Count it once. Compare predictions with actual allowance and window deltas, never with API spend alone.

HY4 Flash is an attractive cost control. At equal workload its Go share is lower than Ember's. GLM-5.3 Flash is another inexpensive control when DeepSeek is unavailable. GLM-5.3 has actual OpenCode evidence but long runs. The newer 5.4 costs over 13 times the allowance at equal base workload. M4 and K3.1 Pro default to max per catalog, so pin a tested variant. Reserve Kimi for review experiments. Qwen3.8 Flash deserves a structured extraction trial before the more expensive Max variants. Neither Qwen nor MiniMax has established a benefit over the shortlist here. Do not select fast, free, contributor or training-dependent endpoints automatically. Apply the stricter workspace and [Go privacy rules](https://opencode.ai/docs/console/go/) even when the metadata flags look permissive.

## A · Engineering and repository questions

Independent Artificial Analysis Coding Agent Index v2.1 component scores, rounded as displayed. Sources are [Codex and Muse Code](https://artificialanalysis.ai/agents/coding-agents/comparisons/codex-vs-muse-code), [DSH and OpenCode](https://artificialanalysis.ai/agents/coding-agents/comparisons/deepseek-harness-vs-opencode) and [Claude Code and OpenCode](https://artificialanalysis.ai/agents/coding-agents/comparisons/claude-code-vs-opencode). FC denotes FrontierCode-AA 2.0, TB Terminal-Bench 4.1 and QA SWE-Atlas-QnA-AA. Times and total tokens are per task across the suite. Unless a section gives another date, both live leaderboards in this document were read on 16 December 2026. Individual publication dates were unavailable. Harness patch versions and run variance remain unknown.

| Model | Harness and effort | FC | TB | QA | Time | Tokens |
|---|---|---:|---:|---:|---:|---:|
| GPT-6 Luna | Codex max | 24 | 15 | 38 | 23.5m | 10.1M |
| GPT-6.1 Terra | Codex max | 41 | 51 | 54 | 28.1m | 14.4M |
| GPT-6.2 Sol | Codex low | 28 | 41 | 42 | 7.2m | 1.31M |
| GPT-6.2 Sol | Codex medium | 36 | 49 | 50 | 8.4m | 2.28M |
| GPT-6.2 Sol | Codex high | 38 | 54 | 51 | 10.6m | 2.96M |
| GPT-6.3 Astra | Codex medium | 40 | 63 | 47 | 8.1m | 897k |
| Claude Haiku 5.5 | Claude Code max | 23 | 32 | 34 | 1.3h | 12.4M |
| Claude Sonnet 5.5 | Claude Code max with default fallback | 39 | 66 | 64 | 1.4h | 26.4M |
| Claude Opus 5.5 | Claude Code max with default fallback | 44 | 65 | 66 | 1.1h | 15.9M |
| Muse Ember 1.1 | Muse Code max | 28 | 49 | 61 | 20.3m | 12.9M |
| DeepSeek V4.1 Flash 1214 | DSH max | 29 | 54 | 63 | 19.4m | 15.7M |
| GLM-5.3 | OpenCode max | 21 | 40 | 59 | 52.8m | 17.7M |

**QA** supports trialling Ember against Terra on bounded exploration. Its context size alone would be weak evidence. Test citations, omitted dependencies and repeated reads. **TB** supports a Flash trial against Sol Low for reproducible fixes and against Haiku for tests. **FC** cautions against replacing Sol Medium for whole features. Flash used nearly seven times Sol Medium's tokens and over twice the time in these systems. Cache reuse could change the economics considerably. The [December 14 update](https://api-docs.deepseek.com/news/news261214/) makes older Flash scores unsafe proxies. Different tools, fallback, effort and context management confound all cross-agent comparisons. No row measures T3 at the proposed Go settings.

### Claude 5.6 update, 27 December 2026

[Claude Code and Codex comparison](https://artificialanalysis.ai/agents/coding-agents/comparisons/claude-code-vs-codex), Artificial Analysis Coding Agent Index v2.1, read on 27 December 2026. FC, TB and QA are the same benchmark versions as above. Cost is the estimated API price per task. The 5.5 rows remain for comparison.

| Model | Effort | Index | FC | TB | QA | API $ per task | Minutes |
|---|---|---:|---:|---:|---:|---:|---:|
| Claude Opus 5.6 | high | 59 | 54 | 65 | 58 | 2.06 | 18.2 |
| Claude Opus 5.6 | medium | 58 | 53 | 63 | 57 | 1.64 | 14.9 |
| Claude Opus 5.5 | medium | 47 | 26 | 54 | 60 | 1.88 | 17.4 |
| Claude Sonnet 5.6 | high | 54 | 51 | 58 | 52 | 1.00 | 17.6 |
| Claude Sonnet 5.6 | medium | 50 | 43 | 57 | 51 | 0.66 | 15.4 |
| Claude Sonnet 5.6 | low | 48 | 43 | 54 | 48 | 0.51 | 12.9 |
| Claude Sonnet 5.5 | medium | 29 | 12 | 34 | 42 | 0.63 | 11.1 |
| GPT-6.3 Astra | medium | 50 | 40 | 63 | 47 | 1.05 | 8.1 |
| GPT-6.2 Sol | high | 47 | 38 | 54 | 51 | 0.76 | 10.6 |
| GPT-6.2 Sol | medium | 45 | 36 | 49 | 50 | 0.57 | 8.4 |
| GPT-6.2 Sol | low | 37 | 28 | 41 | 42 | 0.33 | 7.2 |

Limits:

- Claude models ran in Claude Code and OpenAI models in Codex, so model and harness effects can't be separated. The source gives no uncertainty or run counts. API dollars don't measure subscription usage.
- [CodeReviewBench](https://codereviewbench.com/leaderboard) had no Opus 5.6 or Sonnet 5.6 result on this date. The 5.5 review scores below don't carry over to 5.6.
- The Opus escalation for document analysis (policy row 10) rests on Harvey LAB 2.0 Elo [published by Anthropic](https://www.anthropic.com/claude-opus-5-6): Opus 5.6 2219, Sonnet 5.6 2109 and Astra 1996. The page reports each model's highest effort, not Medium. This is weak evidence for general document work.
- Policy rows 28, 30, 31, 35 and 36 are indirect transfers from coding results.

## R · Finding defects

[CodeReviewBench](https://codereviewbench.com/leaderboard), independent Kodus balanced single-agent mode, 30 PRs, 245 known defects, Opus 5.5 judge. No numbered release, per-run time or total token count provided in the table. Effort unspecified except Luna at vendor default. Values are precision / recall percentages.

| Model | P / R | Model | P / R |
|---|---|---|---|
| GPT-6.3 Astra | 74.2 / 58.8 | Kimi K3.1 Pro | 75.2 / 51.8 |
| Claude Sonnet 5.5 | 83.5 / 26.9 | Muse Ember 1.1 | 56.3 / 42.0 |
| Claude Opus 5.5 | 75.3 / 29.8 | DeepSeek V4.1 Flash 1214 | 66.2 / 37.5 |
| GPT-6 Luna | 84.6 / 4.5 | GLM-5.3 | 74.8 / 35.1 |
| DeepSeek V4 Pro | 70.7 / 23.7 | GLM-5.3 Flash | 69.4 / 30.6 |

The table is the 16 December reading. On 27 December precision was unchanged for these models, but recall was up to 1.2 points lower: Astra 57.6, Kimi 50.8, Ember 41.2, Opus 5.5 29.2 and Sonnet 5.5 26.4.

Astra and Kimi recall intervals overlap (49.8–68.5 and 45.3–59.0). Kimi warrants a routine review pilot. Its missed defects still require independent checks. Luna's precision masks low coverage. The board's Sol is 6.1. Exclude it from comparisons to 6.2. None of these scores validate security sign-off or verification of another reviewer's findings.

## D · Other capabilities and evidence gaps

Retain the [baseline document, visual and reasoning evidence](../policy.md#evidence-and-its-limits). The [Haiku comparison](https://www.anthropic.com/claude-haiku-5-5) favors Sonnet and Haiku over Luna on AA-Briefcase v1.1. [Terra's visual evaluations](https://openai.com/index/introducing-gpt-6-1-terra/) support keeping screenshot analysis there. These are vendor signals. [Meta's December methodology](https://research.meta.ai/static/muse-ember-1-1-evaluation-methodology) uses max effort and a document sandbox. Schema support, grounding, accurate summaries and diagram reading need separate tests at the proposed effort.

No matched evidence established parity in the target stack from [SWE-bench](https://www.swebench.com/), [Terminal-Bench](https://www.tbench.ai/?efforts=all&version=4.1), [CodeRabbit](https://www.coderabbit.ai/blog/why-users-shouldnt-choose-their-own-llm-models-choice-is-not-always-good) or [BFCL](https://gorilla.cs.berkeley.edu/leaderboard.html). Keep harness-specific results separate. Measure invalid arguments, retries and unnecessary operations directly. Architecture, planning, behavior-preserving refactoring, synthesis and orchestration remain low-confidence transfers even with good terminal scores.
