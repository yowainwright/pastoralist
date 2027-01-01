import{a as e}from"./motion-B9BBAFO9.js";var t=e();function n(e){let n={a:`a`,code:`code`,h2:`h2`,h3:`h3`,p:`p`,pre:`pre`,table:`table`,tbody:`tbody`,td:`td`,th:`th`,thead:`thead`,tr:`tr`,...e.components};return(0,t.jsxs)(t.Fragment,{children:[(0,t.jsx)(n.h2,{id:`install`,children:`Install`}),`
`,(0,t.jsx)(`p`,{id:`add-project-setup`,children:`Install the Pastoralist CLI.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npm install pastoralist --global
`})}),`
`,(0,t.jsx)(n.h3,{id:`project-installation`,children:`Project Installation`}),`
`,(0,t.jsx)(n.p,{children:`To install Pastoralist as a dev dependency instead, choose your package manager:`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`npm install pastoralist --save-dev
pnpm add pastoralist --save-dev
yarn add pastoralist --dev
bun add pastoralist --dev
`})}),`
`,(0,t.jsx)(n.p,{children:`Homebrew is another option for the global CLI:`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`brew install yowainwright/tap/pastoralist
`})}),`
`,(0,t.jsx)(n.h2,{id:`initialize`,children:`Initialize`}),`
`,(0,t.jsx)(`p`,{id:`start-read-only`,children:`From your project root, choose a manifest and preview its appendix.`}),`
`,(0,t.jsxs)(n.table,{children:[(0,t.jsx)(n.thead,{children:(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.th,{children:`Project`}),(0,t.jsx)(n.th,{children:`Preview command`}),(0,t.jsx)(n.th,{children:`Usage evidence`})]})}),(0,t.jsxs)(n.tbody,{children:[(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`npm, pnpm, Yarn, or Bun`}),(0,t.jsx)(n.td,{children:(0,t.jsx)(n.code,{children:`pastoralist doctor`})}),(0,t.jsx)(n.td,{children:`Dependents from the available dependency data`})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`Go module`}),(0,t.jsx)(n.td,{children:(0,t.jsx)(n.code,{children:`pastoralist --path go.mod --dry-run`})}),(0,t.jsx)(n.td,{children:`Usage unknown`})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`Go workspace`}),(0,t.jsx)(n.td,{children:(0,t.jsx)(n.code,{children:`pastoralist --path go.work --dry-run`})}),(0,t.jsx)(n.td,{children:`Usage unknown`})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`Rust / Cargo`}),(0,t.jsx)(n.td,{children:(0,t.jsx)(n.code,{children:`pastoralist --path Cargo.toml --dry-run`})}),(0,t.jsx)(n.td,{children:`Locked graph when Cargo verifies it offline`})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`Python with uv or PDM`}),(0,t.jsx)(n.td,{children:(0,t.jsx)(n.code,{children:`pastoralist --path pyproject.toml --dry-run`})}),(0,t.jsx)(n.td,{children:`Lockfile snapshot when available`})]}),(0,t.jsxs)(n.tr,{children:[(0,t.jsx)(n.td,{children:`Maven`}),(0,t.jsx)(n.td,{children:(0,t.jsx)(n.code,{children:`pastoralist --path pom.xml --dry-run`})}),(0,t.jsx)(n.td,{children:`Matching direct dependencies`})]})]})]}),`
`,(0,t.jsxs)(n.p,{children:[`Go previews require `,(0,t.jsx)(n.code,{children:`go`}),` on `,(0,t.jsx)(n.code,{children:`PATH`}),`. Cargo previews require `,(0,t.jsx)(n.code,{children:`cargo`}),` on `,(0,t.jsx)(n.code,{children:`PATH`}),` and
the workspace root or standalone crate's `,(0,t.jsx)(n.code,{children:`Cargo.toml`}),`.`]}),`
`,(0,t.jsxs)(n.p,{children:[`Omit `,(0,t.jsx)(n.code,{children:`--dry-run`}),` to save an appendix for the selected manifest. Go and Cargo save
to `,(0,t.jsx)(n.code,{children:`.pastoralistrc`}),` by default. Set `,(0,t.jsx)(n.code,{children:`appendixSource`}),` when npm or Python uses the
same config directory. See the `,(0,t.jsx)(n.a,{href:`/docs/api-reference/#other-package-managers`,children:`package-manager reference`}),`
for the supported declarations and other Python inputs.`]}),`
`,(0,t.jsx)(n.p,{children:`Guided setup is optional. Use it to configure workspaces and security checks.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`pastoralist init # Opens guided setup for this project.
`})}),`
`,(0,t.jsx)(n.h2,{id:`add-agent-setup`,children:`Add Agent Setup`}),`
`,(0,t.jsx)(n.p,{children:`Install the bundled skill to give coding agents the project's override tracking commands.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`pastoralist init agent-skill
`})}),`
`,(0,t.jsx)(n.h2,{id:`add-the-install-hook`,children:`Add The Install Hook`}),`
`,(0,t.jsx)(n.p,{children:`With Pastoralist installed as a project dependency, add a postinstall hook to update tracking after installs:`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-json`,"data-meta":`title="package.json" {3}`,children:`{
  "scripts": {
    "postinstall": "pastoralist"
  }
}
`})}),`
`,(0,t.jsx)(n.p,{children:`Pastoralist can add that hook automatically:`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`pastoralist --setup-hook
`})}),`
`,(0,t.jsx)(n.h2,{id:`verify-changes`,children:`Verify Changes`}),`
`,(0,t.jsx)(`p`,{id:`verify`,children:`Preview the changes before applying them locally or in CI.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`pastoralist --dry-run # Previews the appendix update.
pastoralist --dry-run --summary # Adds a summary of the proposed changes.
pastoralist --dry-run --quiet --checkSecurity --strict # Exits with an error if the security scan fails or finds vulnerabilities.
`})}),`
`,(0,t.jsx)(n.p,{children:`JavaScript projects support unused override removal. Preview the changes before applying them.`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-bash`,children:`pastoralist --remove-unused --dry-run
pastoralist --remove-unused
`})}),`
`,(0,t.jsx)(n.h2,{id:`add-ci`,children:`Add CI`}),`
`,(0,t.jsxs)(n.p,{children:[`To check override tracking on pull requests, copy the Basic PR Check workflow
from the `,(0,t.jsx)(n.a,{href:`/docs/github-action`,children:`GitHub Action guide`}),` into `,(0,t.jsx)(n.code,{children:`.github/workflows/pastoralist.yml`}),`.`]}),`
`,(0,t.jsx)(n.h2,{id:`common-starting-config`,children:`Common Starting Config`}),`
`,(0,t.jsx)(n.p,{children:`For a workspace project with OSV security checks:`}),`
`,(0,t.jsx)(n.pre,{children:(0,t.jsx)(n.code,{className:`language-json`,"data-meta":`title="package.json"`,children:`{
  "pastoralist": {
    "depPaths": "workspace",
    "checkSecurity": true,
    "security": {
      "provider": "osv",
      "severityThreshold": "medium",
      "hasWorkspaceSecurityChecks": true
    }
  }
}
`})}),`
`,(0,t.jsxs)(n.p,{children:[`Read `,(0,t.jsx)(n.a,{href:`/docs/configuration`,children:`Configuration`}),` for all options or
`,(0,t.jsx)(n.a,{href:`/docs/workspaces`,children:`Workspaces & Monorepos`}),` for monorepo setup.`]})]})}function r(e={}){let{wrapper:r}=e.components||{};return r?(0,t.jsx)(r,{...e,children:(0,t.jsx)(n,{...e})}):n(e)}var i=[{depth:2,slug:`install`,text:`Install`},{depth:3,slug:`project-installation`,text:`Project Installation`},{depth:2,slug:`initialize`,text:`Initialize`},{depth:2,slug:`add-agent-setup`,text:`Add Agent Setup`},{depth:2,slug:`add-the-install-hook`,text:`Add The Install Hook`},{depth:2,slug:`verify-changes`,text:`Verify Changes`},{depth:2,slug:`add-ci`,text:`Add CI`},{depth:2,slug:`common-starting-config`,text:`Common Starting Config`}];export{r as default,i as headings};