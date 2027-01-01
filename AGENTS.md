# Solipaw project guidance

## Scope and boundaries

- [Electron](apps/electron/) owns the local workbench, desktop processes and browser data. [Site](apps/site/) is the static GitHub Pages website. [Cloud](apps/cloud/) owns the Dashboard, Payload and APIs. [Admin](apps/cloud/admin/) owns the separate operations UI. See [architecture](docs/architecture.md) for cross-package or workflow changes.
- Validate input and permissions at trusted boundaries. Keep browser data and credentials local unless a feature explicitly requires transfer. Only public installers, kernel archives and release metadata belong in GitHub Releases.
- MVP assumes one account unless the design specifies otherwise. Remove replaced contracts, capabilities and UI completely, without compatibility fields, adapters or fallback parsing. Never import from the `legacy` directory.
- Bump and rebuild local SQLite on schema changes. Preserve browser profiles and sign-ins. Cloud PostgreSQL has a frozen baseline. Append migrations to `DATABASE_SCHEMA_VERSIONS` and verify with `apps/cloud/tests/migrations.test.ts`. Deployed data cleanup requires an explicit one-time decision.

## Contracts

- Update shared contracts before callers. Bump `DESKTOP_CONTRACT_VERSION` for removed or renamed procedures and breaking changes to shape or meaning. Additions keep the version. Cloud deploys first. Raise `MIN_CLIENT_CONTRACT_VERSION` only if older clients cannot fail cleanly with `ClientOutdatedError` (preload bridge, core port handshake or `ShellState`).
- Version authoring tools independently of the desktop contract. Verify protocol changes with their Electron tests.
- Use `@solipaw/ui` for Cloud and Electron. Add primitives with `pnpm --filter @solipaw/ui ui:add <component>`.

## Acceptance

- Keep deterministic work in code.
- Reproduce authoring bugs by task shape in Lab and verify the general fix. Keep turn prompts shape-independent and site knowledge in the `site-skills` directory. Use fictional examples across task types. Moving a decision requires updating the agent kernel decision table (§2) and running the Lab task-shape evaluation.
- Changes to `python-runtime/` or turn prompts require `uv run pytest` in `python-runtime/` and updated Lab and real-model evidence. Report evaluation floors without blocking. Mark gateway errors and budget exhaustion as waiting.
- Run browser tests headless at the test boundary only. Report real-kernel tests as unrun when `SOLIPAW_TEST_BROWSER_EXECUTABLE` is unset. Check agent guidance with `node scripts/check-agent-docs.mjs`.
