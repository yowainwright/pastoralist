import type { OverridesType, PastoralistJSON } from "../../types";
import type { RetryOptions } from "../../utils/types";
import type { ExecFileAsync } from "../types";

export type Severity = "low" | "medium" | "high" | "critical";

export interface AutoFixOverrideChanges {
  mergedOverrides: OverridesType;
  newOverrides: OverridesType;
  overrides: SecurityOverride[];
}

export interface SecurityAlert {
  packageName: string;
  registryName?: string;
  currentVersion: string;
  vulnerableVersions: string;
  patchedVersion?: string;
  severity: Severity;
  title: string;
  description?: string;
  cves?: string[];
  url?: string;
  fixAvailable: boolean;
  knownExploited?: boolean;
  epss?: number;
  sources?: SecurityProviderType[];
  fixNotice?: string;
  toolchain?: { manifestField: string; version: string };
}

export type PatchableAlert = SecurityAlert & { patchedVersion: string };

export type SecurityProviderType = "osv" | "github" | "snyk" | "npm" | "socket" | "spektion";
export type SetupSecurityProvider = Exclude<SecurityProviderType, "npm">;

export interface ProviderConfig {
  name: string;
  envVar: string | null;
  tokenUrl: string | null;
  cliAlternative?: string;
  requiredScopes?: string[];
  setupSteps: string[];
}

export interface SecurityCheckProgress {
  phase: "extracting" | "fetching" | "analyzing" | "resolving";
  message: string;
  current?: number;
  total?: number;
}

export interface SecurityCheckOptions {
  provider?: SecurityProviderType | SecurityProviderType[];
  forceRefactor?: boolean;
  interactive?: boolean;
  autoFix?: boolean;
  owner?: string;
  repo?: string;
  token?: string;
  strict?: boolean;
  onProgress?: (progress: SecurityCheckProgress) => void;
  severityThreshold?: "low" | "medium" | "high" | "critical";
  excludePackages?: string[];
  cacheDir?: string;
  cacheTtl?: number;
  noCache?: boolean;
  refreshCache?: boolean;
  bestCase?: import("../../types").BestCaseConfig;
  bestCaseEvaluator?: import("../best-case").BestCaseEvaluator;
}

export interface SecurityProviderFactoryOptions extends SecurityCheckOptions {
  debug?: boolean;
  isIRLFix?: boolean;
  isIRLCatch?: boolean;
  root?: string;
}

export interface SecurityCheckRuntimeOptions extends SecurityCheckOptions {
  depPaths?: string[];
  root?: string;
  packageJsonPath?: string;
  skipCacheWrite?: boolean;
  requireCompleteScan?: boolean;
  scanFullDependencyInventory?: boolean;
}

export interface SecurityCheckResult {
  complete: boolean;
  alerts: SecurityAlert[];
  overrides: SecurityOverride[];
  updates: OverrideUpdate[];
  packagesScanned: number;
  bestCase?: import("../best-case").BestCaseResult;
  userOwnedOverridesAdded?: string[];
}

export interface SecurityPackage {
  name: string;
  version: string;
  registryName?: string;
}

export interface WorkspaceVulnerabilityState {
  existingKeys: Set<string>;
  vulnerabilities: SecurityAlert[];
}

export interface SecurityProviderScanOptions {
  root?: string;
  cacheDir?: string;
  cacheTtl?: number;
  noCache?: boolean;
  refreshCache?: boolean;
  requireCompleteScan?: boolean;
  onIncomplete?: () => void;
}

export interface SecurityOverride {
  packageName: string;
  fromVersion: string;
  toVersion: string;
  reason: string;
  ledgerReason?: import("../../types").LedgerReason;
  severity: string;
  cves?: string[];
  description?: string;
  url?: string;
  vulnerableRange?: string;
  patchedVersion?: string;
  targetStillVulnerable?: boolean;
  sources?: SecurityProviderType[];
  approvalRequired?: string;
  approved?: boolean;
  blocked?: string;
  dependencyFields?: Array<"dependencies" | "devDependencies">;
  alreadyConfigured?: boolean;
}

export interface OverrideUpdate extends Pick<
  SecurityOverride,
  "approvalRequired" | "blocked" | "dependencyFields"
> {
  packageName: string;
  currentOverride: string;
  newerVersion: string;
  reason: string;
  addedDate?: string;
}

