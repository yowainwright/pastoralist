import type { PastoralistJSON } from "../../types";
import type { NativeProject } from "../types";

export type PythonManager = "uv" | "pdm" | "pip" | "conda" | "pixi" | "poetry" | "pipenv" | "hatch";
export type PythonDeclarationKind = "override" | "constraint" | "pin" | "source";
export type PythonDeclaration = {
  name: string;
  value: string;
  kind: PythonDeclarationKind;
  source: string;
  scope: string;
  ecosystem: "PyPI" | "Conda";
};
export type NativeDeclaration = PythonDeclaration & {
  manager: PythonManager;
  root?: string;
  inputs?: string[];
};
export type PythonProject = { config: PastoralistJSON; nativeProject: NativeProject };
