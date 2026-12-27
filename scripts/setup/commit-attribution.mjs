import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const agentNames = new Set([
  "claude",
  "claude code",
  "anthropic claude",
  "codex",
  "codex cli",
  "openai codex",
  "openai codex cli",
  "chatgpt",
  "chatgpt codex connector",
  "copilot",
  "github copilot",
  "copilot swe agent",
  "copilot autofix powered by ai",
  "cursor",
  "cursor agent",
  "cursoragent",
  "gemini",
  "gemini cli",
  "gemini code assist",
  "google gemini",
  "aider",
  "windsurf",
  "devin ai",
  "amazon q",
]);

const agentEmails = new Set([
  "noreply@anthropic.com",
  "claude@anthropic.com",
  "claude-code@anthropic.com",
  "codex@openai.com",
  "cursoragent@cursor.com",
  "noreply@cursor.com",
  "gemini-cli@google.com",
]);

const isAgentName = (name) => {
  const plain = name.toLowerCase().replace(/\[bot\]$/, "");
  const normalized = plain.trim().replace(/[\s_-]+/g, " ");
  const model = /^claude (?:opus|sonnet|haiku)\b/.test(normalized);
  const known = model || agentNames.has(normalized);
  return known;
};

const isAgentEmail = (email) => {
  const address = email.toLowerCase();
  if (agentEmails.has(address)) return true;
  const [user, domain] = address.split("@");
  if (domain !== "users.noreply.github.com") return false;
  const known = isAgentName(user.replace(/^\d+\+/, ""));
  return known;
};

const isAgent = (identity) => {
  const [name, email = ""] = identity.split(/[<>]/);
  const known = isAgentName(name.trim()) || isAgentEmail(email.trim());
  return known;
};

const credit = /^(?:generated|made|assisted|written|created|authored)[ -](?:with|by)\s*:?\s+(.+)$/i;

const checkLine = (line) => {
  const content = line.trim().replace(/^\u{1f916}\ufe0f?\s*/u, "");
  const coauthor = /^co-authored-by\s*:\s*(.+)$/i.exec(content);
  const agentCoauthor = coauthor && isAgent(coauthor[1]);
  if (agentCoauthor) return "AI co-author";
  if (/^ai[ -]generated\.?$/i.test(content)) return "AI credit";
  const match = credit.exec(content);
  if (!match) return;
  const label = match[1].replace(/\s*\(https?:\/\/.*\)\.?$/, "");
  const tool = label.replace(/^\[(.+)\]$/, "$1").replace(/\.$/, "");
  const agentCredit = isAgent(tool) || /^ai$/i.test(tool);
  if (agentCredit) return "AI credit";
};

const checkMessage = (message) => {
  for (const line of message.split(/\r?\n/)) {
    const violation = checkLine(line);
    if (violation) return violation;
  }
};

const checkCommit = (author, committer, message) => {
  if (isAgent(author)) return "AI author";
  if (isAgent(committer)) return "AI committer";
  const violation = checkMessage(message);
  return violation;
};

const reject = (message) => {
  process.stderr.write(message + "\n");
  process.exitCode = 1;
};

const checkRecord = (record) => {
  const [sha, author, committer, ...body] = record.split("\n");
  const valid = /^[a-f0-9]{40}$/.test(sha) && author && committer;
  if (!valid) {
    reject("Invalid Git history record.");
    return;
  }
  const violation = checkCommit(author, committer, body.join("\n"));
  if (violation) reject("Commit " + sha.slice(0, 12) + " rejected. " + violation + " detected.");
};

const checkHistory = () => {
  const input = readFileSync(0, "utf8");
  if (!input.endsWith("\0")) {
    reject("Invalid Git history stream.");
    return;
  }
  const records = input.slice(0, -1).split("\0");
  records.forEach(checkRecord);
};

const checkPending = (path) => {
  const author = execFileSync("git", ["var", "GIT_AUTHOR_IDENT"], { encoding: "utf8" });
  const committer = execFileSync("git", ["var", "GIT_COMMITTER_IDENT"], { encoding: "utf8" });
  const violation = checkCommit(author, committer, readFileSync(path, "utf8"));
  if (violation) reject("Commit rejected. " + violation + " detected.");
};

const mode = process.argv[2];
if (mode === "--history") checkHistory();
else if (mode === "--message") checkPending(process.argv[3]);
else reject("Expected --history or --message <file>.");
