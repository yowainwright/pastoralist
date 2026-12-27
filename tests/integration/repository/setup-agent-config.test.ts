import { assertContainsText, assertExcludesText, runTestCommand } from "../../unit/scripts/utils";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const setupScriptPath = resolve("scripts/setup/setup.sh");
const skillSourcePath = resolve("skills/pastoralist/SKILL.md");
const hookScriptPath = resolve("scripts/setup/install-hooks.ts");
const jitiScriptPath = resolve("node_modules/jiti/lib/jiti-cli.mjs");
const baseEnv = { PATH: "/usr/bin:/bin" };

const withTempRepo = (callback: (root: string) => void) => {
  const root = mkdtempSync(join(tmpdir(), "pastoralist-agent-config-"));

  try {
    callback(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
};

const writeFixture = (root: string, path: string, content: string) => {
  const file = join(root, path);

  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
};

const writeExecutable = (root: string, path: string, content: string) => {
  writeFixture(root, path, content);
  chmodSync(join(root, path), 0o755);
};

const readFixture = (root: string, path: string) => readFileSync(join(root, path), "utf8");

const runScript = (
  path: string,
  root: string,
  args: string[],
  env: Record<string, string> = {},
) => {
  const commandArgs = [path].concat(args);
  const commandEnv = Object.assign({}, baseEnv, env);

  const result = runTestCommand("/bin/sh", commandArgs, {
    cwd: root,
    encoding: "utf8",
    env: commandEnv,
  });
  return result;
};

const runSetup = (root: string, args: string[], env: Record<string, string> = {}) =>
  runScript(setupScriptPath, root, ["agent-config"].concat(args), env);

const runHookInstaller = (root: string) => {
  const env = Object.assign({}, process.env, { CI: "" });

  const result = runTestCommand("node", [jitiScriptPath, hookScriptPath], {
    cwd: root,
    encoding: "utf8",
    env,
  });
  return result;
};

const humanIdentity = {
  GIT_AUTHOR_NAME: "Claude Shannon",
  GIT_AUTHOR_EMAIL: "claude@example.org",
  GIT_COMMITTER_NAME: "A. Reviewer",
  GIT_COMMITTER_EMAIL: "reviewer@example.org",
};

const runGeneratedHook = (
  root: string,
  hookName: string,
  args: string[] = [],
  env: Record<string, string> = {},
) => {
  const commandEnv = Object.assign({}, process.env, humanIdentity, env);
  const result = runTestCommand(join(root, ".git/hooks", hookName), args, {
    cwd: root,
    encoding: "utf8",
    env: commandEnv,
  });
  return result;
};

const installHookTestTools = (root: string) => {
  writeExecutable(
    root,
    "bin/pnpm",
    '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$HOOK_LOG"\nexit ${FAKE_STATUS:-0}\n',
  );
  writeExecutable(
    root,
    "bin/git",
    '#!/bin/sh\nif [ "$1" = "diff-tree" ]; then\n  printf \'%s\\n\' "$FAKE_CHANGED_FILES"\nfi\n',
  );
  writeExecutable(
    root,
    "node_modules/oxlint-plugin-legibility/bin/lint-changed.js",
    "process.exit(Number(process.env.LINT_STATUS ?? '0'));\n",
  );
};

const createHookTools = (root: string) => {
  const logPath = join(root, "hook.log");
  const toolPath = join(root, "bin");
  installHookTestTools(root);
  const path = `${toolPath}:${process.env.PATH ?? ""}`;
  const env = { HOOK_LOG: logPath, PATH: path };
  const hookTools = {
    env,
    logPath,
  };
  return hookTools;
};

const mergeMessages = [
  "Merge branch 'main' into nit-perf-fixes",
  "Merge branches 'one' and 'two'",
  "Merge remote-tracking branch 'origin/main'",
  "Merge remote-tracking branches 'origin/one' and 'origin/two'",
  "Merge tag 'v1.0.0'",
  "Merge commit 'abc123'",
  "Merge pull request #691 from yowainwright/nit-perf-fixes",
];

const checkMessage = (root: string, message: string, env: Record<string, string> = {}) => {
  writeFixture(root, "message", message);
  const result = runGeneratedHook(root, "commit-msg", [join(root, "message")], env);
  assert.strictEqual(readFixture(root, "message"), message);
  return result;
};

const assertAgentRejected = (root: string, env: Record<string, string>, role: string) => {
  const result = checkMessage(root, "fix: keep user notes", env);
  assert.strictEqual(result.status, 1, JSON.stringify(env));
  assertContainsText(result.stderr, `AI ${role}`);
};

const withCommitHook = (check: (root: string) => void) => {
  withTempRepo((root) => {
    mkdirSync(join(root, ".git"));
    assert.strictEqual(runHookInstaller(root).status, 0);
    check(root);
  });
};

const installHooksCases = [
  {
    name: "commit-msg distinguishes AI credit lines from prose about generated artifacts",
    run: () => {
      withCommitHook((root) => {
        const prefix = "docs: explain attribution\n\n";
        const prose = "AI-generated artifacts need human review.";
        assert.strictEqual(checkMessage(root, prefix + prose).status, 0);
        const credits = [
          "Generated by Codex CLI.",
          "Generated with Claude Code (https://claude.ai/code)",
          "Co-authored-by: Claude Opus 4.6 <agent@example.org>",
          "Co-authored-by: Agent <cursoragent@cursor.com>",
        ];
        credits.forEach((line) => {
          const result = checkMessage(root, prefix + line);
          assert.strictEqual(result.status, 1, line);
          assert.match(result.stderr, /AI (credit|co-author)/);
        });
      });
    },
  },
  {
    name: "commit-msg stays usable on branches without the checker source",
    run: () => {
      withCommitHook((root) => {
        assert.strictEqual(existsSync(join(root, "scripts/setup/commit-attribution.mjs")), false);
        const valid = checkMessage(root, "fix: preserve existing config");
        assert.strictEqual(valid.status, 0, valid.stderr);
        const blocked = checkMessage(root, "fix: preserve existing config\n\nGenerated by Codex");
        assert.match(blocked.stderr, /AI credit/);
        assert.strictEqual(blocked.status, 1);
      });
    },
  },
  {
    name: "commit-msg rejects generated credits while allowing ordinary tool references",
    run: () => {
      withCommitHook((root) => {
        const credits = [
          "\u{1f916} Generated with [Claude Code](https://claude.ai/code)",
          "Generated by OpenAI Codex",
          "Generated-by: GitHub Copilot",
          "Assisted-by: Gemini CLI",
          "Made with Cursor",
          "AI-generated",
        ];
        credits.forEach((credit) => {
          const result = checkMessage(root, "feat: refresh\n\n" + credit);
          assert.strictEqual(result.status, 1, credit);
          assert.match(result.stderr, /AI credit/);
        });
        const control =
          "docs: describe Codex\n\nGenerated by pnpm\nTest the Generated with Claude line.";
        assert.strictEqual(checkMessage(root, control).status, 0);
      });
    },
  },
  {
    name: "commit-msg blocks AI author and committer identities by name or email",
    run: () => {
      withCommitHook((root) => {
        const authors: Record<string, string>[] = [
          { GIT_AUTHOR_NAME: "Claude Code" },
          { GIT_AUTHOR_EMAIL: "codex@openai.com" },
          { GIT_AUTHOR_NAME: "Copilot" },
          { GIT_AUTHOR_EMAIL: "123+chatgpt-codex-connector[bot]@users.noreply.github.com" },
        ];
        const committers: Record<string, string>[] = [
          { GIT_COMMITTER_NAME: "cOdEx" },
          { GIT_COMMITTER_NAME: "copilot-swe-agent[bot]" },
          { GIT_COMMITTER_EMAIL: "noreply@anthropic.com" },
        ];
        authors.forEach((env) => assertAgentRejected(root, env, "author"));
        committers.forEach((env) => assertAgentRejected(root, env, "committer"));
      });
    },
  },
  {
    name: "commit-msg preserves human names and mentions, Dependabot and Actions",
    run: () => {
      withCommitHook((root) => {
        const message =
          "docs: explain Claude Code and Codex\n\nCo-authored-by: Devin Hill <devin@example.org>";
        const authors = ["Claude Shannon", "dependabot[bot]", "github-actions[bot]"];
        authors.forEach((name) => {
          const env = { GIT_AUTHOR_NAME: name, GIT_COMMITTER_NAME: name };
          const result = checkMessage(root, message, env);
          assert.strictEqual(result.status, 0, result.stderr);
        });
      });
    },
  },
  {
    name: "commit-msg rejects AI co-authors even after a human trailer or merge subject",
    run: () => {
      withCommitHook((root) => {
        const messages = [
          "fix: update config\n\nCo-authored-by: Claude <noreply@anthropic.com>",
          "docs: setup\n\nCo-authored-by: Sam <sam@example.org>\nCo-Authored-By: Codex <codex@openai.com>",
          "Merge branch 'main'\n\nCo-authored-by: Copilot Autofix powered by AI <62310815+github-advanced-security[bot]@users.noreply.github.com>",
        ];
        messages.forEach((message) => {
          const result = checkMessage(root, message);
          assert.strictEqual(result.status, 1, message);
          assert.match(result.stderr, /AI co-author/);
        });
      });
    },
  },
  {
    name: "pre-commit does not lint changed files before the full lint",
    run: () => {
      withTempRepo((root) => {
        mkdirSync(join(root, ".git"), { recursive: true });

        const result = runHookInstaller(root);
        const hook = readFixture(root, ".git/hooks/pre-commit");

        assert.strictEqual(result.status, 0);
        assertContainsText(hook, "# pastoralist-managed-hook");
        assert.ok(hook.startsWith("#!/bin/sh"));
        assertExcludesText(hook, "lint-changed.js");
        assertContainsText(hook, "pnpm run format");
        assertContainsText(hook, "pnpm run build");
        assertContainsText(hook, "pnpm --dir app install --frozen-lockfile");
        assertContainsText(hook, "pnpm --dir app run build");
        assertContainsText(hook, "pnpm run lint");
        assertContainsText(hook, "pnpm run test:coverage");
        assertExcludesText(hook, "bun");
      });
    },
  },
  {
    name: "pre-commit executes checks and stops on failure",
    run: () => {
      withTempRepo((root) => {
        mkdirSync(join(root, ".git"), { recursive: true });
        assert.strictEqual(runHookInstaller(root).status, 0);
        const { env, logPath } = createHookTools(root);
        const success = runGeneratedHook(root, "pre-commit", [], env);
        assert.strictEqual(success.status, 0);
        assert.strictEqual(readFixture(root, "hook.log").trim().split("\n").length, 6);
        const failure = runGeneratedHook(
          root,
          "pre-commit",
          [],
          Object.assign({}, env, { FAKE_STATUS: "1" }),
        );
        assert.notStrictEqual(failure.status, 0);
        assert.ok(existsSync(logPath));
      });
    },
  },
  {
    name: "commit-msg rejects malformed scopes",
    run: () => {
      withTempRepo((root) => {
        mkdirSync(join(root, ".git"), { recursive: true });
        assert.strictEqual(runHookInstaller(root).status, 0);
        writeFixture(root, "valid-message", "fix(scope): message\n");
        assert.strictEqual(
          runGeneratedHook(root, "commit-msg", [join(root, "valid-message")]).status,
          0,
        );
        ["feat)api): message\n", "feat(): message\n"].forEach((message, index) => {
          const path = `invalid-message-${index}`;
          writeFixture(root, path, message);
          assert.notStrictEqual(runGeneratedHook(root, "commit-msg", [join(root, path)]).status, 0);
        });
      });
    },
  },
  {
    name: "commit-msg accepts standard Git merge messages",
    run: () => {
      withTempRepo((root) => {
        mkdirSync(join(root, ".git"), { recursive: true });
        assert.strictEqual(runHookInstaller(root).status, 0);
        mergeMessages.forEach((message) => {
          writeFixture(root, "merge-message", `${message}\n`);
          const result = runGeneratedHook(root, "commit-msg", [join(root, "merge-message")]);
          assert.strictEqual(result.status, 0, result.stderr);
        });
        writeFixture(root, "invalid-merge-message", "Merge something\n");
        const invalid = runGeneratedHook(root, "commit-msg", [join(root, "invalid-merge-message")]);
        assert.notStrictEqual(invalid.status, 0);
      });
    },
  },
  {
    name: "post-merge installs dependencies only when lockfiles change",
    run: () => {
      withTempRepo((root) => {
        mkdirSync(join(root, ".git"), { recursive: true });
        assert.strictEqual(runHookInstaller(root).status, 0);
        const { env, logPath } = createHookTools(root);
        const unchangedEnv = Object.assign({}, env, { FAKE_CHANGED_FILES: "src/index.ts" });
        const unchanged = runGeneratedHook(root, "post-merge", [], unchangedEnv);
        assert.strictEqual(unchanged.status, 0);
        assert.strictEqual(existsSync(logPath), false);
        const changedEnv = Object.assign({}, env, { FAKE_CHANGED_FILES: "package.json" });
        const changed = runGeneratedHook(root, "post-merge", [], changedEnv);
        assert.strictEqual(changed.status, 0);
        assert.strictEqual(readFixture(root, "hook.log").trim().split("\n").length, 2);
      });
    },
  },
];

describe("scripts/setup/install-hooks", () => {
  installHooksCases.forEach(({ name, run }) => test(name, run));
});

const checkHistory = (input: string) => {
  const checker = "scripts/setup/commit-attribution.mjs";
  const result = runTestCommand("node", [checker, "--history"], { input });
  return result;
};

test("PR check identifies an earlier AI commit below a clean tip", () => {
  const bot = "github-actions[bot] <github-actions[bot]@users.noreply.github.com>";
  const human = "Sam <sam@example.org>";
  const clean = ["a".repeat(40), human, bot, "docs: describe Claude Code\n\0"].join("\n");
  const sha = "b".repeat(40);
  const flagged = [sha, human, human, "fix: adjust\n\nGenerated by Codex\n\0"].join("\n");
  const result = checkHistory(clean + flagged);
  assert.strictEqual(result.status, 1);
  assertContainsText(result.stderr, sha.slice(0, 12));
  assertContainsText(result.stderr, "AI credit");
  assert.strictEqual(checkHistory(clean).status, 0);
});

test("PR check fails closed on missing or malformed commit data", () => {
  ["", "invalid\0"].forEach((input) => {
    const result = checkHistory(input);
    assert.strictEqual(result.status, 1);
    assertContainsText(result.stderr, "Invalid Git history");
  });
});

const agentConfigCases = [
  {
    name: "Codex and Claude setup both reserve commits and attribution for people",
    run: () => {
      withTempRepo((root) => {
        const result = runSetup(root, ["--target", "all", "--skills", "none"]);
        assert.strictEqual(result.status, 0, result.stderr);
        ["AGENTS.md", "CLAUDE.md"].forEach((file) => {
          const instructions = readFixture(root, file);
          assert.match(instructions, /Leave commits to the user/);
          assert.match(instructions, /AI agents as authors, committers or co-authors/);
          assert.match(instructions, /generated credit lines/);
        });
      });
    },
  },
  {
    name: "dry run prints Codex writes without touching disk",
    run: () => {
      withTempRepo((root) => {
        const result = runSetup(root, ["--dry-run", "--target", "codex"]);

        assert.strictEqual(result.status, 0);
        assertContainsText(result.stdout, "Would write AGENTS.md");
        assertContainsText(result.stdout, "Would write .codex/config.toml");
        assertContainsText(
          result.stdout,
          "Would install .agents/skills/oxlint-plugin-legibility/SKILL.md",
        );
        assert.strictEqual(existsSync(join(root, "AGENTS.md")), false);
        assert.strictEqual(existsSync(join(root, ".codex/config.toml")), false);
      });
    },
  },
  {
    name: "codex target writes local config and packaged legibility skill",
    run: () => {
      withTempRepo((root) => {
        const result = runSetup(root, ["--target", "codex"]);

        assert.strictEqual(result.status, 0);
        assert.strictEqual(result.stderr, "");
        assertContainsText(readFixture(root, "AGENTS.md"), "Never run git add");
        assertContainsText(readFixture(root, ".codex/config.toml"), "model_reasoning_effort");
        assertContainsText(
          readFixture(root, ".agents/skills/oxlint-plugin-legibility/SKILL.md"),
          "Oxlint Plugin Legibility",
        );
        assertContainsText(
          readFixture(root, ".agents/skills/oxlint-plugin-legibility/.pastoralist-agent-config"),
          "pastoralist-agent-config",
        );
      });
    },
  },
  {
    name: "codex refresh adds evidence and test integrity rules to managed instructions",
    run: () => {
      withTempRepo((root) => {
        writeFixture(root, "AGENTS.md", "<!-- pastoralist-agent-config -->\n");
        const result = runSetup(root, ["--target", "codex"]);
        assert.strictEqual(result.status, 0);
        const instructions = readFixture(root, "AGENTS.md");
        assert.match(
          instructions,
          /Never delete, skip, exclude, or weaken tests to make a change pass/,
        );
        assert.match(instructions, /Preserve failing tests that capture intended behavior/);
        assert.match(instructions, /compare against the original tests/);
        assert.match(instructions, /Report what you verified and what remains unverified/);
        assert.match(instructions, /Never report a check as passing without seeing its result/);
        assert.match(instructions, /If you disagree, say why and cite the evidence/);
        assertContainsText(instructions, "runnable counterexample in `$PWD/tmp/`");
        assert.match(instructions, /Correct unsupported claims immediately/);
      });
    },
  },
  {
    name: "codex setup requires a failing example and proof of the fix",
    run: () => {
      withTempRepo((root) => {
        const result = runSetup(root, ["--target", "codex"]);
        assert.strictEqual(result.status, 0);
        const instructions = readFixture(root, "AGENTS.md");
        assert.match(instructions, /Test-Driven Development \(TDD\)/);
        assert.match(instructions, /Confirm it fails for the expected reason/);
        assert.match(instructions, /Run the same test unchanged/);
        assert.match(instructions, /Prove the result through the public interface/);
        assert.match(instructions, /A passing suite alone cannot establish feature parity/);
      });
    },
  },
  {
    name: "codex target preserves unmanaged local files",
    run: () => {
      withTempRepo((root) => {
        writeFixture(root, "AGENTS.md", "custom agents\n");
        writeFixture(root, ".codex/config.toml", "custom config\n");
        writeFixture(root, ".agents/skills/oxlint-plugin-legibility/SKILL.md", "custom skill\n");

        const result = runSetup(root, ["--target", "codex"]);

        assert.strictEqual(result.status, 0);
        assertContainsText(result.stdout, "Skipping AGENTS.md; existing file is unmanaged");
        assert.strictEqual(readFixture(root, "AGENTS.md"), "custom agents\n");
        assert.strictEqual(readFixture(root, ".codex/config.toml"), "custom config\n");
        assert.strictEqual(
          readFixture(root, ".agents/skills/oxlint-plugin-legibility/SKILL.md"),
          "custom skill\n",
        );
      });
    },
  },
  {
    name: "force refreshes unmanaged Codex files",
    run: () => {
      withTempRepo((root) => {
        writeFixture(root, "AGENTS.md", "custom agents\n");
        writeFixture(root, ".codex/config.toml", "custom config\n");
        writeFixture(root, ".agents/skills/oxlint-plugin-legibility/SKILL.md", "custom skill\n");

        const result = runSetup(root, ["--force", "--target", "codex"]);

        assert.strictEqual(result.status, 0);
        assertContainsText(readFixture(root, "AGENTS.md"), "pastoralist-agent-config");
        assertContainsText(readFixture(root, ".codex/config.toml"), "model_reasoning_effort");
        assertContainsText(
          readFixture(root, ".agents/skills/oxlint-plugin-legibility/SKILL.md"),
          "Oxlint Plugin Legibility",
        );
      });
    },
  },
  {
    name: "auto defaults to Codex when no agent is detected",
    run: () => {
      withTempRepo((root) => {
        const result = runSetup(root, ["--dry-run", "--target", "auto"]);

        assert.strictEqual(result.status, 0);
        assertContainsText(result.stdout, "Would write AGENTS.md");
        assertContainsText(result.stdout, "Would write .codex/config.toml");
        assertExcludesText(result.stdout, "CLAUDE.md");
      });
    },
  },
  {
    name: "CI skips setup",
    run: () => {
      withTempRepo((root) => {
        const result = runSetup(root, ["--target", "codex"], { CI: "true" });

        assert.strictEqual(result.status, 0);
        assertContainsText(result.stdout, "CI environment detected, skipping local dev setup");
        assert.strictEqual(existsSync(join(root, "AGENTS.md")), false);
      });
    },
  },
];

describe("scripts/setup setup agent-config", () => {
  agentConfigCases.forEach(({ name, run }) => test(name, run));
});

const setupSkillCases = [
  {
    name: "dry run prints Pastoralist skill install without touching disk",
    run: () => {
      withTempRepo((root) => {
        const result = runScript(setupScriptPath, root, ["skill", "--dry-run"]);

        assert.strictEqual(result.status, 0);
        assertContainsText(result.stdout, "Would install .agents/skills/pastoralist/SKILL.md");
        assert.strictEqual(existsSync(join(root, ".agents/skills/pastoralist/SKILL.md")), false);
      });
    },
  },
  {
    name: "installs the bundled Pastoralist skill",
    run: () => {
      withTempRepo((root) => {
        const result = runScript(setupScriptPath, root, ["skill"]);

        assert.strictEqual(result.status, 0);
        assert.strictEqual(
          readFixture(root, ".agents/skills/pastoralist/SKILL.md"),
          readFileSync(skillSourcePath, "utf8"),
        );
        assertContainsText(
          readFixture(root, ".agents/skills/pastoralist/.pastoralist-agent-config"),
          "pastoralist-agent-config",
        );
        assert.strictEqual(existsSync(join(root, "AGENTS.md")), false);
      });
    },
  },
  {
    name: "preserves unmanaged Pastoralist skills",
    run: () => {
      withTempRepo((root) => {
        writeFixture(root, ".agents/skills/pastoralist/SKILL.md", "custom skill\n");

        const result = runScript(setupScriptPath, root, ["skill"]);

        assert.strictEqual(result.status, 0);
        assertContainsText(
          result.stdout,
          "Skipping .agents/skills/pastoralist/SKILL.md; existing file is unmanaged",
        );
        assert.strictEqual(
          readFixture(root, ".agents/skills/pastoralist/SKILL.md"),
          "custom skill\n",
        );
      });
    },
  },
];

describe("scripts/setup setup skill", () => {
  setupSkillCases.forEach(({ name, run }) => test(name, run));
});

const localDevDryRunArgs = [
  "local-dev",
  "--dry-run",
  "--agent",
  "codex",
  "--skills",
  "all",
  "--hooks",
  "git,postinstall",
];

const localDevCases = [
  {
    name: "dry run can select agent, skills, and hooks",
    run: () => {
      withTempRepo((root) => {
        const result = runScript(setupScriptPath, root, localDevDryRunArgs);

        assert.strictEqual(result.status, 0);
        assertContainsText(result.stdout, "Would write AGENTS.md");
        assertContainsText(result.stdout, "Would install .agents/skills/pastoralist/SKILL.md");
        assertContainsText(
          result.stdout,
          "Would install .agents/skills/oxlint-plugin-legibility/SKILL.md",
        );
        assertContainsText(result.stdout, "Would install git hooks");
        assertContainsText(result.stdout, "Would add Pastoralist postinstall hook");
      });
    },
  },
  {
    name: "can skip agent config and hooks while installing selected skills",
    run: () => {
      withTempRepo((root) => {
        const result = runScript(setupScriptPath, root, [
          "local-dev",
          "--agent",
          "skip",
          "--skills",
          "pastoralist",
          "--hooks",
          "none",
        ]);

        assert.strictEqual(result.status, 0);
        assertContainsText(readFixture(root, ".agents/skills/pastoralist/SKILL.md"), "Pastoralist");
        assert.strictEqual(existsSync(join(root, "AGENTS.md")), false);
        assert.strictEqual(
          existsSync(join(root, ".agents/skills/oxlint-plugin-legibility/SKILL.md")),
          false,
        );
      });
    },
  },
];

describe("scripts/setup setup local-dev", () => {
  localDevCases.forEach(({ name, run }) => test(name, run));
});
