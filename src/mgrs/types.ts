import type { PastoralistJSON, SecurityPackage } from "../types";
import type { PythonDeclaration, PythonManager } from "./py/types";
import type {
  DependencyManifest,
  DependencyDiagnosticReporter,
  ResolvedDependencyGraph,
  DependencyTracking,
} from "../core/dep-tracker";

export type NativeManager = PythonManager | "maven" | "go" | "cargo";
export type MavenDeclaration = {
  name: string;
  value: string;
  kind: "override" | "constraint";
  source: string;
  scope: string;
  ecosystem: "Maven";
};
export type GoDeclaration = {
  name: string;
  value: string;
  kind: "override";
  source: string;
  scope: string;
  ecosystem: "Go";
};
export type CargoDeclaration = Omit<GoDeclaration, "ecosystem"> & { ecosystem: "Cargo" };
export type EcosystemDeclaration =
  | PythonDeclaration
  | MavenDeclaration
  | GoDeclaration
  | CargoDeclaration;
export type NativeDeclaration = EcosystemDeclaration & {
  manager: NativeManager;
  root?: string;
  inputs?: string[];
};

export type NativeProject = {
  manager: NativeManager;
  tracking: DependencyTracking;
  packageCount: number;
  declarations?: EcosystemDeclaration[];
  manifests?: DependencyManifest[];
  declarationOwners?: ReadonlyMap<string, ReadonlySet<DependencyManifest>>;
  declarationDependents?: ReadonlyMap<string, Record<string, string>>;
  root?: string;
  sources?: string[];
  input?: string;
  capability?: string;
};

export type PackageManager = "npm" | "yarn" | "pnpm" | "bun";
export type OverrideField = "resolutions" | "overrides" | "pnpm";
export type PackageManagerPin = SecurityPackage & {
  manifestField: "packageManager" | "devEngines.packageManager";
};
export type UnresolvedPackageManagerPin = Pick<PackageManagerPin, "name" | "manifestField"> & {
  specifier: string;
};
export type DependencyTree = Record<string, string>;
export type DependencyGraph = Record<string, string[]>;

export type DependencyGraphState = {
  currentPackage?: string;
  inDependencies: boolean;
};

export type ResolverConfigGuard = {
  path: string;
} & ({ pattern: RegExp } | { isUnsafe: (content: string) => boolean });

export type RemovalConfig = {
  args: string[];
  paths: string[];
  executablePaths?: string[];
  guards?: ResolverConfigGuard[];
  env?: Record<string, string>;
};

export type JsManager = {
  name: PackageManager;
  detectFiles: readonly string[];
  lockfiles: readonly string[];
  overrideField: OverrideField;
  readTree: (root: string) => DependencyTree | undefined;
  readGraph: (root: string) => DependencyGraph | undefined;
  readResolvedGraph: (
    root: string,
    manifests: DependencyManifest[],
    report?: DependencyDiagnosticReporter,
  ) => ResolvedDependencyGraph | undefined;
  readPackages: (root: string) => SecurityPackage[] | undefined;
  readToolchainPackage?: (specifier: string, root?: string) => SecurityPackage | undefined;
  countPackages: (root: string) => number;
  resolveOverridePath?: (config: PastoralistJSON, manifestPath: string) => string | undefined;
  stageWorkspace?: (
    projectRoot: string,
    removalRoot: string,
    config: PastoralistJSON,
  ) => void | Promise<void>;
  removal: RemovalConfig;
};

export type DependencyGroups = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

export type ManifestResolver = (
  manifest: DependencyManifest,
  name: string,
  range: string,
) => string;

export type YarnPackage = {
  id: string;
  name: string;
  selectors: string[];
  dependencies: Record<string, string>;
};
