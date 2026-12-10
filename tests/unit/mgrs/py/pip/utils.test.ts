import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { readPythonRequirementFile } from "../../../../../src/mgrs/py/pip/utils";

const rejected = [
  "-r https://example.com/remote.txt",
  "--index-url https://example.com",
  "-r missing.txt",
  "-r requirements.txt",
  "demo==1 --unsupported",
];

const fixture = () => {
  const root = mkdtempSync(resolve(".pip-requirements-"));
  return root;
};

test("pip: nested includes retain constraints, markers, continuations and hashes", (t) => {
  const root = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(resolve(root, "nested"));
  writeFileSync(resolve(root, "requirements.txt"), "-r nested/base.txt\n-c constraints.txt\n");
  writeFileSync(
    resolve(root, "nested/base.txt"),
    "demo==1.2 \\\n  --hash=sha256:abcdef # pinned\nother @ https://example.com/other.whl#sha256=ab\n",
  );
  writeFileSync(resolve(root, "constraints.txt"), 'demo<2; python_version < "3.12"\n');
  const entries = readPythonRequirementFile(resolve(root, "requirements.txt"), root);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].source, "nested/base.txt");
  assert.match(entries[0].requirement, /--hash=sha256:abcdef/);
  assert.match(entries[1].requirement, /#sha256=ab$/);
  assert.equal(entries[2].constraint, true);
});

const includeFlags = [
  { constraint: "-c", requirement: "-r" },
  { constraint: "--constraint", requirement: "--requirement" },
];

includeFlags.forEach(({ constraint, requirement }) => {
  test(`pip: ${requirement} resets nested ${constraint} mode without changing its parent`, (t) => {
    const root = fixture();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const path = resolve(root, "requirements.txt");
    writeFileSync(path, `${constraint} constraints.txt\nroot>=1\n`);
    writeFileSync(resolve(root, "constraints.txt"), `${requirement} base.txt\nlimited<2\n`);
    writeFileSync(resolve(root, "base.txt"), "demo>=1\n");
    const entries = readPythonRequirementFile(path, root);
    const modes = entries.map((entry) => [entry.requirement, entry.constraint]);
    const expected = [
      ["demo>=1", false],
      ["limited<2", true],
      ["root>=1", false],
    ];
    assert.deepEqual(modes, expected);
  });
});

rejected.forEach((content) => {
  test(`pip: rejects unsafe or unsupported input ${content}`, (t) => {
    const root = fixture();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const path = resolve(root, "requirements.txt");
    writeFileSync(path, content);
    assert.throws(() => readPythonRequirementFile(path, root), /requirements\.txt:1/);
  });
});

test("pip: rejects includes escaping through symlinks", (t) => {
  const root = fixture();
  const outside = fixture();
  t.after(() => [root, outside].forEach((path) => rmSync(path, { recursive: true, force: true })));
  writeFileSync(resolve(outside, "outside.txt"), "demo==1");
  symlinkSync(resolve(outside, "outside.txt"), resolve(root, "link.txt"));
  const path = resolve(root, "requirements.txt");
  writeFileSync(path, "-r link.txt");
  assert.throws(() => readPythonRequirementFile(path, root), /escapes.*root/);
});
