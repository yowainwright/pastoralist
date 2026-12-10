import { readFileSync } from "node:fs";
import { readNativeYaml } from "../../conda/utils";
import { pixiTable } from "../utils";

type PixiReference = { pypi?: string; conda?: string };

export const readPixiSnapshot = (path: string) => {
  const content = readFileSync(path, "utf8");
  const lock = readNativeYaml(content);
  if (lock.version !== 7) throw new Error("Unsupported Pixi lock format; expected version 7");
  if (!Array.isArray(lock.packages)) throw new Error("Missing Pixi package snapshots");
  const { length: packageCount } = lock.packages;
  const entries = Object.entries(pixiTable(lock.environments)).flatMap(pixiEnvironmentScopes);
  const scopes = Object.fromEntries(entries);
  const snapshot = { packageCount, scopes };
  return snapshot;
};

const pixiEnvironmentScopes = ([environment, value]: [string, unknown]): Array<
  [string, PixiReference[]]
> => {
  const platforms = Object.entries(pixiTable(pixiTable(value).packages));
  const entries = platforms.map(([platform, input]): [string, PixiReference[]] => {
    const scope = `environment:${environment}; platform:${platform}`;
    const references = readPixiReferences(input);
    const entry: [string, PixiReference[]] = [scope, references];
    return entry;
  });
  return entries;
};

const readPixiReferences = (value: unknown): PixiReference[] => {
  if (!Array.isArray(value)) throw new Error("Invalid Pixi environment package references");
  const references = value.map((input): PixiReference => {
    const reference = pixiTable(input);
    const source = reference.pypi ?? reference.conda;
    if (typeof source !== "string") throw new Error("Invalid Pixi native source identity");
    const pypi = typeof reference.pypi === "string";
    const entry = pypi ? { pypi: source } : { conda: source };
    return entry;
  });
  return references;
};
