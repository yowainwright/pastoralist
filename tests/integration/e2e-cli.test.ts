import { test, beforeEach, afterEach, type TestContext } from "node:test";
import { execFileSync } from "node:child_process";
import { mock } from "../unit/setup";
import assert from "node:assert/strict";
import {
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  cpSync,
} from "fs";
import { dirname, resolve, join } from "path";
import { action, run } from "../../src/cli/index";
import type {
  Appendix,
  KeepConstraint,
  OSVPartialVulnerability,
  SecurityOverrideDetail,
} from "../../src/types";
import * as packageJSON from "../../src/core/package";
import { clearOSVCache } from "../../src/core/security/providers/osv";
import { clearRegistryCache } from "../../src/utils/npm";
import { clearConfigCache, loadCliConfig, loadConfigWithSource } from "../../src/config";
import { buildMergedOptions } from "../../src/cli/security";
import type { NpmPackageEntry } from "../../src/mgrs/npm/types";
import { parsePnpmWorkspaceOverrides } from "../../src/core/overrides";

const TEST_DIR = resolve(import.meta.dirname, ".test-e2e-cli");
const UV_FIXTURE_DIR = resolve(import.meta.dirname, "../e2e/fixtures/uv");
const CARGO_FIXTURE_DIR = resolve(import.meta.dirname, "../e2e/fixtures/rust");
const MAVEN_POM = readFileSync(resolve("tests/e2e/fixtures/maven/pom.xml"), "utf8");
const MAVEN_CHILD = readFileSync(resolve("tests/e2e/fixtures/maven/child/pom.xml"), "utf8");
const unsupportedBestCase = { enabled: true };
const unsupportedTrackingOperations = [
  { removeUnused: true },
  { checkSecurity: true },
  { forceSecurityRefactor: true },
  { bestCase: unsupportedBestCase },
];
const uvOverrideRequirements = [
  ["urllib3[secure]>=2,<3; python_version >= '3.9'", "[secure]>=2,<3; python_version >= '3.9'"],
  ["Urllib3 @ https://example.com/urllib3.whl", "@ https://example.com/urllib3.whl"],
  ["urllib3", "*"],
];
const invalidUvSettings = [
  'override-dependencies = ["urllib3==2.8.0", "URLLIB3==2.3.0"]',
  'override-dependencies = [{ package = { name = "requests" }, dependencies = ["urllib3==2.8.0"] }]',
];
const npmCves = ["CVE-2024-0001"];
const npmLedger = {
  addedDate: "2026-11-15",
  cves: npmCves,
  keep: true,
  potentiallyFixedIn: "2.0.0",
};
const sharedUvLedgerTargets: Array<[string, boolean]> = [
  [".pastoralistrc", false],
  [".pastoralistrc", true],
  ["ledger.json", true],
];
const UV_EXTRAS_LOCK = `version = 1
[[package]]
name = "uv-fixture"
version = "0.1.0"
source = { virtual = "." }
dependencies = [{ name = "requests" }, { name = "plain" }, { name = "socks" }]
[[package]]
name = "plain"
version = "1"
source = { registry = "https://pypi.org/simple" }
dependencies = [{ name = "requests" }]
[[package]]
name = "socks"
version = "1"
source = { registry = "https://pypi.org/simple" }
dependencies = [{ name = "requests", extra = ["socks"] }]
[[package]]
name = "requests"
version = "2.34.2"
source = { registry = "https://pypi.org/simple" }
[package.optional-dependencies]
socks = [{ name = "pysocks" }]
[package.dev-dependencies]
test = [{ name = "pysocks" }]
[[package]]
name = "pysocks"
version = "1.7.1"
source = { registry = "https://pypi.org/simple" }
`;
const invalidUvLocks = [
  "version = 999\n",
  'version = "broken',
  "version = 1\npackage = []\n",
  'version = 1\n[[package]]\nname = "requests"\nsource = { registry = "https://pypi.org/simple" }\n',
  'version = 1\n[[package]]\nname = "uv-fixture"\nversion = 1\nsource = { editable = "." }\n',
];
const REMOVAL_FIXTURE_VERSIONS: Record<string, string> = {
  lodash: "4.17.21",
  express: "4.18.2",
  qs: "6.11.0",
};
const pdmLockFailures = [
  { name: "missing", content: undefined, reason: "missing-lockfile" },
  { name: "malformed", content: "[[[", reason: "invalid-or-unsupported-lockfile" },
  {
    name: "unsupported",
    content: '[metadata]\nlock_version = "99.0"',
    reason: "invalid-or-unsupported-lockfile",
  },
];
const pdmOverrideValues = ["", "2.8.0", ">=2,<3", "https://example.com/urllib3.whl"];
const pdmVersionedPackages = `[[package]]
name = "legacy"
version = "1"
dependencies = ["bridge==1"]
[[package]]
name = "modern"
version = "1"
dependencies = ["bridge==2"]
[[package]]
name = "bridge"
version = "1"
groups = ["default"]
[[package]]
name = "bridge"
version = "2"
groups = ["test"]
dependencies = ["urllib3"]
[[package]]
name = "urllib3"
version = "2.8.0"
`;
const pdmConditionalPackages = `[[package]]
name = "requests"
version = "2.34.2"
dependencies = ["urllib3; sys_platform == 'win32'"]
[[package]]
name = "urllib3"
version = "2.8.0"
`;
const pdmRootRanges = [
  { range: ">=3", parent: "urllib3 (dependency usage unknown)" },
  { range: ">=2,<3", parent: "urllib3 (required by requests)" },
];
const { resolveJSON } = packageJSON;
const CONFIG_PRECEDENCE_DEPS = {
  resolveJSON,
  loadConfigWithSource,
  buildMergedOptions,
};
const PACKAGE_PRECEDENCE_SECURITY = { enabled: false, provider: "github", strict: false };
const PACKAGE_PRECEDENCE_SETTINGS = { security: PACKAGE_PRECEDENCE_SECURITY };
const PACKAGE_PRECEDENCE_MANIFEST = {
  name: "config-precedence",
  version: "1.0.0",
  pastoralist: PACKAGE_PRECEDENCE_SETTINGS,
};
const FILE_PRECEDENCE_SECURITY = { enabled: true, provider: "npm", strict: true };
const FILE_PRECEDENCE_SETTINGS = { security: FILE_PRECEDENCE_SECURITY };
const CLI_PRECEDENCE_OPTIONS = {
  checkSecurity: false,
  securityProvider: "osv",
  strict: false,
} as const;
const DEFAULT_PRECEDENCE_OPTIONS = {};
const CONFIG_PRECEDENCE_CASES = [
  {
    name: "config file overrides package.json",
    options: DEFAULT_PRECEDENCE_OPTIONS,
    enabled: true,
    provider: "npm",
  },
  {
    name: "command options override config files including explicit false",
    options: CLI_PRECEDENCE_OPTIONS,
    enabled: false,
    provider: "osv",
  },
];
const CHECK_SECURITY_ENABLED = { checkSecurity: true };
const CHECK_SECURITY_DISABLED = { checkSecurity: false };
const SECURITY_ENABLED = { enabled: true };
const SECURITY_DISABLED = { enabled: false };
const NESTED_SECURITY_ENABLED = { security: SECURITY_ENABLED };
const NESTED_SECURITY_DISABLED = { security: SECURITY_DISABLED };
const SECURITY_ALIAS_CASES = [
  ["top-level true", NESTED_SECURITY_DISABLED, CHECK_SECURITY_ENABLED, true],
  ["top-level false", NESTED_SECURITY_ENABLED, CHECK_SECURITY_DISABLED, false],
  ["nested true", CHECK_SECURITY_DISABLED, NESTED_SECURITY_ENABLED, true],
  ["nested false", CHECK_SECURITY_ENABLED, NESTED_SECURITY_DISABLED, false],
] as const;
const singleOverrideDependencies = {
  lodash: "^4.17.20",
};
const singleOverrideOverrides = {
  lodash: "4.17.21",
};
const singleOverrideManifest = {
  name: "test-single",
  version: "1.0.0",
  dependencies: singleOverrideDependencies,
  overrides: singleOverrideOverrides,
};
const nestedOverrideDependencies = {
  pg: "^8.13.0",
};
const nestedOverrideOverridesPg = {
  "pg-types": "^4.0.1",
};
const nestedOverrideOverrides = {
  pg: nestedOverrideOverridesPg,
};
const nestedOverrideManifest = {
  name: "test-nested",
  version: "1.0.0",
  dependencies: nestedOverrideDependencies,
  overrides: nestedOverrideOverrides,
};
const multipleOverridesDependencies = {
  lodash: "^4.17.20",
  express: "^4.18.0",
  react: "^18.0.0",
};
const multipleOverridesOverrides = {
  lodash: "4.17.21",
  minimist: "1.2.8",
  "node-fetch": "2.7.0",
};
const multipleOverridesManifest = {
  name: "test-multiple",
  version: "1.0.0",
  dependencies: multipleOverridesDependencies,
  overrides: multipleOverridesOverrides,
};
const noOverridesDependencies = {
  lodash: "^4.17.21",
};
const noOverridesManifest = {
  name: "test-no-overrides",
  version: "1.0.0",
  dependencies: noOverridesDependencies,
};
const yarnResolutionsDependencies = {
  lodash: "^4.17.20",
};
const yarnResolutionsResolutions = {
  lodash: "4.17.21",
};
const yarnResolutionsManifest = {
  name: "test-yarn",
  version: "1.0.0",
  dependencies: yarnResolutionsDependencies,
  resolutions: yarnResolutionsResolutions,
};
const pnpmOverridesDependencies = {
  lodash: "^4.17.20",
};
const pnpmOverridesPnpmOverrides = {
  lodash: "4.17.21",
};
const pnpmOverridesPnpm = {
  overrides: pnpmOverridesPnpmOverrides,
};
const pnpmOverridesManifest = {
  name: "test-pnpm",
  version: "1.0.0",
  dependencies: pnpmOverridesDependencies,
  pnpm: pnpmOverridesPnpm,
};
const pnpmWorkspaceYamlOverridesDependencies = {
  lodash: "^4.17.20",
};
const pnpmWorkspaceYamlOverridesManifest = {
  name: "test-pnpm-yaml",
  version: "1.0.0",
  packageManager: "pnpm@11.0.0",
  dependencies: pnpmWorkspaceYamlOverridesDependencies,
};
const pnpmWorkspaceYamlOverridesWorkspace = '# workspace\noverrides:\n  lodash: "4.17.21"\n';
const existingConfigDependencies = {
  lodash: "^4.17.20",
};
const existingConfigOverrides = {
  lodash: "4.17.21",
};
const existingConfigConfigSecurity = {
  enabled: false,
  provider: "osv",
};
const existingConfigConfig = {
  security: existingConfigConfigSecurity,
};
const existingConfigManifest = {
  name: "test-existing",
  version: "1.0.0",
  dependencies: existingConfigDependencies,
  overrides: existingConfigOverrides,
  pastoralist: existingConfigConfig,
};
const externalJsonLedgerDependencies = { lodash: "^4.17.20" };
const externalJsonLedgerOverrides = { lodash: "4.17.21" };
const externalJsonLedgerManifest = {
  name: "test-external-json-ledger",
  version: "1.0.0",
  dependencies: externalJsonLedgerDependencies,
  overrides: externalJsonLedgerOverrides,
};
const externalJsonLedgerSecurity = { enabled: false, provider: "osv" };
const javascriptConfigLedgerDependencies = { lodash: "^4.17.20" };
const javascriptConfigLedgerOverrides = { lodash: "4.17.21" };
const javascriptConfigLedgerManifest = {
  name: "test-javascript-config-ledger",
  version: "1.0.0",
  dependencies: javascriptConfigLedgerDependencies,
  overrides: javascriptConfigLedgerOverrides,
};
const javascriptConfigLedgerSource =
  'module.exports = { security: { enabled: false, provider: "osv" } };\n';
const javascriptConfigExternalLedgerDependencies = { lodash: "^4.17.20" };
const javascriptConfigExternalLedgerOverrides = { lodash: "4.17.21" };
const javascriptConfigExternalLedgerManifest = {
  name: "test-javascript-config-external-ledger",
  version: "1.0.0",
  dependencies: javascriptConfigExternalLedgerDependencies,
  overrides: javascriptConfigExternalLedgerOverrides,
};
const javascriptConfigExternalLedgerSource =
  'module.exports = { appendixSource: "ledger.json", security: { enabled: false } };\n';
const dryRunDependencies = {
  lodash: "^4.17.20",
};
const dryRunOverrides = {
  lodash: "4.17.21",
};
const devDepsDevDependencies = {
  typescript: "^5.0.0",
  jest: "^29.0.0",
};
const devDepsOverrides = {
  "ansi-regex": "5.0.1",
};
const devDepsManifest = {
  name: "test-dev-deps",
  version: "1.0.0",
  devDependencies: devDepsDevDependencies,
  overrides: devDepsOverrides,
};
const emptyDepsOverrides = {
  lodash: "4.17.21",
};
const emptyDepsManifest = {
  name: "test-empty",
  version: "1.0.0",
  overrides: emptyDepsOverrides,
};
const existingAppendixDependencies = {
  lodash: "^4.17.20",
  express: "^4.18.0",
};
const existingAppendixOverrides = {
  lodash: "4.17.21",
  minimist: "1.2.8",
};
const existingAppendixLodashDependents = {
  "test-existing-appendix": "lodash@^4.17.20",
};
const existingAppendixLodashLedger = {
  addedDate: "2024-01-01T00:00:00.000Z",
};
const existingAppendixLodash = {
  dependents: existingAppendixLodashDependents,
  ledger: existingAppendixLodashLedger,
};
const existingAppendixAppendix = {
  "lodash@4.17.21": existingAppendixLodash,
};
const existingAppendixConfig = {
  appendix: existingAppendixAppendix,
};
const existingAppendixManifest = {
  name: "test-existing-appendix",
  version: "1.0.0",
  dependencies: existingAppendixDependencies,
  overrides: existingAppendixOverrides,
  pastoralist: existingAppendixConfig,
};
const legacySelfOverrideLedger = {
  addedDate: "2024-01-01T00:00:00.000Z",
  reason: "Keep pinned for compatibility",
  keep: true,
};
const legacySelfOverrideValue = { ".": "4.21.2", qs: "6.13.0" };
const legacySelfOverrides = { express: legacySelfOverrideValue };

const keepTrueRoundtripDependencies = { lodash: "^4.17.20" };
const keepTrueRoundtripOverrides = { lodash: "4.17.21" };
const keepTrueRoundtripLodashDependents = {
  "test-keep-true": "lodash@^4.17.20",
};
const keepTrueRoundtripLodashLedgerCves = ["CVE-2021-23337"];
const keepTrueRoundtripLodashLedger = {
  addedDate: "2024-01-01T00:00:00.000Z",
  keep: true,
  cves: keepTrueRoundtripLodashLedgerCves,
};
const keepTrueRoundtripLodash = {
  dependents: keepTrueRoundtripLodashDependents,
  ledger: keepTrueRoundtripLodashLedger,
};
const keepTrueRoundtripAppendix = {
  "lodash@4.17.21": keepTrueRoundtripLodash,
};
const keepTrueRoundtripConfig = {
  appendix: keepTrueRoundtripAppendix,
};
const keepTrueRoundtripManifest = {
  name: "test-keep-true",
  version: "1.0.0",
  dependencies: keepTrueRoundtripDependencies,
  overrides: keepTrueRoundtripOverrides,
  pastoralist: keepTrueRoundtripConfig,
};
const keepConstraintRoundtripKeepConstraint: KeepConstraint = {
  reason: "awaiting upstream patch",
  untilVersion: "4.18.0",
};
const keepConstraintRoundtripDependencies = { lodash: "^4.17.20" };
const keepConstraintRoundtripOverrides = { lodash: "4.17.21" };
const keepConstraintRoundtripDependents = { "test-keep-constraint": "lodash@^4.17.20" };
const keepConstraintRoundtripCves = ["CVE-2021-23337"];
const keepConstraintLedger = {
  addedDate: "2024-01-01T00:00:00.000Z",
  keep: keepConstraintRoundtripKeepConstraint,
  cves: keepConstraintRoundtripCves,
};
const keepConstraintEntry = {
  dependents: keepConstraintRoundtripDependents,
  ledger: keepConstraintLedger,
};
const keepConstraintAppendix = {
  "lodash@4.17.21": keepConstraintEntry,
};
const keepConstraintConfig = {
  appendix: keepConstraintAppendix,
};
const removeUnusedKeepTrueDependencies = { lodash: "^4.17.20" };
const removeUnusedKeepTrueOverrides = { lodash: "4.17.21", "orphan-pkg": "2.0.0" };
const removeUnusedKeepTrueOrphanDependents = {
  "test-remove-keep": "orphan-pkg (unused override)",
};
const removeUnusedKeepTrueOrphanLedgerCves = ["CVE-2024-0001"];
const removeUnusedKeepTrueOrphanLedger = {
  addedDate: "2024-01-01T00:00:00.000Z",
  keep: true,
  cves: removeUnusedKeepTrueOrphanLedgerCves,
};
const removeUnusedKeepTrueOrphan = {
  dependents: removeUnusedKeepTrueOrphanDependents,
  ledger: removeUnusedKeepTrueOrphanLedger,
};
const removeUnusedKeepTrueAppendix = {
  "orphan-pkg@2.0.0": removeUnusedKeepTrueOrphan,
};
const removeUnusedKeepTrueConfig = {
  appendix: removeUnusedKeepTrueAppendix,
};
const removeUnusedKeepTrueManifest = {
  name: "test-remove-keep",
  version: "1.0.0",
  dependencies: removeUnusedKeepTrueDependencies,
  overrides: removeUnusedKeepTrueOverrides,
  pastoralist: removeUnusedKeepTrueConfig,
};
const removeUnusedKeepConstraintDependencies = { lodash: "^4.17.20" };
const removeUnusedKeepConstraintOverrides = { lodash: "4.17.21", "orphan-pkg": "2.0.0" };
const removeUnusedKeepConstraintOrphanDependents = {
  "test-remove-keep-constraint": "orphan-pkg (unused override)",
};
const removeUnusedKeepConstraintOrphanLedgerKeep = {
  reason: "pending security review",
  untilVersion: "3.0.0",
};
const removeUnusedKeepConstraintOrphanLedger = {
  addedDate: "2024-01-01T00:00:00.000Z",
  keep: removeUnusedKeepConstraintOrphanLedgerKeep,
};
const removeUnusedKeepConstraintOrphan = {
  dependents: removeUnusedKeepConstraintOrphanDependents,
  ledger: removeUnusedKeepConstraintOrphanLedger,
};
const removeUnusedKeepConstraintAppendix = {
  "orphan-pkg@2.0.0": removeUnusedKeepConstraintOrphan,
};
const removeUnusedKeepConstraintConfig = {
  appendix: removeUnusedKeepConstraintAppendix,
};
const removeUnusedKeepConstraintManifest = {
  name: "test-remove-keep-constraint",
  version: "1.0.0",
  dependencies: removeUnusedKeepConstraintDependencies,
  overrides: removeUnusedKeepConstraintOverrides,
  pastoralist: removeUnusedKeepConstraintConfig,
};
const cveDetailsLedgerDependencies = { lodash: "^4.17.20" };
const cveDetailsLedgerOverrides = { lodash: "4.17.21" };
const cveDetailsLedgerManifest = {
  name: "test-cve-details",
  version: "1.0.0",
  dependencies: cveDetailsLedgerDependencies,
  overrides: cveDetailsLedgerOverrides,
};
const cveDetailsLedgerCves = ["CVE-2021-23337", "CVE-2020-28500"];
const cveSecurityDetails: SecurityOverrideDetail[] = [
  {
    packageName: "lodash",
    reason: "Prototype pollution",
    cves: cveDetailsLedgerCves,
    severity: "high",
    vulnerableRange: "< 4.17.21",
    patchedVersion: "4.17.21",
    url: "https://nvd.nist.gov/vuln/detail/CVE-2021-23337",
  },
];
const scanPipelineSeamDependencies = { parent: "1.0.0" };
const scanPipelineSeamManifest = {
  name: "test-scan-seam",
  version: "1.0.0",
  dependencies: scanPipelineSeamDependencies,
};
const scanParentDependencies = { lodash: "^4.17.0" };
const scanPipelineSeamParent = {
  name: "parent",
  version: "1.0.0",
  dependencies: scanParentDependencies,
};
const scanParentVulnerabilities: OSVPartialVulnerability[] = [];
const scanLodashVulnerabilities = [{ id: "GHSA-p6mc-m468-83gw" }];
const scanBatchResults = [
  { vulns: scanParentVulnerabilities },
  { vulns: scanLodashVulnerabilities },
];
const scanPipelineSeamMockOSVBatchResponse = {
  results: scanBatchResults,
};
const scanAdvisoryAliases = ["CVE-2021-23337"];
const scanAffectedPackage = { name: "lodash", ecosystem: "npm" };
const scanVersionEvents = [{ introduced: "0" }, { fixed: "4.17.21" }];
const scanVersionRanges = [
  {
    type: "SEMVER",
    events: scanVersionEvents,
  },
];
const scanAffectedPackages = [
  {
    package: scanAffectedPackage,
    ranges: scanVersionRanges,
  },
];
const scanAdvisoryReferences = [
  {
    type: "ADVISORY",
    url: "https://github.com/advisories/GHSA-p6mc-m468-83gw",
  },
];
const scanAdvisoryMetadata = { severity: "HIGH" };
const scanPipelineSeamMockOSVVulnResponse = {
  id: "GHSA-p6mc-m468-83gw",
  summary: "Prototype Pollution in lodash",
  details: "lodash prior to 4.17.21 is vulnerable",
  aliases: scanAdvisoryAliases,
  affected: scanAffectedPackages,
  references: scanAdvisoryReferences,
  database_specific: scanAdvisoryMetadata,
};
const distTags = { latest: "4.17.21" };
const patchedLodashVersion = {};
const currentLodashVersion = {};
const vulnerableLodashVersion = {};
const scanRegistryVersions = {
  "4.17.21": patchedLodashVersion,
  "4.17.20": currentLodashVersion,
  "4.17.15": vulnerableLodashVersion,
};
const scanPipelineSeamMockNpmResponse = {
  "dist-tags": distTags,
  versions: scanRegistryVersions,
};
const scanRootDependencies = { parent: "1.0.0" };
const scanRootPackage = { dependencies: scanRootDependencies };
const scanLodashPackage = { version: "4.17.15" };
const scanPackages = {
  "": scanRootPackage,
  "node_modules/parent": scanPipelineSeamParent,
  "node_modules/lodash": scanLodashPackage,
};
const scanLockfile = { lockfileVersion: 3, packages: scanPackages };
const legacyCveNormalizeDependencies = { lodash: "^4.17.20" };
const legacyCveNormalizeOverrides = { lodash: "4.17.21" };
const legacyCveNormalizeLodashDependents = {
  "test-legacy-cve": "lodash@^4.17.20",
};
const legacyCveNormalizeLodashLedger = {
  addedDate: "2024-01-01T00:00:00.000Z",
  cve: "CVE-2021-23337",
};
const legacyCveNormalizeLodash = {
  dependents: legacyCveNormalizeLodashDependents,
  ledger: legacyCveNormalizeLodashLedger,
};
const legacyCveNormalizeAppendix = {
  "lodash@4.17.21": legacyCveNormalizeLodash,
};
const legacyCveNormalizeConfig = {
  appendix: legacyCveNormalizeAppendix,
};
const legacyCveNormalizeManifest = {
  name: "test-legacy-cve",
  version: "1.0.0",
  dependencies: legacyCveNormalizeDependencies,
  overrides: legacyCveNormalizeOverrides,
  pastoralist: legacyCveNormalizeConfig,
};
const orphanedOverrideDependencies = { lodash: "^4.17.20" };
const orphanedOverrideOverrides = { lodash: "4.17.21", "phantom-pkg": "2.0.0" };
const orphanedOverrideManifest = {
  name: "test-orphaned",
  version: "1.0.0",
  dependencies: orphanedOverrideDependencies,
  overrides: orphanedOverrideOverrides,
};
const fixture24061Dependencies = { lodash: "^4.17.20" };
const fixture24061Overrides = { lodash: "4.17.21", "phantom-pkg": "2.0.0" };
const fixture24061Manifest = {
  name: "test-incomplete-lock",
  version: "1.0.0",
  dependencies: fixture24061Dependencies,
  overrides: fixture24061Overrides,
};
const incompleteRemovalDependencies = { lodash: "^4.17.20" };
const incompleteRemovalOverrides = {
  lodash: "4.17.21",
  "phantom-pkg": "2.0.0",
  "blocked-pkg": "3.0.0",
};
const securityRemovableKeys = ["phantom-pkg@2.0.0", "blocked-pkg@3.0.0"];
const securityAllowedKeys = ["phantom-pkg@2.0.0"];
const securityBlockedKeys = ["blocked-pkg@3.0.0"];
const noNewVulnerabilities: string[] = [];
const securityRemovalVerification = {
  removableKeys: securityRemovableKeys,
  allowedKeys: securityAllowedKeys,
  blockedKeys: securityBlockedKeys,
  beforeAlertCount: 0,
  afterAlertCount: 0,
  beforeRiskScore: 0,
  afterRiskScore: 0,
  newVulnerabilityKeys: noNewVulnerabilities,
  status: "blocked",
};
const transitiveCleanupDependencies = { express: "^4.18.0" };
const transitiveCleanupOverrides = { qs: "6.11.0", orphan: "1.0.0" };
const transitiveCleanupManifest = {
  name: "test-transitive-cleanup",
  version: "1.0.0",
  dependencies: transitiveCleanupDependencies,
  overrides: transitiveCleanupOverrides,
};
const proofWorkspaces = ["packages/*"];
const proofOverrides = { lodash: "4.17.21", phantom: "2.0.0" };
const proofConfig = {
  name: "root-app",
  version: "1.0.0",
  workspaces: proofWorkspaces,
  dependencies: incompleteRemovalDependencies,
  overrides: proofOverrides,
};
const modernPnpmWorkspace = `# preserve workspace configuration
catalog:
  leaf: '2.0.0'
overrides:
  'parent>leaf': 'catalog:' # shared version
  'form-data@': '4.0.6' # convergence
  aliased: 'npm:fork@2.0.0'
  'parent>removed': '-' # deliberate removal
  orphan: '1.0.0'
  orphan-alias: 'npm:unused-fork@1.0.0'
`;
const modernPnpmLock = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      parent:
        specifier: 1.0.0
        version: 1.0.0
snapshots:
  parent@1.0.0:
    dependencies:
      leaf: 2.0.0
      form-data: 4.0.6
      aliased: fork@2.0.0
  leaf@2.0.0: {}
  form-data@4.0.6: {}
  fork@2.0.0: {}
