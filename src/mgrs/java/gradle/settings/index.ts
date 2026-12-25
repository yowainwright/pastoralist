import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import {
  checkStatementEnd,
  interpolateGradle,
  isGuarded,
  isSymbol,
  isWord,
  parseGradleScript,
  requiredArguments,
  type GradleScript,
} from "../utils";

type GradleDirectory = { name: string; directory: string; parentName: string; implicit: boolean };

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
  const { name, projects } = readSettings(content, root, settings);
  const children = projects.map((project) => childBuild(project, limit));
  const empty = !build && !children.some((child) => child.path);
  if (empty) throw new Error("No Gradle build files found");
  const result = { root, limit, settings, build, name, children };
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

const childBuild = (project: GradleDirectory, limit: string) => {
  const required = !project.implicit || existsSync(project.directory);
  if (required) checkGradlePath(project.directory, limit);
  const path = findFile(project.directory, BUILDS);
  const child = Object.assign({}, project, { path });
  return child;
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

const readSettings = (content: string, root: string, settings?: string) => {
  const script = parseGradleScript(content, settings);
  const directories = new Map<string, GradleDirectory>();
  let name = basename(root);
  script.tokens.forEach((token, index) => {
    checkBuildFileName(script, index);
    if (isWord(token, "setProjectDir")) throw new Error("Unsupported Gradle setProjectDir");
    if (isWord(token, "include")) includeProjects(script, index, root, directories);
    if (isWord(token, "projectDir")) setLocation(script, index, root, directories);
    if (isWord(token, "rootProject")) name = rootName(script, index) ?? name;
  });
  const projects = Array.from(directories.values());
  const result = { name, projects };
  return result;
};

const includeProjects = (
  script: GradleScript,
  index: number,
  root: string,
  directories: Map<string, GradleDirectory>,
) => {
  checkSetting(script, index);
  const { values, next } = requiredArguments(script, index);
  checkStatementEnd(script, next);
  values.forEach((path) => includeProject(root, directories, path.replace(/^:/, "")));
};

const checkBuildFileName = ({ tokens }: GradleScript, index: number) => {
  const token = tokens[index];
  const assignment = isWord(token, "buildFileName") && isSymbol(tokens[index + 1], "=");
  const changed = assignment && !isSymbol(tokens[index + 2], "=");
  const setter = isWord(token, "setBuildFileName");
  const custom = changed || setter;
  if (custom) throw new Error("Unsupported Gradle buildFileName assignment");
};

const includeProject = (root: string, directories: Map<string, GradleDirectory>, value: string) => {
  const parts = value.split(":");
  let parentName = "";
  parts.forEach((part) => {
    const invalid = ["", ".", ".."].includes(part) || /[\\/]/.test(part);
    if (invalid) throw new Error(`Invalid Gradle project: ${value}`);
    const name = parentName ? `${parentName}:${part}` : part;
    const existing = directories.get(name);
    const parent = directories.get(parentName)?.directory ?? root;
    const directory = existing?.directory ?? resolve(parent, part);
    const implicit = name !== value && existing?.implicit !== false;
    directories.set(name, { name, directory, parentName, implicit });
    parentName = name;
  });
};

const setLocation = (
  script: GradleScript,
  index: number,
  root: string,
  directories: Map<string, GradleDirectory>,
) => {
  const { tokens } = script;
  if (!isSymbol(tokens[index + 1], "=")) return;
  const { id, location } = projectLocation(script, index);
  const name = id.replace(/^:/, "");
  const project = directories.get(name);
  if (!project) throw new Error(`Unknown Gradle project: ${id}`);
  const directory = resolve(root, location);
  const mapped = Object.assign({}, project, { directory, implicit: false });
  directories.set(name, mapped);
};

const projectLocation = (script: GradleScript, index: number) => {
  const { tokens } = script;
  const project = isWord(tokens[index - 5], "project") && isSymbol(tokens[index - 1], ".");
  const file = isWord(tokens[index + 2], "file");
  const supported = project && file;
  if (!supported) throw new Error("Unsupported Gradle projectDir assignment");
  checkSetting(script, index - 5);
  const [id] = requiredArguments(script, index - 5).values;
  const { values, next } = requiredArguments(script, index + 2);
  checkStatementEnd(script, next);
  if (values.length !== 1) throw new Error("Unsupported Gradle projectDir arguments");
  const [location] = values;
  if (isAbsolute(location)) throw new Error("Expected relative Gradle projectDir");
  const result = { id, location };
  return result;
};

const rootName = (script: GradleScript, index: number) => {
  const { tokens } = script;
  const name = isSymbol(tokens[index + 1], ".") && isWord(tokens[index + 2], "name");
  const assignment = name && isSymbol(tokens[index + 3], "=");
  if (!assignment) return undefined;
  checkSetting(script, index);
  const value = tokens[index + 4];
  if (value?.type !== "string") throw new Error("Unresolved Gradle project name");
  checkStatementEnd(script, index + 5);
  const projectName = interpolateGradle(value, {});
  return projectName;
};

const checkSetting = (script: GradleScript, index: number) => {
  let start = index;
  while (isSymbol(script.tokens[start - 1], ".")) start -= 2;
  const nested = script.blocks[index].length > 0;
  const conditional = nested || isGuarded(script, start);
  if (conditional) throw new Error("Unsupported Gradle conditional or deferred settings");
};
