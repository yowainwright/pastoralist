export type StarlarkToken = {
  type: "name" | "string" | "number" | "op" | "newline";
  value: string;
  column: number;
};

export type StarlarkList = { kind: "list"; items: StarlarkValue[] };
export type StarlarkDict = { kind: "dict"; entries: Record<string, StarlarkValue> };
export type StarlarkSymbol = { kind: "symbol"; label: string; name: string };
export type StarlarkUnknown = { kind: "unknown" };
export type StarlarkCall = {
  kind: "call";
  base: string;
  target?: StarlarkValue;
  path: string[];
  args: StarlarkValue[];
  kwargs: Record<string, StarlarkValue>;
};
export type StarlarkValue =
  | string
  | number
  | boolean
  | null
  | StarlarkList
  | StarlarkDict
  | StarlarkSymbol
  | StarlarkCall
  | { kind: "macro" }
  | StarlarkUnknown;

export type StarlarkStatement = { indent: number; tokens: StarlarkToken[] };
export type StarlarkLoader = (label: string) => Record<string, StarlarkValue>;
export type StarlarkModule = {
  calls: StarlarkCall[];
  globals: Record<string, StarlarkValue>;
};
export type StarlarkParser = {
  tokens: StarlarkToken[];
  position: number;
  globals: Record<string, StarlarkValue>;
};
