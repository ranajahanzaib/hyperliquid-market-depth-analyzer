# Contributing

Contributions to DepthLens are welcome. Use GitHub issues for bug reports and feature proposals, and submit changes as pull requests.

## Development setup

Install the Rust and Node.js toolchains, enable pnpm through Corepack, and follow the [root README](README.md) to install dependencies and start the application.

Before opening a pull request, run:

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm --filter web lint
pnpm typecheck
pnpm --filter web test
pnpm --filter web build
```

Changes that alter analytical calculations should include deterministic tests and a methodology update. Documentation should distinguish observed source data from estimates and preserve the project's stated data limitations.

## Pull requests

Include a concise summary, the reason for the change, and relevant verification results. Note any changes to configuration, data format, API behavior, or deployment requirements. Do not include downloaded market data, credentials, or local environment files.