`;
const retainedPnpmOverrides = {
  "parent>leaf": "catalog:",
  "form-data@": "4.0.6",
  aliased: "npm:fork@2.0.0",
  "parent>removed": "-",
};
const preservedPnpmContent = [
  "# shared version",
  "# convergence",
  "# deliberate removal",
  "catalog:\n  leaf: '2.0.0'",
];
const scopedPnpmLock = modernPnpmLock
  .replaceAll("parent", "@scope/parent")
  .replace("version: 1.0.0", "version: 1.0.0(@types/node@26.6.2)")
  .replace("@scope/parent@1.0.0:", "@scope/parent@1.0.0(@types/node@26.6.2):");
const scopedPnpmWorkspace = "overrides:\n  leaf: '2.0.0'\n  orphan: '1.0.0'\n";
const devDepOverrideKeptDependencies = { express: "^4.18.0" };
const devDepOverrideKeptDevDependencies = { qs: "^6.0.0" };
const devDepOverrideKeptOverrides = { express: "4.18.2", qs: "6.11.0" };
const devDepOverrideKeptManifest = {
  name: "test-dev-dep-kept",
  version: "1.0.0",
  dependencies: devDepOverrideKeptDependencies,
  devDependencies: devDepOverrideKeptDevDependencies,
  overrides: devDepOverrideKeptOverrides,
};
const nestedMissingParentDependencies = { lodash: "^4.17.20" };
const nestedMissingParentOverridesPg = { "pg-types": "^4.0.1" };
const nestedMissingParentOverrides = {
  lodash: "4.17.21",
  pg: nestedMissingParentOverridesPg,
};
const nestedMissingParentManifest = {
  name: "test-nested-missing",
  version: "1.0.0",
  dependencies: nestedMissingParentDependencies,
  overrides: nestedMissingParentOverrides,
};
const nestedParentExistsDependencies = { pg: "^8.13.0" };
const nestedParentExistsOverridesPg = { "pg-types": "^4.0.1" };
const nestedParentExistsOverrides = {
  pg: nestedParentExistsOverridesPg,
};
const nestedParentExistsManifest = {
  name: "test-nested-parent",
  version: "1.0.0",
  dependencies: nestedParentExistsDependencies,
  overrides: nestedParentExistsOverrides,
};
const partialCleanupDependencies = { lodash: "^4.17.20", express: "^4.18.0" };
const partialCleanupOverrides = {
  lodash: "4.17.21",
  express: "4.18.2",
  "stale-a": "1.0.0",
  "stale-b": "2.0.0",
};
const partialCleanupManifest = {
  name: "test-partial",
  version: "1.0.0",
  dependencies: partialCleanupDependencies,
  overrides: partialCleanupOverrides,
};
const overridePathsMonoDependencies = { lodash: "^4.17.20" };
const overridePathsMonoOverrides = { lodash: "4.17.21", react: "18.2.0" };
const overridePathsMonoReactPathDependents = {
  "packages/app": "react@^18.0.0",
};
const overridePathsMonoReactPathLedger = {
  addedDate: "2024-01-01T00:00:00.000Z",
};
const overridePathsMonoReactPath = {
  dependents: overridePathsMonoReactPathDependents,
  ledger: overridePathsMonoReactPathLedger,
};
const overridePathsMonoConfigOverridePathsPackagesApp = {
  "react@18.2.0": overridePathsMonoReactPath,
};
const overridePathsMonoConfigOverridePaths = {
  "packages/app": overridePathsMonoConfigOverridePathsPackagesApp,
};
const overridePathsMonoConfig = {
  overridePaths: overridePathsMonoConfigOverridePaths,
};
const overridePathsMonoManifest = {
  name: "test-override-paths",
  version: "1.0.0",
  dependencies: overridePathsMonoDependencies,
  overrides: overridePathsMonoOverrides,
  pastoralist: overridePathsMonoConfig,
};
const keepCleanupIntegrityDependencies = { lodash: "^4.17.20" };
const keepCleanupIntegrityOverrides = {
  lodash: "4.17.21",
  "security-pkg": "3.0.0",
  orphan: "1.0.0",
};
const keepCleanupIntegritySecurityDependents = {
  "test-keep-cleanup": "security-pkg (unused override)",
};
const keepCleanupIntegritySecurityLedgerCves = ["CVE-2024-1234"];
const keepCleanupIntegritySecurityLedger = {
  addedDate: "2024-01-01T00:00:00.000Z",
  keep: true,
  cves: keepCleanupIntegritySecurityLedgerCves,
};
const keepCleanupIntegritySecurity = {
  dependents: keepCleanupIntegritySecurityDependents,
  ledger: keepCleanupIntegritySecurityLedger,
};
const keepCleanupIntegrityAppendix = {
  "security-pkg@3.0.0": keepCleanupIntegritySecurity,
};
const keepCleanupIntegrityConfig = {
  appendix: keepCleanupIntegrityAppendix,
};
const keepCleanupIntegrityManifest = {
  name: "test-keep-cleanup",
  version: "1.0.0",
  dependencies: keepCleanupIntegrityDependencies,
  overrides: keepCleanupIntegrityOverrides,
  pastoralist: keepCleanupIntegrityConfig,
};
const noDepsOverridesOverrides = { "pkg-a": "1.0.0", "pkg-b": "2.0.0" };
const noDepsOverridesManifest = {
  name: "test-no-deps",
  version: "1.0.0",
  overrides: noDepsOverridesOverrides,
};
const idempotencyDependencies = { lodash: "^4.17.20" };
const idempotencyOverrides = { lodash: "4.17.21" };
const idempotencyManifest = {
  name: "test-idempotency",
  version: "1.0.0",
  dependencies: idempotencyDependencies,
  overrides: idempotencyOverrides,
};
const preserveConfigDependencies = { lodash: "^4.17.20" };
const preserveConfigOverrides = { lodash: "4.17.21" };
const preserveConfigConfigSecurity = { enabled: false, provider: "osv" };
const preserveConfigConfig = {
  security: preserveConfigConfigSecurity,
};
const preserveConfigManifest = {
  name: "test-preserve-config",
  version: "1.0.0",
  dependencies: preserveConfigDependencies,
  overrides: preserveConfigOverrides,
  pastoralist: preserveConfigConfig,
};
const reviewSourceInputs = [
  "{}",
  "{git=true}",
  '{git="https://example.org/repo",path="./local"}',
  '{git="https://example.org/repo",rev=true}',
];
const redactedRequirementUrls = [
  "https://example.org/demo.whl?x=1;token=redaction-secret",
  "https://user;redaction-secret:password@example.org/demo.whl",
  "https://example.org/o'hare.whl?token=redaction-secret",
  '"https://user:password@example.org/demo.whl?token=redaction-secret"',
];
const redactedRequirementCases = ["uv", "pip", "pdm"].flatMap(pythonUrlCases);
const reviewSourceCasesByManager = ["uv", "hatch", "pixi"].flatMap(reviewSourceCases);
const pythonAncestorSelections = [
  { manager: "uv", path: undefined },
  { manager: "uv", path: "pyproject.toml" },
  { manager: "pdm", path: undefined },
  { manager: "pdm", path: "pyproject.toml" },
];
const uvMemberSourcePaths = [
  "pyproject.toml",
  "packages/one/pyproject.toml",
  "packages/two/pyproject.toml",
];
const uvOwnershipTransitions = [
  { standalone: false, legacy: false },
  { standalone: false, legacy: true },
  { standalone: true, legacy: false },
  { standalone: true, legacy: true },
];
const uvMemberSourceSettings = [
  [
    "one",
    '\n[tool.uv]\noverride-dependencies=["ignored==9"]\n[tool.uv.sources]\nrequests={path="./vendor/requests"}\n',
  ],
  [
    "two",
    '\n[tool.uv]\nconstraint-dependencies=["ignored<10"]\n[tool.uv.sources]\nrequests={git="https://example.org/requests.git",tag="v2.34.2"}\n',
  ],
  ["excluded", "\n[tool.uv.sources]\nrequests=false\n"],
];

const trackUvMemberOwnership = async (t: TestContext, legacy: boolean) => {
  const fixture = createUvMemberSourceFixture();
  const first = await runNativeFixture(t, fixture.root);
  assert.equal(first.success, true, first.errors.join("\n"));
  const declaration = first.nativeDeclarations?.find(
    (item) => item.source === uvMemberSourcePaths[1],
  );
  assert.ok(declaration);
  if (legacy) stripUvInputOwnership(fixture.root);
  const tracked = { fixture, declaration };
  return tracked;
};

const createUvMemberSourceFixture = () => {
  const fixture = createUvWorkspaceFixture();
  const sources =
    '\n[tool.uv.sources]\nrequests={index="main"}\n[[tool.uv.index]]\nname="main"\nurl="https://pypi.org/simple"\n';
  writeFileSync(fixture.path, readFileSync(fixture.path, "utf8") + sources);
  uvMemberSourceSettings.forEach(([name, settings]) => {
    const path = join(fixture.root, "packages", name, "pyproject.toml");
    const document = readFileSync(path, "utf8");
    writeFileSync(path, document + settings);
  });
  return fixture;
};

const createUvLegacyGroupFixture = () => {
  const fixture = createUvFixture();
  const dependency = 'dependencies = ["requests==2.34.2"]';
  const requirements = fixture.manifest.replace(dependency, "dependencies = []");
  const uvSettings = '[tool.uv]\ndev-dependencies = ["requests==2.34.2"]';
  const manifest = requirements.replace("[tool.uv]", uvSettings);
  const rootDependencies = 'dependencies = [\n    { name = "requests" },\n]';
  const devDependencies = '[package.dependency-groups]\ndev = [{ name = "requests" }]';
  const grouped = fixture.lock.replace(rootDependencies, devDependencies);
  const rootMetadata = 'requires-dist = [{ name = "requests", specifier = "==2.34.2" }]';
  const devMetadata =
    '[package.metadata.dependency-groups]\ndev = [{ name = "requests", specifier = "==2.34.2" }]';
  const lock = grouped.replace(rootMetadata, devMetadata);
  const updated = writeUvFixture(fixture, manifest, lock);
  return updated;
};

const createNestedUvLedgerFixture = () => {
  const fixture = createUvFixture();
  const ledger = { addedDate: "2026-11-15", reason: "Pinned for API compatibility", keep: true };
  const dependents = { "uv-fixture": "urllib3 (required by requests)" };
  const python = { ecosystem: "PyPI", dependents, ledger };
  const foreignLedger = { addedDate: "2026-11-14", reason: "JavaScript compatibility" };
  const foreign = { ecosystem: "npm", ledger: foreignLedger };
  const appendix = { "urllib3@==2.8.0": python, "alpha@1.0.1": foreign };
  writeFileSync(fixture.configPath, JSON.stringify({ appendix }));
  const saved = Object.assign({}, fixture, { ledger, foreign });
  return saved;
};

const createUvRefreshFixture = (compactAppendix: boolean) => {
  const fixture = createUvFixture();
  const foreign = { addedDate: "2026-11-15", ecosystem: "npm" };
  const appendix = { "alpha@1.0.1": foreign };
  writeFileSync(fixture.configPath, JSON.stringify({ appendix, compactAppendix }));
  return fixture;
};

const createSharedUvLedgerFixture = (target: string, compactAppendix: boolean) => {
  const fixture = createUvFixture();
  const ledger = { addedDate: "2026-11-15", reason: "Python compatibility" };
  const python = { ecosystem: "PyPI", ledger };
  const appendix = { "urllib3@==2.8.0": python };
  const configPath = join(TEST_DIR, target);
  writeFileSync(configPath, JSON.stringify({ appendix, compactAppendix }));
  if (target === "ledger.json") {
    const source = 'module.exports = { appendixSource: "ledger.json", compactAppendix: true };\n';
    writeFileSync(join(TEST_DIR, "pastoralist.config.cjs"), source);
  }
  const saved = Object.assign({}, fixture, { configPath, python });
  return saved;
};
const createUvWorkspaceFixture = () => {
  const fixture = createUvFixture();
  const settings =
    '\n[tool.uv.workspace]\nmembers = ["packages/*"]\nexclude = ["packages/excluded"]\n';
  writeFileSync(fixture.path, fixture.manifest + settings);
  ["one", "two", "excluded"].forEach((name) => {
    const member = join(fixture.root, "packages", name);
    mkdirSync(member, { recursive: true });
    writeFileSync(
      join(member, "pyproject.toml"),
      `[project]\nname = "${name}"\nversion = "1.0"\ndependencies = ["requests==2.34.2"]\n`,
    );
  });
  return fixture;
};

const preparePythonUrlFixture = (manager: string, requirement: string) => {
  const fixture = reviewManagerFixture(manager);
  const pip = manager === "pip";
  const path = pip ? "requirements.txt" : "pyproject.toml";
  const context = { fixture, path };
  if (manager === "uv") {
    const requirements = JSON.stringify([requirement]);
    const settings = `override-dependencies = ${requirements}`;
    const manifest = fixture.manifest.replace(/override-dependencies = \[[^\]]*\]/, settings);
    writeFileSync(fixture.path, manifest);
    return context;
  }
  writeFileSync(join(fixture.root, "requirements.txt"), requirement + "\n");
  if (manager === "pdm") {
    writeFileSync(fixture.configPath, '{"overrideSource":"requirements.txt"}');
  }
  return context;
};

const reviewManagerFixture = (manager: string) => {
  if (manager === "uv") {
    const fixture = createUvFixture();
    return fixture;
  }
  const fixture = createPdmFixture();
  return fixture;
};

const createPipIncludeFixture = () => {
  const fixture = createUvFixture();
  writeFileSync(join(fixture.root, "requirements.txt"), "demo==1\n-c constraints.txt\n");
  writeFileSync(join(fixture.root, "constraints.txt"), "other<3\n");
  return fixture;
};

const createSharedUvProject = (
  name: string,
  member = name,
  appendixSource = "../shared-ledger.json",
) => {
  const fixture = createUvFixture(name);
  const overrides = fixture.manifest.replace(/override-dependencies = \[[^\]]*\]/, "");
  const workspace = `\n[tool.uv.workspace]\nmembers = ["packages/${member}"]\n`;
  writeFileSync(fixture.path, overrides + workspace);
  const memberPath = join(fixture.root, "packages", member, "pyproject.toml");
  mkdirSync(dirname(memberPath), { recursive: true });
  const manifest = `[project]\nname = "${member}"\nversion = "1"\ndependencies = ["requests==2.34.2"]\n[tool.uv.sources]\nrequests = {path="./vendor/requests"}\n`;
  writeFileSync(memberPath, manifest);
  writeFileSync(fixture.configPath, JSON.stringify({ appendixSource }));
  const ledgerPath = resolve(fixture.root, appendixSource);
  const shared = Object.assign({}, fixture, { memberPath, ledgerPath });
  return shared;
};

const createUvFixture = (name = "uv") => {
  const root = join(TEST_DIR, name);
  mkdirSync(root, { recursive: true });
  const path = join(root, "pyproject.toml");
  const lockPath = join(root, "uv.lock");
  const configPath = join(root, ".pastoralistrc");
  const manifest = readFileSync(join(UV_FIXTURE_DIR, "pyproject.toml"), "utf8");
  const lock = readFileSync(join(UV_FIXTURE_DIR, "uv.lock"), "utf8");
  writeFileSync(path, manifest);
  writeFileSync(lockPath, lock);
  const fixture = { root, path, lockPath, configPath, manifest, lock };
  return fixture;
};

const writeUvFixture = (
  fixture: ReturnType<typeof createUvFixture>,
  manifest: string,
  lock: string,
) => {
  writeFileSync(fixture.path, manifest);
  writeFileSync(fixture.lockPath, lock);
  const updated = Object.assign({}, fixture, { manifest, lock });
  return updated;
};

const runMixedJsFixture = (t: TestContext, root: string, overrides: Record<string, string>) => {
  const path = join(root, "package.json");
  const config = { name: "mixed-js", version: "1.0.0", overrides };
  writeFileSync(path, JSON.stringify(config));
  packageJSON.forceClearCache();
  const result = runNativeFixture(t, root, { path });
  return result;
};

const trackSharedPipInclude = async (t: TestContext, root: string): Promise<void> => {
  writeFileSync(join(root, "other.txt"), "-c constraints.txt\n");
  const first = await runNativeFixture(t, root, { path: "requirements.txt" });
  assert.equal(first.success, true, first.errors.join("\n"));
  const second = await runNativeFixture(t, root, { path: "other.txt" });
  assert.equal(second.success, true, second.errors.join("\n"));
};

const runNativeFixture = (
  t: TestContext,
  root: string,
  options: import("../../src/types").Options = {},
) => {
  t.mock.method(process, "exit", () => undefined as never);
  const settings = Object.assign({ root, quiet: true }, options);
  const result = action(settings);
  return result;
};

const assertNativeFilesUnchanged = (fixture: ReturnType<typeof createUvFixture>) => {
  assert.strictEqual(readFileSync(fixture.path, "utf8"), fixture.manifest);
  assert.strictEqual(readFileSync(fixture.lockPath, "utf8"), fixture.lock);
  assert.strictEqual(existsSync(join(fixture.root, "package.json")), false);
};

const assertCompactUvAppendix = (content: string) => {
  const config = JSON.parse(content);
  const entry = config.appendix["urllib3@==2.8.0"];
  assert.deepStrictEqual(Object.keys(entry).toSorted(), ["addedDate", "ecosystem"]);
  assert.strictEqual(typeof entry.addedDate, "string");
  assert.strictEqual(entry.ecosystem, "PyPI");
};

const CARGO_PATCH = `
[patch.crates-io]
patch-alias = { package = "pastoralist-cargo-fixture", path = "./config-fork" }
`;

const createCargoFixture = (t: TestContext) => {
  const root = join(TEST_DIR, "rust");
  const home = join(TEST_DIR, "cargo-home");
  cpSync(CARGO_FIXTURE_DIR, root, { recursive: true });
  mkdirSync(home);
  const previous = process.env.CARGO_HOME;
  process.env.CARGO_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.CARGO_HOME;
    else process.env.CARGO_HOME = previous;
  });
  const ledgerPath = join(root, ".pastoralistrc");
  const lockPath = join(root, "Cargo.lock");
  const manifestPath = join(root, "Cargo.toml");
  const fixture = { root, home, ledgerPath, lockPath, manifestPath };
  return fixture;
};

const runFixtureCargo = (root: string, ...args: string[]): string => {
  const env = Object.assign({}, process.env, {
    CARGO_NET_OFFLINE: "true",
    RUSTUP_AUTO_INSTALL: "0",
  });
  const output = execFileSync("cargo", args, { cwd: root, env, encoding: "utf8", timeout: 15_000 });
  return output;
};

const readCargoAppendix = (path: string): Appendix =>
  JSON.parse(readFileSync(path, "utf8")).appendix;

test("cargo: detects the workspace and saves the resolved config patch", async (t) => {
  const { root, ledgerPath, lockPath } = createCargoFixture(t);
  mkdirSync(join(root, ".cargo"));
  writeFileSync(join(root, ".cargo", "config.toml"), CARGO_PATCH);
  runFixtureCargo(root, "generate-lockfile", "--offline");
  const lock = readFileSync(lockPath, "utf8");
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 1);
  const saved = readCargoAppendix(ledgerPath);
  const [entry] = Object.values(saved);
  assert.equal(entry.ecosystem, "Cargo");
  assert.equal(entry.native?.source, ".cargo/config.toml");
  const target = { package: "pastoralist-cargo-fixture", path: "./config-fork" };
  assert.deepEqual(JSON.parse(entry.native!.value), { key: "patch-alias", target });
  assert.deepEqual(entry.dependents, { app: "pastoralist-cargo-fixture@1.0.0" });
  assert.equal(readFileSync(lockPath, "utf8"), lock);
});

const CARGO_PATH = { path: "Cargo.toml" };

test("cargo: preview uses the installed compiler instead of a project override", async (t) => {
  const { root, ledgerPath, lockPath } = createCargoFixture(t);
  runFixtureCargo(root, "generate-lockfile", "--offline");
  const before = readFileSync(lockPath, "utf8");
  const config = '[build]\nrustc = "./nonexistent-compiler"\n';
  mkdirSync(join(root, ".cargo"));
  const configPath = join(root, ".cargo", "config.toml");
  writeFileSync(configPath, config);
  const preview = await runNativeFixture(t, root, { dryRun: true });
  assert.equal(preview.success, true, preview.errors.join("\n"));
  assert.equal(preview.overrideCount, 1);
  assert.deepEqual(preview.dependencyDiagnostics, []);
  assert.equal(existsSync(ledgerPath), false);
  assert.equal(readFileSync(lockPath, "utf8"), before);
  assert.equal(readFileSync(configPath, "utf8"), config);
});

test("cargo: keeps patches with unknown usage when config supplies subprocess environment", async (t) => {
  const { root, ledgerPath, lockPath } = createCargoFixture(t);
  runFixtureCargo(root, "generate-lockfile", "--offline");
  mkdirSync(join(root, ".cargo"));
  const config = '[env]\nPASTORALIST_CARGO_FIXTURE = "demo"\n';
  writeFileSync(join(root, ".cargo", "config.toml"), config);
  const result = await runNativeFixture(t, root, CARGO_PATH);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.deepEqual(result.dependencyDiagnostics, [
    { lockfile: lockPath, reason: "unverified-lockfile" },
  ]);
  const [entry] = Object.values(readCargoAppendix(ledgerPath));
  assert.match(entry.dependents?.["Cargo.toml"] ?? "", /usage unknown/);
});

test("cargo: rejects a path-based Rustup toolchain before invoking Cargo", async (t) => {
  const { root, ledgerPath } = createCargoFixture(t);
  const config = '[toolchain]\npath = "/nonexistent-pastoralist-toolchain"\n';
  const file = join(root, "rust-toolchain.toml");
  writeFileSync(file, config);
  const result = await runNativeFixture(t, root, CARGO_PATH);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /path-based Rustup toolchain/);
  assert.equal(existsSync(ledgerPath), false);
  assert.equal(readFileSync(file, "utf8"), config);
});

test("cargo: a mixed npm project requires an explicit appendixSource for a save", async (t) => {
  const { root, ledgerPath, manifestPath } = createCargoFixture(t);
  const npm = join(root, "package.json");
  const contents = JSON.stringify(singleOverrideManifest);
  writeFileSync(npm, contents);
  const manifest = readFileSync(manifestPath, "utf8");
  const previewOptions = Object.assign({}, CARGO_PATH, { dryRun: true });
  const preview = await runNativeFixture(t, root, previewOptions);
  assert.equal(preview.success, true, preview.errors.join("\n"));
  assert.equal(preview.overrideCount, 1);
  const rejected = await runNativeFixture(t, root, CARGO_PATH);
  assert.equal(rejected.success, false);
  assert.match(rejected.errors.join("\n"), /appendixSource/);
  assert.equal(existsSync(ledgerPath), false);
  assert.equal(readFileSync(npm, "utf8"), contents);
  assert.equal(readFileSync(manifestPath, "utf8"), manifest);
  const defaultRun = await runNativeFixture(t, root);
  assert.equal(defaultRun.success, true, defaultRun.errors.join("\n"));
  assert.equal(defaultRun.nativeDeclarations?.length ?? 0, 0);
});

test("cargo: an explicit shared appendix keeps Python entries", async (t) => {
  const { root, ledgerPath } = createCargoFixture(t);
  cpSync(UV_FIXTURE_DIR, root, { recursive: true });
  const rejected = await runNativeFixture(t, root, CARGO_PATH);
  assert.equal(rejected.success, false);
  assert.match(rejected.errors.join("\n"), /appendixSource/);
  const settings = '{"appendixSource":"ledger.json"}\n';
  writeFileSync(ledgerPath, settings);
  const python = await runNativeFixture(t, root);
  assert.equal(python.success, true, python.errors.join("\n"));
  const target = join(root, "ledger.json");
  const before = readCargoAppendix(target);
  const cargo = await runNativeFixture(t, root, CARGO_PATH);
  assert.equal(cargo.success, true, cargo.errors.join("\n"));
  const after = readCargoAppendix(target);
  assert.ok(Object.values(after).some((entry) => entry.ecosystem === "Cargo"));
  Object.entries(before).forEach(([key, entry]) => assert.deepEqual(after[key], entry));
  assert.equal(readFileSync(ledgerPath, "utf8"), settings);
});

test("cargo: leaves the lockfile absent when saving a patch with unknown usage", async (t) => {
  const { root, ledgerPath, lockPath } = createCargoFixture(t);
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.deepEqual(result.dependencyDiagnostics, [
    { lockfile: lockPath, reason: "missing-lockfile" },
  ]);
  const saved = readCargoAppendix(ledgerPath);
  const [entry] = Object.values(saved);
  assert.equal(entry.native?.source, "Cargo.toml");
  assert.match(entry.dependents?.["Cargo.toml"] ?? "", /usage unknown/);
  assert.equal(existsSync(lockPath), false);
});

const addSecondCargoPatch = (root: string, manifestPath: string): void => {
  const secondFork = join(root, "config-fork", "Cargo.toml");
  const second = readFileSync(secondFork, "utf8").replace('"1.0.0"', '"2.0.0"');
  writeFileSync(secondFork, second);
  const alias = 'patch-v2 = { path = "./config-fork", package = "pastoralist-cargo-fixture" }\n';
  writeFileSync(manifestPath, readFileSync(manifestPath, "utf8") + alias);
};

test("cargo: distinguishes used and unused aliases of the same crate", async (t) => {
  const { root, ledgerPath, manifestPath } = createCargoFixture(t);
  addSecondCargoPatch(root, manifestPath);
  runFixtureCargo(root, "generate-lockfile", "--offline");
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 2);
  assert.equal(result.unusedOverrideCount, 1);
  const saved = readCargoAppendix(ledgerPath);
  const entries = Object.values(saved).map((entry) => {
    const { key } = JSON.parse(entry.native!.value);
    const alias = [key, entry] as const;
    return alias;
  });
  const byAlias = new Map(entries);
  const used = byAlias.get("patch-alias");
  const unused = byAlias.get("patch-v2");
  assert.deepEqual(used?.dependents, { app: "pastoralist-cargo-fixture@1.0.0" });
  assert.deepEqual(unused?.dependents, { app: "pastoralist-cargo-fixture (unused override)" });
});

test("cargo: a direct path dependency does not prove the registry patch was used", async (t) => {
  const { root, ledgerPath } = createCargoFixture(t);
  const member = join(root, "app", "Cargo.toml");
  const manifest = readFileSync(member, "utf8").replace('"=1.0.0"', '{ path = "../fork" }');
  writeFileSync(member, manifest);
  runFixtureCargo(root, "generate-lockfile", "--offline");
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.unusedOverrideCount, 1);
  const saved = readCargoAppendix(ledgerPath);
  const [entry] = Object.values(saved);
  assert.deepEqual(entry.dependents, { app: "pastoralist-cargo-fixture (unused override)" });
});

test("cargo: detects usage when the replacement names its library target explicitly", async (t) => {
  const { root, ledgerPath } = createCargoFixture(t);
  const fork = join(root, "fork", "Cargo.toml");
  const manifest = readFileSync(fork, "utf8") + '\n[lib]\nname = "fork_library"\n';
  writeFileSync(fork, manifest);
  runFixtureCargo(root, "generate-lockfile", "--offline");
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  const [entry] = Object.values(readCargoAppendix(ledgerPath));
  assert.deepEqual(entry.dependents, { app: "pastoralist-cargo-fixture@1.0.0" });
});

const writeCargoConfigLayers = (root: string, home: string): void => {
  const parentConfig = join(TEST_DIR, ".cargo");
  const localConfig = join(root, ".cargo");
  mkdirSync(parentConfig);
  mkdirSync(localConfig);
  const table = "[patch.crates-io.patch-alias]\n";
  writeFileSync(join(home, "config.toml"), `${table}package = "pastoralist-cargo-fixture"\n`);
  writeFileSync(join(parentConfig, "config.toml"), `${table}version = "=1.0.0"\n`);
  writeFileSync(join(localConfig, "config"), 'include = ["patches.toml"]\n');
  writeFileSync(join(localConfig, "config.toml"), `${table}path = "./fork"\n`);
  writeFileSync(join(localConfig, "patches.toml"), `${table}path = "./config-fork"\n`);
};

test("cargo: merges patch fields from Cargo home, ancestor configs and includes", async (t) => {
  const { root, home, ledgerPath } = createCargoFixture(t);
  writeCargoConfigLayers(root, home);
  runFixtureCargo(root, "generate-lockfile", "--offline");
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 1);
  const saved = readCargoAppendix(ledgerPath);
  const [entry] = Object.values(saved);
  assert.equal(entry.native?.source, ".cargo/patches.toml");
  const target = { package: "pastoralist-cargo-fixture", path: "./config-fork", version: "=1.0.0" };
  assert.deepEqual(JSON.parse(entry.native!.value), { key: "patch-alias", target });
  assert.deepEqual(entry.dependents, { app: "pastoralist-cargo-fixture@1.0.0" });
});

test("cargo: equivalent registry URLs shadow the manifest patch", async (t) => {
  const { root, ledgerPath } = createCargoFixture(t);
  const scope = "https://github.com/rust-lang/crates.io-index";
  const contents = CARGO_PATCH.replace("[patch.crates-io]", `[patch."${scope}"]`);
  mkdirSync(join(root, ".cargo"));
  writeFileSync(join(root, ".cargo", "config.toml"), contents);
  runFixtureCargo(root, "generate-lockfile", "--offline");
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 1);
  const [entry] = Object.values(readCargoAppendix(ledgerPath));
  assert.equal(entry.native?.scope, scope);
  assert.equal(entry.native?.source, ".cargo/config.toml");
  assert.deepEqual(entry.dependents, { app: "pastoralist-cargo-fixture@1.0.0" });
});

test("cargo: matches a named registry patch to the resolved crate", async (t) => {
  const { root, ledgerPath, manifestPath } = createCargoFixture(t);
  const config = '[registries.alternate]\nindex = "sparse+https://example.invalid/index/"\n';
  mkdirSync(join(root, ".cargo"));
  writeFileSync(join(root, ".cargo", "config.toml"), config);
  const manifest = readFileSync(manifestPath, "utf8").replace("crates-io", "alternate");
  writeFileSync(manifestPath, manifest);
  const member = join(root, "app", "Cargo.toml");
  const dependency = '{ version = "=1.0.0", registry = "alternate" }';
  writeFileSync(member, readFileSync(member, "utf8").replace('"=1.0.0"', dependency));
  runFixtureCargo(root, "generate-lockfile", "--offline");
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  const [entry] = Object.values(readCargoAppendix(ledgerPath));
  assert.equal(entry.native?.scope, "alternate");
  assert.deepEqual(entry.dependents, { app: "pastoralist-cargo-fixture@1.0.0" });
});

const writeCargoVendoredRegistry = (root: string): void => {
  const vendor = join(root, "vendor", "pastoralist-cargo-fixture");
  cpSync(join(root, "fork"), vendor, { recursive: true });
  writeFileSync(join(vendor, ".cargo-checksum.json"), '{"files":{},"package":null}');
  mkdirSync(join(root, ".cargo"));
  const config = `
