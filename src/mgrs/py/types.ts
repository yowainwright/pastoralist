import type { PastoralistJSON } from "../../types";
import type { NativeProject } from "../types";

export type { NativeDeclaration } from "../types";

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
export type PythonProject = { config: PastoralistJSON; nativeProject: NativeProject };
