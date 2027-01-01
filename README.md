# <img src="apps/site/mark.svg" width="34" alt=""> SoliPaw

A local-first AI browser agent with isolated profiles, per-task approvals and Excel export.

[简体中文](README.zh-CN.md) · [Quick start](#quick-start) · [Example](docs/quickstart.md) · [Contributing](CONTRIBUTING.md) · [Issues](https://github.com/solinker/solipaw-agent/issues)

![SoliPaw collects four products across two pages and identifies two low-stock items](docs/images/catalog.png)

*Desktop app running the [inventory example](docs/quickstart.md) with fictional data and scripted model replies.*

## Quick start

Requires [Node.js 24.18.0](.node-version) and [pnpm 11.1.1](package.json).

```sh
git clone https://github.com/solinker/solipaw-agent.git
cd solipaw-agent
pnpm install --frozen-lockfile
pnpm dev:electron
```

Choose **Skip sign-in and use locally**. No Cloud setup or database server is required.

- **Try it without a model.** Enable **File Tools** in **Agent plugins**. In **New conversation → Files**, open [inventory.csv](examples/inventory.csv). The preview shows four rows, starting with `001`.
- **Run a browser task.** [Collect two pages and export low-stock items](docs/quickstart.md) using Chrome, Edge or Chromium and a model that supports streaming and tool calls. The optional m159 fingerprint browser requires online authorization.

## Permissions

The agent can open the first URL directly. You approve page reads and can take over the browser. File imports stay local. Your model provider receives chat context and approved snapshots, and may receive column names, group names and statistics when you authorize analysis.

[Architecture](docs/architecture.md) · [Plugin development](docs/plugin-development.md) · [Integrations](integrations/README.md) · [Security](SECURITY.md)

## License

[MIT](LICENSE) covers SoliPaw source code, including Cloud, Admin and deployment scripts. [Moltskin](packages/engine/catalog/Moltskin-LICENSE) and [Google Sans](apps/electron/src/renderer/public/brand/google-sans-OFL.txt) retain their own licenses.
