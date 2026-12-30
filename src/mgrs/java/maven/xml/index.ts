export type XmlElement = {
  name: string;
  qualifiedName: string;
  children: XmlElement[];
  text: string;
};

type XmlState = { stack: XmlElement[]; root?: XmlElement; offset: number };

const XML_TOKENS =
  /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/([A-Za-z_][\w.:-]*)\s*>|<([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
const XML_ATTRIBUTES = /\s+([A-Za-z_][\w.:-]*)\s*=\s*(?:"[^"]*"|'[^']*')/g;
const XML_ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

export const parseXml = (content: string): XmlElement => {
  const text = content.replace(/^\uFEFF/, "");
  const stack: XmlElement[] = [];
  const state: XmlState = { stack, offset: 0 };
  Array.from(text.matchAll(XML_TOKENS)).forEach((match) => readXmlToken(match, state));
  const truncated = state.offset !== text.length;
  const unclosed = state.stack.length > 0;
  const invalid = truncated || unclosed || !state.root;
  if (invalid) throw new Error("Malformed XML document");
  const root = state.root!;
  return root;
};

export const xmlText = (element: XmlElement, name?: string): string | undefined => {
  const found = name ? xmlChild(element, name) : element;
  const text = found?.text.trim();
  return text;
};

export const xmlChild = (element: XmlElement | undefined, name: string): XmlElement | undefined => {
  const children = xmlChildren(element, name);
  if (children.length > 1) throw new Error(`Duplicate Maven element: ${name}`);
  const [found] = children;
  return found;
};

export const xmlChildren = (element: XmlElement | undefined, name: string): XmlElement[] => {
  const children = element?.children.filter((child) => child.name === name) ?? [];
  return children;
};

export const decodeXmlEntities = (text: string): string => {
  const decoded = text.replace(/&([^;\s]*);/g, (_match, entity: string) => decodeXmlEntity(entity));
  const stray = /&(?![^;\s]*;)/.test(text);
  if (stray) throw new Error("Malformed XML entity");
  return decoded;
};

const readXmlToken = (match: RegExpExecArray, state: XmlState): void => {
  if (match.index !== state.offset) throw new Error("Malformed XML document");
  state.offset = match.index + match[0].length;
  const [token, cdata, closing, opening, attributes, selfClosing, text] = match;
  if (token.startsWith("<!DOCTYPE")) throw new Error("XML DOCTYPE declarations are not supported");
  if (cdata !== undefined) appendXmlText(state, cdata, false);
  if (closing) closeXmlElement(state, closing);
  if (opening) openXmlElement(state, opening, attributes, selfClosing === "/");
  if (text !== undefined) appendXmlText(state, text, true);
};

const appendXmlText = (state: XmlState, text: string, encoded: boolean): void => {
  const parent = state.stack.at(-1);
  const blank = text.trim() === "";
  if (!parent) {
    if (!blank) throw new Error("Text outside the XML root element");
    return;
  }
  const decoded = encoded ? decodeXmlEntities(text) : text;
  parent.text = parent.text + decoded;
};

const validateXmlAttributes = (source: string): void => {
  const names = new Set<string>();
  for (const [, name] of source.matchAll(XML_ATTRIBUTES)) {
    if (names.has(name)) throw new Error(`Duplicate XML attribute: ${name}`);
    names.add(name);
  }
  decodeXmlEntities(source);
};

const openXmlElement = (
  state: XmlState,
  name: string,
  attributeSource: string,
  selfClosing: boolean,
): void => {
  validateXmlAttributes(attributeSource);
  const local = localName(name);
  const children: XmlElement[] = [];
  const element: XmlElement = { name: local, qualifiedName: name, children, text: "" };
  appendXmlElement(state, element);
  if (selfClosing) return;
  state.stack[state.stack.length] = element;
};

const appendXmlElement = (state: XmlState, element: XmlElement): void => {
  const parent = state.stack.at(-1);
  if (parent) {
    parent.children[parent.children.length] = element;
    return;
  }
  if (state.root) throw new Error("XML documents must have a single root element");
  state.root = element;
};

const closeXmlElement = (state: XmlState, name: string): void => {
  const current = state.stack.at(-1);
  const mismatched = current?.qualifiedName !== name;
  if (mismatched) throw new Error(`Unexpected closing XML element: ${name}`);
  state.stack.length -= 1;
};

const localName = (name: string): string => {
  const local = name.split(":").at(-1) ?? name;
  return local;
};

const decodeXmlEntity = (entity: string): string => {
  const numeric = /^#(?:x([0-9a-f]+)|(\d+))$/i.exec(entity);
  if (numeric) {
    const codePoint = numeric[1] ? parseInt(numeric[1], 16) : parseInt(numeric[2], 10);
    const character = String.fromCodePoint(codePoint);
    return character;
  }
  if (!Object.hasOwn(XML_ENTITIES, entity)) throw new Error(`Unsupported XML entity: &${entity};`);
  const named = XML_ENTITIES[entity];
  return named;
};