export interface DependabotAlert {
  number: number;
  state: "open" | "fixed" | "dismissed";
  dependency: {
    package: {
      ecosystem: string;
      name: string;
    };
    manifest_path: string;
    scope: "runtime" | "development";
  };
  security_advisory: {
    severity: string;
    summary: string;
    description: string;
    cve_id?: string;
    vulnerabilities: Array<{
      package: {
        ecosystem: string;
        name: string;
      };
      vulnerable_version_range: string;
      first_patched_version?: {
        identifier: string;
      };
    }>;
  };
  security_vulnerability: {
    package: {
      ecosystem: string;
      name: string;
    };
    severity: string;
    vulnerable_version_range: string;
    first_patched_version?: {
      identifier: string;
    };
  };
  url: string;
  html_url: string;
  created_at: string;
  updated_at: string;
  dismissed_at?: string;
  dismissed_by?: {
    login: string;
    id: number;
    type: string;
  };
  dismissed_reason?: string;
  dismissed_comment?: string;
  fixed_at?: string;
}

export class SecurityProviderPermissionError extends Error {
  public provider: string;
  public originalMessage: string;

  constructor(provider: string, originalMessage: string) {
    const guidance = SecurityProviderPermissionError.getGuidance(originalMessage);
    super(`${provider} security check skipped: ${originalMessage}. ${guidance}`);
    this.name = "SecurityProviderPermissionError";
    this.provider = provider;
    this.originalMessage = originalMessage;
  }

  private static getGuidance(message: string): string {
    const lowerMessage: string = message.toLowerCase();

    const isAccessError =
      lowerMessage.includes("resource not accessible") || lowerMessage.includes("must have admin");

    const isDisabledError =
      lowerMessage.includes("not enabled") || lowerMessage.includes("disabled");

    const isMissingError = lowerMessage.includes("not found");

    if (isAccessError) {
      return "Add 'vulnerability-alerts: read' permission to your workflow or enable Dependabot alerts in repo settings.";
    }

    if (isDisabledError) {
      return "Enable Dependabot alerts in Settings > Code security and analysis.";
    }

    if (isMissingError) {
      return "Verify the repository exists and you have access, or enable Dependabot alerts.";
    }

    return "Check repository permissions and Dependabot settings.";
  }
}

import type {
  GitHubSecurityProvider,
  SnykCLIProvider,
  SocketCLIProvider,
  OSVProvider,
  SpektionProvider,
} from "./providers";
import type { PackageManagerAuditProvider } from "./providers";

export type SecurityAlerts = SecurityAlert[];
export type AsyncSecurityAlerts = Promise<SecurityAlerts>;
export type AdvisoryCvesField = Partial<Pick<SecurityAlert, "cves">>;

export type SecurityProvider =
  | GitHubSecurityProvider
  | SnykCLIProvider
  | SocketCLIProvider
  | OSVProvider
  | SpektionProvider
  | PackageManagerAuditProvider;

export type SecurityProviderFactory = (options: SecurityProviderFactoryOptions) => SecurityProvider;

export interface OSVVulnerability {
  id: string;
  summary?: string;
  details?: string;
  aliases?: string[];
  severity?: Array<{ type: string; score: string }>;
  affected?: Array<{
    package?: { name: string; ecosystem: string };
    ranges?: OSVVersionRange[];
  }>;
  references?: Array<{ type: string; url: string }>;
}

export interface OSVProviderOptions {
  root?: string;
  debug?: boolean;
  isIRLFix?: boolean;
  isIRLCatch?: boolean;
  strict?: boolean;
  retryOptions?: RetryOptions;
  cacheDir?: string;
  cacheTtl?: number;
  noCache?: boolean;
  refreshCache?: boolean;
}

export interface OSVVersionRange {
  type: string;
  events: OSVVersionEvent[];
}

export interface OSVVersionEvent {
  introduced?: string;
  fixed?: string;
  last_affected?: string;
}

export interface OSVVersionInterval {
  introduced: string;
  fixed?: string;
  lastAffected?: string;
}

export type OSVAffected = NonNullable<OSVVulnerability["affected"]>[number];

export interface OSVVersionIntervalState {
  currentIntroduced?: string;
  intervals: OSVVersionInterval[];
}

export interface OSVPackageQuery {
  package: {
    name: string;
    ecosystem: "npm";
  };
  version: string;
  page_token?: string;
}

