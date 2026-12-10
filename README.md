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
| Maven                      | `dependencyManagement` (including profiles and imported BOMs) across the `pom.xml` reactor             |
| Gradle                     | `force`, `strictly`/`!!`, `constraints`, `platform`/`enforcedPlatform`, and dependency substitutions   |
| Bazel (rules_jvm_external) | `maven.install`/`maven.artifact`/`maven.override` tags and `maven_install` in `MODULE.bazel`/WORKSPACE |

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

Preview Java tracking:

```sh
pastoralist --path pom.xml --dry-run
pastoralist --path build.gradle.kts --dry-run
pastoralist --path MODULE.bazel --dry-run
```

Java records use the `Maven` ecosystem and `group:artifact` names. Managed Maven
versions and forced Gradle or Bazel versions are overrides; BOMs, platforms and
Gradle constraints are constraints; Bazel `version_conflict_policy = "pinned"`
artifacts are pins; Gradle substitutions and Bazel `override`/`override_targets`
are sources. Bazel reads local `load()` labels and uses `maven_install.json` to name
transitive dependents. Maven and Gradle have no lockfile dependency graph, so their
usage is reported as unknown. Build files stay unchanged. Java security checks,
fixes, best-case selection, and removal remain unsupported, as do Gradle version
catalogs and Bazel module overrides such as `single_version_override`.

> [!IMPORTANT]
> **JavaScript and Java in the same folder: `package.json` wins.** When a folder has
> both `package.json` and a Java build file (`pom.xml`, `build.gradle(.kts)`,
> `settings.gradle(.kts)`, `MODULE.bazel` or `WORKSPACE`) and you run `pastoralist`
> without `--path`, Pastoralist tracks `package.json` only and ignores the Java build.
> Existing JavaScript projects that also build with Maven, Gradle or Bazel (for
> example a Spring Boot app with a bundled frontend) keep working unchanged, including
> `postinstall` runs. To track the Java build in that folder, pass its file:
>
> ```sh
> pastoralist --path pom.xml
> ```
>
> Java records are written to `.pastoralistrc`. Once that file exists, later
> `package.json` runs share it: Java entries are kept and npm entries are written
> there, tagged `"ecosystem": "npm"`, the same way Python projects share it. A folder
> with both a Python manifest and a Java build file has no default; pass `--path`.

See the [package-manager reference](https://jeffry.in/pastoralist/docs/api-reference/#other-package-managers) for details.

## Thanks

Shout out to [Mardin](https://github.com/mardinyadegar) for the conversation, insight, and
pairing around this topic.

Made by [@yowainwright](https://github.com/yowainwright). [MIT](./LICENSE), 2022-2026.
