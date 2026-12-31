# Contributing to Pastoralist

Start with one behavior a user can observe. Describe the input, the result you expect, and which files must stay untouched. For example, after an npm refresh, a Maven entry should still have its original note.

## The appendix

The appendix normalizes dependency overrides from different package managers into one format. Use the same ledger fields across managers. Expanded entries record the date in `ledger.addedDate` and a supplied reason in `ledger.reason`. Store manager-specific details, such as the source manifest, in `native`.

| Storage                                                        | Appendix location                 |
| -------------------------------------------------------------- | --------------------------------- |
| Inline in `package.json`                                       | `pastoralist.appendix`            |
| `.pastoralistrc`, `.pastoralistrc.json`, or `pastoralist.json` | Top-level `appendix`              |
| A JSON file selected by `appendixSource`                       | Top-level `appendix` in that file |

Set `appendixSource` inside the `pastoralist` object in `package.json`, or at the top level of a standalone config or a JavaScript config export. For example, `"appendixSource": "config/ledger.json"` stores the appendix in `config/ledger.json` relative to the configuration root. See the [configuration examples](../app/src/content/docs/configuration.mdx#workspace-paths-and-external-sources).

### Designing config support

Let users keep the same `pastoralist` object in the format their project already uses. When adding JSON, YAML, or TOML sources, use the same validation and appendix code and reuse the dependencies already in the project. Discover dedicated Pastoralist config files automatically and let users point the CLI at shared files such as `mise.toml`.

For structured data files, write the appendix back into the selected file and preserve unrelated settings and comments. Honor `appendixSource` when the user chooses a separate destination. For settings supplied by a Makefile or TypeScript config, keep the generated appendix in a separate data file.

## Add a package manager or language

Use the same contract for each manager. Read declarations from the native manifest and configuration, use the lockfile or resolved dependency graph to establish usage, and save the result in the shared appendix.

1. **Define and test project selection.** Identify the manifest, configuration files, and workspace root. Support plain `pastoralist` for an unambiguous project and `--path` for explicit selection. Test mixed projects so the new manager preserves existing input choices. Start with a failing CLI integration test.
2. **Read effective declarations.** Reuse the existing loader and parsers. Match the native tool’s workspace, inheritance, and configuration precedence. Preserve declaration kind, source, scope, and package identity, including aliases or qualifiers that distinguish entries. Keep types, runtime validation, and the JSON schema in sync.
3. **Verify usage.** Match each declaration to the resolved package using its full identity. Report used or unused when the evidence supports it. If lock or graph evidence is missing, stale, or ambiguous, keep readable declarations with usage marked unknown and report the reason. Test verified usage and the unknown fallback.
4. **Save through the existing appendix writer.** Honor `appendixSource`, use stable declaration keys, and retain notes and other managers’ entries. Test a first save, a repeat save, and a refresh after removing a declaration. Check that a normal run writes only to the selected appendix destination and that previews and rejected inputs write nothing. Use the existing guard for tracking-only managers.
5. **Compare with the native tool.** Use the same fixture with the real manager in a pinned Docker image. Compare effective declarations and any claimed usage with native output. Exercise the built CLI and standalone binary, and wire the fixture into the existing runners. Record the versions, commands, expected and observed results, and any gaps. [CLI and Docker testing](../tests/e2e/README.md)
6. **Document the supported behavior.** Update CLI help, the README, and the API reference with selection examples, native tool requirements, supported declarations, and usage limits.

### File map

| Area                        | Where to work                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manager reader              | Put manifest, configuration, and lockfile readers in `src/mgrs/<manager>/`. Use the existing ecosystem directory where one exists. See [Go](../src/mgrs/go/) and [PDM](../src/mgrs/py/pdm/).                                                                                                                                                                                                                                                                        |
| Discovery and loading       | [src/config/index.ts](../src/config/index.ts) selects CLI inputs. The [JavaScript registry](../src/mgrs/index.ts) and [Python loader](../src/mgrs/py/index.ts) select managers within those ecosystems.                                                                                                                                                                                                                                                             |
| Shared types and validation | [src/mgrs/types.ts](../src/mgrs/types.ts) defines the manager and declaration types. Update [src/types.ts](../src/types.ts), [src/config/validation/](../src/config/validation/), and [src/schema.json](../src/schema.json) when the public appendix shape or accepted values change.                                                                                                                                                                               |
| Usage and appendix          | Reuse [src/core/dep-tracker/](../src/core/dep-tracker/) for usage, [src/core/update/index.ts](../src/core/update/index.ts) for appendix updates, and [src/mgrs/utils.ts](../src/mgrs/utils.ts) for declaration keys and the tracking guard.                                                                                                                                                                                                                         |
| CLI and unit tests          | Add public behavior cases to [tests/integration/e2e-cli.test.ts](../tests/integration/e2e-cli.test.ts). Put unit tests under [tests/unit/](../tests/unit/) and mirror the source path.                                                                                                                                                                                                                                                                              |
| Native fixtures and runners | Put the fixture in `tests/e2e/fixtures/<manager>/`, the pinned image in `tests/e2e/Dockerfile.<manager>`, and the comparison in `tests/e2e/scripts/test-<manager>.sh`. Register it in [Compose](../tests/e2e/docker-compose.yml) and the [Docker](../tests/e2e/scripts/run-e2e-tests.sh) and [binary](../tests/e2e/scripts/test-binary.sh) runners. Update [package scripts](../package.json) or [CI](workflows/ci.yml) if the fixture needs a separate invocation. |
| User-facing docs            | Update [CLI help](../src/cli/parser/constants.ts), the [README](../README.md#supported-package-managers), and the [API reference](../app/src/content/docs/api-reference.mdx#other-package-managers).                                                                                                                                                                                                                                                                |

## Set up locally

Use Node 26 and the pnpm version pinned in [package.json](../package.json). From the repository root, run

```sh
pnpm run setup
```

This installs the root and docs dependencies, sets up the lint tools, builds Pastoralist and runs unit tests.

Full validation and binary tests also need `go` and Cargo 1.100.1 on `PATH`.

```sh
rustup toolchain install 1.100.1 --profile minimal
RUSTUP_TOOLCHAIN=1.100.1 pnpm run validate
```

After `pnpm install`, run `pnpm run setup:tools` to install just the lint tools. The [installer](../scripts/lint/tools.ts) downloads [pinned releases](../scripts/lint/tools.json) of fs-lint, ShellCheck, shfmt and shellcheck-legibility for macOS and Linux on x64 and ARM64. The first install needs network access and `tar` with gzip support. On Linux, fs-lint requires glibc 2.34 or newer. The installer verifies SHA-256 checksums and keeps each platform’s binaries in `.cache/lint-tools/<os>-<arch>/`.

Run `pnpm run lint:paths` before adding tests. It sets up fs-lint automatically. Write Node scripts under `scripts/` in TypeScript. The path check rejects `.mjs` files there. `pnpm run lint:shell` sets up the three shell tools. Both checks reuse verified files offline.

## Commit authorship

Review the changes and make your own commits. Keep human co-authors. Leave AI agents out of author, committer and co-author fields and omit generated credit lines such as `Generated with Claude Code`. You can discuss tools in the subject or body. Dependabot and GitHub Actions are allowed.

The [commit check](../scripts/setup/commit-attribution.ts) recognizes known names, email addresses and credit lines. It cannot identify who operated Git under a human identity. It rejects matching commits without editing the message. Run `pnpm exec jiti scripts/setup/install-hooks.ts` to refresh the managed hooks. The [PR check](workflows/ci.yml) examines every commit introduced by a pull request targeting `main`.

## Use test-driven development (TDD)

Work through one behavior at a time.

1. **Red.** Add a test through the public interface. Run it before changing the implementation. Confirm the assertion fails for the expected reason. If it already passes, check the premise and whether the test reaches the behavior.
2. **Green.** Make the smallest change that satisfies the requirement. Run the same test unchanged.
3. **Refactor.** Simplify the code, rerun the test and check related behavior. Then start the next case.

Extend the unit test that mirrors the source file. For example, `src/core/appendix/index.ts` maps to `tests/unit/core/appendix/index.test.ts`. Put scenario names in test cases. Use integration tests for behavior across modules or repository configuration. Check that the relevant [test scripts](../package.json) run the test.

Try a focused example from [the CLI suite](../tests/integration/e2e-cli.test.ts).

```sh
pnpm run test:setup --test --test-name-pattern='maven: preview beside npm' tests/integration/e2e-cli.test.ts
```

Read the assertions before drawing conclusions. This test passes when preview succeeds **and the write is refused**. A claim about saving shared entries needs a successful write and a check of the saved file.

## Preserve the evidence

- Never delete, skip, exclude, or weaken tests to make a change pass. Get maintainer agreement before changing expected behavior. Explain the old and new expectations in the pull request.
- A failing regression test is a useful contribution. Keep it reproducible, show the failure and mark the fix incomplete.
- When splitting a feature, map the original tests to their replacements. Call out every missing or deferred behavior. A passing suite alone cannot establish feature parity.
- Challenge assumptions, including your own. If you disagree, cite the evidence. Put a minimal runnable counterexample in `$PWD/tmp/` and share the command, expected result and actual result. If you cannot reproduce the claim, say so. Correct unsupported claims promptly and explain what changed.
- Git ignores `tmp/`. Include a small, sanitized example in the PR or promote it to a regression test so another contributor can run it.

## Prove the change

For writes, inspect the destination, repeat the command and verify unrelated entries and notes survive. Check that previews and errors leave files unchanged. For package manager semantics, compare the same fixture with the real tool in a pinned Docker image. Record the versions and any differences. See [CLI and Docker testing](../tests/e2e/README.md).

Run the relevant checks from the repository root.

```sh
pnpm run format
pnpm run validate
```

For CLI changes, build the CLI and exercise the affected end-to-end and standalone binary cases. Follow the [security policy](SECURITY.md) for sensitive reports.

In the [pull request](PULL_REQUEST_TEMPLATE.md), include the revision, expected behavior, reproduction command, failure before the fix and observed result afterward. List failed, skipped or excluded checks and what remains unverified. Separate assumptions from results. Review any tool-generated changes against the same evidence.
