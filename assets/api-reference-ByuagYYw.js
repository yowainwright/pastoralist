import{a as e}from"./motion-B9BBAFO9.js";var t=e();function n(e){let n={a:`a`,blockquote:`blockquote`,code:`code`,h2:`h2`,h3:`h3`,li:`li`,p:`p`,pre:`pre`,strong:`strong`,table:`table`,tbody:`tbody`,td:`td`,th:`th`,thead:`thead`,tr:`tr`,ul:`ul`,...e.components},{ScrollyCode:r}=n;return r||i(`ScrollyCode`,!0),(0,t.jsxs)(t.Fragment,{children:[(0,t.jsx)(n.p,{children:`Pastoralist provides a CLI and a Node.js API.`}),`
`,(0,t.jsxs)(n.p,{children:[`Store project settings in `,(0,t.jsx)(n.code,{children:`package.json`}),` or an external config file.
See `,(0,t.jsx)(n.a,{href:`/docs/configuration`,children:`Configuration`}),` for formats and precedence.`]}),`
`,`
`,(0,t.jsx)(n.h2,{id:`cli`,children:`CLI`}),`
`,(0,t.jsx)(n.p,{children:`Each command and option below has a direct link. The walkthroughs use fixed fixture versions.`}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist`,children:(0,t.jsx)(n.code,{children:`pastoralist`})}),`
`,(0,t.jsx)(n.p,{children:`Update the override appendix for the project in the current directory.`}),`
`,(0,t.jsx)(r,{example:`tracking`}),`
`,(0,t.jsxs)(n.h3,{id:`--help-and---version`,children:[(0,t.jsx)(n.code,{children:`--help`}),` and `,(0,t.jsx)(n.code,{children:`--version`})]}),`
`,(0,t.jsx)(n.p,{children:`Print CLI help or the installed package version.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --help
npx pastoralist --version # -v
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist-doctor`,children:(0,t.jsx)(n.code,{children:`pastoralist doctor`})}),`
`,(0,t.jsxs)(n.p,{children:[`Run a read-only setup and override health check. This command enables dry-run
summary mode and does not modify `,(0,t.jsx)(n.code,{children:`package.json`}),`.`]}),`
`,(0,t.jsx)(r,{example:`doctor`}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---path-path`,children:(0,t.jsx)(n.code,{children:`pastoralist --path <path>`})}),`
`,(0,t.jsxs)(n.blockquote,{children:[`
`,(0,t.jsxs)(n.p,{children:[`Type: `,(0,t.jsx)(n.strong,{children:(0,t.jsx)(n.code,{children:`string`})}),`
Default: auto-detect the project manifest`]}),`
`]}),`
`,(0,t.jsxs)(n.p,{children:[`Select `,(0,t.jsx)(n.code,{children:`package.json`}),`, a supported Python manifest, a requirements file, Conda pins,
`,(0,t.jsx)(n.code,{children:`pom.xml`}),` or a Gradle build or settings file.
Maven and Gradle require an explicit path. If the directory contains both
a JavaScript project and a Python project, pass the path to the one you want to track.
If uv and PDM both claim the Python manifest, Pastoralist reports an ambiguity before writing.`]}),`
`,(0,t.jsxs)(n.p,{children:[`Alias: `,(0,t.jsx)(n.code,{children:`-p`}),`.`]}),`
`,(0,t.jsx)(r,{example:`path`}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---deppaths-paths`,children:(0,t.jsx)(n.code,{children:`pastoralist --depPaths [paths...]`})}),`
`,(0,t.jsxs)(n.blockquote,{children:[`
`,(0,t.jsxs)(n.p,{children:[`Type: `,(0,t.jsx)(n.strong,{children:(0,t.jsx)(n.code,{children:`string[]`})}),`
Default: unset`]}),`
`]}),`
`,(0,t.jsxs)(n.p,{children:[`Read dependency data from multiple `,(0,t.jsx)(n.code,{children:`package.json`}),` files using glob patterns.`]}),`
`,(0,t.jsxs)(n.p,{children:[`Alias: `,(0,t.jsx)(n.code,{children:`-d`}),`.`]}),`
`,(0,t.jsx)(r,{example:`workspaces`}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---ignore-patterns`,children:(0,t.jsx)(n.code,{children:`pastoralist --ignore [patterns...]`})}),`
`,(0,t.jsxs)(n.blockquote,{children:[`
`,(0,t.jsxs)(n.p,{children:[`Type: `,(0,t.jsx)(n.strong,{children:(0,t.jsx)(n.code,{children:`string[]`})}),`
Default: `,(0,t.jsx)(n.code,{children:`[]`})]}),`
`]}),`
`,(0,t.jsx)(n.p,{children:`Exclude files matching glob patterns.`}),`
`,(0,t.jsx)(r,{example:`ignore`}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---root-root`,children:(0,t.jsx)(n.code,{children:`pastoralist --root <root>`})}),`
`,(0,t.jsxs)(n.blockquote,{children:[`
`,(0,t.jsxs)(n.p,{children:[`Type: `,(0,t.jsx)(n.strong,{children:(0,t.jsx)(n.code,{children:`string`})}),`
Default: derived from `,(0,t.jsx)(n.code,{children:`--path`}),` or the current working directory`]}),`
`]}),`
`,(0,t.jsx)(n.p,{children:`Set the root directory for all operations.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --root ../my-project # -r ../my-project
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist-init`,children:(0,t.jsx)(n.code,{children:`pastoralist init`})}),`
`,(0,t.jsx)(n.p,{children:`Initialize configuration with the guided setup. The wizard can configure
workspace paths, security scanning, and where the configuration should be saved.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist init
`})}),`
`,(0,t.jsxs)(n.p,{children:[`Aliases: `,(0,t.jsx)(n.code,{children:`pastoralist init config`}),`, `,(0,t.jsx)(n.code,{children:`pastoralist --init config`}),`.`]}),`
`,(0,t.jsx)(n.p,{children:`When run, this will:`}),`
`,(0,t.jsxs)(n.ul,{children:[`
`,(0,t.jsxs)(n.li,{children:[`Detect `,(0,t.jsx)(n.code,{children:`workspaces`}),` entries from `,(0,t.jsx)(n.code,{children:`package.json`})]}),`
`,(0,t.jsxs)(n.li,{children:[`Prompt for `,(0,t.jsx)(n.code,{children:`depPaths: "workspace"`}),` or custom package globs`]}),`
`,(0,t.jsx)(n.li,{children:`Offer security provider and severity threshold setup`}),`
`,(0,t.jsxs)(n.li,{children:[`Save configuration to `,(0,t.jsx)(n.code,{children:`package.json`}),` or a supported config file`]}),`
`]}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---init-agent-skill`,children:(0,t.jsx)(n.code,{children:`pastoralist --init agent-skill`})}),`
`,(0,t.jsxs)(n.p,{children:[`Install the bundled Pastoralist agent skill into `,(0,t.jsx)(n.code,{children:`.agents/skills/pastoralist`}),`.`]}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist init agent-skill
`})}),`
`,(0,t.jsxs)(n.p,{children:[`Alias: `,(0,t.jsx)(n.code,{children:`pastoralist --init agent-skill`}),`.`]}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---interactive`,children:(0,t.jsx)(n.code,{children:`pastoralist --interactive`})}),`
`,(0,t.jsx)(n.p,{children:`Review security findings and choose which fixes to apply.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --checkSecurity --interactive
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---debug`,children:(0,t.jsx)(n.code,{children:`pastoralist --debug`})}),`
`,(0,t.jsx)(n.p,{children:`Enable detailed debug output.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --debug
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---dry-run`,children:(0,t.jsx)(n.code,{children:`pastoralist --dry-run`})}),`
`,(0,t.jsx)(n.p,{children:`Preview changes to project files. Security providers may still write caches.`}),`
`,(0,t.jsx)(r,{example:`dryRun`}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---outputformat-json`,children:(0,t.jsx)(n.code,{children:`pastoralist --outputFormat json`})}),`
`,(0,t.jsx)(n.p,{children:`Return machine-readable output for CI or custom tooling.`}),`
`,(0,t.jsx)(n.p,{children:`JSON output is a single result object.`}),`
`,(0,t.jsx)(r,{example:`json`}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---styleguide`,children:(0,t.jsx)(n.code,{children:`pastoralist --styleguide`})}),`
`,(0,t.jsxs)(n.p,{children:[`Open an interactive radio menu for exploring the Pastoralist DX components
without changing project configuration. Use the arrow keys and Enter to choose
a demo. In the prompt demo, Space toggles choices, `,(0,t.jsx)(n.code,{children:`a`}),` selects all, `,(0,t.jsx)(n.code,{children:`n`}),` selects
none, and Esc cancels.`]}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --styleguide
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---quiet`,children:(0,t.jsx)(n.code,{children:`pastoralist --quiet`})}),`
`,(0,t.jsx)(n.p,{children:`Quiet mode for CI pipelines. Outputs minimal text and uses exit codes.`}),`
`,(0,t.jsxs)(n.ul,{children:[`
`,(0,t.jsx)(n.li,{children:`Exit 0: No vulnerabilities found`}),`
`,(0,t.jsxs)(n.li,{children:[`Exit 1: Vulnerabilities detected, or a run error (including provider errors with `,(0,t.jsx)(n.code,{children:`--strict`}),`)`]}),`
`]}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --quiet --checkSecurity # -q --checkSecurity
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---summary`,children:(0,t.jsx)(n.code,{children:`pastoralist --summary`})}),`
`,(0,t.jsx)(n.p,{children:`Display metrics after run.`}),`
`,(0,t.jsx)(r,{example:`summary`}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---setup-hook`,children:(0,t.jsx)(n.code,{children:`pastoralist --setup-hook`})}),`
`,(0,t.jsxs)(n.p,{children:[`Add Pastoralist to your `,(0,t.jsx)(n.code,{children:`postinstall`}),` script automatically.`]}),`
`,(0,t.jsx)(r,{example:`hook`}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---remove-unused`,children:(0,t.jsx)(n.code,{children:`pastoralist --remove-unused`})}),`
`,(0,t.jsx)(n.p,{children:`Remove overrides that no package in your project depends on. When Pastoralist detects unused overrides during a run, it suggests this flag.`}),`
`,(0,t.jsx)(r,{example:`cleanup`}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---checksecurity`,children:(0,t.jsx)(n.code,{children:`pastoralist --checkSecurity`})}),`
`,(0,t.jsx)(n.p,{children:`Enable security vulnerability scanning.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --checkSecurity
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---securityprovider-provider`,children:(0,t.jsx)(n.code,{children:`pastoralist --securityProvider <provider...>`})}),`
`,(0,t.jsxs)(n.p,{children:[`Choose one or more security providers. Supported values are `,(0,t.jsx)(n.code,{children:`osv`}),`, `,(0,t.jsx)(n.code,{children:`github`}),`,
`,(0,t.jsx)(n.code,{children:`npm`}),`, `,(0,t.jsx)(n.code,{children:`snyk`}),`, `,(0,t.jsx)(n.code,{children:`socket`}),`, and `,(0,t.jsx)(n.code,{children:`spektion`}),`.`]}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --checkSecurity --securityProvider osv
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---securityprovidertoken-token`,children:(0,t.jsx)(n.code,{children:`pastoralist --securityProviderToken <token>`})}),`
`,(0,t.jsx)(n.p,{children:`Pass a provider token without writing it to config. Prefer environment variables
for committed workflows.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --checkSecurity --securityProvider github --securityProviderToken "$GITHUB_TOKEN"
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---hasworkspacesecuritychecks`,children:(0,t.jsx)(n.code,{children:`pastoralist --hasWorkspaceSecurityChecks`})}),`
`,(0,t.jsx)(n.p,{children:`Include workspace package manifests in security scans when workspaces are
configured.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --checkSecurity --hasWorkspaceSecurityChecks
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---forcesecurityrefactor`,children:(0,t.jsx)(n.code,{children:`pastoralist --forceSecurityRefactor`})}),`
`,(0,t.jsx)(n.p,{children:`Automatically apply available fixes for transitive dependencies. Direct dependency
updates require interactive approval.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --checkSecurity --forceSecurityRefactor
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---strict`,children:(0,t.jsx)(n.code,{children:`pastoralist --strict`})}),`
`,(0,t.jsx)(n.p,{children:`Exit with an error if vulnerabilities remain or the provider cannot complete the scan.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --checkSecurity --strict
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---cache-dir-path`,children:(0,t.jsx)(n.code,{children:`pastoralist --cache-dir <path>`})}),`
`,(0,t.jsxs)(n.blockquote,{children:[`
`,(0,t.jsxs)(n.p,{children:[`Type: `,(0,t.jsx)(n.strong,{children:(0,t.jsx)(n.code,{children:`string`})}),`
Default: `,(0,t.jsx)(n.code,{children:`node_modules/.cache/pastoralist/`})]}),`
`]}),`
`,(0,t.jsx)(n.p,{children:`Store provider cache data in a custom directory.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --checkSecurity --cache-dir .cache/pastoralist
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---cache-ttl-seconds`,children:(0,t.jsx)(n.code,{children:`pastoralist --cache-ttl <seconds>`})}),`
`,(0,t.jsxs)(n.blockquote,{children:[`
`,(0,t.jsxs)(n.p,{children:[`Type: `,(0,t.jsx)(n.strong,{children:(0,t.jsx)(n.code,{children:`number`})}),`
Default: provider default`]}),`
`]}),`
`,(0,t.jsx)(n.p,{children:`Override the provider cache TTL.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --checkSecurity --cache-ttl 3600
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---no-cache`,children:(0,t.jsx)(n.code,{children:`pastoralist --no-cache`})}),`
`,(0,t.jsx)(n.p,{children:`Bypass cache reads and writes for a security run.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --checkSecurity --no-cache
`})}),`
`,(0,t.jsx)(n.h3,{id:`pastoralist---refresh-cache`,children:(0,t.jsx)(n.code,{children:`pastoralist --refresh-cache`})}),`
`,(0,t.jsx)(n.p,{children:`Bypass cache reads and write fresh provider results.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --checkSecurity --refresh-cache
`})}),`
`,(0,t.jsx)(n.h2,{id:`ci`,children:`CI`}),`
`,(0,t.jsx)(n.p,{children:`Use the CLI directly when CI only needs to validate or report data.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,"data-meta":`{2-4}`,children:`npx pastoralist
npx pastoralist --dry-run --summary
npx pastoralist --quiet --checkSecurity
npx pastoralist --dry-run --outputFormat json
`})}),`
`,(0,t.jsx)(n.p,{children:`Use the GitHub Action when the workflow should also expose outputs or create a
maintenance PR.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-yaml`,"data-meta":`{4-6,9-10}`,children:`- uses: yowainwright/pastoralist@v1
  id: pastoralist
  with:
    mode: check
    check-security: true
    security-provider: osv

- name: Block unused overrides
  if: steps.pastoralist.outputs.has-unused-overrides == 'true'
  run: exit 1
`})}),`
`,(0,t.jsxs)(n.p,{children:[`The action exposes `,(0,t.jsx)(n.code,{children:`has-security-issues`}),`, `,(0,t.jsx)(n.code,{children:`has-unused-overrides`}),`,
`,(0,t.jsx)(n.code,{children:`security-fixes-applied`}),`, `,(0,t.jsx)(n.code,{children:`updated`}),`, `,(0,t.jsx)(n.code,{children:`security-count`}),`, `,(0,t.jsx)(n.code,{children:`unused-count`}),`,
`,(0,t.jsx)(n.code,{children:`override-count`}),`, and `,(0,t.jsx)(n.code,{children:`pr-url`}),`.`]}),`
`,`
`,(0,t.jsx)(n.h2,{id:`data-api`,children:`Data API`}),`
`,(0,t.jsx)(n.p,{children:`Use these shapes when you read JSON output, inspect the appendix, or build
tooling around Pastoralist.`}),`
`,(0,t.jsx)(n.h3,{id:`pastoralistresult`,children:(0,t.jsx)(n.code,{children:`PastoralistResult`})}),`
`,(0,t.jsxs)(n.p,{children:[(0,t.jsx)(n.code,{children:`PastoralistResult`}),` is the JSON object returned by `,(0,t.jsx)(n.code,{children:`--outputFormat json`}),`. It
reports whether the run succeeded, whether files changed, what security or
unused-override issues were found, and the run metrics.`]}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --dry-run --outputFormat json
`})}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-jsonc`,"data-meta":`noLineNumbers`,children:`{
  "success": true,
  "hasSecurityIssues": false,
  "hasUnusedOverrides": true,
  "updated": false,
  "securityAlertCount": 0,
  "unusedOverrideCount": 1,
  "overrideCount": 2,
  "errors": [],
  "securityAlerts": [],
  "unusedOverrides": ["left-pad@1.3.0"],
  "appliedOverrides": {
    "left-pad": "1.3.0",
  },
  "metrics": {
    "packagesScanned": 1,
    "workspacePackagesScanned": 0,
    "appendixEntriesUpdated": 2,
    "vulnerabilitiesBlocked": 0,
    "overridesAdded": 0,
    "overridesRemoved": 0,
    "severityCritical": 0,
    "severityHigh": 0,
    "severityMedium": 0,
    "severityLow": 0,
    "writeSuccess": false,
    "writeSkipped": true,
  },
}
`})}),`
`,(0,t.jsxs)(n.p,{children:[`Optional fields include `,(0,t.jsx)(n.code,{children:`securityAlerts`}),`, `,(0,t.jsx)(n.code,{children:`unusedOverrides`}),`,
`,(0,t.jsx)(n.code,{children:`appliedOverrides`}),`, `,(0,t.jsx)(n.code,{children:`removalVerification`}),`, `,(0,t.jsx)(n.code,{children:`bestCase`}),`, and `,(0,t.jsx)(n.code,{children:`metrics`}),`.`]}),`
`,(0,t.jsx)(n.h3,{id:`pastoralistappendix`,children:(0,t.jsx)(n.code,{children:`pastoralist.appendix`})}),`
`,(0,t.jsxs)(n.p,{children:[(0,t.jsx)(n.code,{children:`pastoralist.appendix`}),` stores one entry per override version. Keys use
`,(0,t.jsx)(n.code,{children:`package-name@version`}),`; values can include root dependencies, dependents, patch
files, and ledger data.`]}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-json`,"data-meta":`title="package.json" /appendix/`,children:`{
  "pastoralist": {
    "appendix": {
      "left-pad@1.3.0": {
        "dependents": {
          "example-app": "left-pad@^1.0.0"
        },
        "patches": ["patches/left-pad+1.3.0.patch"],
        "ledger": {
          "addedDate": "2026-08-22T00:00:00.000Z",
          "reason": "Keep the legacy formatter working."
        }
      }
    }
  }
}
`})}),`
`,(0,t.jsx)(n.h3,{id:`appendixitemledger`,children:(0,t.jsx)(n.code,{children:`AppendixItem.ledger`})}),`
`,(0,t.jsxs)(n.p,{children:[`Expanded entries have `,(0,t.jsx)(n.code,{children:`ledger.addedDate`}),`. Manual records can add `,(0,t.jsx)(n.code,{children:`reason`}),`;
security fixes can add provider, CVE, severity, vulnerable range, patched
version, confidence, source, and resolution fields. With `,(0,t.jsx)(n.code,{children:`compactAppendix`}),`,
routine entries may contain only top-level `,(0,t.jsx)(n.code,{children:`addedDate`}),`.`]}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-json`,"data-meta":`{11}`,children:`{
  "ledger": {
    "addedDate": "2026-08-22T00:00:00.000Z",
    "source": "security",
    "securityProvider": "osv",
    "cves": ["CVE-2026-1234"],
    "severity": "high",
    "vulnerableRange": "<1.3.0",
    "patchedVersion": "1.3.0",
    "confidence": "confirmed",
    "keep": {
      "reason": "Wait for upstream compatibility confirmation.",
      "reviewBy": "2026-09-30"
    }
  }
}
`})}),`
`,`
`,(0,t.jsx)(n.h2,{id:`nodejs-api`,children:`Node.js API`}),`
`,(0,t.jsx)(n.h3,{id:`installation`,children:`Installation`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npm install pastoralist
`})}),`
`,(0,t.jsxs)(n.p,{children:[`The Node API runs the same override policy from JavaScript or TypeScript. The
CLI loads config, runs security checks, then calls `,(0,t.jsx)(n.code,{children:`update()`}),`. If you use the
API directly, call the pieces you need in that order.`]}),`
`,(0,t.jsx)(n.h3,{id:`updateoptions`,children:(0,t.jsx)(n.code,{children:`update(options)`})}),`
`,(0,t.jsxs)(n.blockquote,{children:[`
`,(0,t.jsxs)(n.p,{children:[`Type: `,(0,t.jsx)(n.strong,{children:(0,t.jsx)(n.code,{children:`(options: Options) => UpdateContext`})})]}),`
`]}),`
`,(0,t.jsxs)(n.p,{children:[`Pass a parsed package manifest as `,(0,t.jsx)(n.code,{children:`config`}),` and its manifest `,(0,t.jsx)(n.code,{children:`path`}),`.
`,(0,t.jsx)(n.code,{children:`update()`}),` returns `,(0,t.jsx)(n.code,{children:`UpdateContext`}),` synchronously.`]}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-ts`,"data-meta":`title="update.ts" {10-12,17}`,children:`import { resolveJSON, update } from "pastoralist";

const path = "./package.json";
const config = resolveJSON(path);

if (config) {
  const result = update({
    config,
    path,
    dryRun: true,
    outputFormat: "json",
    summary: true,
    depPaths: ["packages/*/package.json"],
    ignore: ["**/test/**"],
  });

  process.stdout.write(\`\${result.metrics?.appendixEntriesUpdated ?? 0} entries\\n\`);
}
`})}),`
`,(0,t.jsx)(n.h3,{id:`securitycheckerchecksecurityconfig-options`,children:(0,t.jsx)(n.code,{children:`SecurityChecker.checkSecurity(config, options)`})}),`
`,(0,t.jsxs)(n.blockquote,{children:[`
`,(0,t.jsxs)(n.p,{children:[`Type: `,(0,t.jsx)(n.strong,{children:(0,t.jsx)(n.code,{children:`(config: PastoralistJSON, options?: SecurityCheckRuntimeOptions) => Promise<SecurityCheckResult>`})}),`
Default: provider and cache settings come from the `,(0,t.jsx)(n.code,{children:`SecurityChecker`}),`
constructor.`]}),`
`]}),`
`,(0,t.jsx)(n.p,{children:`Run vulnerability scanning directly and receive provider alerts, suggested
overrides, update suggestions, package counts, and optional best-case metadata.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-ts`,"data-meta":`title="security-check.ts" {8-10}`,children:`import { resolveJSON, SecurityChecker } from "pastoralist";

const config = resolveJSON("./package.json");
const checker = new SecurityChecker({ provider: "osv" });

if (config) {
  const result = await checker.checkSecurity(config, {
    root: process.cwd(),
    packageJsonPath: "./package.json",
    severityThreshold: "high",
  });

  process.stdout.write(\`\${result.alerts.length} alerts found\\n\`);
}
`})}),`
`,(0,t.jsx)(n.h3,{id:`optimizebestcaseportfoliooptions`,children:(0,t.jsx)(n.code,{children:`optimizeBestCasePortfolio(options)`})}),`
`,(0,t.jsxs)(n.blockquote,{children:[`
`,(0,t.jsxs)(n.p,{children:[`Type: `,(0,t.jsx)(n.strong,{children:(0,t.jsx)(n.code,{children:`(options: OptimizeBestCaseOptions) => Promise<BestCaseResult>`})}),`
Default: policy from `,(0,t.jsx)(n.code,{children:`resolveBestCasePolicy()`})]}),`
`]}),`
`,(0,t.jsx)(n.p,{children:`Evaluate complete package-version states and return the lowest-risk state under
a lexicographic policy. The evaluator must return alerts for the complete state,
not for one package in isolation.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-ts`,"data-meta":`title="best-case.ts" {38-41}`,children:`import {
  optimizeBestCasePortfolio,
  type BestCaseEvaluator,
  type BestCasePackageChoice,
} from "pastoralist";

const choices: BestCasePackageChoice[] = [
  {
    packageName: "example",
    currentVersion: "1.0.0",
    versions: ["1.0.0", "1.1.0"],
  },
];

const evaluate: BestCaseEvaluator = async (state) => {
  const usesVulnerableVersion = state.example === "1.0.0";
  const alerts = usesVulnerableVersion
    ? [
        {
          packageName: "example",
          currentVersion: state.example,
          vulnerableVersions: "<1.1.0",
          patchedVersion: "1.1.0",
          severity: "high" as const,
          title: "Example vulnerability",
          cves: ["CVE-2026-1234"],
          fixAvailable: true,
        },
      ]
    : [];

  return { alerts };
};

const result = await optimizeBestCasePortfolio({
  choices,
  evaluate,
  config: {
    enabled: true,
    search: { mode: "auto", exactStateLimit: 256 },
  },
});

process.stdout.write(\`\${JSON.stringify(result.selectedState)}\\n\`);
process.stdout.write(\`\${result.search.provenOptimal}\\n\`);
`})}),`
`,(0,t.jsxs)(n.p,{children:[(0,t.jsx)(n.code,{children:`BestCaseEvaluation`}),` may also return `,(0,t.jsx)(n.code,{children:`incompatibilities`}),`, `,(0,t.jsx)(n.code,{children:`oldness`}),`, `,(0,t.jsx)(n.code,{children:`valid`}),`,
and `,(0,t.jsx)(n.code,{children:`error`}),`. Rejected callbacks are recorded as invalid states and do not abort
other evaluations.`]}),`
`,(0,t.jsxs)(n.p,{children:[(0,t.jsx)(n.code,{children:`SecurityChecker.checkSecurity(config, options)`}),` accepts `,(0,t.jsx)(n.code,{children:`bestCase`}),` and a
project-supplied `,(0,t.jsx)(n.code,{children:`bestCaseEvaluator`}),`. Package JSON can configure `,(0,t.jsx)(n.code,{children:`bestCase`}),`, but
the evaluator is an API option because functions cannot be stored in JSON.`]}),`
`,(0,t.jsx)(n.h3,{id:`ledger-reason-types`,children:`Ledger reason types`}),`
`,(0,t.jsxs)(n.p,{children:[(0,t.jsx)(n.code,{children:`LedgerReason`}),` is a non-empty string, `,(0,t.jsx)(n.code,{children:`ProjectReason`}),`, or `,(0,t.jsx)(n.code,{children:`BestCaseReason`}),`.
Reasons are stored per appendix dependency.`]}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-ts`,"data-meta":`title="ledger-reason.ts" {4-9}`,children:`import type { LedgerReason } from "pastoralist";

const reason: LedgerReason = {
  type: "project",
  summary: "Pin this dependency while the upstream fix is reviewed.",
  pin: "3.2.1",
  patch: "patches/example+3.2.1.patch",
  constraints: ["Must retain the current runtime API"],
  references: ["https://example.com/upstream/issue/123"],
};
`})}),`
`,(0,t.jsxs)(n.p,{children:[`A `,(0,t.jsx)(n.code,{children:`BestCaseReason`}),` contains `,(0,t.jsx)(n.code,{children:`decisionId`}),`, `,(0,t.jsx)(n.code,{children:`policyHash`}),`, `,(0,t.jsx)(n.code,{children:`search`}),`, and `,(0,t.jsx)(n.code,{children:`impact`}),`.
CVEs stay in `,(0,t.jsx)(n.code,{children:`ledger.cves`}),`; they are not duplicated in the reason.`]}),`
`,(0,t.jsx)(n.h3,{id:`loggerconfig`,children:(0,t.jsx)(n.code,{children:`logger(config)`})}),`
`,(0,t.jsxs)(n.blockquote,{children:[`
`,(0,t.jsxs)(n.p,{children:[`Type: `,(0,t.jsx)(n.strong,{children:(0,t.jsx)(n.code,{children:`(config: LoggerOptions) => Logger`})}),`
Default: `,(0,t.jsx)(n.code,{children:`{ isLogging: false }`})]}),`
`]}),`
`,(0,t.jsx)(n.p,{children:`Create a logger instance for custom debugging.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-ts`,"data-meta":`title="logger.ts" {5,8-9}`,children:`import { logger } from "pastoralist";

const log = logger({ file: "my-script.js", isLogging: true });

log.debug("starting action", "method-name", { data: "value" });
log.error("unexpected error", "method-name", { error: new Error("Example failure") });
`})}),`
`,(0,t.jsx)(n.h2,{id:`other-package-managers`,children:`Other Package Managers`}),`
`,(0,t.jsxs)(n.table,{children:[(0,t.jsx)(n.thead,{children:(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.th,{children:`Package manager`}),(0,t.jsx)(n.th,{children:`Where Pastoralist reads overrides`})]})}),(0,t.jsxs)(n.tbody,{children:[(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`pnpm`}),(0,t.jsxs)(n.td,{children:[(0,t.jsx)(n.code,{children:`overrides`}),` in `,(0,t.jsx)(n.code,{children:`pnpm-workspace.yaml`}),`, or `,(0,t.jsx)(n.code,{children:`pnpm.overrides`}),` in `,(0,t.jsx)(n.code,{children:`package.json`})]})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`Yarn`}),(0,t.jsxs)(n.td,{children:[(0,t.jsx)(n.code,{children:`resolutions`}),` in `,(0,t.jsx)(n.code,{children:`package.json`})]})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`Bun`}),(0,t.jsxs)(n.td,{children:[(0,t.jsx)(n.code,{children:`overrides`}),` in `,(0,t.jsx)(n.code,{children:`package.json`})]})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`uv`}),(0,t.jsxs)(n.td,{children:[(0,t.jsx)(n.code,{children:`tool.uv.override-dependencies`}),` in `,(0,t.jsx)(n.code,{children:`pyproject.toml`})]})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`PDM`}),(0,t.jsxs)(n.td,{children:[(0,t.jsx)(n.code,{children:`tool.pdm.resolution.overrides`}),` in `,(0,t.jsx)(n.code,{children:`pyproject.toml`})]})]})]})]}),`
`,(0,t.jsx)(n.p,{children:`Python tracking supports the following native inputs:`}),`
`,(0,t.jsxs)(n.table,{children:[(0,t.jsx)(n.thead,{children:(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.th,{children:`Manager`}),(0,t.jsx)(n.th,{children:`Declarations and tested formats`})]})}),(0,t.jsxs)(n.tbody,{children:[(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`uv`}),(0,t.jsx)(n.td,{children:`Root overrides, constraints, declared sources, workspaces and dependency-group includes; lock format 1. Existing standalone coverage uses 0.5.9; newer workspace fixtures use 0.13.13.`})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`PDM`}),(0,t.jsx)(n.td,{children:`Manifest overrides, workspaces, dependency-group includes and selected override files; PDM 2.29.8, native lock 4.6.0 and pylock 1.0 snapshots. Workspace support is experimental upstream.`})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`pip / pip-tools`}),(0,t.jsxs)(n.td,{children:[`Explicit `,(0,t.jsx)(n.code,{children:`.txt`}),`/`,(0,t.jsx)(n.code,{children:`.in`}),` inputs, local `,(0,t.jsx)(n.code,{children:`-r`}),`/`,(0,t.jsx)(n.code,{children:`-c`}),`, continuations, comments, hashes, markers and named URLs; native proof uses pip 26.3 and pip-tools 7.7.0. Exact requirements become pins; ordinary ranges remain dependencies.`]})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`Conda / Mamba / Micromamba`}),(0,t.jsxs)(n.td,{children:[`Explicit RC `,(0,t.jsx)(n.code,{children:`pinned_packages`}),` or `,(0,t.jsx)(n.code,{children:`conda-meta/pinned`}),`; Miniforge 26.9.4-2 and Micromamba 2.10.0. MatchSpec channel/version/build identity stays distinct from PyPI.`]})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`Pixi`}),(0,t.jsx)(n.td,{children:`Both manifest layouts, structured PyPI overrides and environment feature precedence; Pixi 0.86.0, lock format 7. The first feature wins, with defaults last. Environment/platform snapshots remain separate; dependency paths and Conda/PyPI bridges remain unknown.`})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`Hatch`}),(0,t.jsxs)(n.td,{children:[`Static project/environment sources and inheritance, including path/git/URL/index/workspace declarations; Hatch 1.18.2. Environment option `,(0,t.jsx)(n.code,{children:`overrides`}),` are configuration. Unresolved source contexts fail before writing.`]})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`Poetry / Pipenv`}),(0,t.jsx)(n.td,{children:`Manager recognition and capability diagnostics only. Dependencies and locked versions are not native overrides.`})]})]})]}),`
`,(0,t.jsxs)(n.p,{children:[`Python writes JSON `,(0,t.jsx)(n.code,{children:`.pastoralistrc`}),`, honors `,(0,t.jsx)(n.code,{children:`appendixSource`}),`, and preserves native
files byte-for-byte. Dry runs write nothing. Appendix entries can include `,(0,t.jsx)(n.code,{children:`native`}),`
provenance: manager, ecosystem, kind, source, scope, name and original sanitized
value. Compact records retain provenance and manual dates/reasons/keep settings.`]}),`
`,(0,t.jsx)(n.p,{children:`The standalone binary includes these readers through Scriptc 0.5.1, including the
native YAML parser. Tracking needs no installed Node.js, Python, or native package manager.`}),`
`,(0,t.jsxs)(n.p,{children:[(0,t.jsx)(n.code,{children:`nativeDeclarations`}),` returns these fields plus each declaration's `,(0,t.jsx)(n.code,{children:`key`}),`.
`,(0,t.jsx)(n.code,{children:`overrideCount`}),` counts true overrides; constraints, pins and sources are separate.
Legacy unscoped uv/PDM overrides retain their `,(0,t.jsx)(n.code,{children:`name@value`}),` keys and
`,(0,t.jsx)(n.code,{children:`appliedOverrides`}),` mapping. Scoped declarations use the additive result array.`]}),`
`,(0,t.jsx)(n.p,{children:`Lock snapshots stay unverified. Missing, stale, conditional or ambiguous evidence
cannot prove a declaration unused. PDM pylock dependency edges are optional audit
information, matched only when native identity is unique. They do not establish
installation behavior or freshness. Conda specifiers do not use PEP 440.`}),`
`,(0,t.jsxs)(n.p,{children:[`Python security checks, fixes, best-case selection and automatic removal fail
before writes. Remote requirement includes, unsupported options/source shapes,
group/include cycles, symlink escapes, unsupported YAML tags/selectors and
excessive aliases are rejected. Runtime tracking requires no native executable
and never imports `,(0,t.jsx)(n.code,{children:`setup.py`}),` or scans the active/home environment.`]}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`pastoralist --path pyproject.toml --dry-run # Previews the uv override appendix.
`})}),`
`,(0,t.jsx)(n.h3,{id:`maven`,children:`Maven`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`pastoralist --path pom.xml --dry-run
`})}),`
`,(0,t.jsxs)(n.p,{children:[`Pastoralist reads the selected Maven model 4.0.0 POM offline. It resolves local
properties and records entries from `,(0,t.jsx)(n.code,{children:`dependencyManagement`}),` as overrides. Imported
BOMs (`,(0,t.jsx)(n.code,{children:`type=pom`}),`, `,(0,t.jsx)(n.code,{children:`scope=import`}),`) are constraints and do not count toward
`,(0,t.jsx)(n.code,{children:`overrideCount`}),`. Direct dependencies match by group, artifact, type and classifier.
Transitive usage stays unknown. The POM and plugin dependencies stay untouched.`]}),`
`,(0,t.jsxs)(n.p,{children:[`Omit `,(0,t.jsx)(n.code,{children:`--dry-run`}),` to save the appendix in the project's JSON config or the file
selected by `,(0,t.jsx)(n.code,{children:`appendixSource`}),`. With no config, Pastoralist creates `,(0,t.jsx)(n.code,{children:`.pastoralistrc`}),`
beside the POM when it finds declarations. Use a separate Maven project directory
for writes if npm or Python uses the same config directory. Preview still works.`]}),`
`,(0,t.jsx)(n.p,{children:`To include a local parent, select a root that contains both POMs.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`pastoralist --root . --path child/pom.xml --dry-run
`})}),`
`,(0,t.jsxs)(n.p,{children:[`The parent defaults to `,(0,t.jsx)(n.code,{children:`../pom.xml`}),` relative to the child. An explicit
`,(0,t.jsx)(n.code,{children:`relativePath`}),` can name a file or a directory. Each parent must use `,(0,t.jsx)(n.code,{children:`pom`}),`
packaging and match the declared group, artifact and version. Both POMs can
use the same version expression, such as `,(0,t.jsx)(n.code,{children:"${revision}"}),`. An empty `,(0,t.jsx)(n.code,{children:`<relativePath/>`}),`
disables local lookup. Pastoralist never queries repositories.`]}),`
`,(0,t.jsxs)(n.p,{children:[`Child properties apply to inherited versions. If the parent manages a library
using `,(0,t.jsx)(n.code,{children:"${library.version}"}),` and the child sets that property to `,(0,t.jsx)(n.code,{children:`2.2`}),`, the child's
appendix records `,(0,t.jsx)(n.code,{children:`2.2`}),` and identifies the parent as the source.`]}),`
`,(0,t.jsxs)(n.p,{children:[`Maven compares group, artifact, type and classifier before expanding properties.
Within `,(0,t.jsx)(n.code,{children:`dependencies`}),` or `,(0,t.jsx)(n.code,{children:`dependencyManagement`}),`, a child entry with identical
coordinates replaces the parent entry. If the parent manages version `,(0,t.jsx)(n.code,{children:`2`}),` and
directly uses `,(0,t.jsx)(n.code,{children:`3`}),`, a child that repeats the direct dependency with only a scope
or exclusions uses `,(0,t.jsx)(n.code,{children:`2`}),`. A child that leaves the dependency alone inherits `,(0,t.jsx)(n.code,{children:`3`}),`.`]}),`
`,(0,t.jsxs)(n.p,{children:[`Coordinates can also match only after property expansion. For example, the
parent might use `,(0,t.jsx)(n.code,{children:`org.example`}),` and the child `,(0,t.jsx)(n.code,{children:"${project.groupId}"}),`. For direct
dependencies in this case, Pastoralist follows Maven 4 and keeps the parent's
entry, using its explicit version or falling back to dependency management.
Maven 3 can retain both entries or reject a versionless child entry.`]}),`
`,(0,t.jsxs)(n.p,{children:[`In `,(0,t.jsx)(n.code,{children:`dependencyManagement`}),`, entries that match after expansion can supply a
missing version from the parent. Tracking stops before writing if a direct
dependency relies on a managed entry that still lacks a version.`]}),`
`,(0,t.jsx)(n.h3,{id:`maven-modules`,children:`Maven modules`}),`
`,(0,t.jsxs)(n.p,{children:[`Select the aggregator with `,(0,t.jsx)(n.code,{children:`pastoralist --path pom.xml`}),` to follow its
`,(0,t.jsx)(n.code,{children:`<modules>`}),` recursively. Each module path is relative to the POM that lists it.
It can name a directory or a POM file. A module inherits management only through
its declared parent. Selecting a child skips its parent's other modules.`]}),`
`,(0,t.jsxs)(n.p,{children:[`Pastoralist writes one appendix for the selected POM. Each entry identifies the
POM that supplied the version. Modules using the same declaration and version
share an entry. Different effective versions or source POMs get separate entries.
Dependents use artifact IDs, or relative POM paths when IDs repeat.
In JSON output, `,(0,t.jsx)(n.code,{children:`appliedOverrides`}),` describes the selected POM. `,(0,t.jsx)(n.code,{children:`nativeDeclarations`}),`
and `,(0,t.jsx)(n.code,{children:`overrideCount`}),` include the modules.`]}),`
`,(0,t.jsxs)(n.p,{children:[`Choose a `,(0,t.jsx)(n.code,{children:`--root`}),` containing all modules and local parents. Missing files,
cycles, duplicate modules, paths outside that root and mismatched parent
coordinates stop the scan before any write. Profiles, unresolved properties,
security checks, fixes, best-case selection and removal remain unsupported.`]}),`
`,(0,t.jsx)(n.h3,{id:`gradle`,children:`Gradle`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-sh`,children:`pastoralist --path settings.gradle.kts --dry-run
`})}),`
`,(0,t.jsxs)(n.p,{children:[`Select `,(0,t.jsx)(n.code,{children:`build.gradle`}),`, `,(0,t.jsx)(n.code,{children:`settings.gradle`}),` or either Kotlin `,(0,t.jsx)(n.code,{children:`.gradle.kts`}),` file.
The root build and its settings file select the same project. Pastoralist follows
literal `,(0,t.jsx)(n.code,{children:`include`}),` paths and `,(0,t.jsx)(n.code,{children:`projectDir = file(...)`}),` mappings without running Gradle.
It decodes escapes and continued lines in local `,(0,t.jsx)(n.code,{children:`gradle.properties`}),` files and
shares root `,(0,t.jsx)(n.code,{children:`ext`}),` values with children. Set properties with `,(0,t.jsx)(n.code,{children:`ext`}),` or `,(0,t.jsx)(n.code,{children:`project.ext`}),`
in each project's own build file. Assignments through other receivers, such as
`,(0,t.jsx)(n.code,{children:`project(':app').ext`}),`, stop the scan before any write.
The project directory owns the ledger,
so switching between Groovy and Kotlin builds clears obsolete entries.`]}),`
`,(0,t.jsxs)(n.p,{children:[(0,t.jsx)(n.code,{children:`appliedOverrides`}),` lists project-wide forces in the root build.
`,(0,t.jsx)(n.code,{children:`nativeDeclarations`}),` also includes child declarations, configuration-specific
forces, strict versions, constraints, platforms and substitutions. Scoped overrides
only report direct usage in the same configuration of the declaring project.
Rewriting a dependency from a `,(0,t.jsx)(n.code,{children:`dependencies`}),` block to
`,(0,t.jsx)(n.code,{children:`dependencies.add("implementation", "g:a:1!!")`}),` keeps its ledger entry and notes
when the configuration and coordinate match. Unresolved arguments in a qualified
`,(0,t.jsx)(n.code,{children:`add`}),` call stop the scan before any write.
The last literal force flag applies, including a chained `,(0,t.jsx)(n.code,{children:`.setForce(true)`}),`
or `,(0,t.jsx)(n.code,{children:`.setForce(false)`}),` after the dependency call or its configuration block. A later
`,(0,t.jsx)(n.code,{children:`require`}),` replaces a `,(0,t.jsx)(n.code,{children:`strictly`}),` constraint, and a later `,(0,t.jsx)(n.code,{children:`strictly`}),` restores it.
Version blocks on `,(0,t.jsx)(n.code,{children:`platform(...)`}),` and `,(0,t.jsx)(n.code,{children:`enforcedPlatform(...)`}),` follow the same
rules. Both remain constraints and do not count as direct usage. Calling
`,(0,t.jsx)(n.code,{children:`rejectAll()`}),` or using a direct setter such as `,(0,t.jsx)(n.code,{children:`setVersion("2")`}),` or
`,(0,t.jsx)(n.code,{children:`version = "2"`}),` stops the scan before any write.
Lockfiles supply package counts. A constraint alone leaves usage unknown.`]}),`
`,(0,t.jsxs)(n.p,{children:[`Keep `,(0,t.jsx)(n.code,{children:`include`}),`, `,(0,t.jsx)(n.code,{children:`projectDir`}),` and `,(0,t.jsx)(n.code,{children:`rootProject.name`}),` at the top level of the
settings file. Partial expressions, conditional or deferred declarations,
unresolved versions and cross-project configuration stop the scan before any
write. Pastoralist also stops if a build or settings file applies another
script, such as `,(0,t.jsx)(n.code,{children:`apply from: 'overrides.gradle'`}),` or `,(0,t.jsx)(n.code,{children:`apply(from = "overrides.gradle.kts")`}),`.
Replacing `,(0,t.jsx)(n.code,{children:`forcedModules`}),` and assigning a custom `,(0,t.jsx)(n.code,{children:`buildFileName`}),` are unsupported.
Use `,(0,t.jsx)(n.code,{children:`--dry-run`}),` when sharing a directory with npm or Python.`]}),`
`,(0,t.jsx)(n.h2,{id:`examples`,children:`Examples`}),`
`,(0,t.jsx)(n.h3,{id:`build-tool-integration`,children:`Build Tool Integration`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-ts`,"data-meta":`title="build.ts" {7-8}`,children:`import { resolveJSON, update } from "pastoralist";

const path = "./package.json";
const config = resolveJSON(path);

if (config) {
  update({ config, path });
}
`})}),`
`,(0,t.jsx)(n.h3,{id:`ci-validation`,children:`CI Validation`}),`
`,(0,t.jsx)(n.p,{children:`Use the CLI when CI needs to fail on security findings or provider errors:`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npx pastoralist --dry-run --quiet --checkSecurity --strict
`})}),`
`,(0,t.jsx)(n.h3,{id:`custom-logger`,children:`Custom Logger`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-ts`,"data-meta":`title="custom-logger.ts" {5,11,14,17}`,children:`import { logger, resolveJSON, update } from "pastoralist";

const log = logger({
  file: "my-script.js",
  isLogging: process.env.DEBUG === "true",
});

const path = "./package.json";
const config = resolveJSON(path);

log.debug("starting", "custom-action", { time: Date.now() });

if (config) {
  update({ config, path, debug: true });
}

log.debug("completed", "custom-action", { time: Date.now() });
`})}),`
`,(0,t.jsx)(n.h3,{id:`error-handling`,children:`Error Handling`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-ts`,"data-meta":`title="error-handling.ts"`,children:`import { resolveJSON, update } from "pastoralist";

try {
  const path = "./package.json";
  const config = resolveJSON(path);
  if (!config) throw new Error("Package.json not found");
  update({ config, path });
} catch (error) {
  const isNotFound = error instanceof Error && error.message === "Package.json not found";
  if (isNotFound) {
    console.error("Package.json not found");
  } else {
    console.error("Unexpected error:", error);
  }
}
`})}),`
`,(0,t.jsx)(n.h2,{id:`environment-variables`,children:`Environment Variables`}),`
`,(0,t.jsx)(n.h3,{id:`debugtrue`,children:(0,t.jsx)(n.code,{children:`DEBUG=true`})}),`
`,(0,t.jsx)(n.p,{children:`Enable debug output (equivalent to --debug flag).`}),`
`,(0,t.jsx)(n.h3,{id:`provider-tokens`,children:`Provider Tokens`}),`
`,(0,t.jsxs)(n.p,{children:[`Security providers read tokens from environment variables when a token is not
passed with `,(0,t.jsx)(n.code,{children:`--securityProviderToken`}),` or `,(0,t.jsx)(n.code,{children:`SecurityChecker`}),` options.`]}),`
`,(0,t.jsxs)(n.ul,{children:[`
`,(0,t.jsxs)(n.li,{children:[(0,t.jsx)(n.code,{children:`github`}),`: `,(0,t.jsx)(n.code,{children:`GITHUB_TOKEN`})]}),`
`,(0,t.jsxs)(n.li,{children:[(0,t.jsx)(n.code,{children:`snyk`}),`: `,(0,t.jsx)(n.code,{children:`SNYK_TOKEN`})]}),`
`,(0,t.jsxs)(n.li,{children:[(0,t.jsx)(n.code,{children:`socket`}),`: `,(0,t.jsx)(n.code,{children:`SOCKET_SECURITY_API_KEY`})]}),`
`,(0,t.jsxs)(n.li,{children:[(0,t.jsx)(n.code,{children:`spektion`}),`: `,(0,t.jsx)(n.code,{children:`SPEKTION_API_KEY`})]}),`
`]}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,"data-meta":`{2}`,children:`npx pastoralist
DEBUG=true npx pastoralist
`})}),`
`,(0,t.jsx)(n.h2,{id:`typescript`,children:`TypeScript`}),`
`,(0,t.jsx)(n.p,{children:`Pastoralist includes TypeScript types for its Node API.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-ts`,"data-meta":`title="index.ts" {13}`,children:`import { resolveJSON, update, type Options } from "pastoralist";

const path = "./package.json";
const config = resolveJSON(path);

if (!config) {
  throw new Error("Package.json not found");
}

const options: Options = {
  config,
  path,
  debug: true,
};

update(options);
`})})]})}function r(e={}){let{wrapper:r}=e.components||{};return r?(0,t.jsx)(r,{...e,children:(0,t.jsx)(n,{...e})}):n(e)}function i(e,t){throw Error(`Expected `+(t?`component`:`object`)+" `"+e+"` to be defined: you likely forgot to import, pass, or provide it.")}var a=[{depth:2,slug:`cli`,text:`CLI`},{depth:3,slug:`pastoralist`,text:"`pastoralist`"},{depth:3,slug:`--help-and---version`,text:"`--help` and `--version`"},{depth:3,slug:`pastoralist-doctor`,text:"`pastoralist doctor`"},{depth:3,slug:`pastoralist---path-path`,text:"`pastoralist --path <path>`"},{depth:3,slug:`pastoralist---deppaths-paths`,text:"`pastoralist --depPaths [paths...]`"},{depth:3,slug:`pastoralist---ignore-patterns`,text:"`pastoralist --ignore [patterns...]`"},{depth:3,slug:`pastoralist---root-root`,text:"`pastoralist --root <root>`"},{depth:3,slug:`pastoralist-init`,text:"`pastoralist init`"},{depth:3,slug:`pastoralist---init-agent-skill`,text:"`pastoralist --init agent-skill`"},{depth:3,slug:`pastoralist---interactive`,text:"`pastoralist --interactive`"},{depth:3,slug:`pastoralist---debug`,text:"`pastoralist --debug`"},{depth:3,slug:`pastoralist---dry-run`,text:"`pastoralist --dry-run`"},{depth:3,slug:`pastoralist---outputformat-json`,text:"`pastoralist --outputFormat json`"},{depth:3,slug:`pastoralist---styleguide`,text:"`pastoralist --styleguide`"},{depth:3,slug:`pastoralist---quiet`,text:"`pastoralist --quiet`"},{depth:3,slug:`pastoralist---summary`,text:"`pastoralist --summary`"},{depth:3,slug:`pastoralist---setup-hook`,text:"`pastoralist --setup-hook`"},{depth:3,slug:`pastoralist---remove-unused`,text:"`pastoralist --remove-unused`"},{depth:3,slug:`pastoralist---checksecurity`,text:"`pastoralist --checkSecurity`"},{depth:3,slug:`pastoralist---securityprovider-provider`,text:"`pastoralist --securityProvider <provider...>`"},{depth:3,slug:`pastoralist---securityprovidertoken-token`,text:"`pastoralist --securityProviderToken <token>`"},{depth:3,slug:`pastoralist---hasworkspacesecuritychecks`,text:"`pastoralist --hasWorkspaceSecurityChecks`"},{depth:3,slug:`pastoralist---forcesecurityrefactor`,text:"`pastoralist --forceSecurityRefactor`"},{depth:3,slug:`pastoralist---strict`,text:"`pastoralist --strict`"},{depth:3,slug:`pastoralist---cache-dir-path`,text:"`pastoralist --cache-dir <path>`"},{depth:3,slug:`pastoralist---cache-ttl-seconds`,text:"`pastoralist --cache-ttl <seconds>`"},{depth:3,slug:`pastoralist---no-cache`,text:"`pastoralist --no-cache`"},{depth:3,slug:`pastoralist---refresh-cache`,text:"`pastoralist --refresh-cache`"},{depth:2,slug:`ci`,text:`CI`},{depth:2,slug:`data-api`,text:`Data API`},{depth:3,slug:`pastoralistresult`,text:"`PastoralistResult`"},{depth:3,slug:`pastoralistappendix`,text:"`pastoralist.appendix`"},{depth:3,slug:`appendixitemledger`,text:"`AppendixItem.ledger`"},{depth:2,slug:`nodejs-api`,text:`Node.js API`},{depth:3,slug:`installation`,text:`Installation`},{depth:3,slug:`updateoptions`,text:"`update(options)`"},{depth:3,slug:`securitycheckerchecksecurityconfig-options`,text:"`SecurityChecker.checkSecurity(config, options)`"},{depth:3,slug:`optimizebestcaseportfoliooptions`,text:"`optimizeBestCasePortfolio(options)`"},{depth:3,slug:`ledger-reason-types`,text:`Ledger reason types`},{depth:3,slug:`loggerconfig`,text:"`logger(config)`"},{depth:2,slug:`other-package-managers`,text:`Other Package Managers`},{depth:3,slug:`maven`,text:`Maven`},{depth:3,slug:`maven-modules`,text:`Maven modules`},{depth:3,slug:`gradle`,text:`Gradle`},{depth:2,slug:`examples`,text:`Examples`},{depth:3,slug:`build-tool-integration`,text:`Build Tool Integration`},{depth:3,slug:`ci-validation`,text:`CI Validation`},{depth:3,slug:`custom-logger`,text:`Custom Logger`},{depth:3,slug:`error-handling`,text:`Error Handling`},{depth:2,slug:`environment-variables`,text:`Environment Variables`},{depth:3,slug:`debugtrue`,text:"`DEBUG=true`"},{depth:3,slug:`provider-tokens`,text:`Provider Tokens`},{depth:2,slug:`typescript`,text:`TypeScript`}];export{r as default,a as headings};