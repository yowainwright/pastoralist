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

Pastoralist gives you more control by giving you more control and security over your dependencies.
It does this by managing your project's [overrides](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#overrides) with context.

Pastoralist stores override context: when they were added, why they are there, and what still depends on them.
It gives you easily accessible information about dependencies updates and helps you [manage security fixes](https://jeffry.in/pastoralist/docs/security/) and override [updates automatically](https://jeffry.in/pastoralist/docs/setup/).

---

## Override Tracking

This project depends on `express`, which depends on `qs`. Running `npx pastoralist` adds the lines marked with `+`:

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

Learn more [about it](https://jeffry.in/pastoralist/docs/).

---

## Quick Start

From your project root:
P

```sh
npm install pastoralist --global
pastoralist
```

Pastoralist records what uses your existing overrides.

See the [setup guide](https://jeffry.in/pastoralist/docs/setup/) for previews, install hooks, and workspaces.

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

## Other Supported Package Managers

| Package manager            | Where Pastoralist reads overrides                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------ |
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
| Gradle                     | Forces, strict versions, constraints, platforms and substitutions in Groovy and Kotlin builds          |

Preview Python tracking:

```sh
pastoralist --path pyproject.toml --dry-run
pastoralist --path requirements.txt --dry-run
pastoralist --path .condarc --dry-run
```

Python records distinguish overrides, constraints, pins, and sources. Only overrides
count toward `overrideCount`. Native inputs stay unchanged; the appendix is JSON
`.pastoralistrc` unless `appendixSource` selects another JSON file. uv/PDM workspaces
share root declarations and retain member attribution. Poetry and Pipenv are
recognized without treating dependencies or lock versions as overrides. Python
security checks, fixes, best-case selection, and removal remain unsupported.
The standalone binary includes Python tracking without requiring an installed
Node.js, Python, or native package manager.

Preview a Maven project and its declared modules with `pastoralist --path pom.xml --dry-run`.
To track just one child and its local parents, run
`pastoralist --root . --path child/pom.xml --dry-run` from their common root.
Maven tracking runs offline and requires an explicit path.

Preview Gradle with `pastoralist --path settings.gradle.kts --dry-run`.
You can also select `settings.gradle`, `build.gradle` or `build.gradle.kts`.
Pastoralist reads local files without running Gradle.

See the [package-manager reference](https://jeffry.in/pastoralist/docs/api-reference/#other-package-managers) for details.

## Thanks

Shout out to [Mardin](https://github.com/mardinyadegar) for the conversation, insight, and
pairing around this topic.

Made by [@yowainwright](https://github.com/yowainwright). [MIT](./LICENSE), 2022-2026.
