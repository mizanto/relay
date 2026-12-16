# Relay

Relay is a subscription-aware model router for coding agents. Its routing policy chooses a model and reasoning effort for each task and defines when to switch providers or escalate for quality.

## Project status

Relay recommends routes from a local policy and model catalog. It can prepare delegation arguments for T3 Code when the project and billing checks pass. [Run the local router](docs/model-routing/t3-router.md#running-the-local-router).

## Documentation

- [Research and architecture](docs/model-routing/README.md)
- [Model routing policy](docs/model-routing/policy.md)
- [Routing scope review](docs/model-routing/scope-review.md) and [joint implementation plan](docs/plans/2026-12-16-routing-and-go.md)
- [OpenCode Go research and three-subscription proposal](docs/model-routing/opencode-go/README.md)
- [Relay simplification and OpenCode Go plan](docs/plans/2026-12-16-relay-simplification-and-opencode-go.md)
- [MVP plan and evaluation](docs/model-routing/mvp.md)
- [T3 Code router design (draft)](docs/model-routing/t3-router.md)
- [T3 Code router implementation plan](docs/plans/2026-12-15-t3-router.md)
- [T3 live checks](docs/model-routing/t3-live-checks.md)
- [Local MCP setup for T3](docs/model-routing/t3-setup.md)
- [Repository instructions for coding agents](AGENTS.md)

Licensed under the [Apache License 2.0](LICENSE).
