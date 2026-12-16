# T3 pilot scorecard

One row per delegated task. No task text or account data. These rows count toward the [earlier pilot](../plans/2026-12-15-t3-router.md#iteration-5-pilot), which still needs image, document, and architecture examples.

## Iteration 1 of the [simplification plan](../plans/2026-12-16-relay-simplification-and-opencode-go.md)

| Task | Category | Expected route | Actual route | Observed model | First check passed | Escalations | Relay calls | Manual interventions | Elapsed |
|---|---|---|---|---|---|---|---|---|---|
| 1.1 | technical_documentation | Terra Medium | Terra Medium | gpt-6.1-terra | yes | 0 | route, started, passed | 0 | 2m42s |
| 1.2 | mechanical_changes | Terra Medium | Terra Medium | gpt-6.1-terra | yes | 0 | route, started, passed | 0 | 2m31s |
| 1.3 | localized_fix | Sol Low | Sol Low | gpt-6.2-sol | yes | 0 | route, started, passed | 0 | 3m46s |
| 1.4 | implement_feature | Sol Medium | Sol Medium | gpt-6.2-sol | yes | 0 | route, started, passed | 0 | 3m45s |
| Review | routine_review (independent of OpenAI) | Sonnet Medium | Sonnet Medium | claude-sonnet-5-5 | yes | 0 | route, started, passed | 0 | 2m32s |
| Fixes review | routine_review (independent of Anthropic) | Sol Medium | Sol Medium | gpt-6.2-sol (confirmed by Relay) | yes | 0 | route, started, t3_result | 0 | 2m08s |

Observed model and elapsed time come from the local Codex and Claude session logs, not from Relay. Relay did not receive the model: the parent sent a plain `passed` report without calling `task_status`, so no `executedModel` reached the model check, and the `starting` response from `delegate_task` always has `executedModel: null`. From the next run, the parent follows the `t3_result` rule in [the setup guide](t3-setup.md).

The fixes review is the first row where Relay received the model: `task_status` returned `executedModel: gpt-6.2-sol`, and Relay answered `observedModel: confirmed`.

## Iteration 2 of the simplification plan

| Task | Category | Expected route | Actual route | observedModel | Check passed | Escalations | Relay calls | Manual interventions | Elapsed |
|---|---|---|---|---|---|---|---|---|---|
| 2.1 | implement_feature | Sol Medium | Sol Medium (`gpt-6.2-sol`) | confirmed | yes | 0 | route, started, t3_result | Parent retried two rejected report payloads | 4m36s |
| 2.2 | implement_feature | Sol Medium | Sol Medium (`gpt-6.2-sol`) | confirmed | yes | 0 | route, started, t3_result | 0 | 4m58s |
| 2.3 | mechanical_changes | Terra Medium | Terra Medium (`gpt-6.1-terra`) | confirmed | no | 1 | route, started, t3_result | 0 | 2m10s |
| 2.3 escalation | mechanical_changes | Sol Medium | Sol Medium (`gpt-6.2-sol`) | confirmed | yes | 0 | started, t3_result | 0 | 2m18s |
| Review | in_depth_review (independent of OpenAI) | Opus Medium | Opus Medium (`claude-opus-5-5`) | confirmed | yes | 0 | route, started, t3_result | 0 | 2m09s |

Elapsed times are child runtimes from T3. The parent used `task_status` to obtain each executed model. Relay 0.1.0 accepted `started` at sequence 1 and `t3_result` at sequence 2. The escalation reused the 2.3 decision at sequences 3 and 4. Relay confirmed all five models and reported zero occupied slots after the review.

The first 2.3 check found nine fixture failures after Ember entered the shipped policy. The Sol escalation updated both fixtures and the full check passed. The review found no opt-in bypass. It found a missing Sonnet retry with Go off and a path for misconfigured paid model IDs. It also flagged project path aliases. The parent reproduced and fixed all three, then verified the fixes offline. This iteration used five children, bringing the total to 11 of 12.
