import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decodeXmlEntities,
  parseXml,
  xmlChild,
  xmlChildren,
  xmlText,
} from "../../../../../../src/mgrs/java/maven/xml/index";

test("maven xml: reads nested elements, comments and CDATA", () => {
  const document = parseXml(
    '<?xml version="1.0"?>\n<!-- note --><project><a x="1"><b>one</b><b><![CDATA[two]]></b></a><c/></project>',
  );
  const a = xmlChild(document, "a");
  assert.ok(a);
  const values = xmlChildren(a, "b").map((element) => xmlText(element));
  assert.deepEqual(values, ["one", "two"]);
  assert.ok(xmlChild(document, "c"));
});

test("maven xml: decodes predefined and numeric entities", () => {
  assert.equal(decodeXmlEntities("a &amp; b &lt;c&gt; &#65;&#x42;"), "a & b <c> AB");
});

test("maven xml: rejects DOCTYPE, unknown entities and mismatched tags", () => {
  assert.throws(() => parseXml('<!DOCTYPE x [<!ENTITY e "x">]><project/>'));
  assert.throws(() => parseXml("<project>&custom;</project>"));
  assert.throws(() => parseXml("<project><a></b></project>"));
  assert.throws(() => parseXml("<a:project></b:project>"));
  assert.throws(() => parseXml("<project>unescaped & text</project>"));
  assert.throws(() => parseXml("<project/><project/>"));
  assert.throws(() => parseXml("<project>"));
  assert.throws(() => parseXml("text<project/>"));
});
