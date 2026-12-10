export type XmlElement = {
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
  text: string;
};

type XmlState = { stack: XmlElement[]; root?: XmlElement; offset: number };

const XML_TOKENS =
  /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/([A-Za-z_][\w.:-]*)\s*>|<([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
const XML_ATTRIBUTES = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const XML_ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

export const parseXml = (content: string): XmlElement => {
  const stack: XmlElement[] = [];
  const state: XmlState = { stack, offset: 0 };
  Array.from(content.matchAll(XML_TOKENS)).forEach((match) => readXmlToken(match, state));
  const truncated = state.offset !== content.length;
  const unclosed = state.stack.length > 0;
  const invalid = truncated || unclosed || !state.root;
  if (invalid) throw new Error("Malformed XML document");
  const root = state.root!;
  return root;
};

const readXmlToken = (match: RegExpExecArray, state: XmlState): void => {
  if (match.index !== state.offset) throw new Error("Malformed XML document");
  state.offset = match.index + match[0].length;
  const [token, cdata, closing, opening, attributes, selfClosing, text] = match;
  if (token.startsWith("<!DOCTYPE")) throw new Error("XML DOCTYPE declarations are not supported");
  if (cdata !== undefined) appendXmlText(state, cdata, false);
  if (closing) closeXmlElement(state, localName(closing));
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

const openXmlElement = (
  state: XmlState,
  name: string,
  attributeSource: string,
  selfClosing: boolean,
): void => {
  const attributes = readXmlAttributes(attributeSource);
  const local = localName(name);
  const children: XmlElement[] = [];
  const element: XmlElement = { name: local, attributes, children, text: "" };
  appendXmlElement(state, element);
  if (selfClosing) return;
  state.stack = state.stack.concat(element);
};

const appendXmlElement = (state: XmlState, element: XmlElement): void => {
  const parent = state.stack.at(-1);
  if (parent) {
    parent.children = parent.children.concat(element);
    return;
  }
  if (state.root) throw new Error("XML documents must have a single root element");
  state.root = element;
};

const closeXmlElement = (state: XmlState, name: string): void => {
  const current = state.stack.at(-1);
  const mismatched = current?.name !== name;
  if (mismatched) throw new Error(`Unexpected closing XML element: ${name}`);
  state.stack = state.stack.slice(0, -1);
};

const readXmlAttributes = (source: string): Record<string, string> => {
  const entries = Array.from(source.matchAll(XML_ATTRIBUTES), (match) => {
    const value = decodeXmlEntities(match[2] ?? match[3] ?? "");
    const entry = [localName(match[1]), value] as const;
    return entry;
  });
  const attributes = Object.fromEntries(entries);
  return attributes;
};

const localName = (name: string): string => {
  const local = name.split(":").at(-1) ?? name;
  return local;
};

export const decodeXmlEntities = (text: string): string => {
  const decoded = text.replace(/&([^;\s]*);/g, (_match, entity: string) => decodeXmlEntity(entity));
  const stray = /&(?![^;\s]*;)/.test(text);
  if (stray) throw new Error("Malformed XML entity");
  return decoded;
};

const decodeXmlEntity = (entity: string): string => {
  const numeric = /^#(?:x([0-9a-f]+)|(\d+))$/i.exec(entity);
  if (numeric) {
    const codePoint = numeric[1] ? parseInt(numeric[1], 16) : parseInt(numeric[2], 10);
    const character = String.fromCodePoint(codePoint);
    return character;
  }
  const named = XML_ENTITIES[entity];
  if (named === undefined) throw new Error(`Unsupported XML entity: &${entity};`);
  return named;
};

export const xmlChildren = (element: XmlElement | undefined, name: string): XmlElement[] => {
  const children = element?.children.filter((child) => child.name === name) ?? [];
  return children;
};

export const xmlChild = (
  element: XmlElement | undefined,
  ...names: string[]
): XmlElement | undefined => {
  const found = names.reduce<XmlElement | undefined>(
    (current, name) => xmlChildren(current, name)[0],
    element,
  );
  return found;
};

export const xmlText = (
  element: XmlElement | undefined,
  ...names: string[]
): string | undefined => {
  const found = xmlChild(element, ...names);
  const text = found?.text.trim();
  return text;
};
