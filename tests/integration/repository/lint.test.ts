import assert from "node:assert/strict";
import { runTestCommand } from "../../unit/scripts/utils";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import legibility from "oxlint-plugin-legibility";

const configPath = resolve(".oxlintrc.json");
const config = JSON.parse(readFileSync(configPath, "utf8"));
const executable = resolve("node_modules/.bin/oxlint");
const packageJSON = JSON.parse(readFileSync(resolve("package.json"), "utf8"));

const binary = "#!/bin/sh\necho tool-ready\n";
const fixtureTools = ["fs-lint", "shellcheck", "shellcheck-legibility", "shfmt"];
const platform = [process.platform, process.arch].join("-");
const cache = join(".cache/lint-tools", platform);

const createToolProject = (t: TestContext, contents = binary) => {
  const root = mkdtempSync(join(tmpdir(), "contributor-tools-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, "scripts/lint");
  mkdirSync(folder, { recursive: true });
  const sha256 = createHash("sha256").update(contents).digest("hex");
  const file = "fixture";
  const asset = { file, sha256 };
  const release = "example/tool/releases/download/v1";
  const tool = { release, [platform]: asset };
  const manifest = Object.fromEntries(fixtureTools.map((name) => [name, tool]));
  writeFileSync(join(folder, "tools.json"), JSON.stringify(manifest));
  writeFileSync(join(folder, "tools.ts"), readFileSync("scripts/lint/tools.ts"));
  return root;
};

const runToolSetup = (root: string, response: string, group = "all") => {
  const mock = "globalThis.fetch = async () => new Response(" + JSON.stringify(response) + ");";
  writeFileSync(join(root, "download.mjs"), mock);
  const env = Object.assign({}, process.env, { NODE_OPTIONS: "--import=./download.mjs" });
  const args = ["scripts/lint/tools.ts", group];
  const result = runTestCommand(resolve("node_modules/.bin/jiti"), args, { cwd: root, env });
  return result;
};

test("setup:tools installs executable lint tools locally and reuses verified files offline", (t) => {
  assert.equal(packageJSON.scripts["setup:tools"], "jiti scripts/lint/tools.ts");
  const root = createToolProject(t);
  const setup = runToolSetup(root, binary);
  assert.equal(setup.status, 0, setup.stderr);
  assert.equal(setup.stdout.trim(), join(root, cache));
  fixtureTools.forEach((name) => {
    const path = join(root, cache, name);
    const check = runTestCommand(path, []);
    assert.equal(check.stdout.trim(), "tool-ready");
  });
  const again = runToolSetup(root, "unexpected download");
  assert.equal(again.status, 0, again.stderr);
});

test("regular JavaScript lint includes all test files", () => {
  const args = packageJSON.scripts["lint:js:check"].split(/\s+/);
  assert.ok(args.includes("tests"));
});

test("CI runs the repository lint commands without separate tool installers", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  assert.match(workflow, /run: pnpm run lint:paths/);
  assert.match(workflow, /run: pnpm run lint:shell/);
  assert.doesNotMatch(
    workflow,
    /repository: yowainwright\/fs-lint|apt-get install --yes shellcheck/,
  );
  assert.doesNotMatch(workflow, /mvdan\/sh\/releases|shellcheck_legibility\/releases/);
});

const runLintScript = (root: string, name: string) => {
  const mock = "globalThis.fetch = async () => new Response(" + JSON.stringify(binary) + ");";
  writeFileSync(join(root, "download.mjs"), mock);
  const bin = join(root, "bin");
  mkdirSync(bin);
  fixtureTools.forEach((tool) => {
    writeFileSync(join(bin, tool), '#!/bin/sh\necho "Called global $0" >&2\nexit 3\n', {
      mode: 0o755,
    });
  });
  const PATH = [bin, resolve("node_modules/.bin"), process.env.PATH].join(":");
  const env = Object.assign({}, process.env, { NODE_OPTIONS: "--import=./download.mjs", PATH });
  const result = runTestCommand("/bin/sh", ["-c", packageJSON.scripts[name]], { cwd: root, env });
  return result;
};

test("lint:paths bootstraps and executes the local fs-lint on a fresh checkout", (t) => {
  const root = createToolProject(t);
  const script = "scripts/lint/paths.sh";
  writeFileSync(join(root, script), readFileSync(script));
  ["tests/unit", "app/tests/unit", "app/src", "src"].forEach((folder) => {
    mkdirSync(join(root, folder), { recursive: true });
  });
  writeFileSync(join(root, "tests/unit/example.test.ts"), "");
  writeFileSync(join(root, "src/example.ts"), "");
  const result = runLintScript(root, "lint:paths");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /tool-ready/);
});

