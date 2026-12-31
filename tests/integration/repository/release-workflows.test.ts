import { assertExcludesText, assertContainsText } from "../../unit/scripts/utils";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cases = [
  {
    name: "checks the full PR commit range for AI attribution without the synthetic merge",
    run: () => {
      const workflow = readWorkflow("ci.yml");
      const job = workflow.match(/^  commit-attribution:\n(?: {4}.*\n|\n)+/m)?.[0];
      assert.ok(job, "Missing commit-attribution check");
      assertContainsText(job, "fetch-depth: 0");
      assertContainsText(job, "persist-credentials: false");
      assertContainsText(job, "BASE_SHA: ${{ github.event.pull_request.base.sha }}");
      assertContainsText(job, "HEAD_SHA: ${{ github.event.pull_request.head.sha }}");
      assertContainsText(job, "shell: bash");
      assertContainsText(job, '"$BASE_SHA..$HEAD_SHA" -- |');
      assertContainsText(job, "node scripts/setup/commit-attribution.ts --history");
    },
  },
  {
    name: "uses the established external-test dispatch credential and event",
    run: () => {
      const workflow = readWorkflow("test-release.yml");
      assertContainsText(workflow, "github-token: ${{ secrets.REPO_ACCESS_TOKEN }}");
      assertContainsText(workflow, "event_type: 'pastoralist_update'");
      assertExcludesText(workflow, "PASTORALIST_TEST_DISPATCH_TOKEN");
      assertExcludesText(workflow, "event_type: 'pastoralist-release'");
    },
  },
  {
    name: "runs published-release tests from the trusted workflow commit",
    run: () => {
      const workflow = readWorkflow("test-release.yml");
      assertContainsText(workflow, 'ref: "${{ github.workflow_sha }}"');
      assertExcludesText(workflow, "github.event.workflow_run.head_sha");
      assertExcludesText(workflow, "github.event.pull_request");
    },
  },
  {
    name: "builds published-release images from existing files",
    run: () => {
      const workflow = readWorkflow("test-release.yml");
      const sources = Array.from(workflow.matchAll(/^\s+COPY\s+(\S+)\s+/gm));
      assert.ok(sources.length > 0);
      sources.forEach(([, source]) => {
        const path = resolve(source);
        assert.ok(existsSync(path), `Docker COPY source does not exist: ${source}`);
      });
    },
  },
  {
    name: "exports the Homebrew version before validation",
    run: () => {
      const workflow = readWorkflow("homebrew.yml");
      const steps = [
        'export VERSION="${RELEASE_REF#v}"',
        "pnpm exec jiti scripts/release/brew.ts validate-version",
      ];
      const [exportIndex, validationIndex] = steps.map((step) => workflow.indexOf(step));

      assert.ok(exportIndex > -1);
      assert.ok(validationIndex > exportIndex);
    },
  },
  {
    name: "does not overwrite release assets",
    run: () => {
      const workflows = [readWorkflow("publish.yml"), readWorkflow("homebrew.yml")];

      workflows.forEach((workflow) => assertExcludesText(workflow, "--clobber"));
      workflows.forEach((workflow) =>
        assertContainsText(workflow, "scripts/release/upload-assets.sh"),
      );
    },
  },
  {
    name: "publishes draft releases by numeric ID",
    run: () => {
      const workflow = readWorkflow("homebrew.yml");

      assertContainsText(workflow, "path: release-tools");
      assertContainsText(workflow, 'ref: "${{ github.workflow_sha }}"');
      assertContainsText(workflow, "release-tools/scripts/release/upload-assets.sh");
      assertContainsText(workflow, "releases/$RELEASE_ID");
      assertExcludesText(workflow, 'gh release edit "v${VERSION}"');
    },
  },
  {
    name: "keeps npm tarballs out of Homebrew publication",
    run: () => {
      const workflows = [readWorkflow("publish.yml"), readWorkflow("homebrew.yml")];
      workflows.forEach((workflow) => assertExcludesText(workflow, "FORMULA_PATH"));
      workflows.forEach((workflow) => assertExcludesText(workflow, "brew.ts generate"));
      assertExcludesText(readWorkflow("homebrew.yml"), "npm view");
    },
  },
  {
    name: "validates the tag against the package version before publication",
    run: () => {
      const workflow = readWorkflow("publish.yml");
      const steps = ['test "$VERSION" = "$PACKAGE_VERSION"', "npm publish"];
      const [validationIndex, publishIndex] = steps.map((step) => workflow.indexOf(step));

      assert.ok(validationIndex > -1);
      assert.ok(publishIndex > validationIndex);
    },
  },
  {
    name: "holds npm approval behind the packed uv smoke",
    run: () => {
      const workflow = readWorkflow("publish.yml");
      const [buildJobs, publishing] = workflow.split("  publish:");
      const [publishJob] = publishing.split("  homebrew:");
      assertContainsText(buildJobs, "github.event_name == 'push'");
      assertContainsText(buildJobs, "INTEGRITY: ${{ steps.pack.outputs.integrity }}");
      assertContainsText(buildJobs, "sh /app/smoke-npm-uv.sh /app/candidate.tgz");
      assertExcludesText(buildJobs, "id-token: write");
      assertContainsText(publishJob, "needs: pack-release");
      assertContainsText(publishJob, "environment: npm-publish");
      assertContainsText(publishJob, "id-token: write");
      assertContainsText(publishJob, "actions/download-artifact@");
      assertContainsText(publishJob, 'npm publish "$TARBALL"');
    },
  },
  {
    name: "runs the installed uv smoke for published versions",
    run: () => {
      const workflow = readWorkflow("test-release.yml");
      const [, smokeTest] = workflow.split("- name: Smoke test the published npm CLI with uv");
      assertContainsText(workflow, "github.event.workflow_run.event == 'push'");
      assertContainsText(smokeTest, "if: steps.version.outputs.uv_supported == 'true'");
      assertContainsText(smokeTest, 'npm view "pastoralist@$VERSION" dist.integrity');
      assertContainsText(smokeTest, "sh /app/smoke-npm-uv.sh /app/candidate.tgz");
    },
  },
  {
    name: "verifies the SLSA bundle before attaching it to GitHub releases",
    run: () => {
      const workflow = readWorkflow("publish.yml");
      const verification = 'gh attestation verify "$TARBALL" --bundle "$PROVENANCE_BUNDLE"';
      const releaseAssets = '"$TARBALL" "$SIGSTORE_BUNDLE" "$PROVENANCE_BUNDLE"';
      const steps = [verification, 'npm publish "$TARBALL"'];
      const [verifyIndex, publishIndex] = steps.map((step) => workflow.indexOf(step));
      assert.ok(verifyIndex > -1);
      assert.ok(verifyIndex < publishIndex);
      assertContainsText(workflow, 'PROVENANCE_BUNDLE="$TARBALL.intoto.jsonl"');
      assertContainsText(workflow, `gh release create "$VERSION" ${releaseAssets}`);
      assertContainsText(
        workflow,
        `sh scripts/release/upload-assets.sh "$VERSION" ${releaseAssets}`,
      );
    },
  },
  {
    name: "delegates formula updates to the tap after publishing binaries",
    run: () => {
      const workflow = readWorkflow("homebrew.yml");
      const publisher = "yowainwright/homebrew-tap/.github/workflows/publish-formula.yml@";
      assertContainsText(workflow, publisher);
      assertExcludesText(workflow, "preflight_only: true");
      assertContainsText(workflow, "needs: publish-binaries");
      assertContainsText(workflow, "package: pastoralist");
      assertContainsText(workflow, "tag: ${{ inputs.version }}");
      assertContainsText(workflow, "tap_token: ${{ secrets.HOMEBREW_TAP_TOKEN }}");
      assertExcludesText(workflow, "gh repo clone");
    },
  },
  {
    name: "validates the binary formula before publishing the stable release",
    run: () => {
      const workflow = readWorkflow("homebrew.yml");
      const steps = [
        "brew-preflight.rb \\",
        "brew --cache --formula",
        "brew audit --strict",
        "brew install --build-from-source",
        "brew test",
        "-F draft=false",
      ];
      const indexes = steps.map((step) => workflow.indexOf(step));
      indexes.forEach((index) => assert.ok(index > -1));
      const ordered = indexes.every(
        (index, position) => position === 0 || index > indexes[position - 1],
      );
      assert.ok(ordered);
      assertContainsText(workflow, 'test -z "$DEPENDENCIES"');
    },
  },
  {
    name: "keeps tap credentials behind the Homebrew environment gate",
    run: () => {
      const workflow = readWorkflow("homebrew.yml");
      const buildJob = workflow.split("  publish-binaries:")[0];
      assertExcludesText(buildJob, "${{ secrets.HOMEBREW_TAP_TOKEN }}");
      const gatedJob = workflow.split("  publish-binaries:")[1].split("  homebrew:")[0];
      assertContainsText(gatedJob, "environment: homebrew-publish");
      assertContainsText(gatedJob, "GH_TOKEN: ${{ secrets.HOMEBREW_TAP_TOKEN }}");
      const publisher = workflow.split("  homebrew:")[1];
      assertContainsText(publisher, "needs: publish-binaries");
    },
  },
  {
    name: "uses ScriptC for release binaries",
    run: () => {
      const workflows = [readWorkflow("ci.yml"), readWorkflow("homebrew.yml")];

      workflows.forEach((workflow) => assertContainsText(workflow, "ScriptC binary"));
    },
  },
  {
    name: "publishes the Homebrew binary asset matrix",
    run: () => {
      const workflow = readWorkflow("homebrew.yml");
      const targets = ["darwin-arm64", "darwin-amd64", "linux-arm64", "linux-amd64"];

      targets.forEach((target) => assertContainsText(workflow, `target: ${target}`));
      assertContainsText(workflow, "actions/upload-artifact@");
      assertContainsText(workflow, "actions/download-artifact@");
      assertExcludesText(workflow, "mapfile");
      assertContainsText(workflow, "while IFS= read -r asset; do");
      assertContainsText(workflow, "pastoralist-darwin-*");
      assertContainsText(workflow, "pastoralist-linux-*");
      assertContainsText(workflow, 'test "${#BINARY_ASSETS[@]}" -eq 8');
    },
  },
  {
    name: "always cleans Docker resources after e2e runs",
    run: () => {
      const workflow = readWorkflow("ci.yml");
      const cleanupSteps = workflow.match(
        /if: always\(\)\n\s+working-directory: tests\/e2e\n\s+run: docker compose down/g,
      );

      assert.strictEqual(cleanupSteps?.length, 2);
    },
  },
];

const readWorkflow = (name: string): string =>
  readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), "utf8");

describe("release workflows", () => {
  cases.forEach(({ name, run }) => test(name, run));
});
const publishedVersionCases = [
  ["v1.14.2", "false"],
  ["v1.15.0-beta.0", "true"],
  ["2.0.0", "true"],
] as const;

publishedVersionCases.forEach(([version, supportsUv]) => {
  test(`published release ${version} enables uv smoke: ${supportsUv}`, (t) => {
    const workflow = readWorkflow("test-release.yml");
    const [, versionStep] = workflow.split("id: version\n");
    const [step] = versionStep.split("- name: Wait for NPM Package Availability");
    const [, script] = step.split("run: |\n");
    const root = mkdtempSync(join(tmpdir(), "release-version-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const outputPath = join(root, "output");
    const env = { BASH_ENV: "/dev/null", INPUT_VERSION: version, GITHUB_OUTPUT: outputPath };
    execFileSync("bash", ["-e", "-c", script], { env });
    const output = readFileSync(outputPath, "utf8");
    const outputs = output.trim().split("\n");
    assert.ok(outputs.includes(`uv_supported=${supportsUv}`), output);
  });
});