export interface OSVPartialVulnerability {
  id: string;
}

export interface OSVBatchResult {
  vulns?: OSVVulnerability[];
}

export interface OSVBatchApiResult {
  vulns?: OSVPartialVulnerability[];
  next_page_token?: string;
}

export interface OSVSeverityVulnerability extends OSVVulnerability {
  database_specific?: { severity?: string };
}

export interface SnykVulnerability {
  id: string;
  title: string;
  description?: string;
  severity: string;
  identifiers?: { CVE?: string[] };
  packageName: string;
  version: string;
  from: string[];
  upgradePath?: Array<string | boolean>;
  isUpgradable?: boolean;
  isPatchable?: boolean;
}

export interface SnykAlertVulnerability extends SnykVulnerability {
  semver?: { vulnerable?: string | string[] };
  fixedIn?: string[];
  url?: string;
  name?: string;
}

export interface SnykResult {
  vulnerabilities: SnykVulnerability[];
  ok: boolean;
  dependencyCount: number;
  org: string;
  policy: string;
  isPrivate: boolean;
  licensesPolicy?: Record<string, unknown>;
  packageManager: string;
}

export interface SocketIssue {
  type: string;
  severity: string;
  title: string;
  description?: string;
  cve?: string;
  url?: string;
}

export interface SocketCLIProviderOptions {
  debug?: boolean;
  token?: string;
  strict?: boolean;
  execFileAsync?: ExecFileAsync;
}

export interface SocketPackage {
  name: string;
  version: string;
  issues?: SocketIssue[];
}

export interface SocketResult {
  packages: SocketPackage[];
}

export interface SetupResult {
  success: boolean;
  token?: string;
  savedToProfile?: boolean;
  usedCli?: boolean;
  message: string;
}

export interface OutputFunctions {
  log: (msg: string) => void;
  success: (msg: string) => void;
  warn: (msg: string) => void;
  error: (msg: string) => void;
  info: (msg: string) => void;
}

export interface CLIInstallOptions {
  packageName: string;
  cliCommand: string;
  debug?: boolean;
}

export interface PromptChoice {
  name: string;
  value: string;
}

export interface PromptSelection {
  choices: PromptChoice[];
  defaultChoice: string;
}

export interface PromptFunctions {
  confirm: (message: string, defaultValue?: boolean) => Promise<boolean>;
  select: (message: string, choices: PromptChoice[]) => Promise<string>;
  input: (message: string, defaultValue?: string) => Promise<string>;
  secret?: (message: string, defaultValue?: string) => Promise<string>;
}

export interface SecretPromptCharResult {
  value: string;
  output: string;
  done: boolean;
}

export interface SecretPromptSession {
  input: typeof process.stdin;
  output: typeof process.stdout;
  wasRaw: boolean;
  defaultValue: string;
  resolvePrompt: (value: string) => void;
  value: string;
  timeout?: ReturnType<typeof setTimeout>;
  onData?: (chunk: Buffer) => void;
}

export interface NpmAuditAdvisory {
  source: number;
  name: string;
  dependency: string;
  title: string;
  url: string;
  severity: string;
  cwe?: string[];
  cvss?: { score: number; vectorString?: string };
  range: string;
}

export interface NpmAuditVulnerability {
  name: string;
  severity: string;
  isDirect?: boolean;
  via?: Array<NpmAuditAdvisory | string>;
  range: string;
  fixAvailable: boolean | { name: string; version: string; isSemVerMajor: boolean };
}

export interface NpmAuditResult {
  auditReportVersion?: number;
  vulnerabilities: Record<string, NpmAuditVulnerability>;
}

export interface YarnAuditAdvisory {
  module_name: string;
  severity: string;
  title: string;
  url: string;
  cves?: string[];
  vulnerable_versions: string;
  patched_versions: string;
}

export interface YarnAuditLine {
  type: "auditAdvisory" | "auditSummary" | string;
  data: {
    advisory?: YarnAuditAdvisory;
    resolution?: { id: number; path: string; dev: boolean };
    vulnerabilities?: Record<string, number>;
  };
}

export type SecurityFixContext = {
  config: PastoralistJSON;
  inventory: SecurityPackage[];
  ranges: Map<string, string[]>;
  forceRefactor?: boolean;
  existingOverrides?: OverridesType;
  workspace?: { names: Set<string>; complete: boolean };
};
