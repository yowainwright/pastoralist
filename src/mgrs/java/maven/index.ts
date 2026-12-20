import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { DependencyManifest } from "../../../core/dep-tracker";
import { JAVA_MAX_INCLUDE_DEPTH } from "../constants";
import type { JavaManager, JavaProject } from "../types";
import { createJavaProject } from "../utils";
import {
  pomDeclarations,
  pomDependencies,
  pomIdentity,
  pomModules,
  readPomDocument,
  type PomDocument,
  type PomModule,
} from "./utils";

export const loadMavenProject = (path: string, root = dirname(path)): JavaProject => {
  const manifest = resolve(path);
  const selected = { path: manifest, scope: "" };
  const documents = readMavenReactor(selected, root, []);
  const declarations = documents.flatMap((document) => pomDeclarations(document));
  const manifests = documents.map((document) => pomManifest(document));
  const sources = documents.map((document) => document.source);
  const { name, version } = pomIdentity(documents[0]);
  const manager: JavaManager = "maven";
  const fields = { path, root, manager, name, version };
  const input = Object.assign(fields, { declarations, manifests, sources });
  const project = createJavaProject(input);
  return project;
};

const readMavenReactor = (module: PomModule, root: string, stack: string[]): PomDocument[] => {
  const real = realpathSync(module.path);
  if (stack.includes(real)) throw new Error("Maven module cycle");
  const tooDeep = stack.length >= JAVA_MAX_INCLUDE_DEPTH;
  if (tooDeep) throw new Error(`Maven module depth exceeds ${JAVA_MAX_INCLUDE_DEPTH}`);
  const document = readPomDocument(module, root);
  const nested = stack.concat(real);
  const modules = pomModules(document).flatMap((child) => readMavenReactor(child, root, nested));
  const documents = [document].concat(modules);
  return documents;
};

const pomManifest = (document: PomDocument): DependencyManifest => {
  const { name } = pomIdentity(document);
  const dependencies = pomDependencies(document);
  const { path } = document;
  const manifest = { path, name, dependencies };
  return manifest;
};
