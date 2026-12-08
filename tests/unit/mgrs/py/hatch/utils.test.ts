import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "smol-toml";
import { readHatchDeclarations } from "../../../../../src/mgrs/py/hatch/utils";

test("hatch: retains subdirectories on local path sources", () => {
  const settings = parse(
    '[sources]\nfoo={path="./monorepo",subdirectory="packages/foo",editable=false}\n',
  );
  const declarations = readHatchDeclarations(settings, "hatch.toml");
  assert.equal(declarations.length, 1);
  assert.deepEqual(JSON.parse(declarations[0].value), {
    editable: false,
    path: "./monorepo",
    subdirectory: "packages/foo",
  });
});

test("hatch: source inheritance retains scope", () => {
  const settings = parse(
    '[sources]\nfoo="./foo"\nbar={index="https://example.com/simple"}\n[envs.test.sources]\nfoo={git="https://example.com/foo", branch="main"}\n[envs.isolated]\ndetached=true\n',
  );
  const declarations = readHatchDeclarations(settings, "hatch.toml");
  assert.deepEqual(
    declarations.map((entry) => entry.scope),
    ["environment:default", "environment:default", "environment:test", "environment:test"],
  );
  assert.match(
    declarations.find((entry) => entry.name === "foo" && entry.scope === "environment:test")
      ?.value ?? "",
    /git/,
  );
});

test("hatch: rejects unresolved source contexts and inheritance cycles", () => {
  assert.throws(
    () => readHatchDeclarations(parse('[sources]\nfoo="{env:HOME}/foo"'), "hatch.toml"),
    /context/i,
  );
  assert.throws(
    () =>
      readHatchDeclarations(parse('[envs.a]\ntemplate="b"\n[envs.b]\ntemplate="a"'), "hatch.toml"),
    /cycle/i,
  );
});
