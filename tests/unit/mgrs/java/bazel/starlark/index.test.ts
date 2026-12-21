import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStarlark } from "../../../../../../src/mgrs/java/bazel/starlark/index";

const noLoads = () => ({});

test("starlark: rejects mismatched delimiters and incomplete arguments", () => {
  const malformed = ["install(]", "items = [)", "items = {]", "install(", "items = [1,", "f(a=)"];
  malformed.forEach((source) => {
    assert.throws(() => parseStarlark(source, noLoads), /Starlark expression/);
  });
});

const versionLoader = (label: string) => {
  const GUAVA = `33.3.1-jre from ${label}`;
  const values = { GUAVA };
  return values;
};

test("starlark: evaluates constants, concatenation and formatting", () => {
  const source = [
    'VERSION = "1.0"',
    'NAME = "g:a:%s" % VERSION',
    "ITEMS = [NAME] + [",
    '    "g:b:" + VERSION,  # trailing comment',
    "]",
    "install(artifacts = ITEMS, strict = True)",
  ].join("\n");
  const module = parseStarlark(source, noLoads);
  const items = ["g:a:1.0", "g:b:1.0"];
  assert.deepEqual(module.globals.ITEMS, { kind: "list", items });
  const [call] = module.calls;
  assert.equal(call.base, "install");
  assert.equal(call.kwargs.strict, true);
});

test("starlark: resolves loaded symbols and nested attribute calls", () => {
  const source = [
    'load("//third_party:versions.bzl", "GUAVA", jvm = "maven")',
    'maven = use_extension("@rules_jvm_external//:extensions.bzl", "maven")',
    'maven.artifact(group = "g", artifact = "a", version = GUAVA)',
  ].join("\n");
  const module = parseStarlark(source, versionLoader);
  const call = module.calls.find((item) => item.path.join(".") === "artifact");
  assert.ok(call);
  assert.equal(call.base, "maven");
  assert.equal(call.kwargs.version, "33.3.1-jre from //third_party:versions.bzl");
});
