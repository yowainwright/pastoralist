import { accessSync, constants, statSync } from "node:fs";
import { resolve } from "node:path";

const isExecutable = (file: string): boolean => {
  const path = String(file);
  try {
    accessSync(path, constants.X_OK);
    const stats = statSync(path);
    const regular = stats.isFile();
    return regular;
  } catch {
    return false;
  }
};

export const findCargoExecutable = (program: string, directories: string[]): string | undefined => {
  const windows = process.platform === "win32";
  const name = windows ? `${program}.exe` : program;
  for (const directory of directories) {
    const file = resolve(directory, name);
    if (isExecutable(file)) return file;
  }
  return undefined;
};

export const cargoSourceIdentity = (value: string): string => {
  const url = value.replace(/^(?:git|registry|sparse)\+/, "");
  const base = url.split(/[?#]/, 1)[0].replace(/\/$/, "");
  const crates =
    base === "https://github.com/rust-lang/crates.io-index" || base === "https://index.crates.io";
  const identity = crates ? "crates-io" : base.replace(/\.git$/, "");
  return identity;
};
