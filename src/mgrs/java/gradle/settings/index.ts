import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import {
  isSymbol,
  isWord,
  parseGradleScript,
  requiredArguments,
  type GradleScript,
} from "../utils";

const BUILDS = ["build.gradle", "build.gradle.kts"];
const SETTINGS = ["settings.gradle", "settings.gradle.kts"];

export const isGradleInput = (path: string): boolean => {
  const name = basename(path);
  const supported = BUILDS.includes(name) || SETTINGS.includes(name);
  return supported;
};

export const gradleFiles = (path: string, boundary: string) => {
  const selected = resolve(path);
  const root = dirname(selected);
  const limit = realpathSync(boundary);
  checkGradlePath(root, limit);
  checkGradlePath(selected, limit);
  const fromSettings = SETTINGS.includes(basename(selected));
  const settings = fromSettings ? selected : findFile(root, SETTINGS);
  const build = fromSettings ? findFile(root, BUILDS) : selected;
  const content = settings ? readGradleFile(settings, limit) : "";
  const { name, projects } = readSettings(content, root);
  const children = projects.flatMap((project) => childBuild(project, limit));
  const input = basename(build ?? selected);
  const empty = !build && !children.length;
  if (empty) throw new Error("No Gradle build files found");
  const result = { root, limit, settings, build, name, children, input };
  return result;
};

export const readGradleFile = (path: string, limit: string) => {
  checkGradlePath(path, limit);
  const filename = String(path);
  const file = statSync(filename);
  if (!file.isFile()) throw new Error(`Expected Gradle file at ${path}`);
  const data = readFileSync(filename, "utf8");
  return data;
};

const childBuild = (project: { name: string; directory: string }, limit: string) => {
  const { directory, name } = project;
  checkGradlePath(directory, limit);
  const path = findFile(directory, BUILDS);
  const builds = path ? [{ path, name }] : [];
  return builds;
};

const checkGradlePath = (path: string, limit: string) => {
  const local = relative(limit, realpathSync(path));
  const outside = local === ".." || local.startsWith(`..${sep}`) || isAbsolute(local);
  if (outside) throw new Error(`Gradle path outside project root: ${path}`);
};

const findFile = (directory: string, names: string[]) => {
  const name = names.find((file) => existsSync(resolve(directory, file)));
  if (!name) return undefined;
  const path = resolve(directory, name);
  return path;
};

const readSettings = (content: string, root: string) => {
  const script = parseGradleScript(content);
  const locations = new Map<string, string>();
  const empty: string[] = [];
  let name = basename(root);
  script.tokens.forEach((token, index) => {
    if (isWord(token, "projectDir")) setLocation(script, index, locations);
    if (isWord(token, "rootProject")) name = rootName(script, index) ?? name;
  });
  const paths = script.tokens.flatMap((token, index) => {
    if (!isWord(token, "include")) return empty;
    const { values } = requiredArguments(script, index);
    return values;
  });
  const includes = new Set(paths.flatMap(projectPaths));
  const projects = projectDirectories(root, includes, locations);
  const result = { name, projects };
  return result;
};

const projectPaths = (value: string) => {
  const parts = value.replace(/^:/, "").split(":");
  const paths = parts.map((part, index) => {
    const invalid = ["", ".", ".."].includes(part) || /[\\/]/.test(part);
    if (invalid) throw new Error(`Invalid Gradle project: ${value}`);
    const path = parts.slice(0, index + 1).join(":");
    return path;
  });
  return paths;
};

const setLocation = (script: GradleScript, index: number, locations: Map<string, string>) => {
  const { tokens } = script;
  if (!isSymbol(tokens[index + 1], "=")) return;
  const project = isWord(tokens[index - 5], "project") && isSymbol(tokens[index - 1], ".");
  const file = isWord(tokens[index + 2], "file");
  const supported = project && file;
  if (!supported) throw new Error("Unsupported Gradle projectDir assignment");
  const [id] = requiredArguments(script, index - 5).values;
  const [location] = requiredArguments(script, index + 2).values;
  if (isAbsolute(location)) throw new Error("Expected relative Gradle projectDir");
  locations.set(id.replace(/^:/, ""), location);
};

const rootName = (script: GradleScript, index: number) => {
  const { tokens } = script;
  const name = isSymbol(tokens[index + 1], ".") && isWord(tokens[index + 2], "name");
  const assignment = name && isSymbol(tokens[index + 3], "=");
  if (!assignment) return undefined;
  const value = tokens[index + 4];
  if (value?.type !== "string") throw new Error("Unresolved Gradle project name");
  const { value: projectName } = value;
  return projectName;
};

const projectDirectories = (
  root: string,
  includes: Set<string>,
  locations: Map<string, string>,
) => {
  const directories = new Map<string, string>();
  const projects = Array.from(includes, (name) => {
    const parts = name.split(":");
    const child = parts.at(-1)!;
    const parent = directories.get(parts.slice(0, -1).join(":")) ?? root;
    const location = locations.get(name);
    const directory = location ? resolve(root, location) : resolve(parent, child);
    directories.set(name, directory);
    const project = { name, directory };
    return project;
  });
  return projects;
};
