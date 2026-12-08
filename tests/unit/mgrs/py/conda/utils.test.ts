import { test } from "node:test";
import assert from "node:assert/strict";
import { readCondaPins } from "../../../../../src/mgrs/py/conda/utils";

test("Conda pins preserve channel, build and case", () => {
  const content = 'pinned_packages: ["numpy=1.26.*", "conda-forge::Demo=1.2=build_0"]';
  const pins = readCondaPins(content);
  assert.deepEqual(pins, [
    { name: "numpy", value: "numpy=1.26.*" },
    { name: "Demo", value: "conda-forge::Demo=1.2=build_0" },
  ]);
  assert.deepEqual(readCondaPins("numpy=1.26.*\n# note\nDemo=1.2=build_0", true), [
    { name: "numpy", value: "numpy=1.26.*" },
    { name: "Demo", value: "Demo=1.2=build_0" },
  ]);
});

const invalidPins = [
  "pinned_packages: [",
  "pinned_packages: [!include secret]",
  'pinned_packages: ["numpy=1"] # [linux]',
  'pinned_packages: {numpy: "1"}',
  "pinned_packages: [42]",
  'pinned_packages: ["demo[version=1]"]',
];
invalidPins.forEach((content) => {
  test(`Conda rejects malformed or unsupported pins ${content}`, () => {
    assert.throws(() => readCondaPins(content), /YAML|pin|selector|MatchSpec/i);
  });
});

test("Conda bounds YAML alias expansion", () => {
  const aliases = Array(30).fill("*a").join(", ");
  const content = `a: &a ["numpy=1"]\npinned_packages: [${aliases}]`;
  assert.throws(() => readCondaPins(content), /alias|pin/i);
});
