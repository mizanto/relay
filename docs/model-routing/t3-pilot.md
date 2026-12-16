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
| Fixes review | routine_review (independent of Anthropic) | Sol Medium | Sol Medium | gpt-6.2-sol (confirmed by Relay) | yes | 0 | route, started, t3_result | 0 | unknown |

Observed model and elapsed time come from the local Codex and Claude session logs, not from Relay. Relay did not receive the model: the parent sent a plain `passed` report without calling `task_status`, so no `executedModel` reached the model check, and the `starting` response from `delegate_task` always has `executedModel: null`. From the next run, the parent follows the `t3_result` rule in [the setup guide](t3-setup.md).

The fixes review is the first row where Relay received the model: `task_status` returned `executedModel: gpt-6.2-sol`, and Relay answered `observedModel: confirmed`.
