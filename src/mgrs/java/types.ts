import type { PastoralistJSON } from "../../types";
import type { DependencyManifest, DependencyTracking } from "../../core/dep-tracker";
import type { NativeProject } from "../types";

export type JavaManager = "maven" | "gradle" | "bazel";
export type JavaDeclarationKind = "override" | "constraint" | "pin" | "source";
export type JavaDeclaration = {
  name: string;
  value: string;
  kind: JavaDeclarationKind;
  source: string;
  scope: string;
  ecosystem: "Maven";
};
export type JavaProject = { config: PastoralistJSON; nativeProject: NativeProject };

export type MavenCoordinate = {
  group: string;
  artifact: string;
  version: string;
  packaging?: string;
  classifier?: string;
};

export type JavaProjectInput = {
  path: string;
  root: string;
  manager: JavaManager;
  declarations: JavaDeclaration[];
  manifests: DependencyManifest[];
  sources: string[];
  tracking?: DependencyTracking;
  packageCount?: number;
  name?: string;
  version?: string;
};