test("path lint installs only fs-lint, shell lint installs only its three tools", (t) => {
  const paths = createToolProject(t);
  const shell = createToolProject(t);
  const pathSetup = runToolSetup(paths, binary, "paths");
  const shellSetup = runToolSetup(shell, binary, "shell");
  assert.equal(pathSetup.status, 0, pathSetup.stderr);
  assert.equal(shellSetup.status, 0, shellSetup.stderr);
  fixtureTools.forEach((name) => {
    const tool = join(cache, name);
    assert.equal(existsSync(join(paths, tool)), name === "fs-lint", name);
    assert.equal(existsSync(join(shell, tool)), name !== "fs-lint", name);
  });
});

test("lint:shell:check executes all three local tools without a prior setup", (t) => {
  const root = createToolProject(t);
  const script = "scripts/lint/shell.sh";
  writeFileSync(join(root, script), readFileSync(script));
  const shellConfig = "scripts/.shellcheck-legibilityrc";
  writeFileSync(join(root, shellConfig), readFileSync(shellConfig));
  mkdirSync(join(root, "tests/benchmarks"), { recursive: true });
  mkdirSync(join(root, "tests/e2e/scripts"), { recursive: true });
  const result = runLintScript(root, "lint:shell:check");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.match(/tool-ready/g)?.length, 3);
});

test("setup rejects verified fs-lint binaries with a missing loader, including cached ones", (t) => {
  const incompatible = "#!/missing/loader\n";
  const root = createToolProject(t, incompatible);
  const path = join(root, cache, "fs-lint");
  const fresh = runToolSetup(root, incompatible, "paths");
  assert.equal(fresh.status, 1);
  assert.match(fresh.stderr, /Cannot run fs-lint/);
  assert.equal(existsSync(path), false);
  writeFileSync(path, incompatible, { mode: 0o755 });
  const cached = runToolSetup(root, "unexpected download", "paths");
  assert.equal(cached.status, 1);
  assert.match(cached.stderr, /Cannot run fs-lint/);
});

test("lint tool setup rejects bad downloads and repairs modified cache entries", (t) => {
  const root = createToolProject(t);
  const path = join(root, cache, "fs-lint");
  const invalid = runToolSetup(root, "wrong file", "paths");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Checksum mismatch/);
  assert.equal(existsSync(path), false);
  writeFileSync(path, "unexpected content", { mode: 0o755 });
  const repaired = runToolSetup(root, binary, "paths");
  assert.equal(repaired.status, 0, repaired.stderr);
  assert.equal(readFileSync(path, "utf8"), binary);
});

test("strictness applies without package-script flags", () => {
  assert.equal(config.options.denyWarnings, true);
  assert.equal(config.options.maxWarnings, 0);
  assert.equal(config.options.reportUnusedDisableDirectives, "error");
});

const lintSnippet = (t: TestContext, source: string) => {
  const root = mkdtempSync(join(tmpdir(), "lint-policy-"));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const path = join(root, "index.ts");
  writeFileSync(path, source);
  const args = ["-c", configPath, "--no-ignore", "--max-warnings", "0", "--format", "json", path];
  const result = runTestCommand(executable, args);
  const parsed = JSON.parse(result.stdout);
  const codes = parsed.diagnostics.map(({ code }: { code: string }) => code);
  const { status } = result;
  const output = { status, codes };
  return output;
};

test("every legibility rule is configured as an error", () => {
  const overrides = config.overrides.map(({ rules }: { rules: object }) => rules);
  const rules = Object.assign({}, config.rules, ...overrides);
  Object.keys(legibility.rules).forEach((name) => {
    const rule = rules[`legibility/${name}`];
    const severity = Array.isArray(rule) ? rule[0] : rule;
    assert.equal(severity, "error", name);
  });
});

test("strict lint rejects functions over twenty lines", (t) => {
  const body = Array.from({ length: 21 }, () => "  work();");
  const source = ["function oversized() {"].concat(body, "}").join("\n");
  const result = lintSnippet(t, source);
  assert.equal(result.status, 1);
  assert.ok(result.codes.includes("eslint(max-lines-per-function)"));
});

test("strict lint rejects nested control flow", (t) => {
  const source = "function nested(a, b, c) { if (a) { if (b) { if (c) { work(); } } } }";
  const result = lintSnippet(t, source);
  assert.equal(result.status, 1);
  assert.ok(result.codes.includes("legibility(max-control-flow-depth)"));
});

test("strict lint requires named object values", (t) => {
  const result = lintSnippet(t, "export const options = { timeout: readTimeout() };");
  assert.equal(result.status, 1);
  assert.ok(result.codes.includes("legibility(no-computed-values)"));
});

test("strict lint accepts a short function with explicit values", (t) => {
  const result = lintSnippet(
    t,
    "export const double = (value: number) => { const total = value * 2; return total; };",
  );
  assert.equal(result.status, 0);
  assert.deepEqual(result.codes, []);
});
