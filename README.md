# Relay

Relay is a subscription-aware model router for coding agents. Its routing policy chooses a model and reasoning effort for each task and defines when to switch providers or escalate for quality.

## Project status

Relay can recommend a route from a local policy and model catalog. The first integration targets T3 Code, with a shared policy designed to support Codex and Claude Code adapters later. [Run the local dry run](docs/model-routing/t3-router.md#running-the-local-dry-run).

## Documentation

- [Research and architecture](docs/model-routing/README.md)
- [Model routing policy](docs/model-routing/policy.md)
- [MVP plan and evaluation](docs/model-routing/mvp.md)
- [T3 Code router design (draft)](docs/model-routing/t3-router.md)
- [T3 Code router implementation plan](docs/plans/2026-12-15-t3-router.md)
- [T3 live checks](docs/model-routing/t3-live-checks.md)
- [Repository instructions for coding agents](AGENTS.md)

Licensed under the [Apache License 2.0](LICENSE).
