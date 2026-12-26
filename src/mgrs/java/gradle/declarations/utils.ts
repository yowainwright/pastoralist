import {
  gradleCall,
  interpolateGradle,
  isGuarded,
  isSymbol,
  isWord,
  type GradleCall,
  type GradleScript,
} from "../utils";

const SHARED_SCOPES = new Set(["allprojects", "subprojects", "project", "configure"]);
const LOCAL_SCOPES = new Set([
  "configurations",
  "resolutionStrategy",
  "dependencySubstitution",
  "dependencies",
  "constraints",
]);
const STRATEGY_METHODS = new Set([
  "force",
  "resolutionStrategy",
  "dependencySubstitution",
  "configure",
  "get",
]);
const SELECTORS = new Set(["named", "getByName", "create", "maybeCreate", "register"]);

export const gradleQualifier = (script: GradleScript, index: number) => {
  const blocks = script.blocks[index];
  const calls = blocks.concat(gradleCall(script, index));
  let qualifier: string | undefined;
  calls.forEach((call, depth) => {
    const nested = blocks[depth - 1]?.name === "configurations";
    const target = strategyTarget(script, call);
    const configuration = configurationName(script, target, nested);
    if (configuration !== undefined) {
      qualifier = configuration;
      return;
    }
    checkUnconditional(script, target.start);
    const enclosing = depth < blocks.length || target !== call;
    if (enclosing) checkBlock(script, target);
  });
  return qualifier;
};

export const checkExtensionAssignment = (script: GradleScript, index: number) => {
  const { tokens, blocks } = script;
  const dotted = isSymbol(tokens[index - 1], ".");
  if (dotted) checkReceiver(script, index - 2);
  blocks[index].forEach(({ name, start }) => {
    if (SHARED_SCOPES.has(name)) throw new Error("Unsupported Gradle cross-project assignment");
    if (name === "ext") checkReceiver(script, start);
  });
};

export const checkReceiver = (script: GradleScript, receiver: number) => {
  const { tokens } = script;
  const qualified = isSymbol(tokens[receiver - 1], ".");
  const local = isWord(tokens[receiver - 2], "project") && !isSymbol(tokens[receiver - 3], ".");
  const foreign = qualified && !local;
  if (foreign) throw new Error("Unsupported Gradle cross-project receiver");
  const start = qualified ? receiver - 2 : receiver;
  checkUnconditional(script, start);
};

export const checkUnconditional = (script: GradleScript, index: number) => {
  if (isGuarded(script, index)) throw new Error("Unsupported Gradle conditional declaration");
};

const strategyTarget = (script: GradleScript, call: GradleCall) => {
  let target = call;
  while (STRATEGY_METHODS.has(target.name) && isSymbol(script.tokens[target.start - 1], ".")) {
    target = gradleCall(script, target.start - 2);
  }
  return target;
};

const configurationName = (script: GradleScript, target: GradleCall, nested: boolean) => {
  const { name, start } = target;
  const { tokens } = script;
  const indexed = name === "configurations" && isSymbol(tokens[start + 1], "[");
  const qualified = isSymbol(tokens[start - 1], ".") && isWord(tokens[start - 2], "configurations");
  const selected = indexed || qualified || nested;
  if (!selected) return undefined;
  const receiver = qualified ? start - 2 : start;
  checkReceiver(script, receiver);
  const all = name === "all" || name === "configureEach";
  if (all) return "";
  const literal = indexed || SELECTORS.has(name);
  const value = selectorName(script, target, literal);
  const qualifier = `configuration=${value}`;
  return qualifier;
};

const checkBlock = (script: GradleScript, { name, start }: GradleCall) => {
  const { tokens } = script;
  if (name === "dependencies") checkReceiver(script, start);
  if (SHARED_SCOPES.has(name)) throw new Error("Unsupported Gradle cross-project declaration");
  const method = isWord(tokens[start - 1], "def") || isWord(tokens[start - 1], "fun");
  const unsupported = method || !LOCAL_SCOPES.has(name);
  if (unsupported) throw new Error("Unsupported Gradle conditional or deferred declaration");
};

const selectorName = (
  { tokens }: GradleScript,
  { name, start, end }: GradleCall,
  literal: boolean,
) => {
  const simple = start === end && name;
  const property = !literal && simple;
  if (property) return name;
  const argument = tokens[start + 2];
  const string = argument?.type === "string";
  const single = literal && end === start + 3 && string;
  const resolved = single && argument.value && !argument.value.includes("$");
  if (!resolved) throw new Error("Unsupported Gradle configuration selector");
  const value = interpolateGradle(argument, {});
  return value;
};
