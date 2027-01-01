<p align="center">
  <img src="https://raw.githubusercontent.com/yowainwright/pastoralist/main/app/public/favicon.svg" alt="Pastoralist icon" width="50" />
</p>

# Pastoralist

[![Socket Badge][socket-badge]][socket-package] [![npm version][npm-version-badge]][npm-package]
[![npm downloads](https://img.shields.io/npm/dm/pastoralist.svg)](https://www.npmjs.com/package/pastoralist)
![CI](https://github.com/yowainwright/pastoralist/actions/workflows/ci.yml/badge.svg)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/yowainwright/pastoralist/badge)](https://scorecard.dev/viewer/?uri=github.com/yowainwright/pastoralist)
[![codecov](https://codecov.io/gh/yowainwright/pastoralist/branch/main/graph/badge.svg)](https://codecov.io/gh/yowainwright/pastoralist)

[npm-package]: https://www.npmjs.com/package/pastoralist
[npm-version-badge]: https://img.shields.io/npm/v/pastoralist.svg
[socket-badge]: https://badge.socket.dev/npm/package/pastoralist/latest
[socket-package]: https://socket.dev/npm/package/pastoralist

Pastoralist tracks dependency overrides and patches. The appendix records known dependents and any reason you add.

Pastoralist gives you more control over your project's dependencies by giving you an [override](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#overrides) appendix.

This appendix is distilled down to a simple object providing you with current and historical context into any dependencies which must be tracked outside of your project's normal install, update, or maintenance flow.

With pastoralist you have easy, even automatic, access to [security](https://jeffry.in/pastoralist/docs/security/) updates, and instant information about patches, or anomaly dependencies; dependencies which could seem randomly pinned, are patched, or do not receive updates.

---

## Pastoralist provides you with easy to read tracking for dependency anomalies

For exammple, if a project depends on `express`, which depends on `qs`.<br>
Running `npx pastoralist` adds the following pastoralist object:

```diff
 {
   "name": "shepherd-cli",
   "dependencies": {
     "express": "4.18.2"
   },
   "overrides": {
     "qs": "6.11.2"
+  },
+  "pastoralist": {
+    "appendix": {
+      "qs@6.11.2": {
+        "dependents": {
+          "shepherd-cli": "qs (required by express)"
+        },
+        "ledger": {
+          "addedDate": "2026-10-16"
+        }
+      }
+    }
   }
 }
```

This provides you with context into the overrides and way it's there. If Pastoralist detects that the `qs` override is no longer needed the override can be automatically removed.

In this way, you can view Pastoralist as your tracking assistant for minor vendor security issues or dependency anomaly so that you, your agent and your team can feel confident about addressing dependency issues and knowing what's going on with them currently and historically with minimal to no effort.

Learn more [about it](https://jeffry.in/pastoralist/docs/).

---

## Quick Start

Install the CLI.

```sh
npm install pastoralist --global
# Or install the standalone binary with Homebrew.
brew install yowainwright/tap/pastoralist
```

Preview tracking from your project root.

| Project                 | Preview command                               |
| ----------------------- | --------------------------------------------- |
| npm, pnpm, Yarn, or Bun | `pastoralist --dry-run`                       |
| Go module               | `pastoralist --path go.mod --dry-run`         |
| Go workspace            | `pastoralist --path go.work --dry-run`        |
| Rust / Cargo            | `pastoralist --path Cargo.toml --dry-run`     |
| Python with uv or PDM   | `pastoralist --path pyproject.toml --dry-run` |
| Maven                   | `pastoralist --path pom.xml --dry-run`        |

Go and Cargo tracking require the native tool on `PATH`. Go reports usage as unknown. Cargo reports usage when it verifies the locked graph offline. See the [setup guide](https://jeffry.in/pastoralist/docs/setup/) for where the appendix is saved and how to select other manifests.

---

## CLI API

Update override tracking:

```sh
pastoralist
```

See the [CLI reference](https://jeffry.in/pastoralist/docs/api-reference/#cli) for all commands and options.

## Node.js API

Install locally with `npm install pastoralist`, then preview tracking from a script:

```js
import { resolveJSON, update } from "pastoralist";

const path = "./package.json";
const config = resolveJSON(path);
if (!config) throw new Error(`Could not read ${path}`);

update({ config, path, dryRun: true });
```

See the [Node.js API reference](https://jeffry.in/pastoralist/docs/api-reference/#nodejs-api) for options and exports.

## Supported Package Managers

Pastoralist tracks these override declarations, pins, and sources. JavaScript projects also support security scanning and unused override removal.

| Package manager            | Where Pastoralist reads overrides                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------ |
| npm                        | `overrides` in `package.json`                                                                          |
| pnpm                       | `overrides` in `pnpm-workspace.yaml` (the default for pnpm 11+), or `pnpm.overrides` in `package.json` |
| yarn                       | `resolutions` in `package.json`                                                                        |
| bun                        | `overrides` in `package.json`                                                                          |
| uv                         | `tool.uv.override-dependencies` in `pyproject.toml`                                                    |
| PDM                        | `tool.pdm.resolution.overrides` in `pyproject.toml`                                                    |
| pip / pip-tools            | Explicitly selected requirements files, local includes, constraints, and exact pins                    |
| Conda / Mamba / Micromamba | Explicitly selected RC `pinned_packages` or `conda-meta/pinned`                                        |
| Pixi                       | PyPI dependency overrides in `pixi.toml` or `pyproject.toml`, scoped by environment/platform           |
| Hatch                      | Environment sources and source inheritance; option overrides remain configuration                      |
| Maven                      | Managed dependencies and imported BOMs in a selected `pom.xml`, its local parents and declared modules |
| Go Modules                 | `replace` directives in a selected `go.mod` or `go.work` and its listed modules                        |
| Rust / Cargo               | Effective `[patch]` declarations from the workspace root `Cargo.toml` and Cargo configuration          |

See the [package-manager reference](https://jeffry.in/pastoralist/docs/api-reference/#other-package-managers) for details.

## Thanks

Shout out to [Mardin](https://github.com/mardinyadegar) for the conversation, insight, and
pairing around this topic.

Made by [@yowainwright](https://github.com/yowainwright). [MIT](./LICENSE), 2022-2026.