[registries.alternate]
index = "sparse+https://example.invalid/index/"
[source.alternate]
registry = "sparse+https://example.invalid/index/"
replace-with = "vendored"
[source.vendored]
directory = "vendor"
`;
  writeFileSync(join(root, ".cargo", "config.toml"), config);
};

test("cargo: verifies a patch to an alternate registry from a locked vendored crate", async (t) => {
  const { root, manifestPath, ledgerPath } = createCargoFixture(t);
  writeCargoVendoredRegistry(root);
  const contents = readFileSync(manifestPath, "utf8");
  const registry = 'registry = "alternate", version = "=1.0.0"';
  writeFileSync(manifestPath, contents.replace('path = "./fork"', registry));
  runFixtureCargo(root, "generate-lockfile", "--offline");
  await saveCargoFixture(t, root);
  const [entry] = Object.values(readCargoAppendix(ledgerPath));
  assert.deepEqual(entry.dependents, { app: "pastoralist-cargo-fixture@1.0.0" });
});

test("cargo: verifies usage from Cargo's configured lockfile path", async (t) => {
  const { root, lockPath, ledgerPath } = createCargoFixture(t);
  const config = '[resolver]\nlockfile-path = "resolution/Cargo.lock"\n';
  mkdirSync(join(root, ".cargo"));
  mkdirSync(join(root, "resolution"));
  writeFileSync(join(root, ".cargo", "config.toml"), config);
  runFixtureCargo(root, "generate-lockfile", "--offline");
  const custom = join(root, "resolution", "Cargo.lock");
  const lock = readFileSync(custom, "utf8");
  await saveCargoFixture(t, root);
  const [entry] = Object.values(readCargoAppendix(ledgerPath));
  assert.deepEqual(entry.dependents, { app: "pastoralist-cargo-fixture@1.0.0" });
  assert.equal(existsSync(lockPath), false);
  assert.equal(readFileSync(custom, "utf8"), lock);
});

test("cargo: selecting a workspace member preserves the workspace appendix", async (t) => {
  const { root, ledgerPath } = createCargoFixture(t);
  const member = join(root, "app", "Cargo.toml");
  const declaration = CARGO_PATCH.replace("./config-fork", "../config-fork");
  writeFileSync(member, readFileSync(member, "utf8") + declaration);
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 1);
  const bytes = readFileSync(ledgerPath, "utf8");
  const selected = await runNativeFixture(t, root, { path: "app/Cargo.toml" });
  assert.equal(selected.success, false);
  assert.match(selected.errors.join("\n"), /Select the workspace Cargo.toml/);
  assert.equal(readFileSync(ledgerPath, "utf8"), bytes);
  assert.equal(existsSync(join(root, "app", ".pastoralistrc")), false);
});

test("cargo: a crate without patch declarations produces no appendix", async (t) => {
  const fixture = createCargoFixture(t);
  const root = join(TEST_DIR, "standalone");
  cpSync(join(fixture.root, "fork"), root, { recursive: true });
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 0);
  assert.equal(existsSync(join(root, ".pastoralistrc")), false);
  assert.equal(existsSync(join(root, "Cargo.lock")), false);
});

test("cargo: stale lock evidence keeps declarations with unknown usage", async (t) => {
  const { root, ledgerPath, lockPath } = createCargoFixture(t);
  runFixtureCargo(root, "generate-lockfile", "--offline");
  const lock = readFileSync(lockPath, "utf8");
  const fork = join(root, "fork", "Cargo.toml");
  const changed = readFileSync(fork, "utf8").replace('"1.0.0"', '"2.0.0"');
  writeFileSync(fork, changed);
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.deepEqual(result.dependencyDiagnostics, [
    { lockfile: lockPath, reason: "unverified-lockfile" },
  ]);
  const [entry] = Object.values(readCargoAppendix(ledgerPath));
  assert.match(entry.dependents?.["Cargo.toml"] ?? "", /usage unknown/);
  assert.equal(readFileSync(lockPath, "utf8"), lock);
});

test("cargo: an out-of-root manifest symlink is rejected before writing", async (t) => {
  const { root, ledgerPath } = createCargoFixture(t);
  const subproject = join(root, "subproject");
  mkdirSync(subproject);
  const outside = join(root, "Cargo.toml");
  symlinkSync(outside, join(subproject, "Cargo.toml"), "file");
  const result = await runNativeFixture(t, subproject, CARGO_PATH);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /outside the project root/);
  assert.equal(existsSync(ledgerPath), false);
  assert.equal(existsSync(join(subproject, ".pastoralistrc")), false);
});

test("cargo: a quoted Git source and reordered target retain the same appendix entry", async (t) => {
  const { root, ledgerPath, manifestPath } = createCargoFixture(t);
  const scope = "https://example.invalid/upstream";
  const git = "https://example.invalid/fork";
  const workspace = readFileSync(manifestPath, "utf8").split("[patch.", 1)[0];
  const existing = `[patch."${scope}"]\ndemo = { git = "${git}", branch = "fix" }\n`;
  writeFileSync(manifestPath, workspace + existing);
  const first = await runNativeFixture(t, root, CARGO_PATH);
  assert.equal(first.success, true, first.errors.join("\n"));
  const [entry] = Object.values(readCargoAppendix(ledgerPath));
  assert.equal(entry.native?.scope, scope);
  const target = { branch: "fix", git };
  assert.deepEqual(JSON.parse(entry.native!.value), { key: "demo", target });
  const before = readFileSync(ledgerPath, "utf8");
  const reordered = `[patch."${scope}"]\ndemo = { branch = "fix", git = "${git}" }\n`;
  writeFileSync(manifestPath, workspace + reordered);
  const repeat = await runNativeFixture(t, root, CARGO_PATH);
  assert.equal(repeat.updated, false);
  assert.equal(readFileSync(ledgerPath, "utf8"), before);
});

const saveCargoFixture = async (t: TestContext, root: string) => {
  const result = await runNativeFixture(t, root, CARGO_PATH);
  assert.equal(result.success, true, result.errors.join("\n"));
  return result;
};

const CARGO_PATCH_CREDENTIALS = /scope-(user|secret)|fork-(user|secret)|query-secret/;

const writeCredentialedCargoPatch = (manifestPath: string) => {
  const scope = "https://example.invalid/upstream";
  const git = "https://example.invalid/fork";
  const privateScope = scope.replace("://", "://scope-user:scope-secret@");
  const privateGit = git.replace("://", "://fork-user:fork-secret@") + "?token=query-secret";
  const workspace = readFileSync(manifestPath, "utf8").split("[patch.", 1)[0];
  const manifest = `${workspace}[patch."${privateScope}"]\ndemo = { git = "${privateGit}", branch = "fix" }\n`;
  writeFileSync(manifestPath, manifest);
  const target = { branch: "fix", git };
  const value = { key: "demo", target };
  const fixture = { manifest, scope, value, privateScope, privateGit };
  return fixture;
};

test("cargo: redacts patch URL credentials from previews and saved appendices", async (t) => {
  const { root, manifestPath, ledgerPath } = createCargoFixture(t);
  const { manifest, scope, value } = writeCredentialedCargoPatch(manifestPath);
  const previewOptions = Object.assign({}, CARGO_PATH, { dryRun: true });
  const preview = await runNativeFixture(t, root, previewOptions);
  assert.equal(preview.success, true, preview.errors.join("\n"));
  assert.doesNotMatch(JSON.stringify(preview), CARGO_PATCH_CREDENTIALS);
  assert.equal(existsSync(ledgerPath), false);
  await saveCargoFixture(t, root);
  const saved = readFileSync(ledgerPath, "utf8");
  assert.doesNotMatch(saved, CARGO_PATCH_CREDENTIALS);
  const [entry] = Object.values(readCargoAppendix(ledgerPath));
  assert.equal(entry.native?.scope, scope);
  assert.deepEqual(JSON.parse(entry.native!.value), value);
  assert.equal((await saveCargoFixture(t, root)).updated, false);
  assert.equal(readFileSync(ledgerPath, "utf8"), saved);
  assert.equal(readFileSync(manifestPath, "utf8"), manifest);
});

const CARGO_LEGACY_LEDGER = {
  addedDate: "2026-01-01T00:00:00.000Z",
  reason: "Keep the fix until it lands upstream",
  keep: true,
};

const cargoAppendixKey = (native: NonNullable<Appendix[string]["native"]>) => {
  const { manager, ecosystem, kind, source, scope, name, value } = native;
  const key = JSON.stringify([manager, ecosystem, kind, source, scope, name, value]);
  return key;
};

const seedCargoLegacyAppendix = async (t: TestContext, hasRedactedEntry: boolean) => {
  const { root, manifestPath, ledgerPath } = createCargoFixture(t);
  const { value, privateScope, privateGit } = writeCredentialedCargoPatch(manifestPath);
  const pristine = await saveCargoFixture(t, root);
  const [{ key: redactedKey }] = pristine.nativeDeclarations!;
  const current = readCargoAppendix(ledgerPath);
  const target = Object.assign({}, value.target, { git: privateGit });
  const { key } = value;
  const legacyValue = JSON.stringify({ key, target });
  const item = current[redactedKey];
  const native = Object.assign({}, item.native!, { scope: privateScope, value: legacyValue });
  const legacy = Object.assign({}, item, { native, ledger: CARGO_LEGACY_LEDGER });
  const oldKey = cargoAppendixKey(native);
  const unrelated = { ledger: CARGO_LEGACY_LEDGER };
  const otherEntries = hasRedactedEntry ? current : {};
  const appendix = Object.assign({ [oldKey]: legacy, "other@1.0.0": unrelated }, otherEntries);
  writeFileSync(ledgerPath, JSON.stringify({ appendix }));
  const fixture = { root, manifestPath, ledgerPath, redactedKey, unrelated };
  return fixture;
};

for (const hasRedactedEntry of [false, true]) {
  test(`cargo: migrates a credentialed ledger with existing redacted entry=${hasRedactedEntry}`, async (t) => {
    const fixture = await seedCargoLegacyAppendix(t, hasRedactedEntry);
    const { root, ledgerPath, redactedKey, unrelated } = fixture;
    const before = readFileSync(ledgerPath, "utf8");
    const previewOptions = Object.assign({}, CARGO_PATH, { dryRun: true });
    const preview = await runNativeFixture(t, root, previewOptions);
    assert.equal(preview.success, true, preview.errors.join("\n"));
    assert.equal(readFileSync(ledgerPath, "utf8"), before);
    const migrated = await saveCargoFixture(t, root);
    assert.equal(migrated.updated, true);
    const saved = readFileSync(ledgerPath, "utf8");
    assert.doesNotMatch(saved, CARGO_PATCH_CREDENTIALS);
    const appendix = readCargoAppendix(ledgerPath);
    assert.equal(Object.keys(appendix).length, 2);
    assert.deepEqual(appendix[redactedKey].ledger, CARGO_LEGACY_LEDGER);
    assert.deepEqual(appendix["other@1.0.0"], unrelated);
    assert.equal((await saveCargoFixture(t, root)).updated, false);
    assert.equal(readFileSync(ledgerPath, "utf8"), saved);
  });
}

test("cargo: redacts a kept ledger after the patch is removed", async (t) => {
  const fixture = await seedCargoLegacyAppendix(t, false);
  const { root, manifestPath, ledgerPath, redactedKey } = fixture;
  const workspace = readFileSync(manifestPath, "utf8").split("[patch.", 1)[0];
  writeFileSync(manifestPath, workspace);
  const migrated = await saveCargoFixture(t, root);
  assert.equal(migrated.overrideCount, 0);
  const saved = readFileSync(ledgerPath, "utf8");
  assert.doesNotMatch(saved, CARGO_PATCH_CREDENTIALS);
  assert.deepEqual(readCargoAppendix(ledgerPath)[redactedKey].ledger, CARGO_LEGACY_LEDGER);
  assert.equal((await saveCargoFixture(t, root)).updated, false);
  assert.equal(readFileSync(ledgerPath, "utf8"), saved);
});

test("cargo: refresh retires a deleted patch and preserves the other patch's reason", async (t) => {
  const { root, ledgerPath, manifestPath } = createCargoFixture(t);
  const original = readFileSync(manifestPath, "utf8");
  addSecondCargoPatch(root, manifestPath);
  const first = await saveCargoFixture(t, root);
  assert.equal(first.overrideCount, 2);
  const appendix = readCargoAppendix(ledgerPath);
  const [keeper] = Object.keys(appendix);
  appendix[keeper].ledger!.reason = "Keep the fork until upstream ships the fix";
  writeFileSync(ledgerPath, JSON.stringify({ appendix }));
  await saveCargoFixture(t, root);
  const before = readFileSync(ledgerPath, "utf8");
  assert.equal((await saveCargoFixture(t, root)).updated, false);
  assert.equal(readFileSync(ledgerPath, "utf8"), before);
  writeFileSync(manifestPath, original);
  await saveCargoFixture(t, root);
  const refreshed = readCargoAppendix(ledgerPath);
  assert.deepEqual(Object.keys(refreshed), [keeper]);
  assert.equal(refreshed[keeper].ledger?.reason, appendix[keeper].ledger?.reason);
});

for (const invalid of ["[invalid", "[patch]\ncrates-io = false\n"]) {
  test(`cargo: rejects malformed input ${invalid.trim()} with an existing appendix`, async (t) => {
    const { root, ledgerPath, manifestPath } = createCargoFixture(t);
    await saveCargoFixture(t, root);
    const before = readFileSync(ledgerPath, "utf8");
    writeFileSync(manifestPath, invalid);
    const result = await runNativeFixture(t, root, CARGO_PATH);
    assert.equal(result.success, false);
    assert.equal(readFileSync(ledgerPath, "utf8"), before);
    assert.equal(readFileSync(manifestPath, "utf8"), invalid);
  });
}

test("cargo: a missing Cargo executable leaves the appendix untouched", async (t) => {
  const { root, ledgerPath } = createCargoFixture(t);
  await saveCargoFixture(t, root);
  const before = readFileSync(ledgerPath, "utf8");
  const path = process.env.PATH;
  t.after(() => {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
  });
  process.env.PATH = TEST_DIR;
  const result = await runNativeFixture(t, root, CARGO_PATH);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /requires the cargo executable on PATH/);
  assert.equal(readFileSync(ledgerPath, "utf8"), before);
});

for (const operation of unsupportedTrackingOperations) {
  const feature = Object.keys(operation)[0];
  test(`cargo: ${feature} rejects writes`, async (t) => {
    const { root, ledgerPath } = createCargoFixture(t);
    const options = Object.assign({}, CARGO_PATH, operation);
    const result = await runNativeFixture(t, root, options);
    assert.equal(result.success, false);
    assert.match(result.errors.join("\n"), /cargo supports override tracking only/);
    assert.equal(existsSync(ledgerPath), false);
  });
}

for (const source of ["Cargo.lock", ".cargo/config.toml"]) {
  const label = `cargo: refuses to use ${source} as the appendix`;
  test(label, async (t) => {
    const { root, ledgerPath } = createCargoFixture(t);
    const settings = JSON.stringify({ appendixSource: source });
    writeFileSync(ledgerPath, settings);
    const result = await runNativeFixture(t, root);
    assert.equal(result.success, false);
    assert.match(result.errors.join("\n"), /Appendix source must be a JSON config file/);
    assert.equal(readFileSync(ledgerPath, "utf8"), settings);
    assert.equal(existsSync(join(root, source)), false);
  });
}

const GO_MODULE = "module example.com/app\n\ngo 1.26.0\n\nrequire example.com/lib v1.2.3\n";
const GO_LOCAL_REPLACE = "replace example.com/lib v1.2.3 => ./fork\n";
const GO_LOCAL_KEY = '["go","Go","override","go.mod","v1.2.3","example.com/lib","./fork"]';
const GO_FORK_KEY =
  '["go","Go","override","go.mod","","example.com/lib","example.com/fork@v1.4.0"]';
const GO_PATH = { path: "go.mod" };
const GO_PREVIEW = { path: "go.mod", dryRun: true };

const readGoAppendix = (path: string): Appendix => JSON.parse(readFileSync(path, "utf8")).appendix;

const saveGoFixture = async (t: TestContext, root = TEST_DIR, options = GO_PATH) => {
  const result = await runNativeFixture(t, root, options);
  assert.equal(result.success, true, result.errors.join("\n"));
  return result;
};

const seedGoReason = (target: string, key: string, reason: string) => {
  const appendix = readGoAppendix(target);
  appendix[key].ledger!.reason = reason;
  writeFileSync(target, JSON.stringify({ appendix }));
};

const assertGoRepeatUnchanged = async (t: TestContext, target: string) => {
  const saved = readFileSync(target, "utf8");
  const repeated = await saveGoFixture(t);
  assert.equal(repeated.updated, false);
  assert.equal(readFileSync(target, "utf8"), saved);
};

test("go: saves a version-specific local replacement", async (t) => {
  const file = join(TEST_DIR, "go.mod");
  const manifest = GO_MODULE + GO_LOCAL_REPLACE;
  writeFileSync(file, manifest);
  const result = await saveGoFixture(t);
  assert.equal(result.overrideCount, 1);
  const saved = readGoAppendix(join(TEST_DIR, ".pastoralistrc"));
  assert.deepEqual(Object.keys(saved), [GO_LOCAL_KEY]);
  const { native, dependents } = saved[GO_LOCAL_KEY];
  assert.equal(native?.manager, "go");
  assert.equal(native?.scope, "v1.2.3");
  assert.equal(native?.value, "./fork");
  assert.equal(native?.source, "go.mod");
  assert.match(dependents?.["example.com/app"] ?? "", /dependency usage unknown/);
  assert.equal(readFileSync(file, "utf8"), manifest);
});

test("go: refresh retires one selector and keeps the other selector's reason", async (t) => {
  const file = join(TEST_DIR, "go.mod");
  const target = join(TEST_DIR, ".pastoralistrc");
  const wildcard = "example.com/lib => example.com/fork v1.4.0";
  const manifest = `${GO_MODULE}replace (\n  ${wildcard}\n  example.com/lib v1.2.3 => ./fork\n)\n`;
  writeFileSync(file, manifest);
  const first = await saveGoFixture(t);
  assert.equal(first.overrideCount, 2);
  await assertGoRepeatUnchanged(t, target);
  assert.deepEqual(Object.keys(readGoAppendix(target)).toSorted(), [GO_FORK_KEY, GO_LOCAL_KEY]);
  const reason = "Keep the maintained fork";
  seedGoReason(target, GO_FORK_KEY, reason);
  writeFileSync(file, `${GO_MODULE}replace ${wildcard}\n`);
  await saveGoFixture(t);
  const updated = readGoAppendix(target);
  assert.deepEqual(Object.keys(updated), [GO_FORK_KEY]);
  assert.equal(updated[GO_FORK_KEY].ledger?.reason, reason);
});

test("go: a require directive produces no override or appendix", async (t) => {
  writeFileSync(join(TEST_DIR, "go.mod"), GO_MODULE);
  const result = await runNativeFixture(t, TEST_DIR, GO_PATH);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 0);
  assert.equal(existsSync(join(TEST_DIR, ".pastoralistrc")), false);
});

test("go: a preview reports that dependency usage is unknown", async (t) => {
  writeFileSync(join(TEST_DIR, "go.mod"), GO_MODULE + GO_LOCAL_REPLACE);
  const preview = await runNativeFixture(t, TEST_DIR, GO_PREVIEW);
  assert.equal(preview.success, true, preview.errors.join("\n"));
  assert.equal(preview.overrideCount, 1);
  assert.equal(preview.nativeCapability?.manager, "go");
  assert.match(preview.nativeCapability?.message ?? "", /dependency usage unknown/i);
  assert.equal(existsSync(join(TEST_DIR, ".pastoralistrc")), false);
});

test("go: a malformed manifest preserves the saved appendix", async (t) => {
  const file = join(TEST_DIR, "go.mod");
  const target = join(TEST_DIR, ".pastoralistrc");
  writeFileSync(file, GO_MODULE + GO_LOCAL_REPLACE);
  const first = await runNativeFixture(t, TEST_DIR, GO_PATH);
  assert.equal(first.success, true, first.errors.join("\n"));
  const saved = readFileSync(target, "utf8");
  writeFileSync(file, GO_MODULE + "replace example.com/lib =>\n");
  const result = await runNativeFixture(t, TEST_DIR, GO_PATH);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /Could not read Go manifest/);
  assert.equal(readFileSync(target, "utf8"), saved);
});

test("go: a missing Go executable leaves the appendix untouched", async (t) => {
  const target = join(TEST_DIR, ".pastoralistrc");
  writeFileSync(join(TEST_DIR, "go.mod"), GO_MODULE + GO_LOCAL_REPLACE);
  writeFileSync(target, "{}\n");
  const path = process.env.PATH;
  t.after(() => {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
  });
  process.env.PATH = TEST_DIR;
  const result = await runNativeFixture(t, TEST_DIR, GO_PATH);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /requires the go executable on PATH/);
  assert.equal(readFileSync(target, "utf8"), "{}\n");
});

test("go: saving beside npm requires an explicit appendixSource", async (t) => {
  const path = createFixture("go-and-npm", singleOverrideManifest);
  const root = dirname(path);
  const file = join(root, "go.mod");
  const target = join(root, ".pastoralistrc");
  const manifest = GO_MODULE + GO_LOCAL_REPLACE;
  const npm = readFileSync(path, "utf8");
  writeFileSync(file, manifest);
  await saveGoFixture(t, root, GO_PREVIEW);
  assert.equal(existsSync(target), false);
  const rejected = await runNativeFixture(t, root, GO_PATH);
  assert.equal(rejected.success, false);
  assert.match(rejected.errors.join("\n"), /appendixSource/);
  assert.equal(existsSync(target), false);
  assert.equal(readFileSync(path, "utf8"), npm);
  assert.equal(readFileSync(file, "utf8"), manifest);
  const defaultRun = await runNativeFixture(t, root);
  assert.equal(defaultRun.success, true, defaultRun.errors.join("\n"));
  assert.equal(defaultRun.nativeDeclarations?.length ?? 0, 0);
});

test("go: an explicit appendixSource preserves other entries beside Python", async (t) => {
  const fixture = createUvFixture();
  writeFileSync(join(fixture.root, "go.mod"), GO_MODULE + GO_LOCAL_REPLACE);
  const rejected = await runNativeFixture(t, fixture.root, GO_PATH);
  assert.equal(rejected.success, false);
  assert.equal(existsSync(fixture.configPath), false);
  const python = await runNativeFixture(t, fixture.root);
  assert.equal(python.success, true, python.errors.join("\n"));
  const appendix = readGoAppendix(fixture.configPath);
  const target = join(fixture.root, "ledger.json");
  writeFileSync(target, JSON.stringify({ appendix }));
  const settings = '{"appendixSource":"ledger.json"}\n';
  writeFileSync(fixture.configPath, settings);
  await saveGoFixture(t, fixture.root);
  const updated = readGoAppendix(target);
  assert.equal(updated[GO_LOCAL_KEY].ecosystem, "Go");
  assert.deepEqual(updated["urllib3@==2.8.0"], appendix["urllib3@==2.8.0"]);
  assert.equal(readFileSync(fixture.configPath, "utf8"), settings);
  assertNativeFilesUnchanged(fixture);
});

const GO_WORK_PATH = { path: "go.work" };
const GO_MEMBER_PATH = { path: "app/go.mod" };
const GO_WORK = "go 1.26.0\n\nuse ./app\n";
const GO_WORK_REPLACE = "replace example.com/lib => ./workspace-fork\n";
const GO_WORK_EXACT_REPLACE = "replace example.com/lib v1.2.3 => ./workspace-fork\n";
const GO_MEMBER_REPLACE = "replace example.com/lib v1.2.3 => ../module-fork\n";
const GO_SHARED_REPLACE = "replace example.com/lib => ../shared\n";
const GO_WORK_KEY = '["go","Go","override","go.work","","example.com/lib","./workspace-fork"]';

test("go: a preview without a manifest points to the Go path options", async (t) => {
  writeFileSync(join(TEST_DIR, "go.work"), GO_WORK);
  const result = await runNativeFixture(t, TEST_DIR, { dryRun: true });
  assert.equal(result.success, false);
  const message = result.errors.join("\n");
  assert.match(message, /--path go\.work/);
  assert.match(message, /--path go\.mod/);
  assert.equal(existsSync(join(TEST_DIR, ".pastoralistrc")), false);
});

const writeGoMember = (name: string, manifest: string) => {
  const path = join(TEST_DIR, name, "go.mod");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, manifest);
  return path;
};

test("go: workspace wildcard takes precedence over a member's exact replacement", async (t) => {
  const module = GO_MODULE + GO_MEMBER_REPLACE;
  const member = writeGoMember("app", module);
  const work = GO_WORK + GO_WORK_REPLACE;
  const file = join(TEST_DIR, "go.work");
  writeFileSync(file, work);
  const workspace = await saveGoFixture(t, TEST_DIR, GO_WORK_PATH);
  assert.equal(workspace.overrideCount, 1);
  const saved = readGoAppendix(join(TEST_DIR, ".pastoralistrc"));
  assert.deepEqual(Object.keys(saved), [GO_WORK_KEY]);
  assert.equal(saved[GO_WORK_KEY].native?.source, "go.work");
  assert.equal(saved[GO_WORK_KEY].native?.scope, "");
  assert.equal(saved[GO_WORK_KEY].native?.value, "./workspace-fork");
  const standalone = await saveGoFixture(t, TEST_DIR, GO_MEMBER_PATH);
  assert.equal(standalone.overrideCount, 1);
  assert.equal(standalone.nativeDeclarations?.[0]?.value, "../module-fork");
  assert.equal(readFileSync(member, "utf8"), module);
  assert.equal(readFileSync(file, "utf8"), work);
});

test("go: a workspace exact replacement retains the member wildcard and unrelated declarations", async (t) => {
  const module =
    GO_MODULE +
    GO_MEMBER_REPLACE +
    "replace example.com/lib => ../fallback\nreplace example.com/other => ../other-fork\n";
  writeGoMember("app", module);
  writeFileSync(join(TEST_DIR, "go.work"), GO_WORK + GO_WORK_EXACT_REPLACE);
  const result = await runNativeFixture(t, TEST_DIR, GO_WORK_PATH);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 3);
  const appendix = readGoAppendix(join(TEST_DIR, ".pastoralistrc"));
  assert.deepEqual(Object.keys(appendix).toSorted(), [
    '["go","Go","override","app/go.mod","","example.com/lib","../fallback"]',
    '["go","Go","override","app/go.mod","","example.com/other","../other-fork"]',
    '["go","Go","override","go.work","v1.2.3","example.com/lib","./workspace-fork"]',
  ]);
});

const createGoConflictFixture = () => {
  const members = "go 1.26.0\n\nuse (\n  ./app\n  ./nested/other\n)\n";
  const file = join(TEST_DIR, "go.work");
  const target = join(TEST_DIR, ".pastoralistrc");
  const other = GO_MODULE.replace("example.com/app", "example.com/other");
  writeGoMember("app", GO_MODULE + GO_SHARED_REPLACE);
  const path = writeGoMember(
    "nested/other",
    other + GO_SHARED_REPLACE.replace("../shared", "../../shared"),
  );
  writeFileSync(file, members);
  const fixture = { file, target, members, other, path };
  return fixture;
};

test("go: saves when an exact workspace replacement covers a module with conflicting member wildcards", async (t) => {
  const { file, target, members, other, path } = createGoConflictFixture();
  writeFileSync(path, other + GO_SHARED_REPLACE);
  writeFileSync(file, members + GO_WORK_EXACT_REPLACE);
  const result = await saveGoFixture(t, TEST_DIR, GO_WORK_PATH);
  assert.equal(result.overrideCount, 3);
  const appendix = readGoAppendix(target);
  assert.deepEqual(Object.keys(appendix).toSorted(), [
    '["go","Go","override","app/go.mod","","example.com/lib","../shared"]',
    '["go","Go","override","go.work","v1.2.3","example.com/lib","./workspace-fork"]',
    '["go","Go","override","nested/other/go.mod","","example.com/lib","../shared"]',
  ]);
});

test("go: member replacements compare targets relative to their declaring files", async (t) => {
  const { file, target, members, other, path } = createGoConflictFixture();
  const first = await saveGoFixture(t, TEST_DIR, GO_WORK_PATH);
  assert.equal(first.overrideCount, 2);
  const saved = readFileSync(target, "utf8");
  writeFileSync(path, other + GO_SHARED_REPLACE);
  const conflict = await runNativeFixture(t, TEST_DIR, GO_WORK_PATH);
  assert.equal(conflict.success, false);
  assert.match(conflict.errors.join("\n"), /conflicting Go replacements.*example\.com\/lib/i);
  assert.equal(readFileSync(target, "utf8"), saved);
  writeFileSync(file, members + GO_WORK_REPLACE);
  await saveGoFixture(t, TEST_DIR, GO_WORK_PATH);
  assert.deepEqual(Object.keys(readGoAppendix(target)), [GO_WORK_KEY]);
});

const rejectedGoMembers = [
  { name: "./missing", error: /missing.*go\.mod/i },
  { name: "./escape", error: /outside the project root/i },
];

test("go: uses a symlinked member manifest's declared path", async (t) => {
  const shared = writeGoMember("templates", GO_MODULE + GO_LOCAL_REPLACE);
  const app = join(TEST_DIR, "app");
  mkdirSync(app);
  symlinkSync(shared, join(app, "go.mod"), "file");
  const work = GO_WORK + "use ./other\n";
  const other = "module example.com/other\n\ngo 1.26.0\n";
  writeGoMember("other", other + GO_LOCAL_REPLACE.replace("./fork", "../app/fork"));
  writeFileSync(join(TEST_DIR, "go.work"), work);
  const result = await saveGoFixture(t, TEST_DIR, GO_WORK_PATH);
  const sources = result.nativeDeclarations?.map(({ source }) => source);
  assert.deepEqual(sources, ["app/go.mod", "other/go.mod"]);
});

test("go: duplicate workspace member paths preserve the saved appendix", async (t) => {
  writeGoMember("app", GO_MODULE + GO_MEMBER_REPLACE);
  const work = join(TEST_DIR, "go.work");
  const target = join(TEST_DIR, ".pastoralistrc");
  const manifest = GO_WORK + GO_WORK_REPLACE;
  writeFileSync(work, manifest);
  await saveGoFixture(t, TEST_DIR, GO_WORK_PATH);
  const saved = readFileSync(target, "utf8");
  writeFileSync(work, manifest + "use ./nested/../app\n");
  const result = await runNativeFixture(t, TEST_DIR, GO_WORK_PATH);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /duplicate Go workspace member/i);
  assert.equal(readFileSync(target, "utf8"), saved);
});

test("go: duplicate workspace module names preserve the saved appendix", async (t) => {
  writeGoMember("app", GO_MODULE);
  writeGoMember("other", GO_MODULE);
  const work = join(TEST_DIR, "go.work");
  const target = join(TEST_DIR, ".pastoralistrc");
  const manifest = GO_WORK + GO_WORK_REPLACE;
  writeFileSync(work, manifest);
  await saveGoFixture(t, TEST_DIR, GO_WORK_PATH);
  const saved = readFileSync(target, "utf8");
  const duplicate = manifest + "use ./other\n";
  writeFileSync(work, duplicate);
  const result = await runNativeFixture(t, TEST_DIR, GO_WORK_PATH);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /duplicate Go workspace module example\.com\/app/i);
  assert.equal(readFileSync(target, "utf8"), saved);
  assert.equal(readFileSync(work, "utf8"), duplicate);
});

rejectedGoMembers.forEach(({ name, error }) => {
  test(`go: rejecting workspace member ${name} preserves the saved appendix`, async (t) => {
    writeGoMember("project/app", GO_MODULE + GO_MEMBER_REPLACE);
    const external = writeGoMember("outside", GO_MODULE);
    const root = join(TEST_DIR, "project");
    symlinkSync(dirname(external), join(root, "escape"), "junction");
    const file = join(root, "go.work");
    const target = join(root, ".pastoralistrc");
    writeFileSync(file, GO_WORK + GO_WORK_REPLACE);
    const first = await runNativeFixture(t, root, GO_WORK_PATH);
    assert.equal(first.success, true, first.errors.join("\n"));
    const saved = readFileSync(target, "utf8");
    writeFileSync(file, GO_WORK + GO_WORK_REPLACE + `use ${name}\n`);
    const result = await runNativeFixture(t, root, GO_WORK_PATH);
    assert.equal(result.success, false);
    assert.match(result.errors.join("\n"), error);
    assert.equal(readFileSync(target, "utf8"), saved);
  });
});

test("go: refreshing a shared workspace appendix preserves its reason and standalone entries", async (t) => {
  writeGoMember("app", GO_MODULE + GO_MEMBER_REPLACE);
  const work = join(TEST_DIR, "go.work");
  const target = join(TEST_DIR, "ledger.json");
  const extra = "replace example.com/extra => ./extra-fork\n";
  writeFileSync(join(TEST_DIR, ".pastoralistrc"), '{"appendixSource":"ledger.json"}\n');
  writeFileSync(work, GO_WORK + GO_WORK_REPLACE + extra);
  await saveGoFixture(t, TEST_DIR, GO_MEMBER_PATH);
  const savedModule = readGoAppendix(target);
  await saveGoFixture(t, TEST_DIR, GO_WORK_PATH);
  const reason = "Keep the workspace fork";
  seedGoReason(target, GO_WORK_KEY, reason);
  writeFileSync(work, GO_WORK + GO_WORK_REPLACE);
  await saveGoFixture(t, TEST_DIR, GO_WORK_PATH);
  const saved = readGoAppendix(target);
  assert.equal(saved[GO_WORK_KEY].ledger?.reason, reason);
  delete saved[GO_WORK_KEY];
  assert.deepEqual(saved, savedModule);
});

const unsupportedJavaInputs = [
  ["build.gradle", "resolutionStrategy.force 'g:a:1'"],
  ["build.gradle.kts", 'resolutionStrategy.force("g:a:1")'],
  ["settings.gradle", 'rootProject.name = "sample"'],
  ["settings.gradle.kts", 'rootProject.name = "sample"'],
  ["MODULE.bazel", 'module(name = "sample")'],
];

unsupportedJavaInputs.forEach(([path, content]) => {
  test(`maven: rejecting ${path} preserves the saved appendix`, async (t) => {
    const target = join(TEST_DIR, ".pastoralistrc");
    writeFileSync(join(TEST_DIR, "pom.xml"), MAVEN_POM);
    const first = await runNativeFixture(t, TEST_DIR, { path: "pom.xml" });
    assert.equal(first.success, true, first.errors.join("\n"));
    const saved = readFileSync(target, "utf8");
    if (path.startsWith("settings.")) writeFileSync(join(TEST_DIR, "build.gradle"), "");
    writeFileSync(join(TEST_DIR, path), content);
    const result = await runNativeFixture(t, TEST_DIR, { path });
    assert.equal(result.success, false);
    assert.match(result.errors.join("\n"), /unsupported.*pom\.xml/i);
    assert.equal(readFileSync(target, "utf8"), saved);
    assert.equal(readFileSync(join(TEST_DIR, path), "utf8"), content);
  });
});

const unsupportedJavaManagers = [
  { manager: "gradle", source: "build.gradle" },
  { manager: "bazel", source: "MODULE.bazel" },
];

const savedJavaConfigs = unsupportedJavaManagers.map(({ manager, source }) => {
  const ecosystem = "Maven";
  const kind = "override";
  const native = { manager, source, ecosystem, kind, name: "g:a", value: "1", scope: "" };
  const ledger = { addedDate: "2026-01-01", description: "Keep this note" };
  const old = { ecosystem, native, ledger };
  const appendix = { old };
  const saved = JSON.stringify({ appendix });
  const fixture = { manager, saved };
  return fixture;
});

savedJavaConfigs.forEach(({ manager, saved }) => {
  test(`npm: a saved ${manager} entry prevents fallback writes to package.json`, async (t) => {
    const path = createFixture("web", singleOverrideManifest);
    const root = dirname(path);
    const target = join(root, ".pastoralistrc");
    const original = readFileSync(path, "utf8");
    writeFileSync(target, saved);
    const result = await runNativeFixture(t, root);
    assert.equal(readFileSync(path, "utf8"), original);
    assert.equal(readFileSync(target, "utf8"), saved);
    assert.equal(result.success, false);
    assert.match(result.errors.join("\n"), /config/i);
  });
});

savedJavaConfigs.forEach(({ manager, saved }) => {
  test(`uv: a saved ${manager} entry prevents creation of a second config`, async (t) => {
    const fixture = createUvFixture();
    const target = join(fixture.root, ".pastoralistrc.json");
    writeFileSync(target, saved);
    const result = await runNativeFixture(t, fixture.root);
    assert.equal(existsSync(fixture.configPath), false);
    assert.equal(readFileSync(target, "utf8"), saved);
    assert.equal(result.success, false);
    assert.match(result.errors.join("\n"), /config/i);
    assertNativeFilesUnchanged(fixture);
  });
});

savedJavaConfigs.forEach(({ manager, saved }) => {
  test(`maven: a saved ${manager} entry stops a write without losing notes`, async (t) => {
    const path = "pom.xml";
    const target = join(TEST_DIR, ".pastoralistrc");
    writeFileSync(target, saved);
    writeFileSync(join(TEST_DIR, path), MAVEN_POM);
    const result = await runNativeFixture(t, TEST_DIR, { path });
    assert.equal(result.success, false);
    assert.match(result.errors.join("\n"), /config/i);
    assert.equal(readFileSync(target, "utf8"), saved);
  });
});

test("default discovery ignores builds and unsupported previews leave no ledger", async (t) => {
  const path = "build.gradle.kts";
  writeFileSync(join(TEST_DIR, path), 'resolutionStrategy.force("g:a:1")');
  const implicit = await runNativeFixture(t, TEST_DIR);
  assert.equal(implicit.success, false);
  assert.match(implicit.errors.join("\n"), /package\.json/);
  const preview = await runNativeFixture(t, TEST_DIR, { path, dryRun: true });
  assert.equal(preview.success, false);
  assert.match(preview.errors.join("\n"), /unsupported.*pom\.xml/i);
  assert.equal(existsSync(join(TEST_DIR, ".pastoralistrc")), false);
});

const checkUnsupportedBuild = async (
  t: TestContext,
  root: string,
  expected: Record<string, string>,
) => {
  const path = "build.gradle";
  writeFileSync(join(root, path), "resolutionStrategy.force 'g:a:1'");
  const implicit = await runNativeFixture(t, root);
  assert.deepEqual(implicit.appliedOverrides, expected);
  const target = join(root, ".pastoralistrc");
  const saved = existsSync(target) ? readFileSync(target, "utf8") : undefined;
  const preview = await runNativeFixture(t, root, { path, dryRun: true });
  assert.equal(preview.success, false);
  assert.match(preview.errors.join("\n"), /unsupported.*pom\.xml/i);
  const result = await runNativeFixture(t, root, { path });
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /unsupported.*pom\.xml/i);
  assert.equal(existsSync(target) ? readFileSync(target, "utf8") : undefined, saved);
};

test("npm and uv keep their default inputs and ledgers beside an unsupported build", async (t) => {
  const web = createFixture("web", singleOverrideManifest);
  const uv = createUvFixture();
  await checkUnsupportedBuild(t, dirname(web), { lodash: "4.17.21" });
  await checkUnsupportedBuild(t, uv.root, { urllib3: "==2.8.0" });
});

test("maven: only an explicit pom.xml selects tracking and dry runs leave no ledger", async (t) => {
  const path = "pom.xml";
  writeFileSync(join(TEST_DIR, path), MAVEN_POM);
  const implicit = await runNativeFixture(t, TEST_DIR);
  assert.equal(implicit.success, false);
  assert.match(implicit.errors.join("\n"), /package\.json/);
  const preview = await runNativeFixture(t, TEST_DIR, { path, dryRun: true });
  assert.equal(preview.success, true, preview.errors.join("\n"));
  assert.equal(preview.overrideCount, 1);
  assert.deepEqual(preview.appliedOverrides, { "org.example:library": "2.1" });
  assert.equal(existsSync(join(TEST_DIR, ".pastoralistrc")), false);
});

test("maven: tracks managed dependencies and BOMs without changing the POM", async (t) => {
  const path = "pom.xml";
  const target = join(TEST_DIR, ".pastoralistrc");
  writeFileSync(join(TEST_DIR, path), MAVEN_POM);
  const first = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(first.success, true, first.errors.join("\n"));
  const saved = readFileSync(target, "utf8");
  const { appendix } = JSON.parse(saved);
  const [library, bom] = first.nativeDeclarations!;
  assert.equal(appendix[library.key].dependents.service, "org.example:library@2.1");
  assert.equal(appendix[bom.key].native.kind, "constraint");
  assert.match(appendix[bom.key].dependents.service, /dependency usage unknown/);
  const second = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(second.success, true, second.errors.join("\n"));
  assert.equal(readFileSync(target, "utf8"), saved);
  assert.equal(readFileSync(join(TEST_DIR, path), "utf8"), MAVEN_POM);
  assert.equal(existsSync(join(TEST_DIR, "package.json")), false);
});

test("maven: saves the manual override reason in the standard ledger", async (t) => {
  const path = "pom.xml";
  const target = join(TEST_DIR, ".pastoralistrc");
  const reason = "Keep compatibility with the service";
  const manualOverrideReasons = { "org.example:library": reason };
  writeFileSync(join(TEST_DIR, path), MAVEN_POM);
  const first = await runNativeFixture(t, TEST_DIR, { path, manualOverrideReasons });
  assert.equal(first.success, true, first.errors.join("\n"));
  const saved = readFileSync(target, "utf8");
  const { appendix } = JSON.parse(saved);
  const [library] = first.nativeDeclarations!;
  const { ledger } = appendix[library.key];
  assert.match(ledger.addedDate, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(ledger.reason, reason);
  const second = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(second.success, true, second.errors.join("\n"));
  assert.equal(second.updated, false);
  assert.equal(readFileSync(target, "utf8"), saved);
});

const createMavenChild = () => {
  const path = "child/pom.xml";
  const directory = join(TEST_DIR, "child");
  const target = join(directory, ".pastoralistrc");
  const parent = join(TEST_DIR, "pom.xml");
  mkdirSync(directory);
  writeFileSync(parent, MAVEN_POM);
  writeFileSync(join(TEST_DIR, path), MAVEN_CHILD);
  const fixture = { path, target, parent };
  return fixture;
};

test("maven: attributes inherited declarations to the selected child and preserves both POMs", async (t) => {
  const { path, target, parent } = createMavenChild();
  const result = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.deepEqual(result.appliedOverrides, { "org.example:library": "2.2" });
  const saved = readFileSync(target, "utf8");
  const [library] = result.nativeDeclarations!;
  const entry = JSON.parse(saved).appendix[library.key];
  assert.equal(entry.native.source, "../pom.xml");
  assert.deepEqual(entry.dependents, { child: "org.example:library@2.2" });
  assert.equal(readFileSync(parent, "utf8"), MAVEN_POM);
  assert.equal(readFileSync(join(TEST_DIR, path), "utf8"), MAVEN_CHILD);
  assert.equal(existsSync(join(TEST_DIR, ".pastoralistrc")), false);
  writeFileSync(parent, MAVEN_POM.replace(">1.0<", ">1.1<"));
  const failed = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(failed.success, false);
  assert.match(failed.errors.join("\n"), /parent version/);
  assert.equal(readFileSync(target, "utf8"), saved);
});

test("maven: a reactor records each effective version beside the selected POM", async (t) => {
  const target = createMavenReactor(MAVEN_POM, { child: MAVEN_CHILD });
  const path = "pom.xml";
  const result = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.deepEqual(result.appliedOverrides, { "org.example:library": "2.1" });
  assert.equal(result.overrideCount, 2);
  assert.equal(result.nativeDeclarations?.length, 3);
  const saved = readFileSync(target, "utf8");
  const { appendix } = JSON.parse(saved);
  const [service, bom, child] = result.nativeDeclarations!;
  assert.deepEqual(appendix[service.key].dependents, { service: "org.example:library@2.1" });
  assert.deepEqual(appendix[child.key].dependents, { child: "org.example:library@2.2" });
  assert.equal(appendix[child.key].native.source, "pom.xml");
  assert.equal(appendix[bom.key].native.kind, "constraint");
  assert.equal(existsSync(join(TEST_DIR, "child/.pastoralistrc")), false);
  const again = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(again.success, true, again.errors.join("\n"));
  assert.equal(readFileSync(target, "utf8"), saved);
});

const createMavenReactor = (base: string, modules: Record<string, string>) => {
  const list = Object.keys(modules)
    .map((name) => `<module>${name}</module>`)
    .join("");
  const content = base.replace("</project>", `<modules>${list}</modules></project>`);
  writeFileSync(join(TEST_DIR, "pom.xml"), content);
  Object.entries(modules).forEach(([name, member]) => {
    const directory = join(TEST_DIR, name);
    mkdirSync(directory);
    writeFileSync(join(directory, "pom.xml"), member);
  });
  const target = join(TEST_DIR, ".pastoralistrc");
  return target;
};

test("maven: siblings sharing management report only the modules using that declaration", async (t) => {
  const [management, dependency] = MAVEN_POM.split("</dependencyManagement>");
  const base = management + "</dependencyManagement></project>";
  const member = MAVEN_CHILD.replace("2.2", "2.1").replace("</project>", dependency);
  const api = member.replace(">child<", ">api<");
  const lib = member.replace(">child<", ">lib<");
  const target = createMavenReactor(base, { api, lib });
  const path = "pom.xml";
  const preview = await runNativeFixture(t, TEST_DIR, { path, dryRun: true });
  assert.equal(preview.overrideCount, 1);
  assert.equal(existsSync(target), false);
  const result = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 1);
  const [library] = result.nativeDeclarations!;
  const { appendix } = JSON.parse(readFileSync(target, "utf8"));
  const version = "org.example:library@2.1";
  assert.deepEqual(appendix[library.key].dependents, { api: version, lib: version });
});

test("maven: repeated module artifact IDs use distinct relative POM paths", async (t) => {
  const first = MAVEN_CHILD;
  const second = first.replace("</parent>", "</parent><groupId>org.other</groupId>");
  const target = createMavenReactor(MAVEN_POM, { first, second });
  const result = await runNativeFixture(t, TEST_DIR, { path: "pom.xml" });
  assert.equal(result.success, true, result.errors.join("\n"));
  const child = result.nativeDeclarations!.find((entry) => entry.value === "2.2");
  const { appendix } = JSON.parse(readFileSync(target, "utf8"));
  assert.deepEqual(appendix[child!.key].dependents, {
    "first/pom.xml": "org.example:library@2.2",
    "second/pom.xml": "org.example:library@2.2",
  });
});

test("maven: module-only declarations stay separate and disappear on removal", async (t) => {
  const base = MAVEN_POM.split("<dependencyManagement>")[0] + "</project>";
  const api = MAVEN_POM.replace(">service<", ">api<");
  const lib = MAVEN_POM.replace(">service<", ">lib<");
  const target = createMavenReactor(base, { api, lib });
  const path = "pom.xml";
  const first = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(first.success, true, first.errors.join("\n"));
  assert.equal(first.overrideCount, 2);
  const [one, , two] = first.nativeDeclarations!;
  const { appendix } = JSON.parse(readFileSync(target, "utf8"));
  assert.equal(appendix[one.key].native.source, "api/pom.xml");
  assert.deepEqual(appendix[one.key].dependents, { api: "org.example:library@2.1" });
  assert.deepEqual(appendix[two.key].dependents, { lib: "org.example:library@2.1" });
  writeFileSync(join(TEST_DIR, path), base);
  const refreshed = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(refreshed.success, true, refreshed.errors.join("\n"));
  assert.equal(JSON.parse(readFileSync(target, "utf8")).appendix, undefined);
});

test("maven: removing a parent clears its stale declarations on refresh", async (t) => {
  const { path, target } = createMavenChild();
  const result = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(result.success, true, result.errors.join("\n"));
  const standalone = MAVEN_POM.replace(
    /<dependencyManagement>[\s\S]*?<\/dependencyManagement>/,
    "",
  );
  writeFileSync(join(TEST_DIR, path), standalone);
  const refreshed = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(refreshed.success, true, refreshed.errors.join("\n"));
  assert.equal(JSON.parse(readFileSync(target, "utf8")).appendix, undefined);
});

test("maven: an incomplete reactor preserves the existing appendix", async (t) => {
  const path = "pom.xml";
  const target = join(TEST_DIR, ".pastoralistrc");
  writeFileSync(join(TEST_DIR, path), MAVEN_POM);
  const tracked = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(tracked.success, true, tracked.errors.join("\n"));
  const saved = readFileSync(target, "utf8");
  const modules = "<modules><module>child</module></modules>";
  writeFileSync(join(TEST_DIR, path), MAVEN_POM.replace("</project>", modules + "</project>"));
  const missing = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(missing.success, false);
  assert.match(missing.errors.join("\n"), /Missing local Maven module/);
  assert.equal(readFileSync(target, "utf8"), saved);
  mkdirSync(join(TEST_DIR, "child"));
  writeFileSync(join(TEST_DIR, "child/pom.xml"), "<project>");
  const invalid = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(invalid.success, false);
  assert.match(invalid.errors.join("\n"), /Malformed XML/);
  assert.equal(readFileSync(target, "utf8"), saved);
});

test("maven: a missing dependencies wrapper preserves the managed ledger", async (t) => {
  const path = "pom.xml";
  const file = join(TEST_DIR, path);
  const target = join(TEST_DIR, ".pastoralistrc");
  writeFileSync(file, MAVEN_POM);
  const tracked = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(tracked.success, true, tracked.errors.join("\n"));
  const saved = readFileSync(target, "utf8");
  const malformed = MAVEN_POM.replace("<dependencies>", "").replace("</dependencies>", "");
  writeFileSync(file, malformed);
  const result = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /dependencyManagement/);
  assert.equal(readFileSync(target, "utf8"), saved);
});

test("maven: duplicate XML attributes leave the saved appendix unchanged", async (t) => {
  const path = "pom.xml";
  const file = join(TEST_DIR, path);
  const target = join(TEST_DIR, ".pastoralistrc");
  writeFileSync(file, MAVEN_POM);
  const tracked = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(tracked.success, true, tracked.errors.join("\n"));
  const saved = readFileSync(target, "utf8");
  const malformed = MAVEN_POM.replace(
    /<dependencyManagement>[\s\S]*?<\/dependencyManagement>/,
    `<dependencyManagement marker="old" marker='new'><dependencies/></dependencyManagement>`,
  );
  writeFileSync(file, malformed);
  const result = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /Duplicate XML attribute: marker/);
  assert.equal(readFileSync(target, "utf8"), saved);
});

test("maven: direct dependency matching includes type and classifier", async (t) => {
  const path = "pom.xml";
  const scope = "<type>test-jar</type><classifier>tests</classifier>";
  const library = "<artifactId>library</artifactId>";
  const target = join(TEST_DIR, ".pastoralistrc");
  writeFileSync(join(TEST_DIR, path), MAVEN_POM.replace(library, library + scope));
  const first = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(first.success, true, first.errors.join("\n"));
  const key = first.nativeDeclarations![0].key;
  const usage = () => JSON.parse(readFileSync(target, "utf8")).appendix[key].dependents.service;
  assert.match(usage(), /dependency usage unknown/);
  writeFileSync(join(TEST_DIR, path), MAVEN_POM.replaceAll(library, library + scope));
  const second = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(second.success, true, second.errors.join("\n"));
  assert.equal(usage(), "org.example:library@2.1");
});

test("maven: empty scans create nothing and remove only stale Maven entries", async (t) => {
  const path = "pom.xml";
  const target = join(TEST_DIR, ".pastoralistrc");
  const empty = MAVEN_POM.replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/, "");
  writeFileSync(join(TEST_DIR, path), empty);
  const initial = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(initial.success, true, initial.errors.join("\n"));
  assert.equal(existsSync(target), false);
  const entry = { ledger: npmLedger };
  const appendix = { "lodash@4.17.21": entry };
  writeFileSync(target, JSON.stringify({ appendix }));
  writeFileSync(join(TEST_DIR, path), MAVEN_POM);
  const added = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(added.success, true, added.errors.join("\n"));
  assert.equal(Object.keys(JSON.parse(readFileSync(target, "utf8")).appendix).length, 3);
  writeFileSync(join(TEST_DIR, path), empty);
  const cleared = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(cleared.success, true, cleared.errors.join("\n"));
  assert.deepEqual(JSON.parse(readFileSync(target, "utf8")).appendix, appendix);
});

test("maven: a nested POM respects its config and a failed load never shadows it", async (t) => {
  const child = join(TEST_DIR, "service");
  mkdirSync(child);
  const path = "service/pom.xml";
  const source = join(child, "pastoralist.config.cjs");
  const ledger = join(child, "ledger.json");
  writeFileSync(join(TEST_DIR, path), MAVEN_POM);
  writeFileSync(source, 'module.exports = { appendixSource: "ledger.json" };');
  const first = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(first.success, true, first.errors.join("\n"));
  const saved = readFileSync(ledger, "utf8");
  assert.match(saved, /org.example:library@2.1/);
  writeFileSync(source, 'module.exports = {}; throw new Error("broken config");');
  const second = await runNativeFixture(t, TEST_DIR, { path });
  assert.equal(second.success, false);
  assert.match(second.errors.join("\n"), /config/);
  assert.equal(readFileSync(ledger, "utf8"), saved);
  assert.equal(existsSync(join(child, ".pastoralistrc")), false);
});

test("maven: preview beside npm or uv leaves the default appendix destination intact", async (t) => {
  const manifest = createFixture("web", singleOverrideManifest);
  const uv = createUvFixture();
  const path = "pom.xml";
  const verify = async (root: string) => {
    writeFileSync(join(root, path), MAVEN_POM);
    const preview = await runNativeFixture(t, root, { path, dryRun: true });
    assert.equal(preview.success, true, preview.errors.join("\n"));
    const result = await runNativeFixture(t, root, { path });
    assert.equal(result.success, false);
    assert.match(result.errors.join("\n"), /appendix/);
    assert.equal(existsSync(join(root, ".pastoralistrc")), false);
  };
  await verify(dirname(manifest));
  await verify(uv.root);
});

test("maven: a neighboring malformed POM leaves npm discovery and writes unchanged", async (t) => {
  const manifest = createFixture("web", singleOverrideManifest);
  const root = dirname(manifest);
  writeFileSync(join(root, "pom.xml"), "<project>");
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  const written = JSON.parse(readFileSync(manifest, "utf8"));
  assert.ok(written.pastoralist.appendix["lodash@4.17.21"]);
  assert.equal(existsSync(join(root, ".pastoralistrc")), false);
});

test("maven: a neighboring malformed POM leaves uv discovery unchanged", async (t) => {
  const fixture = createUvFixture();
  writeFileSync(join(fixture.root, "pom.xml"), "<project>");
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.deepEqual(result.appliedOverrides, { urllib3: "==2.8.0" });
  assertNativeFilesUnchanged(fixture);
});

test("uv: tracks native overrides without package.json", async (t) => {
  const fixture = createUvFixture();
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(result.overrideCount, 1);
  assert.deepStrictEqual(result.appliedOverrides, { urllib3: "==2.8.0" });
  assert.strictEqual(result.metrics?.overridesAdded, 0);
  const config = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.match(config.appendix["urllib3@==2.8.0"].dependents["uv-fixture"], /requests/);
  assertNativeFilesUnchanged(fixture);
});

test("uv: versionless editable roots retain transitive override tracking", async (t) => {
  const fixture = createUvFixture();
  const manifest = fixture.manifest.replace('version = "0.1.0"', 'dynamic = ["version"]');
  const rootPackage = 'name = "uv-fixture"\nversion = "0.1.0"\n';
  const versionless = fixture.lock.replace(rootPackage, 'name = "uv-fixture"\n');
  const lock = versionless.replace('source = { virtual = "." }', 'source = { editable = "." }');
  const updated = writeUvFixture(fixture, manifest, lock);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  const written = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.strictEqual(
    written.appendix["urllib3@==2.8.0"].dependents["uv-fixture"],
    "urllib3 (required by requests)",
  );
  assert.strictEqual(result.dependencyDiagnostics?.[0].reason, "unverified-lockfile");
  assertNativeFilesUnchanged(updated);
});

test("uv: legacy dependency groups retain transitive override tracking", async (t) => {
  const fixture = createUvLegacyGroupFixture();
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  const written = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.strictEqual(
    written.appendix["urllib3@==2.8.0"].dependents["uv-fixture"],
    "urllib3 (required by requests)",
  );
  assertNativeFilesUnchanged(fixture);
});

test("uv: JSON config preserves compact records across repeated runs", async (t) => {
  const fixture = createUvFixture();
  const entry = { addedDate: "2026-11-15", ecosystem: "PyPI" };
  const appendix = { "urllib3@==2.8.0": entry };
  writeFileSync(fixture.configPath, JSON.stringify({ appendix, compactAppendix: true }));
  const first = await runNativeFixture(t, fixture.root);
  assert.strictEqual(first.success, true, first.errors.join("\n"));
  const saved = readFileSync(fixture.configPath, "utf8");
  assertCompactUvAppendix(saved);
  assert.deepStrictEqual(JSON.parse(saved).appendix["urllib3@==2.8.0"], entry);
  const second = await runNativeFixture(t, fixture.root);
  assert.strictEqual(second.success, true, second.errors.join("\n"));
  assert.strictEqual(second.updated, false);
  assert.strictEqual(readFileSync(fixture.configPath, "utf8"), saved);
  assertNativeFilesUnchanged(fixture);
});

test("uv: command-line defaults allow native manifest discovery", async (t) => {
  const fixture = createUvFixture();
  t.mock.method(process, "exit", () => undefined as never);
  await run(["node", "pastoralist", "--root", fixture.root, "--quiet"]);
  assert.strictEqual(existsSync(fixture.configPath), true);
  assertNativeFilesUnchanged(fixture);
});

test("uv: dry runs do not create an appendix config", async (t) => {
  const fixture = createUvFixture();
  const result = await runNativeFixture(t, fixture.root, { dryRun: true });
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(result.overrideCount, 1);
  assert.strictEqual(result.updated, false);
  assert.strictEqual(existsSync(fixture.configPath), false);
  assertNativeFilesUnchanged(fixture);
});

test("uv: disabled best-case settings allow override tracking", async (t) => {
  const fixture = createUvFixture();
  const bestCase = { enabled: false };
  const config = { bestCase };
  writeFileSync(fixture.configPath, JSON.stringify(config));
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.deepStrictEqual(result.appliedOverrides, { urllib3: "==2.8.0" });
  assertNativeFilesUnchanged(fixture);
});

test("uv: repeat runs preserve manual reasons and keep flags", async (t) => {
  const fixture = createUvFixture();
  const ledger = { addedDate: "2026-11-15", reason: "Pinned for API compatibility", keep: true };
  const dependents = {};
  const entry = { ecosystem: "PyPI", dependents, ledger };
  const appendix = { "urllib3@==2.8.0": entry };
  const config = { appendix, compactAppendix: false };
  writeFileSync(fixture.configPath, JSON.stringify(config));
  const first = await runNativeFixture(t, fixture.root);
  assert.strictEqual(first.success, true, first.errors.join("\n"));
  const saved = readFileSync(fixture.configPath, "utf8");
  const second = await runNativeFixture(t, fixture.root);
  assert.strictEqual(second.updated, false);
  assert.strictEqual(readFileSync(fixture.configPath, "utf8"), saved);
  const written = JSON.parse(saved);
  assert.strictEqual(written.appendix["urllib3@==2.8.0"].ledger.reason, ledger.reason);
  assert.strictEqual(written.appendix["urllib3@==2.8.0"].ledger.keep, true);
  assertNativeFilesUnchanged(fixture);
});

test("uv: nested manifest loads its default ledger before updating", async (t) => {
  const fixture = createNestedUvLedgerFixture();
  const path = join("uv", "pyproject.toml");
  const first = await runNativeFixture(t, TEST_DIR, { path });
  assert.strictEqual(first.success, true, first.errors.join("\n"));
  const saved = readFileSync(fixture.configPath, "utf8");
  const written = JSON.parse(saved);
  assert.deepStrictEqual(written.appendix["urllib3@==2.8.0"].ledger, fixture.ledger);
  assert.deepStrictEqual(written.appendix["alpha@1.0.1"], fixture.foreign);
  const second = await runNativeFixture(t, TEST_DIR, { path });
  assert.strictEqual(second.success, true, second.errors.join("\n"));
  assert.strictEqual(second.updated, false);
  assert.strictEqual(readFileSync(fixture.configPath, "utf8"), saved);
  assert.strictEqual(existsSync(join(TEST_DIR, ".pastoralistrc")), false);
  assertNativeFilesUnchanged(fixture);
});

test("uv: nested manifest honors an explicit appendix target instead of its default", async (t) => {
  const fixture = createUvFixture();
  const sourcePath = join(TEST_DIR, "pastoralist.config.cjs");
  const source = 'module.exports = { appendixSource: "ledger.json" };\n';
  writeFileSync(sourcePath, source);
  writeFileSync(fixture.configPath, "invalid default ledger");
  const path = join("uv", "pyproject.toml");
  const result = await runNativeFixture(t, TEST_DIR, { path });
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  const written = JSON.parse(readFileSync(join(TEST_DIR, "ledger.json"), "utf8"));
  assert.strictEqual(written.appendix["urllib3@==2.8.0"].ecosystem, "PyPI");
  assert.strictEqual(readFileSync(fixture.configPath, "utf8"), "invalid default ledger");
  assert.strictEqual(readFileSync(sourcePath, "utf8"), source);
  assertNativeFilesUnchanged(fixture);
});

test("uv: missing lock evidence keeps overrides with unknown usage", async (t) => {
  const fixture = createUvFixture();
  rmSync(fixture.lockPath);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(result.unusedOverrideCount, 0);
  const { lockPath: lockfile } = fixture;
  assert.deepEqual(result.dependencyDiagnostics, [{ lockfile, reason: "missing-lockfile" }]);
  const config = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.match(config.appendix["urllib3@==2.8.0"].dependents["uv-fixture"], /usage unknown/);
  assert.strictEqual(readFileSync(fixture.path, "utf8"), fixture.manifest);
});

test("uv: explicit Python input needs uv evidence beside that manifest", async (t) => {
  const fixture = createUvFixture();
  const parentLock = join(TEST_DIR, "uv.lock");
  const manifest = '[project]\nname = "pdm-fixture"\n[tool.pdm]\ndistribution = false\n';
  writeFileSync(parentLock, fixture.lock);
  writeFileSync(fixture.path, manifest);
  rmSync(fixture.lockPath);
  const { path } = fixture;
  const result = await runNativeFixture(t, TEST_DIR, { path });
  assert.strictEqual(result.success, false);
  assert.match(result.errors.join("\n"), /unsupported Python package manager.*uv/i);
  assert.strictEqual(existsSync(fixture.configPath), false);
});

test("uv: malformed neighboring Python input still allows JavaScript discovery", async (t) => {
  const fixture = createUvFixture();
  const packagePath = join(fixture.root, "package.json");
  const packageJson = '{"name":"mixed","version":"1.0.0","overrides":{"alpha":"1.0.1"}}';
  writeFileSync(packagePath, packageJson);
  writeFileSync(fixture.path, "[project");
  rmSync(fixture.lockPath);
  const automatic = await runNativeFixture(t, fixture.root, { dryRun: true });
  assert.strictEqual(automatic.success, true, automatic.errors.join("\n"));
  assert.deepEqual(automatic.appliedOverrides, { alpha: "1.0.1" });
  assert.strictEqual(automatic.dependencyDiagnostics, undefined);
  const { path } = fixture;
  const explicit = await runNativeFixture(t, fixture.root, { path });
  assert.strictEqual(explicit.success, false);
  assert.match(explicit.errors.join("\n"), /TOML|parse/i);
  assert.strictEqual(existsSync(fixture.configPath), false);
});

test("python: malformed ancestor TOML still allows JavaScript discovery", async (t) => {
  const fixture = createUvFixture();
  const packagePath = join(fixture.root, "package.json");
  const manifest = '{"name":"nested-js","version":"1.0.0","overrides":{"alpha":"1.0.1"}}';
  writeFileSync(packagePath, manifest);
  writeFileSync(fixture.path, "[tool.black]\nline-length=88\n");
  writeFileSync(join(TEST_DIR, "pyproject.toml"), "[project");
  rmSync(fixture.lockPath);
  const result = await runNativeFixture(t, fixture.root, { dryRun: true });
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.deepEqual(result.appliedOverrides, { alpha: "1.0.1" });
  assert.strictEqual(readFileSync(packagePath, "utf8"), manifest);
  assert.strictEqual(existsSync(fixture.configPath), false);
});

pythonAncestorSelections.forEach(({ manager, path }) => {
  const selection = path ?? "automatic";
  test(`python: ${manager} ignores malformed ancestors with ${selection} selection`, async (t) => {
    const fixture = reviewManagerFixture(manager);
    writeFileSync(join(TEST_DIR, "pyproject.toml"), "[project");
    const result = await runNativeFixture(t, fixture.root, { path });
    assert.equal(result.success, true, result.errors.join("\n"));
    assert.equal(result.overrideCount, 1);
    assert.equal(readFileSync(join(TEST_DIR, "pyproject.toml"), "utf8"), "[project");
  });
});

["uv", "pdm"].forEach((manager) => {
  test(`python: ${manager} still rejects malformed selected TOML`, async (t) => {
    const fixture = reviewManagerFixture(manager);
    writeFileSync(join(TEST_DIR, "pyproject.toml"), "[project");
    writeFileSync(fixture.path, "[project");
    const result = await runNativeFixture(t, fixture.root, { path: "pyproject.toml" });
    assert.equal(result.success, false);
    assert.match(result.errors.join("\n"), /TOML/);
    assert.equal(existsSync(fixture.configPath), false);
  });
});

test("python: workspace discovery skips a malformed intermediate manifest", async (t) => {
  const fixture = createUvWorkspaceFixture();
  writeFileSync(join(fixture.root, "packages/pyproject.toml"), "[project");
  const result = await runNativeFixture(t, fixture.root, { path: "packages/one/pyproject.toml" });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 1);
  assert.equal(existsSync(join(fixture.root, "packages/one/.pastoralistrc")), false);
});

test("uv: pip-only configuration allows JavaScript discovery", async (t) => {
  const fixture = createUvFixture();
  const packagePath = join(fixture.root, "package.json");
  const manifest = '{"name":"mixed-js","version":"1.0.0","overrides":{"alpha":"1.0.1"}}';
  const pipConfig = '[tool.uv.pip]\nindex-url = "https://pypi.org/simple"\n';
  writeFileSync(packagePath, manifest);
  writeFileSync(fixture.path, pipConfig);
  rmSync(fixture.lockPath);
  const result = await runNativeFixture(t, fixture.root, { dryRun: true });
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.deepStrictEqual(result.appliedOverrides, { alpha: "1.0.1" });
  assert.strictEqual(readFileSync(fixture.path, "utf8"), pipConfig);
  assert.strictEqual(readFileSync(packagePath, "utf8"), manifest);
  assert.strictEqual(existsSync(fixture.configPath), false);
});

test("uv: JSON reports an unverified snapshot without writing during a dry run", async (t) => {
  const fixture = createUvFixture();
  const result = await runNativeFixture(t, fixture.root, { dryRun: true, outputFormat: "json" });
  assert.strictEqual(result.overrideCount, 1);
  const { lockPath: lockfile } = fixture;
  assert.deepEqual(result.dependencyDiagnostics, [{ lockfile, reason: "unverified-lockfile" }]);
  assert.strictEqual(existsSync(fixture.configPath), false);
});

test("uv: mixed ecosystems require explicit manifest selection", async (t) => {
  const fixture = createUvFixture();
  writeFileSync(join(fixture.root, "package.json"), '{"name":"mixed"}');
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, false);
  assert.match(result.errors.join("\n"), /--path/);
  assert.strictEqual(existsSync(fixture.configPath), false);
  const { path } = fixture;
  const selected = await runNativeFixture(t, fixture.root, { path });
  assert.strictEqual(selected.success, true, selected.errors.join("\n"));
  assert.strictEqual(selected.overrideCount, 1);
});

unsupportedTrackingOperations.forEach((options) => {
  test(`maven: rejects unsupported operation ${JSON.stringify(options)} before writes`, async (t) => {
    const path = "pom.xml";
    writeFileSync(join(TEST_DIR, path), MAVEN_POM);
    const settings = Object.assign({ path }, options);
    const result = await runNativeFixture(t, TEST_DIR, settings);
    assert.equal(result.success, false);
    assert.match(result.errors.join("\n"), /tracking only/);
    assert.equal(existsSync(join(TEST_DIR, ".pastoralistrc")), false);
  });

  test(`uv: rejects unsupported operation ${JSON.stringify(options)} before writes`, async (t) => {
    const fixture = createUvFixture();
    const result = await runNativeFixture(t, fixture.root, options);
    assert.strictEqual(result.success, false);
    assert.match(result.errors.join("\n"), /tracking only/);
    assert.strictEqual(existsSync(fixture.configPath), false);
    assertNativeFilesUnchanged(fixture);
  });
});

uvOverrideRequirements.forEach(([requirement, expected]) => {
  test(`uv: preserves requirement syntax ${requirement}`, async (t) => {
    const fixture = createUvFixture();
    const setting = `override-dependencies = [${JSON.stringify(requirement)}]`;
    const manifest = fixture.manifest.replace(/^override-dependencies.*$/m, setting);
    writeFileSync(fixture.path, manifest);
    const result = await runNativeFixture(t, fixture.root);
    assert.strictEqual(result.success, true, result.errors.join("\n"));
    const conditional = requirement.includes(";");
    const applied = conditional ? {} : { urllib3: expected };
    assert.deepStrictEqual(result.appliedOverrides, applied);
    if (conditional) assert.equal(result.nativeDeclarations?.[0].value, expected);
    assert.strictEqual(readFileSync(fixture.path, "utf8"), manifest);
  });
});

invalidUvSettings.forEach((setting) => {
  test(`uv: rejects unsupported settings without modifying files ${setting}`, async (t) => {
    const fixture = createUvFixture();
    const manifest = fixture.manifest.replace(/^override-dependencies.*$/m, setting);
    writeFileSync(fixture.path, manifest);
    const result = await runNativeFixture(t, fixture.root);
    assert.strictEqual(result.success, false);
    assert.match(result.errors.join("\n"), /not supported yet/);
    assert.strictEqual(existsSync(fixture.configPath), false);
    assert.strictEqual(readFileSync(fixture.path, "utf8"), manifest);
    assert.strictEqual(readFileSync(fixture.lockPath, "utf8"), fixture.lock);
  });
});

test("uv: configured security cannot enter the JavaScript security workflow", async (t) => {
  const fixture = createUvFixture();
  const config = '{"security":{"enabled":true,"autoFix":true}}';
  writeFileSync(fixture.configPath, config);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, false);
  assert.match(result.errors.join("\n"), /tracking only/);
  assert.strictEqual(readFileSync(fixture.configPath, "utf8"), config);
  assertNativeFilesUnchanged(fixture);
});

test("uv: executable config requires an explicit appendix target to avoid shadowing", async (t) => {
  const fixture = createUvFixture();
  const sourcePath = join(fixture.root, "pastoralist.config.cjs");
  const source = "module.exports = { compactAppendix: true };\n";
  writeFileSync(sourcePath, source);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, false);
  assert.match(result.errors.join("\n"), /appendixSource/);
  assert.strictEqual(existsSync(fixture.configPath), false);
  assert.strictEqual(readFileSync(sourcePath, "utf8"), source);
  assertNativeFilesUnchanged(fixture);
});

test("uv: tracking preserves unrelated manual ledger entries", async (t) => {
  const fixture = createUvFixture();
  const config =
    '{"appendix":{"alpha@1.0.1":{"dependents":{},"ledger":{"addedDate":"2026-11-15","reason":"Keep this JS ledger"}}}}';
  writeFileSync(fixture.configPath, config);
  const first = await runNativeFixture(t, fixture.root);
  assert.strictEqual(first.success, true, first.errors.join("\n"));
  const written = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.strictEqual(written.appendix["alpha@1.0.1"].ledger.reason, "Keep this JS ledger");
  const second = await runNativeFixture(t, fixture.root);
  assert.strictEqual(second.updated, false);
});

test("uv: tracking preserves npm ledger metadata and excludes npm from unused counts", async (t) => {
  const fixture = createUvFixture();
  const dependents = { app: "alpha (unused override)" };
  const unusedEntry = { dependents };
  const keptEntry = { ledger: npmLedger };
  const appendix = { "alpha@1.0.1": unusedEntry, "beta@1.0.0": keptEntry };
  writeFileSync(fixture.configPath, JSON.stringify({ appendix, compactAppendix: true }));
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  const written = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.deepStrictEqual(written.appendix["alpha@1.0.1"], unusedEntry);
  assert.deepStrictEqual(written.appendix["beta@1.0.0"], keptEntry);
  assert.deepStrictEqual(result.unusedOverrides, []);
});

test("uv: selecting the JavaScript manifest preserves Python ledger entries", async (t) => {
  const fixture = createUvFixture();
  const { path } = fixture;
  const python = await runNativeFixture(t, fixture.root, { path });
  assert.strictEqual(python.success, true, python.errors.join("\n"));
  const jsPath = join(fixture.root, "package.json");
  writeFileSync(jsPath, '{"name":"mixed-js","version":"1.0.0","overrides":{"alpha":"1.0.1"}}');
  const selected = await runNativeFixture(t, fixture.root, { path: jsPath });
  assert.strictEqual(selected.success, true, selected.errors.join("\n"));
  const written = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.notStrictEqual(written.appendix["urllib3@==2.8.0"], undefined);
  assert.notStrictEqual(written.appendix["alpha@1.0.1"], undefined);
});

[false, true].forEach((compactAppendix) => {
  test(`uv: refresh removes stale Python overrides with compact=${compactAppendix}`, async (t) => {
    const fixture = createUvRefreshFixture(compactAppendix);
    const first = await runNativeFixture(t, fixture.root);
    assert.strictEqual(first.success, true, first.errors.join("\n"));
    const changed = fixture.manifest.replace("urllib3==2.8.0", "urllib3>=2.8.0");
    writeFileSync(fixture.path, changed);
    const second = await runNativeFixture(t, fixture.root);
    assert.strictEqual(second.success, true, second.errors.join("\n"));
    const updated = JSON.parse(readFileSync(fixture.configPath, "utf8"));
    assert.strictEqual(updated.appendix["urllib3@==2.8.0"], undefined);
    assert.strictEqual(updated.appendix["urllib3@>=2.8.0"].ecosystem, "PyPI");
    writeFileSync(fixture.path, changed.replace(/^override-dependencies.*$/m, ""));
    const third = await runNativeFixture(t, fixture.root);
    assert.strictEqual(third.success, true, third.errors.join("\n"));
    const written = JSON.parse(readFileSync(fixture.configPath, "utf8"));
    assert.deepStrictEqual(Object.keys(written.appendix), ["alpha@1.0.1"]);
  });
});

sharedUvLedgerTargets.forEach(([target, compactAppendix]) => {
  test(`uv: root JavaScript preserves nested Python records in ${target} compact=${compactAppendix}`, async (t) => {
    const fixture = createSharedUvLedgerFixture(target, compactAppendix);
    const { python } = fixture;
    const first = await runMixedJsFixture(t, TEST_DIR, { alpha: "1.0.1" });
    assert.strictEqual(first.success, true, first.errors.join("\n"));
    const written = JSON.parse(readFileSync(fixture.configPath, "utf8"));
    assert.deepStrictEqual(written.appendix["urllib3@==2.8.0"], python);
    assert.strictEqual(written.appendix["alpha@1.0.1"].ecosystem, "npm");
    const second = await runMixedJsFixture(t, TEST_DIR, {});
    assert.strictEqual(second.success, true, second.errors.join("\n"));
    const updated = JSON.parse(readFileSync(fixture.configPath, "utf8"));
    assert.deepStrictEqual(updated.appendix, { "urllib3@==2.8.0": python });
    assert.strictEqual(existsSync(join(TEST_DIR, "pyproject.toml")), false);
    assertNativeFilesUnchanged(fixture);
  });
});

test("uv: refresh preserves explicitly kept Python ledger records", async (t) => {
  const fixture = createUvFixture();
  const ledger = { addedDate: "2026-11-15", reason: "Compatibility record", keep: true };
  const entry = { ecosystem: "PyPI", ledger };
  const appendix = { "urllib3@==2.8.0": entry };
  writeFileSync(fixture.configPath, JSON.stringify({ appendix }));
  const manifest = fixture.manifest.replace(/^override-dependencies.*$/m, "");
  writeFileSync(fixture.path, manifest);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  const written = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.deepStrictEqual(written.appendix["urllib3@==2.8.0"], entry);
});

test("uv: an ecosystem key collision fails before changing the ledger", async (t) => {
  const fixture = createUvFixture();
  const entry = { ecosystem: "npm", addedDate: "2026-11-15" };
  const appendix = { "urllib3@==2.8.0": entry };
  const config = JSON.stringify({ appendix });
  writeFileSync(fixture.configPath, config);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, false);
  assert.match(result.errors.join("\n"), /belongs to another ecosystem/);
  assert.strictEqual(readFileSync(fixture.configPath, "utf8"), config);
  assertNativeFilesUnchanged(fixture);
});

test("uv: a collision preserves an untagged npm entry", async (t) => {
  const fixture = createUvFixture();
  const manifest = fixture.manifest.replace("urllib3==2.8.0", "urllib3>=2.8.0");
  const config = '{"appendix":{"urllib3@>=2.8.0":{"addedDate":"2026-11-15"}}}';
  writeFileSync(fixture.path, manifest);
  writeFileSync(fixture.configPath, config);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, false);
  assert.match(result.errors.join("\n"), /ecosystem.*PyPI/);
  assert.match(result.errors.join("\n"), /separate appendixSource/);
  assert.strictEqual(readFileSync(fixture.configPath, "utf8"), config);
});

test("uv: a JavaScript override path cannot replace a Python ledger entry", async (t) => {
  const fixture = createUvFixture();
  const entry = { ecosystem: "PyPI", addedDate: "2026-11-15" };
  const appendix = { "urllib3@==2.8.0": entry };
  const dependents = { nested: "urllib3" };
  const pathEntry = { dependents };
  const pathAppendix = { "urllib3@==2.8.0": pathEntry };
  const overridePaths = { nested: pathAppendix };
  const config = JSON.stringify({ appendix, overridePaths });
  writeFileSync(fixture.configPath, config);
  const result = await runMixedJsFixture(t, fixture.root, { alpha: "1.0.1" });
  assert.strictEqual(result.success, false);
  assert.match(result.errors.join("\n"), /separate appendixSource/);
  assert.strictEqual(readFileSync(fixture.configPath, "utf8"), config);
});

[false, true].forEach((compactAppendix) => {
  test(`uv: refresh removes stale JavaScript overrides with compact=${compactAppendix}`, async (t) => {
    const fixture = createUvFixture();
    writeFileSync(fixture.configPath, JSON.stringify({ compactAppendix }));
    const python = await runNativeFixture(t, fixture.root);
    assert.strictEqual(python.success, true, python.errors.join("\n"));
    const first = await runMixedJsFixture(t, fixture.root, { alpha: "1.0.1" });
    assert.strictEqual(first.success, true, first.errors.join("\n"));
    const second = await runMixedJsFixture(t, fixture.root, { alpha: "1.0.2" });
    assert.strictEqual(second.success, true, second.errors.join("\n"));
    const updated = JSON.parse(readFileSync(fixture.configPath, "utf8"));
    assert.strictEqual(updated.appendix["alpha@1.0.1"], undefined);
    assert.strictEqual(updated.appendix["alpha@1.0.2"].ecosystem, "npm");
    const third = await runMixedJsFixture(t, fixture.root, {});
    assert.strictEqual(third.success, true, third.errors.join("\n"));
    const written = JSON.parse(readFileSync(fixture.configPath, "utf8"));
    assert.deepStrictEqual(Object.keys(written.appendix), ["urllib3@==2.8.0"]);
    assert.strictEqual(written.appendix["urllib3@==2.8.0"].ecosystem, "PyPI");
  });
});

test("uv: optional dependencies follow only the consumers requesting extras", async (t) => {
  const fixture = createUvFixture();
  const manifest = fixture.manifest
    .replace('"requests==2.34.2"', '"requests==2.34.2", "plain==1", "socks==1"')
    .replace("urllib3==2.8.0", "pysocks==1.7.1");
  writeFileSync(fixture.path, manifest);
  writeFileSync(fixture.lockPath, UV_EXTRAS_LOCK);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  const written = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.strictEqual(
    written.appendix["pysocks@==1.7.1"].dependents["uv-fixture"],
    "pysocks (required by socks)",
  );
});

test("uv: executable config tracks through an explicit JSON appendix target", async (t) => {
  const fixture = createUvFixture();
  const sourcePath = join(fixture.root, "pastoralist.config.cjs");
  const source = 'module.exports = { appendixSource: "ledger.json", compactAppendix: true };\n';
  writeFileSync(sourcePath, source);
  const first = await runNativeFixture(t, fixture.root);
  assert.strictEqual(first.success, true, first.errors.join("\n"));
  const ledgerPath = join(fixture.root, "ledger.json");
  const written = readFileSync(ledgerPath, "utf8");
  assertCompactUvAppendix(written);
  const second = await runNativeFixture(t, fixture.root);
  assert.strictEqual(second.success, true, second.errors.join("\n"));
  assert.strictEqual(second.updated, false);
  assert.strictEqual(readFileSync(ledgerPath, "utf8"), written);
  assert.strictEqual(existsSync(fixture.configPath), false);
  assert.strictEqual(readFileSync(sourcePath, "utf8"), source);
  assertNativeFilesUnchanged(fixture);
});

invalidUvLocks.forEach((lock) => {
  test(`uv: incomplete lock evidence never proves an override unused ${lock}`, async (t) => {
    const fixture = createUvFixture();
    writeFileSync(fixture.lockPath, lock);
    const result = await runNativeFixture(t, fixture.root);
    assert.strictEqual(result.success, true, result.errors.join("\n"));
    assert.strictEqual(result.unusedOverrideCount, 0);
    const reason = lock.includes("package = []")
      ? "unverified-lockfile"
      : "invalid-or-unsupported-lockfile";
    const { lockPath: lockfile } = fixture;
    assert.deepEqual(result.dependencyDiagnostics, [{ lockfile, reason }]);
    const config = JSON.parse(readFileSync(fixture.configPath, "utf8"));
    assert.match(config.appendix["urllib3@==2.8.0"].dependents["uv-fixture"], /usage unknown/);
    assert.strictEqual(readFileSync(fixture.lockPath, "utf8"), lock);
  });
});

const createVerifiedIncompleteFixture = () => {
  const pkgPath = createRemovalFixture("verified-incomplete-lock", {
    name: "test-verified-incomplete-lock",
    version: "1.0.0",
    dependencies: incompleteRemovalDependencies,
    overrides: incompleteRemovalOverrides,
  });
  const lockPath = join(dirname(pkgPath), "package-lock.json");
  const lockfile = JSON.parse(readFileSync(lockPath, "utf-8"));
  delete lockfile.packages["node_modules/lodash"];
  writeFileSync(lockPath, JSON.stringify(lockfile, null, 2));
  return pkgPath;
};

const createWorkspaceProofFixture = (usage: string) => {
  const pkgPath = createRemovalFixture(`workspace-proof-${usage}`, proofConfig);
  const root = dirname(pkgPath);
  writeProofWorkspace(root, usage);
  writeProofLockfile(root, usage);
  return pkgPath;
};

const createRemovalFixture = (fixtureName: string, content: object): string => {
  const packagePath = createFixture(fixtureName, content);
  const config = JSON.parse(readFileSync(packagePath, "utf-8"));
  const { name, version, dependencies, devDependencies, peerDependencies } = config;
  const rootPackage = { name, version, dependencies, devDependencies, peerDependencies };
  const packages = createRemovalPackages(rootPackage);
  const lockfile = {
    name,
    version,
    lockfileVersion: 3,
    requires: true,
    packages,
  };
  writeFileSync(join(dirname(packagePath), "package-lock.json"), JSON.stringify(lockfile, null, 2));
  return packagePath;
};

const createScanPipelineFixture = () => {
  const pkgPath = createFixture("scan-pipeline-seam", scanPipelineSeamManifest);
  const root = dirname(pkgPath);
  mkdirSync(join(root, "node_modules/parent"), { recursive: true });
  writeFileSync(
    join(root, "node_modules/parent/package.json"),
    JSON.stringify(scanPipelineSeamParent),
  );
  writeFileSync(join(root, "package-lock.json"), JSON.stringify(scanLockfile));
  return pkgPath;
};

const createModernPnpmFixture = (version: string) => {
  const packageManager = `pnpm@${version}`;
  const dependencies = { parent: "1.0.0" };
  const manifest = { name: "modern-pnpm", version: "1.0.0", packageManager, dependencies };
  const pkgPath = createFixture(`modern-pnpm-${version}`, manifest);
  const root = dirname(pkgPath);
  writeFileSync(join(root, "pnpm-workspace.yaml"), modernPnpmWorkspace);
  writeFileSync(join(root, "pnpm-lock.yaml"), modernPnpmLock);
  return pkgPath;
};

const createScopedPnpmFixture = () => {
  const dependencies = { "@scope/parent": "1.0.0" };
  const manifest = {
    name: "scoped-pnpm",
    version: "1.0.0",
    packageManager: "pnpm@12.5.1",
    dependencies,
  };
  const pkgPath = createFixture("scoped-pnpm", manifest);
  const root = dirname(pkgPath);
  writeFileSync(join(root, "pnpm-workspace.yaml"), scopedPnpmWorkspace);
  writeFileSync(join(root, "pnpm-lock.yaml"), scopedPnpmLock);
  return pkgPath;
};

const createRemovalPackages = (rootPackage: NpmPackageEntry): Record<string, NpmPackageEntry> => {
  const dependencies = Object.assign(
    {},
    rootPackage.dependencies,
    rootPackage.devDependencies,
    rootPackage.peerDependencies,
  );
  const entries = Object.keys(dependencies).map((name) => {
    const version = REMOVAL_FIXTURE_VERSIONS[name];
    assert.ok(version, `Missing locked version for removal fixture dependency: ${name}`);
    const entry: [string, NpmPackageEntry] = [`node_modules/${name}`, { version }];
    return entry;
  });
  const packages = Object.assign({ "": rootPackage }, Object.fromEntries(entries));
  return packages;
};

const createFixture = (name: string, content: object) => {
  const dir = join(TEST_DIR, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify(content, null, 2));
  const packagePath = join(dir, "package.json");
  return packagePath;
};

const preparePdmSnapshotFixture = () => {
  const fixture = createPdmFixture();
  const settings = '\n[tool.pdm.lock]\nformat = "pylock"\n';
  writeFileSync(fixture.path, fixture.manifest + settings);
  const snapshot =
    'lock-version="1.0"\n[[packages]]\nname="requests"\nversion="2.34.2"\n[[packages]]\nname="urllib3"\nversion="2.8.0"\n';
  const path = join(fixture.root, "pylock.toml");
  writeFileSync(path, snapshot);
  const input = { fixture, path, snapshot };
  return input;
};

const createPdmWorkspaceFixture = () => {
  const fixture = createPdmFixture();
  writeFileSync(
    fixture.path,
    fixture.manifest + '\n[tool.pdm.workspace]\nmembers = ["packages/*"]\n',
  );
  const member = join(fixture.root, "packages/member");
  mkdirSync(member, { recursive: true });
  writeFileSync(
    join(member, "pyproject.toml"),
    '[project]\nname="member"\nversion="1.0"\ndependencies=["requests==2.34.2"]\n',
  );
  const workspace = Object.assign({}, fixture, { member });
  return workspace;
};

const createPdmFixture = () => {
  const root = join(TEST_DIR, "pdm");
  mkdirSync(root, { recursive: true });
  const path = join(root, "pyproject.toml");
  const lockPath = join(root, "pdm.lock");
  const configPath = join(root, ".pastoralistrc");
  const source = resolve(import.meta.dirname, "../e2e/fixtures/pdm");
  const manifest = readFileSync(join(source, "pyproject.toml"), "utf8");
  const lock = readFileSync(join(source, "pdm.lock"), "utf8");
  writeFileSync(path, manifest);
  writeFileSync(lockPath, lock);
  const fixture = { root, path, lockPath, configPath, manifest, lock };
  return fixture;
};

const readPdmEntry = (fixture: ReturnType<typeof createPdmFixture>) => {
  const config = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  const entry = config.appendix["urllib3@2.8.0"];
  return entry;
};

const pdmSelection = (fixture: ReturnType<typeof createPdmFixture>, selection: string) => {
  const { path } = fixture;
  const selected = { path };
  const automatic = {};
  if (selection === "explicit") return selected;
  return automatic;
};

["automatic", "explicit"].forEach((selection) => {
  test(`pdm: ${selection} selection tracks transitive overrides without package.json`, async (t) => {
    const fixture = createPdmFixture();
    const options = pdmSelection(fixture, selection);
    const result = await runNativeFixture(t, fixture.root, options);
    assert.strictEqual(result.success, true, result.errors.join("\n"));
    assert.deepStrictEqual(result.appliedOverrides, { urllib3: "2.8.0" });
    assert.strictEqual(result.overrideCount, 1);
    assert.strictEqual(result.unusedOverrideCount, 0);
    const entry = readPdmEntry(fixture);
    assert.strictEqual(entry.dependents["pdm-fixture"], "urllib3 (required by requests)");
    assert.strictEqual(entry.ecosystem, "PyPI");
    assertNativeFilesUnchanged(fixture);
  });
});

["automatic", "explicit"].forEach((selection) => {
  test(`pdm: ${selection} selection rejects competing uv evidence before writes`, async (t) => {
    const fixture = createPdmFixture();
    writeFileSync(join(fixture.root, "uv.lock"), "version = 1");
    const options = pdmSelection(fixture, selection);
    const result = await runNativeFixture(t, fixture.root, options);
    assert.strictEqual(result.success, false);
    assert.match(result.errors.join("\n"), /ambiguous|multiple.*managers/i);
    assert.strictEqual(existsSync(fixture.configPath), false);
    assertNativeFilesUnchanged(fixture);
  });
});

test("pdm: dry runs report unverified lock evidence without writing", async (t) => {
  const fixture = createPdmFixture();
  const result = await runNativeFixture(t, fixture.root, { dryRun: true });
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  const { lockPath: lockfile } = fixture;
  const expected = [{ lockfile, reason: "unverified-lockfile" }];
  assert.deepStrictEqual(result.dependencyDiagnostics, expected);
  assert.strictEqual(existsSync(fixture.configPath), false);
  assertNativeFilesUnchanged(fixture);
});

test("pdm: mixed JavaScript input requires explicit selection and retains npm entries", async (t) => {
  const fixture = createPdmFixture();
  const packagePath = join(fixture.root, "package.json");
  writeFileSync(packagePath, '{"name":"mixed","overrides":{"lodash":"4.17.21"}}');
  const detected = await runNativeFixture(t, fixture.root);
  assert.strictEqual(detected.success, false);
  assert.match(detected.errors.join("\n"), /--path/);
  assert.strictEqual(existsSync(fixture.configPath), false);
  const ledger = { reason: "Keep JS", addedDate: "2026-11-16" };
  const npm = { ecosystem: "npm", ledger };
  const appendix = { "lodash@4.17.21": npm };
  const settings = JSON.stringify({ appendix });
  writeFileSync(fixture.configPath, settings);
  const { path } = fixture;
  const selected = await runNativeFixture(t, fixture.root, { path });
  assert.strictEqual(selected.success, true, selected.errors.join("\n"));
  const saved = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.deepStrictEqual(saved.appendix["lodash@4.17.21"], npm);
  assert.strictEqual(readFileSync(packagePath, "utf8").includes("pastoralist"), false);
});

test("pdm: repeated writes preserve manual reasons and keep constraints", async (t) => {
  const fixture = createPdmFixture();
  const ledger = { reason: "Pinned for compatibility", keep: true, addedDate: "2026-11-16" };
  const entry = { ecosystem: "PyPI", ledger };
  const appendix = { "urllib3@2.8.0": entry };
  writeFileSync(fixture.configPath, JSON.stringify({ appendix }));
  const first = await runNativeFixture(t, fixture.root);
  assert.strictEqual(first.success, true, first.errors.join("\n"));
  assert.deepStrictEqual(readPdmEntry(fixture).ledger, ledger);
  const saved = readFileSync(fixture.configPath, "utf8");
  const second = await runNativeFixture(t, fixture.root);
  assert.strictEqual(second.success, true, second.errors.join("\n"));
  assert.strictEqual(second.updated, false);
  assert.strictEqual(readFileSync(fixture.configPath, "utf8"), saved);
  assertNativeFilesUnchanged(fixture);
});

pdmLockFailures.forEach(({ name, content, reason }) => {
  test(`pdm: ${name} locks retain overrides and existing records`, async (t) => {
    const fixture = createPdmFixture();
    if (content === undefined) rmSync(fixture.lockPath);
    else writeFileSync(fixture.lockPath, content);
    const ledger = { reason: "Retain without proof", keep: true, addedDate: "2026-11-16" };
    const entry = { ecosystem: "PyPI", ledger };
    const appendix = { "urllib3@2.8.0": entry };
    writeFileSync(fixture.configPath, JSON.stringify({ appendix }));
    const result = await runNativeFixture(t, fixture.root);
    assert.strictEqual(result.success, true, result.errors.join("\n"));
    assert.strictEqual(result.overrideCount, 1);
    assert.strictEqual(result.unusedOverrideCount, 0);
    assert.strictEqual(result.dependencyDiagnostics?.[0].reason, reason);
    assert.deepStrictEqual(readPdmEntry(fixture).ledger, ledger);
    assert.strictEqual(readFileSync(fixture.path, "utf8"), fixture.manifest);
  });
});

unsupportedTrackingOperations.forEach((options) => {
  test(`pdm: rejects unsupported operation ${JSON.stringify(options)} before writes`, async (t) => {
    const fixture = createPdmFixture();
    const result = await runNativeFixture(t, fixture.root, options);
    assert.strictEqual(result.success, false);
    assert.match(result.errors.join("\n"), /pdm.*tracking only/i);
    assert.strictEqual(existsSync(fixture.configPath), false);
    assertNativeFilesUnchanged(fixture);
  });
});
pdmOverrideValues.forEach((value) => {
  test(`pdm: preserves native override value ${value}`, async (t) => {
    const fixture = createPdmFixture();
    const manifest = fixture.manifest.replace(
      'urllib3 = "2.8.0"',
      `Urllib3 = ${JSON.stringify(value)}`,
    );
    writeFileSync(fixture.path, manifest);
    const result = await runNativeFixture(t, fixture.root, { dryRun: true });
    assert.strictEqual(result.success, true, result.errors.join("\n"));
    assert.deepStrictEqual(result.appliedOverrides, { urllib3: value });
    assert.strictEqual(existsSync(fixture.configPath), false);
    assert.strictEqual(readFileSync(fixture.path, "utf8"), manifest);
  });
});

test("pdm: normalized override collisions fail before appendix writes", async (t) => {
  const fixture = createPdmFixture();
  const manifest = fixture.manifest.concat('\nFriendly_Bard = "1"\n"friendly.bard" = "2"\n');
  writeFileSync(fixture.path, manifest);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, false);
  assert.match(result.errors.join("\n"), /multiple|duplicate|collision/i);
  assert.strictEqual(existsSync(fixture.configPath), false);
  assert.strictEqual(readFileSync(fixture.path, "utf8"), manifest);
});

test("pdm: override settings identify a project without a lock", async (t) => {
  const fixture = createPdmFixture();
  rmSync(fixture.lockPath);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(result.overrideCount, 1);
  assert.strictEqual(result.dependencyDiagnostics?.[0].reason, "missing-lockfile");
});

test("pdm: lock evidence identifies projects without overrides", async (t) => {
  const fixture = createPdmFixture();
  const [manifest] = fixture.manifest.split("[tool.pdm.resolution.overrides]");
  writeFileSync(fixture.path, manifest);
  const result = await runNativeFixture(t, fixture.root, { dryRun: true });
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(result.overrideCount, 0);
  assert.strictEqual(existsSync(fixture.configPath), false);
});

test("pdm: explicit nested paths detect the manager beside the selected manifest", async (t) => {
  const fixture = createPdmFixture();
  writeFileSync(join(TEST_DIR, "package.json"), '{"name":"parent"}');
  const result = await runNativeFixture(t, TEST_DIR, { path: "pdm/pyproject.toml" });
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(result.overrideCount, 1);
  assert.strictEqual(existsSync(join(TEST_DIR, ".pastoralistrc")), false);
  assertNativeFilesUnchanged(fixture);
});

const writePdmPackages = (fixture: ReturnType<typeof createPdmFixture>, packages: string) => {
  const [metadata] = fixture.lock.split("[[package]]");
  const lock = metadata.concat(packages);
  writeFileSync(fixture.lockPath, lock);
};

test("pdm: versioned graph identities do not attribute another version's dependencies", async (t) => {
  const fixture = createPdmFixture();
  const manifest = fixture.manifest.replace('"requests==2.34.2"', '"legacy==1", "modern==1"');
  writeFileSync(fixture.path, manifest);
  writePdmPackages(fixture, pdmVersionedPackages);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(
    readPdmEntry(fixture).dependents["pdm-fixture"],
    "urllib3 (required by modern)",
  );
});

test("pdm: unresolved references remain incomplete without inventing dependents", async (t) => {
  const fixture = createPdmFixture();
  writePdmPackages(
    fixture,
    '[[package]]\nname = "requests"\nversion = "2.34.2"\ndependencies = ["missing"]\n',
  );
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(result.overrideCount, 1);
  assert.strictEqual(result.unusedOverrideCount, 0);
  assert.ok(result.dependencyDiagnostics?.length);
  const entry = readPdmEntry(fixture);
  assert.strictEqual(entry.dependents?.["pdm-fixture"]?.includes("required by"), false);
});

test("pdm: optional and development requirements retain transitive paths", async (t) => {
  const fixture = createPdmFixture();
  const manifest = fixture.manifest.replace(
    'dependencies = ["requests==2.34.2"]',
    "dependencies = []",
  );
  const groups =
    '\n[project.optional-dependencies]\nhttp = ["requests==2.34.2"]\n[dependency-groups]\ntest = ["requests==2.34.2"]\n';
  writeFileSync(fixture.path, manifest.concat(groups));
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(
    readPdmEntry(fixture).dependents["pdm-fixture"],
    "urllib3 (required by requests)",
  );
});

test("pdm: a TOML date cannot erase existing override reasons", async (t) => {
  const fixture = createPdmFixture();
  const ledger = { reason: "Keep manually", addedDate: "2026-11-16" };
  const entry = { ecosystem: "PyPI", ledger };
  const appendix = { "urllib3@2.8.0": entry };
  const saved = JSON.stringify({ appendix });
  writeFileSync(fixture.configPath, saved);
  const manifest = fixture.manifest.replace(
    '[tool.pdm.resolution.overrides]\nurllib3 = "2.8.0"',
    "[tool.pdm.resolution]\noverrides = 2026-12-07",
  );
  writeFileSync(fixture.path, manifest);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, false);
  assert.strictEqual(readFileSync(fixture.configPath, "utf8"), saved);
});

test("pdm: incompatible conditional edges cannot invent a parent", async (t) => {
  const fixture = createPdmFixture();
  const manifest = fixture.manifest.replace(
    '"requests==2.34.2"',
    "\"requests; sys_platform == 'linux'\"",
  );
  writeFileSync(fixture.path, manifest);
  writePdmPackages(fixture, pdmConditionalPackages);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(
    readPdmEntry(fixture).dependents["pdm-fixture"],
    "urllib3 (dependency usage unknown)",
  );
});
pdmRootRanges.forEach(({ range, parent }) => {
  test(`pdm: root constraint ${range} must match the locked version`, async (t) => {
    const fixture = createPdmFixture();
    const requirement = `requests${range}`;
    const manifest = fixture.manifest.replace("requests==2.34.2", requirement);
    writeFileSync(fixture.path, manifest);
    const result = await runNativeFixture(t, fixture.root);
    assert.strictEqual(result.success, true, result.errors.join("\n"));
    assert.strictEqual(readPdmEntry(fixture).dependents["pdm-fixture"], parent);
  });
});

test("pdm: an override supersedes a parent's original exact pin", async (t) => {
  const fixture = createPdmFixture();
  const lock = fixture.lock.replace("urllib3<3,>=1.26", "urllib3==1.26.18");
  writeFileSync(fixture.lockPath, lock);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(
    readPdmEntry(fixture).dependents["pdm-fixture"],
    "urllib3 (required by requests)",
  );
});

test("pdm: a selected pylock does not read an inactive pdm graph", async (t) => {
  const fixture = createPdmFixture();
  const manifest = fixture.manifest.concat('\n[tool.pdm.lock]\nformat = "pylock"\n');
  writeFileSync(fixture.path, manifest);
  const lockfile = join(fixture.root, "pylock.toml");
  writeFileSync(lockfile, 'lock-version = "1.0"\n');
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(result.dependencyDiagnostics?.[0].lockfile, lockfile);
  assert.strictEqual(result.dependencyDiagnostics?.[0].reason, "invalid-or-unsupported-lockfile");
  assert.strictEqual(
    readPdmEntry(fixture).dependents["pdm-fixture"],
    "urllib3 (dependency usage unknown)",
  );
  assert.strictEqual(readFileSync(fixture.lockPath, "utf8"), fixture.lock);
});

test("pdm: a missing selected pylock falls back to pdm.lock", async (t) => {
  const fixture = createPdmFixture();
  const manifest = fixture.manifest.concat('\n[tool.pdm.lock]\nformat = "pylock"\n');
  writeFileSync(fixture.path, manifest);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(
    readPdmEntry(fixture).dependents["pdm-fixture"],
    "urllib3 (required by requests)",
  );
});

test("pdm: a matching wheel source retains its dependency path", async (t) => {
  const fixture = createPdmFixture();
  const manifest = fixture.manifest.replace(
    "requests==2.34.2",
    "requests @ https://example.com/requests.whl",
  );
  const lock = fixture.lock.replace(
    'name = "requests"',
    'name = "requests"\nurl = "https://example.com/requests.whl"',
  );
  writeFileSync(fixture.path, manifest);
  writeFileSync(fixture.lockPath, lock);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(
    readPdmEntry(fixture).dependents["pdm-fixture"],
    "urllib3 (required by requests)",
  );
});

test("pdm: an unsupported editable dev requirement preserves other evidence", async (t) => {
  const fixture = createPdmFixture();
  const group =
    '\n[tool.pdm.dev-dependencies]\nlocal = ["-e git+https://example.org/tool.git#egg=tool"]\n';
  writeFileSync(fixture.path, fixture.manifest.concat(group));
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, true, result.errors.join("\n"));
  assert.strictEqual(
    readPdmEntry(fixture).dependents["pdm-fixture"],
    "urllib3 (required by requests)",
  );
  assert.strictEqual(result.dependencyDiagnostics?.[0].reason, "unverified-lockfile");
});

test("pdm: an invalid native version value fails before writes", async (t) => {
  const fixture = createPdmFixture();
  const manifest = fixture.manifest.replace('urllib3 = "2.8.0"', 'urllib3 = "typo"');
  writeFileSync(fixture.path, manifest);
  const result = await runNativeFixture(t, fixture.root);
  assert.strictEqual(result.success, false);
  assert.strictEqual(existsSync(fixture.configPath), false);
  assert.strictEqual(readFileSync(fixture.path, "utf8"), manifest);
});

beforeEach(() => {
  if (existsSync(TEST_DIR)) {
    rmSync(TEST_DIR, { recursive: true, force: true });
  }
  mkdirSync(TEST_DIR, { recursive: true });
  packageJSON.forceClearCache();
  packageJSON.clearDependencyTreeCache();
  packageJSON.clearDependencyGraphCache();
  clearConfigCache();
  clearOSVCache();
  clearRegistryCache();
});

afterEach(() => {
  if (existsSync(TEST_DIR)) {
    rmSync(TEST_DIR, { recursive: true, force: true });
  }
  mock.restore();
});

test("uv: warns once about an unsupported TypeScript config", async (t) => {
  const { root } = createUvFixture();
  writeFileSync(join(root, "pastoralist.config.ts"), "export default {};");
  const warn = t.mock.method(console, "warn", () => {});
  await loadCliConfig({ root }, {}, CONFIG_PRECEDENCE_DEPS);
  const messages = warn.mock.calls.map((call) => String(call.arguments[0]));
  const warnings = messages.filter((message) =>
    message.includes("pastoralist.config.ts is not supported"),
  );
  assert.strictEqual(warnings.length, 1);
});

CONFIG_PRECEDENCE_CASES.forEach(({ name, options: cliOptions, enabled, provider }) => {
  test(`configuration precedence: ${name}`, async () => {
    const path = createFixture("config-precedence", PACKAGE_PRECEDENCE_MANIFEST);
    const configPath = join(dirname(path), ".pastoralistrc.json");
    writeFileSync(configPath, JSON.stringify(FILE_PRECEDENCE_SETTINGS));
    const options = Object.assign({ path }, cliOptions);
    const { mergedOptions } = await loadCliConfig(options, options, CONFIG_PRECEDENCE_DEPS);
    assert.strictEqual(mergedOptions.checkSecurity, enabled);
    assert.strictEqual(mergedOptions.securityProvider, provider);
    assert.strictEqual(mergedOptions.strict, enabled);
  });
});

SECURITY_ALIAS_CASES.forEach(([name, packageSettings, fileSettings, enabled]) => {
  test(`configuration precedence: security aliases honor external ${name}`, async () => {
    const manifest = { name: "security-alias", version: "1.0.0", pastoralist: packageSettings };
    const path = createFixture("security-alias", manifest);
    const configPath = join(dirname(path), ".pastoralistrc.json");
    writeFileSync(configPath, JSON.stringify(fileSettings));
    const options = { path };
    const loaded = await loadCliConfig(options, options, CONFIG_PRECEDENCE_DEPS);
    assert.strictEqual(loaded.mergedOptions.checkSecurity, enabled);
    const cliEnabled = !enabled;
    const cliOptions = { path, checkSecurity: cliEnabled };
    const overridden = await loadCliConfig(cliOptions, cliOptions, CONFIG_PRECEDENCE_DEPS);
    assert.strictEqual(overridden.mergedOptions.checkSecurity, cliEnabled);
  });
});

test("e2e: processes package with single override", async () => {
  const pkgPath = createFixture("single-override", singleOverrideManifest);

  const before = new Date().toISOString();
  await action({ path: pkgPath, checkSecurity: false });
  const after = new Date().toISOString();

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  const addedDate = result.pastoralist.appendix["lodash@4.17.21"].ledger.addedDate;
  assert.notStrictEqual(result.pastoralist, undefined);
  assert.notStrictEqual(result.pastoralist.appendix, undefined);
  assert.notStrictEqual(result.pastoralist.appendix["lodash@4.17.21"], undefined);
  assert.notStrictEqual(result.pastoralist.appendix["lodash@4.17.21"].dependents, undefined);
  assert.strictEqual(addedDate >= before && addedDate <= after, true);
});

test("e2e: workspace-only overrides save manual reasons in the root ledger", async (t) => {
  const workspaces = ["packages/*"];
  const path = createFixture("workspace-reason", { name: "root", version: "1.0.0", workspaces });
  const root = dirname(path);
  const member = join(root, "packages/member");
  mkdirSync(member, { recursive: true });
  const dependencies = { lodash: "^4.17.0" };
  const overrides = { lodash: "4.17.21" };
  const manifest = { name: "member", version: "1.0.0", dependencies, overrides };
  writeFileSync(join(member, "package.json"), JSON.stringify(manifest));
  const reason = "Keep the workspace member compatible";
  const manualOverrideReasons = { lodash: reason };
  const result = await runNativeFixture(t, root, { path, manualOverrideReasons });
  assert.equal(result.success, true, result.errors.join("\n"));
  const { pastoralist } = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(pastoralist.appendix["lodash@4.17.21"].ledger?.reason, reason);
});

test("e2e: processes package with nested override", async () => {
  const pkgPath = createFixture("nested-override", nestedOverrideManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.pastoralist, undefined);
  assert.notStrictEqual(result.pastoralist.appendix, undefined);
});

test("e2e: processes package with multiple overrides", async () => {
  const pkgPath = createFixture("multiple-overrides", multipleOverridesManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.pastoralist, undefined);
  assert.notStrictEqual(result.pastoralist.appendix, undefined);
  assert.ok(Object.keys(result.pastoralist.appendix).length > 0);
});

test("e2e: handles package with no overrides", async () => {
  const pkgPath = createFixture("no-overrides", noOverridesManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.strictEqual(result.name, "test-no-overrides");
});

test("e2e: handles yarn resolutions", async () => {
  const pkgPath = createFixture("yarn-resolutions", yarnResolutionsManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.pastoralist, undefined);
  assert.notStrictEqual(result.pastoralist.appendix, undefined);
});

test("e2e: handles pnpm overrides", async () => {
  const pkgPath = createFixture("pnpm-overrides", pnpmOverridesManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.pastoralist, undefined);
  assert.notStrictEqual(result.pastoralist.appendix, undefined);
});

test("e2e: reports pnpm workspace YAML overrides in dry-run JSON output", async () => {
  const pkgPath = createFixture(
    "pnpm-workspace-yaml-overrides",
    pnpmWorkspaceYamlOverridesManifest,
  );
  const root = resolve(pkgPath, "..");
  const workspacePath = join(root, "pnpm-workspace.yaml");

  writeFileSync(workspacePath, pnpmWorkspaceYamlOverridesWorkspace);

  const result = await action({
    path: pkgPath,
    root,
    checkSecurity: false,
    dryRun: true,
    outputFormat: "json",
    isTesting: true,
  });

  assert.strictEqual(result.overrideCount, 1);
  assert.deepStrictEqual(result.appliedOverrides, { lodash: "4.17.21" });
  assert.strictEqual(readFileSync(workspacePath, "utf8"), pnpmWorkspaceYamlOverridesWorkspace);
});

test("e2e: preserves existing pastoralist config", async () => {
  const pkgPath = createFixture("existing-config", existingConfigManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.pastoralist.security, undefined);
  assert.strictEqual(result.pastoralist.security.enabled, false);
  assert.strictEqual(result.pastoralist.security.provider, "osv");
});

test("e2e: writes the appendix back to an external JSON config", async () => {
  const pkgPath = createFixture("external-json-ledger", externalJsonLedgerManifest);
  const root = resolve(pkgPath, "..");
  const configPath = join(root, ".pastoralistrc");

  const externalConfig = { security: externalJsonLedgerSecurity };
  writeFileSync(configPath, JSON.stringify(externalConfig, null, 2));

  await action({ path: pkgPath, root, checkSecurity: false });

  const packageJson = JSON.parse(readFileSync(pkgPath, "utf8"));
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const temporaryFiles = readdirSync(root).filter((filename) => filename.endsWith(".tmp"));
  assert.strictEqual(packageJson.pastoralist, undefined);
  assert.deepStrictEqual(packageJson.overrides, { lodash: "4.17.21" });
  assert.deepStrictEqual(config.security, externalConfig.security);
  assert.notStrictEqual(config.appendix["lodash@4.17.21"], undefined);
  assert.deepStrictEqual(temporaryFiles, []);

  const firstWrite = readFileSync(configPath, "utf8");
  await action({ path: pkgPath, root, checkSecurity: false });
  assert.strictEqual(readFileSync(configPath, "utf8"), firstWrite);
});

test("e2e: keeps JavaScript config read-only and writes the appendix to package.json", async () => {
  const pkgPath = createFixture("javascript-config-ledger", javascriptConfigLedgerManifest);
  const root = resolve(pkgPath, "..");
  const configPath = join(root, "pastoralist.config.cjs");

  writeFileSync(configPath, javascriptConfigLedgerSource);

  await action({ path: pkgPath, root, checkSecurity: false });

  const packageJson = JSON.parse(readFileSync(pkgPath, "utf8"));
  assert.strictEqual(readFileSync(configPath, "utf8"), javascriptConfigLedgerSource);
  assert.notStrictEqual(packageJson.pastoralist.appendix["lodash@4.17.21"], undefined);
});

test("e2e: honors an explicit appendix source for JavaScript config", async () => {
  const pkgPath = createFixture(
    "javascript-config-external-ledger",
    javascriptConfigExternalLedgerManifest,
  );
  const root = resolve(pkgPath, "..");
  const configPath = join(root, "pastoralist.config.cjs");
  const appendixPath = join(root, "ledger.json");

  writeFileSync(configPath, javascriptConfigExternalLedgerSource);
  writeFileSync(appendixPath, JSON.stringify({ checkSecurity: false }, null, 2));

  await action({ path: pkgPath, root, checkSecurity: false });

  const packageJson = JSON.parse(readFileSync(pkgPath, "utf8"));
  const appendixConfig = JSON.parse(readFileSync(appendixPath, "utf8"));
  assert.strictEqual(readFileSync(configPath, "utf8"), javascriptConfigExternalLedgerSource);
  assert.strictEqual(packageJson.pastoralist, undefined);
  assert.strictEqual(appendixConfig.checkSecurity, false);
  assert.notStrictEqual(appendixConfig.appendix["lodash@4.17.21"], undefined);
});

test("e2e: dry-run does not modify package.json", async () => {
  const originalContent = {
    name: "test-dry-run",
    version: "1.0.0",
    dependencies: dryRunDependencies,
    overrides: dryRunOverrides,
  };

  const pkgPath = createFixture("dry-run", originalContent);
  const originalText = readFileSync(pkgPath, "utf-8");

  await action({ path: pkgPath, checkSecurity: false, dryRun: true });

  const afterText = readFileSync(pkgPath, "utf-8");
  assert.strictEqual(afterText, originalText);
});

test("e2e: handles devDependencies overrides", async () => {
  const pkgPath = createFixture("dev-deps", devDepsManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.pastoralist, undefined);
});

test("e2e: handles empty dependencies", async () => {
  const pkgPath = createFixture("empty-deps", emptyDepsManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.pastoralist, undefined);
});

test("e2e: processes package with existing appendix", async () => {
  const pkgPath = createFixture("existing-appendix", existingAppendixManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.pastoralist.appendix["lodash@4.17.21"], undefined);
  assert.notStrictEqual(result.pastoralist.appendix["minimist@1.2.8"], undefined);
  assert.strictEqual(
    result.pastoralist.appendix["lodash@4.17.21"].ledger.addedDate,
    "2024-01-01T00:00:00.000Z",
  );
});

const createLegacySelfOverrideManifest = () => {
  const dependencies = { express: "4.21.2" };
  const dependents = { app: "express@4.21.2 (nested override)" };
  const legacy = { dependents, ledger: legacySelfOverrideLedger };
  const appendix = { ".@4.21.2": legacy };
  const pastoralist = { appendix, compactAppendix: false };
  const manifest = {
    name: "app",
    version: "1.0.0",
    dependencies,
    overrides: legacySelfOverrides,
    pastoralist,
  };
  return manifest;
};

test("e2e: upgrades legacy npm self-override notes and remains stable", async () => {
  const manifest = createLegacySelfOverrideManifest();
  const pkgPath = createFixture("legacy-self-override", manifest);
  await action({ path: pkgPath, checkSecurity: false, quiet: true });
  const written = readFileSync(pkgPath, "utf8");
  const result = JSON.parse(written);
  assert.deepStrictEqual(
    result.pastoralist.appendix["express@4.21.2"].ledger,
    legacySelfOverrideLedger,
  );
  assert.strictEqual(result.pastoralist.appendix[".@4.21.2"], undefined);
  assert.deepStrictEqual(result.overrides, legacySelfOverrides);
  await action({ path: pkgPath, checkSecurity: false, quiet: true });
  assert.strictEqual(readFileSync(pkgPath, "utf8"), written);
});

const createExternalSelfOverrideFixture = () => {
  const { pastoralist, ...manifest } = createLegacySelfOverrideManifest();
  const pkgPath = createFixture("external-legacy-self-override", manifest);
  const legacy = Object.assign({}, pastoralist.appendix[".@4.21.2"], { ecosystem: "npm" });
  const foreign = { addedDate: "2024-02-01", ecosystem: "PyPI" };
  const appendix = { ".@4.21.2": legacy, "python-only@1.0": foreign };
  const config = Object.assign({}, pastoralist, { appendix });
  const configPath = join(dirname(pkgPath), ".pastoralistrc");
  writeFileSync(configPath, JSON.stringify(config));
  const fixture = { pkgPath, configPath, foreign };
  return fixture;
};

test("e2e: upgrades legacy npm self-override notes in a shared external appendix", async () => {
  const { pkgPath, configPath, foreign } = createExternalSelfOverrideFixture();
  const root = dirname(pkgPath);
  await action({ path: pkgPath, root, checkSecurity: false, quiet: true });
  const written = readFileSync(configPath, "utf8");
  const result = JSON.parse(written);
  assert.deepStrictEqual(result.appendix["express@4.21.2"].ledger, legacySelfOverrideLedger);
  assert.strictEqual(result.appendix[".@4.21.2"], undefined);
  assert.deepStrictEqual(result.appendix["python-only@1.0"], foreign);
  await action({ path: pkgPath, root, checkSecurity: false, quiet: true });
  assert.strictEqual(readFileSync(configPath, "utf8"), written);
});

test("e2e: preserves keep: true through write round-trip", async () => {
  const pkgPath = createFixture("keep-true-roundtrip", keepTrueRoundtripManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  const entry = result.pastoralist.appendix["lodash@4.17.21"];
  assert.notStrictEqual(entry, undefined);
  assert.strictEqual(entry.ledger.keep, true);
  assert.deepStrictEqual(entry.ledger.cves, ["CVE-2021-23337"]);
});

test("e2e: preserves keep: KeepConstraint through write round-trip", async () => {
  const pkgPath = createFixture("keep-constraint-roundtrip", {
    name: "test-keep-constraint",
    version: "1.0.0",
    dependencies: keepConstraintRoundtripDependencies,
    overrides: keepConstraintRoundtripOverrides,
    pastoralist: keepConstraintConfig,
  });

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  const entry = result.pastoralist.appendix["lodash@4.17.21"];
  assert.notStrictEqual(entry, undefined);
  const keep = entry.ledger.keep as KeepConstraint;
  assert.strictEqual(keep.reason, "awaiting upstream patch");
  assert.strictEqual(keep.untilVersion, "4.18.0");
});

test("e2e: removeUnused skips entries with keep: true", async () => {
  const pkgPath = createRemovalFixture("remove-unused-keep-true", removeUnusedKeepTrueManifest);

  await action({ path: pkgPath, checkSecurity: false, removeUnused: true });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.strictEqual(result.overrides?.["orphan-pkg"], "2.0.0");
  assert.notStrictEqual(result.pastoralist.appendix["orphan-pkg@2.0.0"], undefined);
});

test("e2e: removeUnused skips entries with keep: KeepConstraint", async () => {
  const pkgPath = createRemovalFixture(
    "remove-unused-keep-constraint",
    removeUnusedKeepConstraintManifest,
  );

  await action({ path: pkgPath, checkSecurity: false, removeUnused: true });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.strictEqual(result.overrides?.["orphan-pkg"], "2.0.0");
  assert.notStrictEqual(result.pastoralist.appendix["orphan-pkg@2.0.0"], undefined);
});

test("e2e: security override details populate cveDetails and vulnerableRange in ledger", async () => {
  const pkgPath = createFixture("cve-details-ledger", cveDetailsLedgerManifest);
  await action({
    path: pkgPath,
    checkSecurity: false,
    securityOverrideDetails: cveSecurityDetails,
    securityProvider: "osv",
  });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  const entry = result.pastoralist.appendix["lodash@4.17.21"];
  assert.notStrictEqual(entry, undefined);
  assert.deepStrictEqual(entry.ledger.cves, ["CVE-2021-23337", "CVE-2020-28500"]);
  assert.notStrictEqual(entry.ledger.cveDetails, undefined);
  assert.strictEqual(entry.ledger.cveDetails.length, 2);
  assert.strictEqual(entry.ledger.vulnerableRange, "< 4.17.21");
  assert.strictEqual(entry.ledger.patchedVersion, "4.17.21");
  assert.strictEqual(entry.ledger.severity, "high");
  assert.strictEqual(entry.ledger.securityChecked, true);
  assert.strictEqual(entry.ledger.securityProvider, "osv");
});

const fetchScanPipelineResponse = (url: string) => {
  const isRegistry = new URL(url).hostname === "registry.npmjs.org";
  if (isRegistry) {
    const response = mockJsonResponse(scanPipelineSeamMockNpmResponse);
    return response;
  }
  const isBatch = url.includes("querybatch");
  const payload = isBatch
    ? scanPipelineSeamMockOSVBatchResponse
    : scanPipelineSeamMockOSVVulnResponse;
  const response = mockJsonResponse(payload);
  return response;
};

const mockJsonResponse = (payload: object) => {
  const json = () => {
    const pending = Promise.resolve(payload);
    return pending;
  };
  const response = { ok: true, json } as Response;
  const pending = Promise.resolve(response);
  return pending;
};

const scanPipelineFixture = async (pkgPath: string) => {
  const { fetch: originalFetch } = global;
  global.fetch = mock(fetchScanPipelineResponse);
  try {
    await action({
      path: pkgPath,
      checkSecurity: true,
      forceSecurityRefactor: true,
      securityProvider: "osv",
      noCache: true,
    });
  } finally {
    global.fetch = originalFetch;
  }
};

test("e2e: full scan pipeline — mocked OSV fetch populates vulnerableRange and patchedVersion in written ledger", async () => {
  const pkgPath = createScanPipelineFixture();
  await scanPipelineFixture(pkgPath);

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  const appendix = result.pastoralist?.appendix || {};
  const keys = Object.keys(appendix);
  assert.ok(keys.length > 0);

  const lodashKey = keys.find((k) => k.startsWith("lodash@"));
  assert.notStrictEqual(lodashKey, undefined);

  const entry = appendix[lodashKey!];
  assert.strictEqual(entry.ledger.securityChecked, true);
  assert.ok(entry.ledger.cves.includes("CVE-2021-23337"));
  assert.notStrictEqual(entry.ledger.vulnerableRange, undefined);
  assert.strictEqual(entry.ledger.patchedVersion, "4.17.21");
  assert.strictEqual(entry.ledger.severity, "high");
});

test("e2e: normalizes legacy cve string to cves array on round-trip", async () => {
  const pkgPath = createFixture("legacy-cve-normalize", legacyCveNormalizeManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  const entry = result.pastoralist.appendix["lodash@4.17.21"];
  assert.deepStrictEqual(entry.ledger.cves, ["CVE-2021-23337"]);
  assert.strictEqual(entry.ledger.cve, undefined);
});

test("e2e: orphaned override gets removed with removeUnused", async () => {
  const pkgPath = createRemovalFixture("orphaned-override", orphanedOverrideManifest);

  await action({ path: pkgPath, checkSecurity: false, removeUnused: true });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.strictEqual(result.overrides?.["phantom-pkg"], undefined);
  assert.strictEqual(result.pastoralist?.appendix?.["phantom-pkg@2.0.0"], undefined);
});

["direct", "transitive"].forEach((missingDependency) => {
  test(`e2e: removeUnused preserves overrides when a ${missingDependency} lock entry is missing`, async () => {
    const pkgPath = createRemovalFixture(`incomplete-${missingDependency}`, fixture24061Manifest);
    const lockPath = join(dirname(pkgPath), "package-lock.json");
    const lockfile = JSON.parse(readFileSync(lockPath, "utf-8"));
    if (missingDependency === "direct") {
      delete lockfile.packages["node_modules/lodash"];
    } else {
      lockfile.packages["node_modules/lodash"].dependencies = { "missing-child": "1.0.0" };
    }
    writeFileSync(lockPath, JSON.stringify(lockfile, null, 2));

    await action({ path: pkgPath, checkSecurity: false, removeUnused: true });

    const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
    assert.deepStrictEqual(result.overrides, { lodash: "4.17.21", "phantom-pkg": "2.0.0" });
    assert.notStrictEqual(result.pastoralist?.appendix?.["phantom-pkg@2.0.0"], undefined);
  });
});

test("e2e: security verification cannot authorize removal with incomplete dependency tracking", async () => {
  const pkgPath = createVerifiedIncompleteFixture();
  await action({
    path: pkgPath,
    checkSecurity: false,
    removeUnused: true,
    removalVerification: securityRemovalVerification,
  });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.strictEqual(result.overrides["phantom-pkg"], "2.0.0");
  assert.strictEqual(result.overrides["blocked-pkg"], "3.0.0");
  assert.strictEqual(
    result.pastoralist.appendix["phantom-pkg@2.0.0"].dependents["test-verified-incomplete-lock"],
    "phantom-pkg (dependency usage unknown)",
  );
});

test("e2e: removeUnused keeps a resolved transitive override while removing an orphan", async () => {
  const pkgPath = createRemovalFixture("transitive-cleanup", transitiveCleanupManifest);
  const lockPath = join(dirname(pkgPath), "package-lock.json");
  const lockfile = JSON.parse(readFileSync(lockPath, "utf-8"));
  lockfile.packages["node_modules/express"].dependencies = { qs: "^6.0.0" };
  lockfile.packages["node_modules/qs"] = { version: "6.11.0" };
  writeFileSync(lockPath, JSON.stringify(lockfile, null, 2));

  await action({ path: pkgPath, checkSecurity: false, removeUnused: true });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.deepStrictEqual(result.overrides, { qs: "6.11.0" });
  const appendix = result.pastoralist.appendix;
  assert.deepStrictEqual(Object.keys(appendix), ["qs@6.11.0"]);
  assert.strictEqual(
    appendix["qs@6.11.0"].dependents["test-transitive-cleanup"],
    "qs (required by express)",
  );
});

const writeProofWorkspace = (root: string, usage: string) => {
  const workspace = join(root, "packages/app");
  mkdirSync(workspace, { recursive: true });
  const dependencies = { parent: "1.0.0" };
  const manifest = { name: "workspace-app", dependencies };
  const invalid = usage === "invalid";
  const content = invalid ? "{ invalid" : JSON.stringify(manifest);
  writeFileSync(join(workspace, "package.json"), content);
};

const writeProofLockfile = (root: string, usage: string) => {
  const lockPath = join(root, "package-lock.json");
  const lockfile = JSON.parse(readFileSync(lockPath, "utf8"));
  if (usage !== "missing") {
    lockfile.packages["node_modules/parent"] = { version: "1.0.0" };
  }
  if (usage === "used") {
    lockfile.packages["node_modules/parent"].dependencies = { phantom: "2.0.0" };
    lockfile.packages["node_modules/phantom"] = { version: "2.0.0" };
  }
  writeFileSync(lockPath, JSON.stringify(lockfile));
};

["missing", "invalid", "used", "unused"].forEach((workspaceUsage) => {
  test(`e2e: root cleanup accounts for ${workspaceUsage} dependencies in an unselected workspace`, async () => {
    const pkgPath = createWorkspaceProofFixture(workspaceUsage);

    const depPaths: string[] = [];
    await action({ path: pkgPath, checkSecurity: false, removeUnused: true, depPaths });
    const result = JSON.parse(readFileSync(pkgPath, "utf8"));
    const isUnused = workspaceUsage === "unused";
    const expected = isUnused ? undefined : "2.0.0";
    assert.equal(result.overrides.phantom, expected);
    assert.equal(result.overrides.lodash, "4.17.21");
  });
});

const assertModernPnpmFiles = (pkgPath: string) => {
  const root = dirname(pkgPath);
  const content = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  assert.deepEqual(parsePnpmWorkspaceOverrides(content), retainedPnpmOverrides);
  preservedPnpmContent.forEach((fragment) => assert.ok(content.includes(fragment)));
  assert.equal(readFileSync(join(root, "pnpm-lock.yaml"), "utf8"), modernPnpmLock);
};

["11.28.0", "12.5.1"].forEach((version) => {
  test(`e2e: pnpm ${version} cleanup preserves YAML override semantics`, async () => {
    const pkgPath = createModernPnpmFixture(version);
    await action({ path: pkgPath, checkSecurity: false, removeUnused: true });
    assertModernPnpmFiles(pkgPath);
    const result = JSON.parse(readFileSync(pkgPath, "utf8"));
    assert.equal(result.pnpm, undefined);
    assert.equal(result.overrides, undefined);
    assert.equal(
      result.pastoralist.appendix["aliased@npm:fork@2.0.0"].dependents["modern-pnpm"],
      "aliased (required by parent)",
    );
  });
});

test("e2e: pnpm scoped peer context preserves used overrides and removes orphans", async () => {
  const pkgPath = createScopedPnpmFixture();
  await action({ path: pkgPath, checkSecurity: false, removeUnused: true });
  const root = dirname(pkgPath);
  const content = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  assert.deepEqual(parsePnpmWorkspaceOverrides(content), { leaf: "2.0.0" });
  assert.equal(readFileSync(join(root, "pnpm-lock.yaml"), "utf8"), scopedPnpmLock);
  const result = JSON.parse(readFileSync(pkgPath, "utf8"));
  const appendix = result.pastoralist.appendix;
  assert.deepEqual(Object.keys(appendix), ["leaf@2.0.0"]);
  assert.equal(
    appendix["leaf@2.0.0"].dependents["scoped-pnpm"],
    "leaf (required by @scope/parent)",
  );
});

test("e2e: override for devDependency package kept with removeUnused", async () => {
  const pkgPath = createRemovalFixture("dev-dep-override-kept", devDepOverrideKeptManifest);

  await action({ path: pkgPath, checkSecurity: false, removeUnused: true });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.overrides?.["qs"], undefined);
});

test("e2e: nested override survives when parent is missing from deps", async () => {
  const pkgPath = createFixture("nested-missing-parent", nestedMissingParentManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.overrides?.pg, undefined);
  assert.strictEqual(result.overrides?.pg?.["pg-types"], "^4.0.1");
});

test("e2e: nested override and appendix entry preserved when parent in deps", async () => {
  const pkgPath = createFixture("nested-parent-exists", nestedParentExistsManifest);

  await action({ path: pkgPath, checkSecurity: false });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.overrides?.pg, undefined);
  assert.notStrictEqual(result.pastoralist?.appendix, undefined);
});

test("e2e: partial cleanup removes only stale overrides", async () => {
  const pkgPath = createRemovalFixture("partial-cleanup", partialCleanupManifest);

  await action({ path: pkgPath, checkSecurity: false, removeUnused: true });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.strictEqual(result.overrides?.["stale-a"], undefined);
  assert.strictEqual(result.overrides?.["stale-b"], undefined);
  assert.notStrictEqual(result.overrides?.lodash, undefined);
  assert.notStrictEqual(result.overrides?.express, undefined);
  const appendixKeys = Object.keys(result.pastoralist?.appendix || {});
  assert.strictEqual(appendixKeys.length, 2);
});

test("e2e: overridePaths preserves react override tracked in monorepo paths", async () => {
  const pkgPath = createRemovalFixture("override-paths-mono", overridePathsMonoManifest);

  await action({ path: pkgPath, checkSecurity: false, removeUnused: true });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.overrides?.react, undefined);
});

test("e2e: keep: true preserved, orphan removed, appendix integrity maintained", async () => {
  const pkgPath = createRemovalFixture("keep-cleanup-integrity", keepCleanupIntegrityManifest);

  await action({ path: pkgPath, checkSecurity: false, removeUnused: true });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.strictEqual(result.overrides?.["security-pkg"], "3.0.0");
  assert.notStrictEqual(result.pastoralist.appendix["security-pkg@3.0.0"], undefined);
  assert.strictEqual(result.pastoralist.appendix["security-pkg@3.0.0"].ledger.keep, true);
  assert.deepStrictEqual(result.pastoralist.appendix["security-pkg@3.0.0"].ledger.cves, [
    "CVE-2024-1234",
  ]);
  assert.strictEqual(result.overrides?.orphan, undefined);
});

test("e2e: all overrides removed when no dependencies present", async () => {
  const pkgPath = createRemovalFixture("no-deps-overrides", noDepsOverridesManifest);

  await action({ path: pkgPath, checkSecurity: false, removeUnused: true });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.strictEqual(result.overrides?.["pkg-a"], undefined);
  assert.strictEqual(result.overrides?.["pkg-b"], undefined);
});

test("e2e: double-run produces identical file content", async () => {
  const pkgPath = createFixture("idempotency", idempotencyManifest);

  await action({ path: pkgPath, checkSecurity: false });
  const firstRun = readFileSync(pkgPath, "utf-8");

  packageJSON.clearDependencyTreeCache();
  await action({ path: pkgPath, checkSecurity: false });
  const secondRun = readFileSync(pkgPath, "utf-8");

  assert.strictEqual(secondRun, firstRun);
});

test("e2e: non-override pastoralist config preserved after cleanup", async () => {
  const pkgPath = createRemovalFixture("preserve-config", preserveConfigManifest);

  await action({ path: pkgPath, checkSecurity: false, removeUnused: true });

  const result = JSON.parse(readFileSync(pkgPath, "utf-8"));
  assert.notStrictEqual(result.pastoralist.security, undefined);
  assert.strictEqual(result.pastoralist.security.enabled, false);
  assert.strictEqual(result.pastoralist.security.provider, "osv");
});

test("uv: workspace members share root overrides", async (t) => {
  const fixture = createUvWorkspaceFixture();
  const reason = "Keep workspace clients compatible";
  const manualOverrideReasons = { urllib3: reason };
  const result = await runNativeFixture(t, fixture.root, { manualOverrideReasons });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 1);
  assert.equal(result.hasUnusedOverrides, false);
  const config = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  const entry = config.appendix["urllib3@==2.8.0"];
  assert.equal(entry.native.source, "pyproject.toml");
  assert.equal(entry.ledger?.reason, reason);
  const selected = await runNativeFixture(t, fixture.root, { path: "packages/one/pyproject.toml" });
  assert.equal(selected.success, true, selected.errors.join("\n"));
  assert.equal(selected.overrideCount, 1);
  assert.equal(existsSync(join(fixture.root, "packages/one/.pastoralistrc")), false);
});

["pyproject.toml", "packages/one/pyproject.toml"].forEach((path) => {
  test(`uv: member sources retain their owners with ${path} selection`, async (t) => {
    const fixture = createUvMemberSourceFixture();
    const result = await runNativeFixture(t, fixture.root, { path, compactAppendix: false });
    assert.equal(result.success, true, result.errors.join("\n"));
    const config = JSON.parse(readFileSync(fixture.configPath, "utf8"));
    const sources = result.nativeDeclarations?.filter((entry) => entry.kind === "source") ?? [];
    const paths = sources.map((entry) => entry.source);
    assert.deepEqual(paths, uvMemberSourcePaths);
    const owners = sources.map(({ key }) => Object.keys(config.appendix[key].dependents));
    assert.deepEqual(owners, [["uv-fixture"], ["one"], ["two"]]);
    assert.match(sources[1].scope, /member:packages\/one/);
    assert.match(sources[2].scope, /member:packages\/two/);
    assert.equal(result.overrideCount, 1);
    assert.deepEqual(result.appliedOverrides, { urllib3: "==2.8.0" });
  });
});

test("uv: removed member sources are refreshed without erasing other owners", async (t) => {
  const fixture = createUvMemberSourceFixture();
  const first = await runNativeFixture(t, fixture.root, { compactAppendix: false });
  assert.equal(first.success, true, first.errors.join("\n"));
  const before = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  const entries = first.nativeDeclarations?.map((entry) => [entry.source, entry] as const) ?? [];
  const sources = new Map(entries);
  const member = sources.get(uvMemberSourcePaths[1]);
  assert.ok(member);
  const path = join(fixture.root, uvMemberSourcePaths[1]);
  const document = readFileSync(path, "utf8").split("[tool.uv]")[0];
  writeFileSync(path, document);
  const second = await runNativeFixture(t, fixture.root, { compactAppendix: false });
  assert.equal(second.success, true, second.errors.join("\n"));
  const after = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.equal(after.appendix[member.key], undefined);
  const retained = sources.get(uvMemberSourcePaths[2]);
  assert.ok(retained);
  assert.deepEqual(after.appendix[retained.key], before.appendix[retained.key]);
});

const stripUvInputOwnership = (root: string): void => {
  const appendix = readNativeAppendix(root);
  Object.values(appendix).forEach((item) => {
    if (item.native?.manager !== "uv") return;
    delete item.native.inputs;
    delete item.native.root;
  });
  const path = join(root, ".pastoralistrc");
  writeFileSync(path, JSON.stringify({ appendix }));
};

const removeUvWorkspaceMember = (
  fixture: ReturnType<typeof createUvMemberSourceFixture>,
  standalone: boolean,
): void => {
  if (standalone) {
    writeFileSync(fixture.path, fixture.manifest);
    return;
  }
  const source = readFileSync(fixture.path, "utf8");
  const manifest = source.replace(
    'exclude = ["packages/excluded"]',
    'exclude = ["packages/excluded", "packages/one"]',
  );
  writeFileSync(fixture.path, manifest);
};

uvOwnershipTransitions.forEach(({ standalone, legacy }) => {
  test(`uv: removed workspace members are retired standalone=${standalone} legacy=${legacy}`, async (t) => {
    const { fixture, declaration } = await trackUvMemberOwnership(t, legacy);
    removeUvWorkspaceMember(fixture, standalone);
    const result = await runNativeFixture(t, fixture.root);
    assert.equal(result.success, true, result.errors.join("\n"));
    const appendix = readNativeAppendix(fixture.root);
    assert.equal(Object.hasOwn(appendix, declaration.key), false);
    const members = Object.values(appendix).filter((item) =>
      item.native?.scope.startsWith("member:"),
    );
    const expected = standalone ? 0 : 1;
    assert.equal(members.length, expected);
  });
});

test("uv: ambiguous removed workspace ownership leaves an explicit ledger unchanged", async (t) => {
  const { fixture } = await trackUvMemberOwnership(t, true);
  const path = join(fixture.root, "ledger.json");
  const saved = readFileSync(fixture.configPath, "utf8");
  writeFileSync(path, saved);
  writeFileSync(fixture.configPath, '{"appendixSource":"ledger.json"}');
  removeUvWorkspaceMember(fixture, false);
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /legacy.*ownership.*ambiguous/i);
  assert.equal(readFileSync(path, "utf8"), saved);
});

[false, true].forEach((compactAppendix) => {
  test(`uv: shared appendices preserve other project roots with compact=${compactAppendix}`, async (t) => {
    const a = createSharedUvProject("project-a");
    const b = createSharedUvProject("project-b");
    const first = await runNativeFixture(t, a.root, { compactAppendix });
    assert.equal(first.success, true, first.errors.join("\n"));
    const before = JSON.parse(readFileSync(a.ledgerPath, "utf8")).appendix;
    const [key] = Object.keys(before);
    const second = await runNativeFixture(t, b.root, { compactAppendix });
    assert.equal(second.success, true, second.errors.join("\n"));
    const after = JSON.parse(readFileSync(a.ledgerPath, "utf8")).appendix;
    assert.deepEqual(after[key], before[key]);
    assert.equal(Object.keys(after).length, 2);
    const repeated = await runNativeFixture(t, a.root, { compactAppendix });
    assert.equal(repeated.success, true, repeated.errors.join("\n"));
    assert.deepEqual(JSON.parse(readFileSync(a.ledgerPath, "utf8")).appendix, after);
  });
});

test("uv: shared appendix directory aliases preserve distinct project roots", async (t) => {
  const source = "config/nested/ledger.json";
  const a = createSharedUvProject("project-a", "project-a", source);
  const b = createSharedUvProject("project-b", "project-b", source);
  const directory = join(TEST_DIR, "common");
  mkdirSync(directory, { recursive: true });
  [a, b].forEach(({ root }) => symlinkSync(directory, join(root, "config"), "dir"));
  const first = await runNativeFixture(t, a.root);
  assert.equal(first.success, true, first.errors.join("\n"));
  const before = JSON.parse(readFileSync(a.ledgerPath, "utf8")).appendix;
  const [key] = Object.keys(before);
  const second = await runNativeFixture(t, b.root);
  assert.equal(second.success, true, second.errors.join("\n"));
  const after = JSON.parse(readFileSync(a.ledgerPath, "utf8")).appendix;
  assert.deepEqual(after[key], before[key]);
  assert.equal(Object.keys(after).length, 2);
  const repeated = await runNativeFixture(t, a.root);
  assert.equal(repeated.success, true, repeated.errors.join("\n"));
});

test("uv: shared appendices reject colliding declarations from another project root", async (t) => {
  const a = createSharedUvProject("project-a", "shared");
  const b = createSharedUvProject("project-b", "shared");
  const first = await runNativeFixture(t, a.root);
  assert.equal(first.success, true, first.errors.join("\n"));
  const saved = readFileSync(a.ledgerPath, "utf8");
  const result = await runNativeFixture(t, b.root);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /another native (owner|project)/i);
  assert.equal(readFileSync(a.ledgerPath, "utf8"), saved);
});

[false, true].forEach((standalone) => {
  test(`uv: shared appendices clean only the selected project root standalone=${standalone}`, async (t) => {
    const a = createSharedUvProject("project-a");
    const b = createSharedUvProject("project-b");
    const first = await runNativeFixture(t, a.root);
    assert.equal(first.success, true, first.errors.join("\n"));
    const before = JSON.parse(readFileSync(a.ledgerPath, "utf8")).appendix;
    const second = await runNativeFixture(t, b.root);
    assert.equal(second.success, true, second.errors.join("\n"));
    removeSharedUvSource(b, standalone);
    const result = await runNativeFixture(t, b.root);
    assert.equal(result.success, true, result.errors.join("\n"));
    assert.deepEqual(JSON.parse(readFileSync(a.ledgerPath, "utf8")).appendix, before);
  });
});

const removeSharedUvSource = (
  fixture: ReturnType<typeof createSharedUvProject>,
  standalone: boolean,
) => {
  const path = standalone ? fixture.path : fixture.memberPath;
  const section = standalone ? "[tool.uv.workspace]" : "[tool.uv.sources]";
  const manifest = readFileSync(path, "utf8").split(section)[0];
  writeFileSync(path, manifest);
};

test("uv: external legacy project ownership stops before changing the appendix", async (t) => {
  const fixture = createSharedUvProject("project-a");
  const first = await runNativeFixture(t, fixture.root);
  assert.equal(first.success, true, first.errors.join("\n"));
  const data: { appendix: Appendix } = JSON.parse(readFileSync(fixture.ledgerPath, "utf8"));
  Object.values(data.appendix).forEach((item) => {
    if (item.native) delete item.native.root;
  });
  const saved = JSON.stringify(data);
  writeFileSync(fixture.ledgerPath, saved);
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /legacy.*project.*ownership.*ambiguous/i);
  assert.equal(readFileSync(fixture.ledgerPath, "utf8"), saved);
});

test("uv: workspace migration retains manual ledger and adds native ownership", async (t) => {
  const fixture = createUvWorkspaceFixture();
  const ledger = { addedDate: "2026-01-01", reason: "Manual", keep: true };
  const entry = { ecosystem: "PyPI", ledger };
  const appendix = { "urllib3@==2.8.0": entry };
  writeFileSync(fixture.configPath, JSON.stringify({ appendix }));
  const result = await runNativeFixture(t, fixture.root, { compactAppendix: false });
  assert.equal(result.success, true, result.errors.join("\n"));
  const saved = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  const migrated = saved.appendix["urllib3@==2.8.0"];
  assert.equal(migrated.native?.manager, "uv");
  assert.equal(migrated.native?.source, "pyproject.toml");
  assert.deepEqual(migrated.ledger, ledger);
});

[false, true].forEach((compactAppendix) => {
  test(`uv: changing a legacy override removes the old key with compact=${compactAppendix}`, async (t) => {
    const fixture = createUvFixture();
    const first = await runNativeFixture(t, fixture.root, { compactAppendix });
    assert.equal(first.success, true, first.errors.join("\n"));
    const updated = fixture.manifest.replace("urllib3==2.8.0", "urllib3==2.9.0");
    const manifest = updated + '\nconstraint-dependencies = ["other<3"]\n';
    writeFileSync(fixture.path, manifest);
    const result = await runNativeFixture(t, fixture.root, { compactAppendix });
    assert.equal(result.success, true, result.errors.join("\n"));
    const appendix = readNativeAppendix(fixture.root);
    assert.equal(Object.hasOwn(appendix, "urllib3@==2.8.0"), false);
    assert.equal(Object.hasOwn(appendix, "urllib3@==2.9.0"), true);
  });
});

test("uv: ambiguous legacy ownership stops before changing an explicit ledger", async (t) => {
  const fixture = createUvFixture();
  writeFileSync(fixture.configPath, '{"appendixSource":"ledger.json"}');
  const first = await runNativeFixture(t, fixture.root);
  assert.equal(first.success, true, first.errors.join("\n"));
  const path = join(fixture.root, "ledger.json");
  const saved = readFileSync(path, "utf8");
  const updated = fixture.manifest.replace("urllib3==2.8.0", "urllib3==2.9.0");
  writeFileSync(fixture.path, updated + '\nconstraint-dependencies = ["other<3"]\n');
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /legacy.*ownership.*ambiguous/i);
  assert.equal(readFileSync(path, "utf8"), saved);
});

test("uv: group includes preserve paths", async (t) => {
  const fixture = createUvFixture();
  const manifest = fixture.manifest.replace(
    'dependencies = ["requests==2.34.2"]',
    "dependencies = []",
  );
  const groups =
    '\n[dependency-groups]\nbase = ["requests==2.34.2"]\ndev = [{include-group = "base"}]\n';
  writeFileSync(fixture.path, manifest + groups);
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.hasUnusedOverrides, false);
  writeFileSync(
    fixture.path,
    manifest + '\n[dependency-groups]\na = [{include-group="b"}]\nb = [{include-group="a"}]\n',
  );
  const cyclic = await runNativeFixture(t, fixture.root);
  assert.equal(cyclic.success, false);
  assert.match(cyclic.errors.join("\n"), /group.*cycle/i);
});

test("uv: conditional declarations retain both branches", async (t) => {
  const fixture = createUvFixture();
  const overrides =
    "override-dependencies = [\"demo<2; python_version < '3.12'\", \"demo>=2; python_version >= '3.12'\"]";
  const manifest = fixture.manifest.replace(/override-dependencies = \[[^\]]*\]/, overrides);
  writeFileSync(fixture.path, manifest);
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.nativeDeclarations?.length, 2);
  assert.equal(new Set(result.nativeDeclarations?.map((item) => item.key)).size, 2);
  assert.match(result.nativeDeclarations?.[0].scope ?? "", /python_version/);
  assert.equal(result.hasUnusedOverrides, false);
});
test("pip: constraints are not override applications", async (t) => {
  const root = join(TEST_DIR, "pip");
  mkdirSync(root, { recursive: true });
  const path = join(root, "requirements.txt");
  const requirements = "requests == 2.34.2\n-c constraints.txt\nordinary>=2\n";
  writeFileSync(path, requirements);
  writeFileSync(join(root, "constraints.txt"), "urllib3<3\n");
  const result = await runNativeFixture(t, root, { path: "requirements.txt" });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 0);
  assert.deepEqual(result.appliedOverrides, {});
  assert.deepEqual(
    result.nativeDeclarations?.map((entry) => entry.kind),
    ["pin", "constraint"],
  );
  assert.equal(result.hasUnusedOverrides, false);
  assert.equal(readFileSync(path, "utf8"), requirements);
});

[
  "demo (==1.2.3)",
  "demo ( == 1.2.3 ) ; python_version < '3.12'",
  "demo[secure] (===1.2.3)",
].forEach((requirement) => {
  test(`pip: tracks the parenthesized exact pin ${requirement}`, async (t) => {
    const fixture = createUvFixture();
    const path = join(fixture.root, "requirements.txt");
    const content = requirement + "\n";
    writeFileSync(path, content);
    const result = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
    assert.equal(result.success, true, result.errors.join("\n"));
    assert.equal(result.nativeDeclarations?.length, 1);
    assert.equal(result.nativeDeclarations?.[0].kind, "pin");
    assert.equal(Object.keys(readNativeAppendix(fixture.root)).length, 1);
    assert.equal(readFileSync(path, "utf8"), content);
  });
});

test("pip: parenthesized ranges and wildcards are not exact pins", async (t) => {
  const fixture = createUvFixture();
  const content = "demo (>=1.2.3)\nother[secure] (==1.*)\n";
  writeFileSync(join(fixture.root, "requirements.txt"), content);
  const result = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.deepEqual(result.nativeDeclarations, []);
});

test("pdm: workspace overrides retain member attribution", async (t) => {
  const fixture = createPdmWorkspaceFixture();
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, true, result.errors.join("\n"));
  const ledger = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.match(JSON.stringify(ledger.appendix), /member/);
  assert.equal(result.hasUnusedOverrides, false);
});

test("pdm: member selection honors root override and appendix settings", async (t) => {
  const fixture = createPdmWorkspaceFixture();
  writeFileSync(join(fixture.root, "overrides.txt"), "demo==1.2.3\n");
  const settings = { overrideSource: "overrides.txt", appendixSource: "ledger.json" };
  writeFileSync(fixture.configPath, JSON.stringify(settings));
  t.mock.method(process, "exit", () => undefined as never);
  const path = join(fixture.member, "pyproject.toml");
  const result = await action({ path, quiet: true });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.nativeDeclarations?.[0].name, "demo");
  assert.equal(result.nativeDeclarations?.[0].source, "overrides.txt");
  const saved = JSON.parse(readFileSync(join(fixture.root, "ledger.json"), "utf8"));
  assert.equal(Object.keys(saved.appendix).length, 1);
  assert.equal(readFileSync(fixture.configPath, "utf8"), JSON.stringify(settings));
  assert.equal(existsSync(join(fixture.member, ".pastoralistrc")), false);
});

test("pdm: configured override file loads before tracking", async (t) => {
  const fixture = createPdmFixture();
  const source = "urllib3==2.8.0\n";
  const lock = fixture.lock.replace("urllib3<3,>=1.26", "urllib3<2");
  writeFileSync(fixture.lockPath, lock);
  writeFileSync(join(fixture.root, "overrides.txt"), source);
  writeFileSync(
    fixture.configPath,
    JSON.stringify({ overrideSource: "overrides.txt", compactAppendix: false }),
  );
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.nativeDeclarations?.[0].kind, "override");
  assert.equal(result.nativeDeclarations?.[0].value, "==2.8.0");
  assert.equal(result.nativeDeclarations?.[0].source, "overrides.txt");
  assert.match(readFileSync(fixture.configPath, "utf8"), /required by requests/);
  assert.equal(readFileSync(join(fixture.root, "overrides.txt"), "utf8"), source);
});

test("pdm: URL override files retain transitive dependency attribution", async (t) => {
  const fixture = createPdmFixture();
  const source = "urllib3 @ https://example.org/urllib3.whl\n";
  const packages =
    '[[package]]\nname="requests"\nversion="2.34.2"\ndependencies=["urllib3<2"]\n[[package]]\nname="urllib3"\nversion="2.8.0"\nurl="https://example.org/urllib3.whl"\n';
  writePdmPackages(fixture, packages);
  writeFileSync(join(fixture.root, "overrides.txt"), source);
  writeFileSync(fixture.configPath, '{"overrideSource":"overrides.txt"}');
  const result = await runNativeFixture(t, fixture.root, { compactAppendix: false });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.nativeDeclarations?.[0].value, "@ https://example.org/urllib3.whl");
  const entry = Object.values(readNativeAppendix(fixture.root))[0];
  assert.match(entry.dependents?.["pdm-fixture"] ?? "", /required by requests/);
  assert.equal(readFileSync(join(fixture.root, "overrides.txt"), "utf8"), source);
});

test("pdm: pylock snapshots do not invent edges", async (t) => {
  const { fixture, path, snapshot } = preparePdmSnapshotFixture();
  const result = await runNativeFixture(t, fixture.root, { dryRun: true });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.metrics?.packagesScanned, 2);
  assert.equal(result.hasUnusedOverrides, false);
  const audited = snapshot.replace(
    'version="2.34.2"',
    'version="2.34.2"\ndependencies=[{name="urllib3",vcs={url="https://example.org/repo"}}]',
  );
  const source = '\n[packages.vcs]\ntype="git"\nurl="https://example.org/repo"\ncommit-id="abc"\n';
  writeFileSync(path, audited + source);
  const withEdges = await runNativeFixture(t, fixture.root);
  assert.equal(withEdges.success, true, withEdges.errors.join("\n"));
  const ledger = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.match(JSON.stringify(ledger.appendix), /requests/);
});
test("conda: pins retain native identity", async (t) => {
  const root = join(TEST_DIR, "conda");
  mkdirSync(root, { recursive: true });
  const pins = 'pinned_packages: ["numpy=1.26.*", "conda-forge::demo=1.2=build_0"]\n';
  writeFileSync(join(root, ".condarc"), pins);
  const result = await runNativeFixture(t, root, { path: ".condarc" });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 0);
  assert.deepEqual(
    result.nativeDeclarations?.map((item) => item.ecosystem),
    ["Conda", "Conda"],
  );
  assert.equal(result.nativeDeclarations?.[1].value, "conda-forge::demo=1.2=build_0");
  const pinDir = prepareCondaPinFile(root);
  const file = await runNativeFixture(t, root, { path: "conda-meta/pinned" });
  assert.equal(file.success, true, file.errors.join("\n"));
  assert.equal(existsSync(join(pinDir, ".pastoralistrc")), false);
  assert.equal(readFileSync(join(root, ".condarc"), "utf8"), pins);
});

const prepareCondaPinFile = (root: string): string => {
  const directory = join(root, "conda-meta");
  mkdirSync(directory);
  writeFileSync(join(directory, "pinned"), "numpy=1.26.*\n");
  return directory;
};
["pixi.toml", "pyproject.toml"].forEach((filename) => {
  test(`pixi: both manifest layouts load overrides ${filename}`, async (t) => {
    const root = join(TEST_DIR, "pixi");
    mkdirSync(root, { recursive: true });
    const nested = filename === "pyproject.toml";
    const prefix = nested ? "tool.pixi." : "";
    const manifest = `[${prefix}workspace]\nname="demo"\nplatforms=["linux-64"]\n[${prefix}pypi-options.dependency-overrides]\nnumpy=">=2.1.0"\n`;
    writeFileSync(join(root, filename), manifest);
    const result = await runNativeFixture(t, root, { path: filename });
    assert.equal(result.success, true, result.errors.join("\n"));
    assert.equal(result.overrideCount, 1);
    assert.match(result.nativeDeclarations?.[0].scope ?? "", /environment:default/);
    assert.equal(readFileSync(join(root, filename), "utf8"), manifest);
  });
});
test("poetry: dependencies are not native overrides", async (t) => {
  const root = join(TEST_DIR, "poetry");
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, "pyproject.toml"),
    '[tool.poetry]\nname="demo"\nversion="1.0"\n[tool.poetry.dependencies]\nrequests="^2"\n',
  );
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 0);
  assert.equal(existsSync(join(root, ".pastoralistrc")), false);
});

test("pipenv: lock versions are not overrides", async (t) => {
  const root = join(TEST_DIR, "pipenv");
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "Pipfile"), '[packages]\nrequests="==2.34.2"\n');
  writeFileSync(join(root, "Pipfile.lock"), '{"default":{"requests":{"version":"==2.34.2"}}}');
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 0);
  assert.equal(existsSync(join(root, ".pastoralistrc")), false);
});

test("hatch: source inheritance retains scope", async (t) => {
  const root = join(TEST_DIR, "hatch");
  mkdirSync(root, { recursive: true });
  const manifest =
    '[sources]\ndemo="./demo"\n[envs.test]\n[envs.test.overrides]\nplatform.linux.scripts=["echo example"]\n';
  writeFileSync(join(root, "hatch.toml"), manifest);
  const result = await runNativeFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 0);
  assert.deepEqual(
    result.nativeDeclarations?.map((entry) => entry.kind),
    ["source", "source"],
  );
});

test("python: mixed manager evidence is ambiguous", async (t) => {
  const fixture = createUvFixture();
  writeFileSync(fixture.path, fixture.manifest + '\n[tool.poetry]\nname="demo"\n');
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, false);
  assert.match(result.errors.join("\n"), /ambiguous/i);
  assert.equal(existsSync(fixture.configPath), false);
});

["uv", "pdm"].forEach((manager) => {
  test(`python review: standalone ${manager} preserves a pip ledger entry`, async (t) => {
    const fixture = reviewManagerFixture(manager);
    writeFileSync(join(fixture.root, "requirements.txt"), "demo==1.2.3\n");
    await runNativeFixture(t, fixture.root, { path: "requirements.txt", compactAppendix: false });
    const saved = JSON.parse(readFileSync(fixture.configPath, "utf8"));
    const key = Object.keys(saved.appendix)[0];
    saved.appendix[key].ledger = { addedDate: "2026-01-01", reason: "Manual", keep: false };
    writeFileSync(fixture.configPath, JSON.stringify(saved));
    const result = await runNativeFixture(t, fixture.root, { compactAppendix: false });
    assert.equal(result.success, true, result.errors.join("\n"));
    const after = JSON.parse(readFileSync(fixture.configPath, "utf8"));
    assert.deepEqual(after.appendix[key], saved.appendix[key]);
  });
});

test("python review: empty included constraints are refreshed", async (t) => {
  const fixture = createUvFixture();
  writeFileSync(join(fixture.root, "requirements.txt"), "demo==1\n-c constraints.txt\n");
  writeFileSync(join(fixture.root, "constraints.txt"), "other<3\n");
  await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  writeFileSync(join(fixture.root, "constraints.txt"), "");
  const result = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(result.success, true, result.errors.join("\n"));
  const saved = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.equal(Object.keys(saved.appendix).length, 1);
});

const setPipConstraintKeep = (root: string, keep: boolean): void => {
  const appendix = readNativeAppendix(root);
  const entry = Object.values(appendix).find((item) => item.native?.name === "other");
  assert.ok(entry);
  const ledger = { addedDate: "2026-01-01", keep };
  entry.ledger = ledger;
  const path = join(root, ".pastoralistrc");
  writeFileSync(path, JSON.stringify({ appendix }));
};

const readNativeAppendix = (root: string): Appendix => {
  const path = join(root, ".pastoralistrc");
  const config = JSON.parse(readFileSync(path, "utf8"));
  const appendix = config.appendix ?? {};
  return appendix;
};

test("pip: removing a constraint include removes its unowned appendix records", async (t) => {
  const fixture = createPipIncludeFixture();
  const first = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(first.success, true, first.errors.join("\n"));
  writeFileSync(join(fixture.root, "requirements.txt"), "demo==1\n");
  const result = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(result.success, true, result.errors.join("\n"));
  const entries = Object.values(readNativeAppendix(fixture.root));
  assert.deepEqual(
    entries.map((item) => item.native?.name),
    ["demo"],
  );
});

test("pip: removing an include preserves its other input owner", async (t) => {
  const fixture = createPipIncludeFixture();
  await trackSharedPipInclude(t, fixture.root);
  const appendix = readNativeAppendix(fixture.root);
  const saved = Object.values(appendix).find((item) => item.native?.name === "other");
  assert.ok(saved);
  const ledger = { addedDate: "2026-01-01", reason: "Manual", keep: true };
  saved.ledger = ledger;
  writeFileSync(fixture.configPath, JSON.stringify({ appendix }));
  writeFileSync(join(fixture.root, "requirements.txt"), "demo==1\n");
  const result = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(result.success, true, result.errors.join("\n"));
  const entries = Object.values(readNativeAppendix(fixture.root));
  const constraint = entries.find((item) => item.native?.name === "other");
  assert.deepEqual(constraint?.native?.inputs, ["other.txt"]);
  assert.deepEqual(constraint?.ledger, ledger);
});

test("pip: releasing the last shared input removes the included record", async (t) => {
  const fixture = createPipIncludeFixture();
  await trackSharedPipInclude(t, fixture.root);
  writeFileSync(join(fixture.root, "requirements.txt"), "demo==1\n");
  const first = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(first.success, true, first.errors.join("\n"));
  writeFileSync(join(fixture.root, "other.txt"), "");
  const result = await runNativeFixture(t, fixture.root, { path: "other.txt" });
  assert.equal(result.success, true, result.errors.join("\n"));
  const entries = Object.values(readNativeAppendix(fixture.root));
  assert.deepEqual(
    entries.map((item) => item.native?.name),
    ["demo"],
  );
});

test("pip: removing keep allows cleanup of a previously retained include", async (t) => {
  const fixture = createPipIncludeFixture();
  await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  setPipConstraintKeep(fixture.root, true);
  writeFileSync(join(fixture.root, "requirements.txt"), "demo==1\n");
  const kept = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(kept.success, true, kept.errors.join("\n"));
  const retained = Object.values(readNativeAppendix(fixture.root));
  assert.ok(retained.some((item) => item.native?.name === "other"));
  setPipConstraintKeep(fixture.root, false);
  const result = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(result.success, true, result.errors.join("\n"));
  const entries = Object.values(readNativeAppendix(fixture.root));
  assert.deepEqual(
    entries.map((item) => item.native?.name),
    ["demo"],
  );
});

test("pdm: removing an override include removes its unowned appendix records", async (t) => {
  const fixture = createPdmFixture();
  writeFileSync(join(fixture.root, "overrides.txt"), "-r nested.txt\n");
  writeFileSync(join(fixture.root, "nested.txt"), "demo==1\n");
  writeFileSync(fixture.configPath, '{"overrideSource":"overrides.txt"}');
  const first = await runNativeFixture(t, fixture.root);
  assert.equal(first.success, true, first.errors.join("\n"));
  writeFileSync(join(fixture.root, "overrides.txt"), "");
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.deepEqual(readNativeAppendix(fixture.root), {});
});

test("pip: refreshing legacy included records acquires input ownership", async (t) => {
  const fixture = createPipIncludeFixture();
  await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  const appendix = readNativeAppendix(fixture.root);
  Object.values(appendix).forEach((item) => {
    if (!item.native) return;
    delete item.native.inputs;
    delete item.native.root;
  });
  writeFileSync(fixture.configPath, JSON.stringify({ appendix }));
  const result = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(result.success, true, result.errors.join("\n"));
  const entries = Object.values(readNativeAppendix(fixture.root));
  assert.deepEqual(
    entries.map((item) => item.native?.inputs),
    [["requirements.txt"], ["requirements.txt"]],
  );
  assert.ok(entries.every((item) => item.native?.root === "."));
});

test("python review: empty PDM override file is refreshed", async (t) => {
  const fixture = createPdmFixture();
  writeFileSync(join(fixture.root, "overrides.txt"), "demo==1\n");
  writeFileSync(fixture.configPath, '{"overrideSource":"overrides.txt"}');
  await runNativeFixture(t, fixture.root);
  writeFileSync(join(fixture.root, "overrides.txt"), "");
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, true, result.errors.join("\n"));
  const saved = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  assert.equal(Object.keys(saved.appendix ?? {}).length, 0);
});

test("python review: Hatch build settings do not claim uv input", async (t) => {
  const fixture = createUvFixture();
  writeFileSync(
    fixture.path,
    fixture.manifest + '\n[tool.hatch.build.targets.wheel]\npackages=["src/demo"]\n',
  );
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.overrideCount, 1);
});

redactedRequirementCases.forEach(({ manager, url }) => {
  test(`${manager}: URL contents stay out of saved marker scope for ${url}`, async (t) => {
    const requirement = `demo @ ${url} ; python_version < '3.12'`;
    const { fixture, path } = preparePythonUrlFixture(manager, requirement);
    const result = await runNativeFixture(t, fixture.root, { path });
    assert.equal(result.success, true, result.errors.join("\n"));
    const declaration = result.nativeDeclarations?.find((entry) => entry.name === "demo");
    assert.equal(declaration?.scope, "python_version < '3.12'");
    assert.doesNotMatch(JSON.stringify(result), /redaction-secret/);
    assert.doesNotMatch(readFileSync(fixture.configPath, "utf8"), /redaction-secret/);
  });
});

["uv", "pip", "pdm"].forEach((manager) => {
  test(`${manager}: invalid URL marker tails fail without exposing credentials`, async (t) => {
    const requirement = "demo @ https://example.org/demo.whl?token=redaction-secret unexpected";
    const { fixture, path } = preparePythonUrlFixture(manager, requirement);
    const result = await runNativeFixture(t, fixture.root, { path });
    assert.equal(result.success, false);
    assert.doesNotMatch(JSON.stringify(result), /redaction-secret/);
    assert.match(result.errors.join("\n"), /requirement marker/);
  });
});

["pip", "pdm"].forEach((manager) => {
  test(`${manager}: hashed direct references retain their empty marker scope`, async (t) => {
    const requirement = "demo @ https://example.org/demo.whl --hash=sha256:abcdef";
    const { fixture, path } = preparePythonUrlFixture(manager, requirement);
    const result = await runNativeFixture(t, fixture.root, { path });
    assert.equal(result.success, true, result.errors.join("\n"));
    const declaration = result.nativeDeclarations?.find((entry) => entry.name === "demo");
    assert.equal(declaration?.scope, "");
    assert.equal(declaration?.value, "@ https://example.org/demo.whl");
  });
});

test("python review: pip source extras survive and errors redact credentials", async (t) => {
  const fixture = createUvFixture();
  const path = join(fixture.root, "requirements.txt");
  writeFileSync(path, "demo[fast] @ https://example.org/demo.whl\n");
  const result = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.nativeDeclarations?.[0].kind, "source");
  const saved = readFileSync(fixture.configPath, "utf8");
  writeFileSync(path, "https://user:review-secret@example.org/demo.whl?token=review-secret\n");
  const rejected = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(rejected.success, false);
  assert.doesNotMatch(JSON.stringify(rejected), /review-secret/);
  assert.equal(readFileSync(fixture.configPath, "utf8"), saved);
});

test("python review: rejected pip URL errors redact credentials", async (t) => {
  const fixture = createUvFixture();
  writeFileSync(
    join(fixture.root, "requirements.txt"),
    "https://user:review-secret@example.org/demo.whl?token=review-secret\n",
  );
  const result = await runNativeFixture(t, fixture.root, { path: "requirements.txt" });
  assert.equal(result.success, false);
  assert.doesNotMatch(JSON.stringify(result), /review-secret/);
  assert.equal(existsSync(fixture.configPath), false);
});

test("python review: PDM public output and ledger redact URL credentials", async (t) => {
  const fixture = createPdmFixture();
  const manifest = fixture.manifest.replace(
    'urllib3 = "2.8.0"',
    'urllib3 = "https://user:review-secret@example.org/urllib3.whl?token=review-secret"',
  );
  writeFileSync(fixture.path, manifest);
  const result = await runNativeFixture(t, fixture.root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.doesNotMatch(JSON.stringify(result), /review-secret/);
  assert.doesNotMatch(readFileSync(fixture.configPath, "utf8"), /review-secret/);
  assert.equal(readFileSync(fixture.path, "utf8"), manifest);
});
function pythonUrlCases(manager: string) {
  const cases = redactedRequirementUrls.map((url) => ({ manager, url }));
  return cases;
}

function reviewSourceCases(manager: string) {
  const cases = reviewSourceInputs.map((value) => ({ manager, value }));
  return cases;
}
const reviewSourceSelection = (manager: string) => {
  const uv = { filename: "pyproject.toml", section: "tool.uv.sources" };
  const pixi = { filename: "pixi.toml", section: "pypi-options.dependency-overrides" };
  if (manager === "uv") return uv;
  if (manager === "pixi") return pixi;
  const selection = { filename: "hatch.toml", section: "sources" };
  return selection;
};
reviewSourceCasesByManager.forEach(({ manager, value }) => {
  test(`python review: ${manager} rejects malformed source ${value}`, async (t) => {
    const fixture = createUvFixture();
    const { filename, section } = reviewSourceSelection(manager);
    const input = `[${section}]\ndemo=${value}\n`;
    const pyproject = fixture.manifest.concat(input);
    const usesPyproject = filename === "pyproject.toml";
    const manifest = usesPyproject ? pyproject : input;
    writeFileSync(join(fixture.root, filename), manifest);
    const result = await runNativeFixture(t, fixture.root, { path: filename });
    assert.equal(result.success, false);
    assert.equal(existsSync(fixture.configPath), false);
  });
});

test("python review: explicit Conda pin path keeps ledger outside conda-meta", async (t) => {
  const fixture = createUvFixture();
  const directory = prepareCondaPinFile(fixture.root);
  t.mock.method(process, "cwd", () => fixture.root);
  t.mock.method(process, "exit", () => undefined as never);
  const path = join(directory, "pinned");
  const result = await action({ path, quiet: true });
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(existsSync(join(directory, ".pastoralistrc")), false);
  assert.equal(existsSync(fixture.configPath), true);
});
