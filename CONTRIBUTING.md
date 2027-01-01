# Contributing to SoliPaw

English and Chinese are welcome. 欢迎用中文提问、反馈和提交 PR。

## Share feedback

[Open an issue](https://github.com/solinker/solipaw-agent/issues/new/choose) with the task you tried,
what happened and what you expected. For a bug, include steps, your OS and the app version or
commit. A small fictional CSV or a short sequence of clicks can make a report easy to reproduce.

Remove secrets and personal data from examples, logs and screenshots. Never attach a browser
profile, a real customer file or a pairing code. For suspected vulnerabilities, follow
[SECURITY.md](SECURITY.md) before posting anything publicly.

## Make a change

1. Fork and clone the repository. Follow the [README](README.md) to install dependencies.
2. Create a branch for one change. A corrected instruction, a translation or a regression test
   makes a useful first PR. For browser, file or data features, start with the
   [plugin guide](docs/plugin-development.md). See the [architecture](docs/architecture.md)
   for changes across packages.
3. Run checks for the area you changed from the repository root. For a bug fix, reproduce it
   first and check the same steps after the fix.
4. Open a pull request against `main`. Explain the change, link any related issue and list what
   you tested, including any checks you couldn't run.

## Choose a check

| Area                | Command                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| Documentation       | Check the links and try the instructions. Run `node scripts/check-agent-docs.mjs` for agent guidance. |
| Table operations    | `pnpm --filter @solipaw/task-data test` runs without a browser or model.                              |
| Agent and plugins   | `pnpm test:agents`                                                                                    |
| Desktop             | `pnpm test:electron`                                                                                  |
| TypeScript and lint | `pnpm check`                                                                                          |

Some browser tests skip without a configured executable. The [CI workflow](.github/workflows/ci.yml)
uses headless Google Chrome for agent tests. See [Browser Use](packages/browser-use/README.md#验收)
for the separate Chrome and m159 checks.
