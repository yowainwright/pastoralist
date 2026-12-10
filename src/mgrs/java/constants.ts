export const MAVEN_MANIFEST_FILENAME = "pom.xml";
export const GRADLE_BUILD_FILENAMES: readonly string[] = ["build.gradle", "build.gradle.kts"];
export const GRADLE_SETTINGS_FILENAMES: string[] = ["settings.gradle", "settings.gradle.kts"];
export const BAZEL_MODULE_FILENAME = "MODULE.bazel";
export const BAZEL_WORKSPACE_FILENAMES: readonly string[] = [
  "WORKSPACE",
  "WORKSPACE.bazel",
  "WORKSPACE.bzlmod",
];
export const BAZEL_ROOT_FILENAMES: readonly string[] = [BAZEL_MODULE_FILENAME, "REPO.bazel"].concat(
  BAZEL_WORKSPACE_FILENAMES,
);
export const JAVA_ECOSYSTEM = "Maven" as const;
export const JAVA_MAX_INCLUDE_DEPTH = 50;
