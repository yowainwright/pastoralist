import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { isMainModule } from "../is-main";
import { walkthroughs } from "../../app/src/components/docs/ScrollyCode/utils";
import type { Frame } from "../../app/src/components/docs/ScrollyCode/types";

export const DEFAULT_DOCS_BASE_URL = "https://jeffry.in/pastoralist";

export interface DocEntry {
  slug: string;
  title: string;
  description: string;
  content: string;
}

export interface FrontmatterResult {
  attributes: Record<string, string>;
  body: string;
}

export interface LlmsDocsPaths {
  appRoot: string;
  contentIndexPath: string;
  docsDir: string;
  llmsFullTxtPath: string;
  llmsTxtPath: string;
  publicDir: string;
}

export interface LlmsDocsFileSystem {
  exists(path: string): boolean;
  mkdirp(path: string): void;
  readText(path: string): string;
  writeText(path: string, content: string): void;
}

export interface LlmsDocsOutputs {
  llmsFullTxt: string;
  llmsTxt: string;
}

export interface GenerateLlmsDocsResult {
  docs: DocEntry[];
  outputs: LlmsDocsOutputs;
  paths: LlmsDocsPaths;
}

type GenerateLlmsDocsOptionValues = {
  appRoot: string;
  docsBaseUrl: string;
  fs: LlmsDocsFileSystem;
  logger: Pick<Console, "log">;
};

