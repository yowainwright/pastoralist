import { test } from "node:test";
import assert from "node:assert/strict";
import * as python from "../../../../src/mgrs/py/utils";

const declaration = {
  name: "demo",
  value: "<2",
  kind: "override",
  source: "pyproject.toml",
  scope: "",
  ecosystem: "PyPI",
} as const;

const nativeInputPaths = [
  "C:\\project\\Pipfile",
  "C:\\project\\conda-meta\\pinned",
  "C:/project/Pipfile",
  "/project/conda-meta/pinned",
];

const markerCases = [
  ["demo==1; python_version < '3.12'", "python_version < '3.12'"],
  ["demo @ https://example.org/demo.whl?x=1;token=redaction-secret", ""],
  ["demo @ https://user;redaction-secret:password@example.org/demo.whl", ""],
  [
    "demo[fast]@https://example.org/demo.whl?x=1;token=redaction-secret ; python_version < '3.12'",
    "python_version < '3.12'",
  ],
];

markerCases.forEach(([requirement, expected]) => {
  test(`python: extracts markers outside URL contents for ${requirement}`, () => {
    assert.equal(python.pythonMarkerScope(requirement), expected);
  });
});

test("python: URL redaction handles apostrophes without losing marker quotes", () => {
  const reference = "@ https://example.org/o'hare.whl?token=redaction-secret";
  assert.equal(python.sanitizePythonValue(reference), "@ https://example.org/o'hare.whl");
  const marker = 'os_name == "https://example.org/o\'hare?token=redaction-secret"';
  assert.equal(python.sanitizePythonValue(marker), 'os_name == "https://example.org/o\'hare"');
});

test("python: quoted references redact embedded URLs and preserve local paths", () => {
  const reference = '@ "https://user:password@example.org/demo.whl?token=redaction-secret"';
  assert.equal(python.sanitizePythonValue(reference), '@ "https://example.org/demo.whl"');
  assert.equal(python.sanitizePythonValue("@ ../local/demo.whl"), "@ ../local/demo.whl");
});

nativeInputPaths.forEach((path) => {
  test(`python: recognizes native input ${path}`, () => {
    assert.equal(python.isPythonInput(path), true);
  });
});

test("python: recognizes Windows Conda pin files without accepting other pinned files", () => {
  assert.equal(python.isCondaPinFile("C:\\project\\conda-meta\\pinned"), true);
  assert.equal(python.isCondaPinFile("C:\\project\\other\\pinned"), false);
  assert.equal(python.isPythonInput("C:\\project\\package.json"), false);
});

test("python: declaration keys preserve legacy overrides and conditional identity", () => {
  assert.equal(typeof python.pythonDeclarationKey, "function");
  assert.equal(python.pythonDeclarationKey("uv", declaration), "demo@<2");
  const scoped = Object.assign({}, declaration, { scope: "python_version < '3.12'" });
  const expected =
    '["uv","PyPI","override","pyproject.toml","python_version < \'3.12\'","demo","<2"]';
  assert.equal(python.pythonDeclarationKey("uv", scoped), expected);
});
