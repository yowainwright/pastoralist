import { dirname, resolve } from "node:path";
import {
  bazelWorkspaceRoot,
  detectBazelProject,
  loadBazelProject,
  resolveBazelInput,
} from "./bazel";
import { detectGradleProject, loadGradleProject } from "./gradle";
import { detectMavenProject, loadMavenProject } from "./maven";
import {
  GRADLE_BUILD_FILENAMES,
  GRADLE_SETTINGS_FILENAMES,
  MAVEN_MANIFEST_FILENAME,
} from "./constants";
import type { JavaManager, JavaProject } from "./types";
import { isRegularFile, javaInputManager } from "./utils";

export { isJavaInput, javaInputManager } from "./utils";
export type { JavaDeclaration, JavaManager, JavaProject } from "./types";

type JavaLoader = (path: string, root?: string) => JavaProject;

const JAVA_LOADERS: Record<JavaManager, JavaLoader> = {
  maven: loadMavenProject,
  gradle: loadGradleProject,
  bazel: loadBazelProject,
};

const JAVA_DETECTORS: Record<JavaManager, (root: string) => boolean> = {
  maven: detectMavenProject,
  gradle: detectGradleProject,
  bazel: detectBazelProject,
};

const GRADLE_MANIFESTS = GRADLE_BUILD_FILENAMES.concat(GRADLE_SETTINGS_FILENAMES);

const firstExisting =
  (files: readonly string[]) =>
  (root: string): string | undefined => {
    const filename = files.find((file) => isRegularFile(resolve(root, file)));
    if (!filename) return undefined;
    const input = resolve(root, filename);
    return input;
  };

const resolveMavenInput = firstExisting([MAVEN_MANIFEST_FILENAME]);
const resolveGradleInput = firstExisting(GRADLE_MANIFESTS);
const JAVA_INPUTS: Record<JavaManager, (root: string) => string | undefined> = {
  maven: resolveMavenInput,
  gradle: resolveGradleInput,
  bazel: resolveBazelInput,
};

export const loadJavaProject = (path: string, root?: string): JavaProject => {
  const manager = javaInputManager(path);
  if (!manager) throw new Error(`Unsupported Java build input at ${path}`);
  const loader = JAVA_LOADERS[manager];
  const project = loader(path, root);
  return project;
};

export const detectJavaManagers = (root: string): JavaManager[] => {
  const managers = Object.keys(JAVA_DETECTORS) as JavaManager[];
  const detected = managers.filter((manager) => JAVA_DETECTORS[manager](root));
  return detected;
};

export const resolveJavaInput = (root: string): string | undefined => {
  const managers = detectJavaManagers(root);
  if (managers.length === 0) return undefined;
  if (managers.length > 1)
    throw new Error(
      `Ambiguous Java build tools: ${managers.join(", ")}. Select an unambiguous build input with --path.`,
    );
  const [manager] = managers;
  const input = JAVA_INPUTS[manager](root);
  return input;
};

export const javaInputRoot = (path: string): string => {
  const input = resolve(path);
  const bazel = javaInputManager(input) === "bazel";
  if (bazel) {
    const root = bazelWorkspaceRoot(input);
    return root;
  }
  const directory = dirname(input);
  return directory;
};