export type GenerateLlmsDocsOptions = Partial<GenerateLlmsDocsOptionValues>;

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../..");
const defaultAppRoot = resolve(repoRoot, "app");
const SCROLLY_CODE_OR_FENCE =
  /^`{3,}[^\n]*\n[\s\S]*?^`{3,}[ \t]*$|^~{3,}[^\n]*\n[\s\S]*?^~{3,}[ \t]*$|<ScrollyCode\s+example=(["'])([^"']+)\1\s*\/>/gm;

export const nodeFileSystem: LlmsDocsFileSystem = {
  exists: existsSync,
  mkdirp: (path) => mkdirSync(path, { recursive: true }),
  readText: (path) => readFileSync(path, "utf8"),
  writeText: writeFileSync,
};

export const resolveLlmsDocsPaths = (appRoot = defaultAppRoot): LlmsDocsPaths => {
  const publicDir = resolve(appRoot, "public");
  const contentIndexPath = resolve(appRoot, "src/content/constants.ts");
  const docsDir = resolve(appRoot, "src/content/docs");
  const llmsFullTxtPath = resolve(publicDir, "llms-full.txt");
  const llmsTxtPath = resolve(publicDir, "llms.txt");

  const llmsDocsPaths: LlmsDocsPaths = {
    appRoot,
    contentIndexPath,
    docsDir,
    llmsFullTxtPath,
    llmsTxtPath,
    publicDir,
  };
  return llmsDocsPaths;
};

export const parseDocOrder = (source: string): string[] =>
  Array.from(source.matchAll(/slug:\s*"([^"]+)"/g)).map((match) => match[1]);

export const readDocOrder = (
  contentIndexPath: string,
  fs: LlmsDocsFileSystem = nodeFileSystem,
): string[] => parseDocOrder(fs.readText(contentIndexPath));

const parseFrontmatterLine = (line: string): [string, string] | undefined => {
  const separatorIndex = line.indexOf(":");
  if (separatorIndex < 0) return undefined;

  const key = line.slice(0, separatorIndex).trim();
  if (!/^[A-Za-z0-9_-]+$/.test(key)) return undefined;

  const rawValue = line.slice(separatorIndex + 1).trim();
  const isQuoted = rawValue.startsWith('"') && rawValue.endsWith('"');
  const value = isQuoted ? rawValue.slice(1, -1) : rawValue;
  const frontmatterLine: [string, string] = [key, value];
  return frontmatterLine;
};

export const parseFrontmatter = (source: string): FrontmatterResult => {
  const attributes = {};
  const unparsed = { attributes, body: source };
  if (!source.startsWith("---\n")) {
    return unparsed;
  }

  const marker = "\n---";
  const endIndex = source.indexOf(marker, 4);
  if (endIndex < 0) {
    return unparsed;
  }

  const bodyOffset = endIndex + marker.length;
  const frontmatter = parseFrontmatterBody(source, endIndex, bodyOffset);
  return frontmatter;
};

const parseFrontmatterBody = (
  source: string,
  endIndex: number,
  bodyOffset: number,
): FrontmatterResult => {
  const header = source.slice(4, endIndex);
  let bodyStart = bodyOffset;

  if (source[bodyOffset] === "\n") {
    bodyStart += 1;
  }

  const attributes = Object.fromEntries(
    header
      .split("\n")
      .map(parseFrontmatterLine)
      .filter((entry): entry is [string, string] => Boolean(entry)),
  );

  const body = source.slice(bodyStart);
  const frontmatter = { attributes, body };
  return frontmatter;
};

export const readFrontmatter = parseFrontmatter;

export const stripMdxNoise = (source: string): string =>
  source
    .replace(SCROLLY_CODE_OR_FENCE, expandWalkthrough)
    .replace(/<DocVideo[\s\S]*?\/>/g, "")
    .replace(/<a[\s\S]*?>\s*<img[\s\S]*?\/>\s*<\/a>/g, "")
    .replace(/<\/div[^>]*>/g, "")
    .replace(/<div[^>]*>/g, "")
    .replace(/:::([a-zA-Z]+)\[[^\]]+\]/g, "### $1")
    .replace(/:::([a-zA-Z]+)/g, "### $1")
    .replace(/:::/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const expandWalkthrough = (source: string, _quote?: string, example?: string): string => {
  if (!example) return source;
  const knownExample = Object.hasOwn(walkthroughs, example);
  if (!knownExample) throw new Error(`Unknown ScrollyCode example: ${example}`);
  const frames = walkthroughs[example as keyof typeof walkthroughs];
  const markdown = frames.map(formatWalkthroughFrame).join("\n\n");
  return markdown;
};

const formatWalkthroughFrame = ({ code, lang, title, filename, note }: Frame): string => {
  const isAnsi = lang === "ansi";
  const language = isAnsi ? "text" : lang;
  const content = stripVTControlCharacters(code);
  const markdown = `**${title}** (${filename})\n\n\`\`\`${language}\n${content}\n\`\`\`\n\n${note}`;
  return markdown;
};

export const buildDocEntry = (slug: string, source: string): DocEntry => {
  const { attributes, body } = parseFrontmatter(source);
  const title = attributes.title || slug;
  const description = attributes.description || "";
  const content = stripMdxNoise(body);
  const docEntry = { slug, title, description, content };
  return docEntry;
};

export const readDoc = (
  slug: string,
  docsDir: string,
  fs: LlmsDocsFileSystem = nodeFileSystem,
): DocEntry | undefined => {
  const path = resolve(docsDir, `${slug}.mdx`);
  if (!fs.exists(path)) return undefined;

  const result = buildDocEntry(slug, fs.readText(path));
  return result;
};

export const collectDocs = (
  paths: Pick<LlmsDocsPaths, "contentIndexPath" | "docsDir">,
  fs: LlmsDocsFileSystem = nodeFileSystem,
): DocEntry[] =>
  readDocOrder(paths.contentIndexPath, fs)
    .map((slug) => readDoc(slug, paths.docsDir, fs))
    .filter((doc): doc is DocEntry => Boolean(doc));

const commonCommands = `### Preview changes

- Check setup with \`npx pastoralist doctor\`.
- Preview appendix updates with \`npx pastoralist --summary --dry-run\`.
- Scan for vulnerabilities with \`npx pastoralist --checkSecurity --securityProvider osv --dry-run\`.
- Preview unused override removal with \`npx pastoralist --remove-unused --dry-run\`.

### Update the project

- Install as a dev dependency with \`npm install pastoralist --save-dev\`.
- Remove unused overrides with \`npx pastoralist --remove-unused\`.
- Add a postinstall hook with \`npx pastoralist --setup-hook\`.`;

export const buildLlmsTxt = (
  docs: readonly DocEntry[],
  docsBaseUrl = DEFAULT_DOCS_BASE_URL,
): string => `# Pastoralist

> Pastoralist tracks dependency overrides and patches.

The appendix shows which packages use an override and any reason recorded for it. For JavaScript overrides, the ledger date can change when the entry changes. For npm, pnpm, Yarn, and Bun projects, Pastoralist can also scan for vulnerabilities and remove unused overrides on request.

## Start Here

- [Documentation home](${docsBaseUrl}/): Product overview, demos, and install path.
- [GitHub repository](https://github.com/yowainwright/pastoralist): Source code, issues, releases, and GitHub Action.
- [npm package](https://www.npmjs.com/package/pastoralist): Published CLI package.
- [Full LLM context](${docsBaseUrl}/llms-full.txt): Concatenated Markdown documentation for agents.

## Common Commands

${commonCommands}

## Documentation

${docs
  .map((doc) => `- [${doc.title}](${docsBaseUrl}/docs/${doc.slug}): ${doc.description}`)
  .join("\n")}
`;

const formatDocDescription = (description: string): string => {
  if (!description) return "";
  const docDescription = `> ${description}\n\n`;
  return docDescription;
};

export const buildLlmsFullTxt = (docs: readonly DocEntry[]): string => `# Pastoralist Documentation

> Complete Markdown context for Pastoralist. Use this when helping a developer install, configure, troubleshoot, or automate Pastoralist.

## Quick Commands

${commonCommands}

${docs
  .map((doc) => {
    const description = formatDocDescription(doc.description);
    const result = `---

# ${doc.title}

${description}${doc.content}`;
    return result;
  })
  .join("\n\n")}
`;

export const buildLlmsOutputs = (
  docs: readonly DocEntry[],
  docsBaseUrl = DEFAULT_DOCS_BASE_URL,
): LlmsDocsOutputs => {
  const llmsFullTxt = buildLlmsFullTxt(docs);
  const llmsTxt = buildLlmsTxt(docs, docsBaseUrl);
  const outputs = { llmsFullTxt, llmsTxt };
  return outputs;
};

export function writeLlmsOutputs(
  paths: Pick<LlmsDocsPaths, "llmsFullTxtPath" | "llmsTxtPath" | "publicDir">,
  outputs: LlmsDocsOutputs,
  fs: LlmsDocsFileSystem = nodeFileSystem,
): void {
  fs.mkdirp(paths.publicDir);
  fs.writeText(paths.llmsTxtPath, outputs.llmsTxt);
  fs.writeText(paths.llmsFullTxtPath, outputs.llmsFullTxt);
}

export function generateLlmsDocs({
  appRoot = defaultAppRoot,
  docsBaseUrl = DEFAULT_DOCS_BASE_URL,
  fs = nodeFileSystem,
  logger = console,
}: GenerateLlmsDocsOptions = {}): GenerateLlmsDocsResult {
  const paths = resolveLlmsDocsPaths(appRoot);
  const docs = collectDocs(paths, fs);
  const outputs = buildLlmsOutputs(docs, docsBaseUrl);

  writeLlmsOutputs(paths, outputs, fs);
  logger.log(`Generated ${docs.length} docs into public/llms.txt and public/llms-full.txt`);

  const result: GenerateLlmsDocsResult = { docs, outputs, paths };
  return result;
}

if (isMainModule(import.meta.url)) {
  generateLlmsDocs();
}
