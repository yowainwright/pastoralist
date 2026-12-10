import type { DependencyManifest } from "../../../../core/dep-tracker";

export type PdmPackage = {
  id: string;
  name: string;
  version: string;
  extras: string;
  conditional: boolean;
  url: unknown;
  dependencies: string[];
  auditDependencies?: string[];
};

export type PdmTrackingInput = {
  manifest: DependencyManifest;
  requirements: string[];
  overrides: Record<string, string>;
  lockfile: string;
};

export type PdmGraphContext = {
  index: Map<string, PdmPackage[]>;
  overrides: Record<string, string>;
};
