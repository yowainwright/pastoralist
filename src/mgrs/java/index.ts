import { dirname, resolve } from "node:path";
import { bazelWorkspaceRoot, loadBazelProject } from "./bazel";
import { loadGradleProject } from "./gradle";
import { loadMavenProject } from "./maven";
import type { JavaManager, JavaProject } from "./types";
import { javaInputManager } from "./utils";

export { isJavaInput, javaInputManager } from "./utils";
export type { JavaDeclaration, JavaManager, JavaProject } from "./types";

type JavaLoader = (path: string, root?: string) => JavaProject;

const JAVA_LOADERS: Record<JavaManager, JavaLoader> = {
  maven: loadMavenProject,
  gradle: loadGradleProject,
  bazel: loadBazelProject,
};

export const loadJavaProject = (path: string, root?: string): JavaProject => {
  const manager = javaInputManager(path);
  if (!manager) throw new Error(`Unsupported Java build input at ${path}`);
  const loader = JAVA_LOADERS[manager];
  const project = loader(path, root);
  return project;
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
