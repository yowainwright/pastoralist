import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import manifest from "./tools.json" with { type: "json" };

type Asset = {
  file: string;
  sha256: string;
  binarySha256?: string;
};

type Tool = {
  release: string;
  member?: string;
  [platform: `${string}-${string}`]: Asset | undefined;
};

const tools: Record<string, Tool> = manifest;
const platform = `${process.platform}-${process.arch}` as const;
const cache = resolve(".cache/lint-tools", platform);

const matches = (bytes: Buffer, expected: string): boolean => {
  const digest = createHash("sha256").update(bytes).digest("hex");
  const valid = digest === expected;
  return valid;
};

const verifyRuntime = (name: string, path: string): void => {
  if (name !== "fs-lint") return;
  try {
    execFileSync(path, ["--version"], { stdio: "ignore", timeout: 5000 });
  } catch {
    const linux = process.platform === "linux";
    const hint = linux ? " Use a glibc 2.34+ system such as Debian Bookworm." : "";
    throw new Error("Cannot run fs-lint on " + platform + "." + hint);
  }
};

const installed = (name: string, path: string, expected: string): boolean => {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isFile()) return false;
  const executable = info.mode & 0o100;
  if (!executable) return false;
  const valid = matches(readFileSync(path), expected);
  if (valid) verifyRuntime(name, path);
  return valid;
};

const download = async (tool: Tool, asset: Asset): Promise<Buffer> => {
  const url = ["https://github.com", tool.release, asset.file].join("/");
  const signal = AbortSignal.timeout(60000);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("HTTP " + response.status + " downloading " + url);
  const input = Buffer.from(await response.arrayBuffer());
  if (!matches(input, asset.sha256)) throw new Error("Checksum mismatch for " + asset.file);
  if (!tool.member) return input;
  const maxBuffer = 96 * 1024 * 1024;
  const binary = execFileSync("tar", ["-xzOf", "-", tool.member], { input, maxBuffer });
  const valid = asset.binarySha256 && matches(binary, asset.binarySha256);
  if (!valid) throw new Error("Checksum mismatch for " + tool.member);
  return binary;
};

const install = async (name: string): Promise<void> => {
  const tool = tools[name];
  const asset = tool[platform];
  if (!asset) throw new Error("Unsupported platform for " + name + " on " + platform);
  const path = join(cache, name);
  const checksum = asset.binarySha256 ?? asset.sha256;
  if (installed(name, path, checksum)) return;
  process.stderr.write("Installing " + asset.file + "\n");
  const binary = await download(tool, asset);
  const staging = mkdtempSync(join(cache, ".install-"));
  try {
    const file = join(staging, name);
    writeFileSync(file, binary, { mode: 0o755 });
    verifyRuntime(name, file);
    renameSync(file, path);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
};

const selectTools = (group = "all"): string[] => {
  const names = Object.keys(tools);
  if (group === "all") return names;
  const pathTools = ["fs-lint"];
  if (group === "paths") return pathTools;
  if (group !== "shell") throw new Error("Expected paths, shell or all");
  const shellTools = names.filter((name) => name !== "fs-lint");
  return shellTools;
};

const errorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    const { message } = error;
    return message;
  }
  const message = String(error);
  return message;
};

try {
  const names = selectTools(process.argv[2]);
  mkdirSync(cache, { recursive: true });
  const results = await Promise.allSettled(names.map(install));
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
  process.stdout.write(cache + "\n");
} catch (error) {
  const message = errorMessage(error);
  process.stderr.write("Lint tool setup failed. " + message + "\n");
  process.exitCode = 1;
}
