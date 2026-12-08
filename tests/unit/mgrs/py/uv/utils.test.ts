import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "smol-toml";
import { readUvDeclarations } from "../../../../../src/mgrs/py/uv/utils";

const combinedSources =
  '[tool.uv.sources]\ndemo=[{index="cpu",extra="cpu",marker="sys_platform == \'linux\'"},{index="gpu",extra="gpu",marker="sys_platform == \'linux\'"}]';
const distinctSelectors =
  '[tool.uv.sources]\ndemo=[{index="optional",extra="dev"},{index="development",group="dev"}]';
const duplicateSources =
  '[tool.uv.sources]\ndemo=[{index="one",extra="cpu",marker="sys_platform == \'linux\'"},{index="two",extra="cpu",marker="sys_platform == \'linux\'"}]';

[true, false].forEach((packageFlag) => {
  test(`uv: retains the package=${packageFlag} flag on local sources`, () => {
    const document = parse(
      `[tool.uv]\noverride-dependencies=["demo==2"]\n[tool.uv.sources]\nbar={path="./bar",package=${packageFlag}}\n`,
    );
    const declarations = readUvDeclarations(document, "pyproject.toml");
    assert.equal(declarations[0].kind, "override");
    assert.equal(declarations[0].value, "==2");
    const source = declarations[1];
    assert.equal(source.kind, "source");
    assert.deepEqual(JSON.parse(source.value), { package: packageFlag, path: "./bar" });
  });
});

test("uv: rejects a non-boolean package flag", () => {
  const document = parse('[tool.uv.sources]\nbar={path="./bar",package="false"}');
  assert.throws(() => readUvDeclarations(document, "pyproject.toml"), /source shape/);
});

test("uv: source scopes retain extras combined with platform markers", () => {
  const declarations = readUvDeclarations(parse(combinedSources), "pyproject.toml");
  const scopes = declarations.map(({ scope }) => JSON.parse(scope));
  assert.deepEqual(scopes, [
    { extra: "cpu", marker: "sys_platform == 'linux'" },
    { extra: "gpu", marker: "sys_platform == 'linux'" },
  ]);
});

test("uv: extra and group selectors retain distinct identities", () => {
  const declarations = readUvDeclarations(parse(distinctSelectors), "pyproject.toml");
  const scopes = declarations.map(({ scope }) => JSON.parse(scope));
  assert.deepEqual(scopes, [{ extra: "dev" }, { group: "dev" }]);
});

test("uv: identical source selectors remain ambiguous", () => {
  const document = parse(duplicateSources);
  assert.throws(() => readUvDeclarations(document, "pyproject.toml"), /ambiguous scope/);
});
