import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "smol-toml";
import { readPixiDeclarations } from "../../../../../src/mgrs/py/pixi/utils";

const workspaceOverrides =
  '[workspace]\nplatforms=["linux-64"]\n[workspace.pypi-options.dependency-overrides]\ndemo="==1"\n[environments.isolated]\nno-default-feature=true\n';
const workspaceFeatureOverrides =
  '[workspace.pypi-options.dependency-overrides]\ndemo="==1"\nother="==4"\n[pypi-options.dependency-overrides]\ndemo="==2"\n[feature.dev.pypi-options.dependency-overrides]\ndemo="==3"\n[environments]\ndev=["dev"]\n';

["pixi.toml", "pyproject.toml"].forEach((source) => {
  test(`pixi: workspace overrides apply without the default feature in ${source}`, () => {
    const settings = parse(workspaceOverrides);
    const tool = { pixi: settings };
    const nested = { tool };
    const standalone = source === "pixi.toml";
    const document = standalone ? settings : nested;
    const declarations = readPixiDeclarations(document, source);
    const values = declarations.map(({ scope, value }) => [scope, value]);
    assert.deepEqual(values, [
      ["environment:default; platform:linux-64", "==1"],
      ["environment:isolated; platform:linux-64", "==1"],
    ]);
  });
});

test("pixi: feature overrides take precedence over workspace overrides", () => {
  const document = parse(workspaceFeatureOverrides);
  const declarations = readPixiDeclarations(document, "pixi.toml");
  const values = declarations.map(({ scope, name, value }) => [scope, name, value]);
  assert.deepEqual(values, [
    ["environment:default", "demo", "==2"],
    ["environment:default", "other", "==4"],
    ["environment:dev", "demo", "==3"],
    ["environment:dev", "other", "==4"],
  ]);
});

["subdir", "platform"].forEach((field) => {
  test(`pixi: named platform tables retain feature scopes using ${field}`, () => {
    const document = parse(
      `[workspace]\nplatforms=[{name="linux-cuda",${field}="linux-64",cuda="12"},"osx-arm64"]\n[feature.cuda]\nplatforms=["linux-cuda"]\n[feature.cuda.pypi-options.dependency-overrides]\ndemo="==1"\n[environments]\ngpu=["cuda"]\n`,
    );
    const declarations = readPixiDeclarations(document, "pixi.toml");
    const values = declarations.map(({ scope, value }) => [scope, value]);
    assert.deepEqual(values, [["environment:gpu; platform:linux-cuda", "==1"]]);
  });
});

test("pixi: feature order selects effective values", () => {
  const document = parse(
    '[pypi-options.dependency-overrides]\nnumpy=">=2.1.0"\n[feature.dev.pypi-options.dependency-overrides]\nnumpy="==2.0.0"\n[feature.outdated.pypi-options.dependency-overrides]\nnumpy="==1.21.0"\n[environments]\nconflict_a=["outdated","dev"]\nconflict_b=["dev","outdated"]\n',
  );
  const declarations = readPixiDeclarations(document, "pixi.toml");
  const values = Object.fromEntries(declarations.map(({ scope, value }) => [scope, value]));
  assert.equal(values["environment:conflict_a"], "==1.21.0");
  assert.equal(values["environment:conflict_b"], "==2.0.0");
});

test("pixi: structured overrides retain sanitized source identity", () => {
  const document = parse(
    '[pypi-options.dependency-overrides]\nDemo={version="*", index="https://user:password@example.com/simple?token=secret"}\n',
  );
  const declarations = readPixiDeclarations(document, "pixi.toml");
  assert.equal(declarations[0].name, "demo");
  assert.equal(declarations[0].value, '{"index":"https://example.com/simple","version":"*"}');
});

test("python review: Pixi feature platform restrictions intersect", () => {
  const document = parse(
    '[workspace]\nplatforms=["linux-64","osx-arm64"]\n[feature.linux]\nplatforms=["linux-64"]\n[feature.linux.pypi-options.dependency-overrides]\ndemo="==1"\n[environments]\nlinux=["linux"]\n',
  );
  const declarations = readPixiDeclarations(document, "pixi.toml");
  assert.deepEqual(
    declarations.map(({ scope }) => scope),
    ["environment:linux; platform:linux-64"],
  );
});
