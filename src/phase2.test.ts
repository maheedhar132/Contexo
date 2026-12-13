import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, getSession, listSessions, saveSession } from "./db.js";
import { importCommand } from "./commands/import.js";
import { clearCommand } from "./commands/clear.js";
import { executeHandoffWrite } from "./adapters/index.js";
import { checkSessionStaleness, inspectGitContext } from "./git.js";
import { compressContext, detectCompressionProvider } from "./compress.js";

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "contexo-p2-"));
  process.env.CONTEXO_HOME = join(tmpDir, ".contexo");
  process.env.CONTEXO_CLAUDE_DIR = join(tmpDir, "claude-projects");
  process.env.CONTEXO_CODEX_DIR = join(tmpDir, "codex-sessions");
  process.env.CONTEXO_GEMINI_DIR = join(tmpDir, "gemini-home");
});

afterEach(() => {
  vi.restoreAllMocks();
  closeDb();
  delete process.env.CONTEXO_HOME;
  delete process.env.CONTEXO_CLAUDE_DIR;
  delete process.env.CONTEXO_CODEX_DIR;
  delete process.env.CONTEXO_GEMINI_DIR;
  rmSync(tmpDir, { recursive: true, force: true });
});

function initTempGitRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@contexo.dev"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Contexo Test"], { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "index.ts"), "export const v = 1;\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "initial"], { cwd: dir, stdio: "ignore" });
}

describe("Phase 2: native transcript importers, Git grounding & repo scoping", () => {
  it("auto-imports Claude Code JSONL transcript, attaches Git ground truth, and scopes by projectRoot", async () => {
    const repoA = join(tmpDir, "repo-a");
    const repoB = join(tmpDir, "repo-b");
    initTempGitRepo(repoA);
    initTempGitRepo(repoB);

    // Dirty a file in repoA to verify git status attachment
    writeFileSync(join(repoA, "index.ts"), "export const v = 2;\n", "utf8");

    const claudeProjDir = join(process.env.CONTEXO_CLAUDE_DIR!, "slug-repo-a");
    mkdirSync(claudeProjDir, { recursive: true });
    writeFileSync(
      join(claudeProjDir, "sess-claude-1.jsonl"),
      [
        JSON.stringify({ type: "user", cwd: repoA, message: { content: "Refactor auth middleware" } }),
        JSON.stringify({
          type: "assistant",
          cwd: repoA,
          message: {
            content: [
              { type: "text", text: "Switched to jose for Edge runtime support. Abandoned jsonwebtoken." },
              { type: "tool_use", name: "Edit", input: { file_path: "index.ts" } },
            ],
          },
        }),
      ].join("\n"),
      "utf8",
    );

    const imported = await importCommand({ from: "auto", cwd: repoA, name: "auth-edge" });
    expect(imported.source).toBe("claude-code");

    const saved = getSession(imported.id)!;
    expect(saved.raw_context).toContain("Refactor auth middleware");
    expect(saved.raw_context).toContain("[Git Ground Truth]");
    expect(saved.raw_context).toContain("M index.ts");
    expect(saved.git_head).toBeTruthy();

    // Save a session in repoB and verify repo-scoped filtering
    saveSession({
      id: "repo-b-sess",
      name: "other-project",
      harnessSource: "codex",
      rawContext: "unrelated repo B work",
      rawTokens: 5,
      projectRoot: inspectGitContext(repoB).projectRoot,
    });

    const repoAList = listSessions(20, { projectRoot: inspectGitContext(repoA).projectRoot });
    expect(repoAList.map((s) => s.id)).toEqual([imported.id]);

    const allList = listSessions(20, { allProjects: true });
    expect(allList).toHaveLength(2);
  });

  it("imports Codex rollout JSONL and Gemini chat JSON transcripts", async () => {
    const repo = join(tmpDir, "repo-multi");
    initTempGitRepo(repo);

    const codexDayDir = join(process.env.CONTEXO_CODEX_DIR!, "2026", "12", "13");
    mkdirSync(codexDayDir, { recursive: true });
    writeFileSync(
      join(codexDayDir, "rollout-2026-12-13-codex123.jsonl"),
      [
        JSON.stringify({ type: "session_meta", payload: { id: "codex123", cwd: repo } }),
        JSON.stringify({ type: "turn_context", payload: { cwd: repo, user_input: "Fix rate limiter race" } }),
        JSON.stringify({
          type: "response_item",
          payload: { role: "assistant", content: [{ text: "Implemented Redis Lua token bucket." }] },
        }),
      ].join("\n"),
      "utf8",
    );

    const codexRes = await importCommand({ from: "codex", cwd: repo });
    expect(codexRes.source).toBe("codex");
    expect(getSession(codexRes.id)?.raw_context).toContain("Redis Lua token bucket");

    const geminiChats = join(process.env.CONTEXO_GEMINI_DIR!, "tmp", "proj", "chats");
    mkdirSync(geminiChats, { recursive: true });
    writeFileSync(
      join(geminiChats, "chat-001.json"),
      JSON.stringify({
        history: [
          { role: "user", parts: [{ text: "Add SQLite FTS index" }] },
          { role: "model", parts: [{ text: "Created FTS5 virtual table." }, { functionCall: { name: "write_file" } }] },
        ],
      }),
      "utf8",
    );

    const geminiRes = await importCommand({ from: "gemini", cwd: repo });
    expect(geminiRes.source).toBe("gemini");
    expect(getSession(geminiRes.id)?.raw_context).toContain("FTS5 virtual table");
  });

  it("detects staleness when Git HEAD moves or session is old", () => {
    const repo = join(tmpDir, "repo-stale");
    initTempGitRepo(repo);
    const gitBefore = inspectGitContext(repo);

    writeFileSync(join(repo, "index.ts"), "export const v = 99;\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "second"], { cwd: repo, stdio: "ignore" });
    const gitAfter = inspectGitContext(repo);

    const warnings = checkSessionStaleness(
      {
        updated_at: Date.now() - 10 * 24 * 60 * 60 * 1000,
        git_branch: gitBefore.branch,
        git_head: gitBefore.headSha,
      },
      gitAfter,
    );
    expect(warnings.some((w) => w.includes("10 days old"))).toBe(true);
    expect(warnings.some((w) => w.includes("Git HEAD moved"))).toBe(true);
  });

  it("clearCommand strips Contexo blocks while preserving user rules and removes .contexo/handoff.md", () => {
    const dir = join(tmpDir, "clear-proj");
    mkdirSync(join(dir, ".claude"), { recursive: true });
    mkdirSync(join(dir, ".cursor"), { recursive: true });
    writeFileSync(join(dir, "CLAUDE.md"), "# Permanent Team Guide\nNever use any.\n", "utf8");

    executeHandoffWrite({
      target: "all",
      cwd: dir,
      body: "# Task\nShip feature",
      sessionId: "s-clear",
      sourceHarness: "claude-code",
      local: true,
    });

    expect(existsSync(join(dir, ".contexo", "handoff.md"))).toBe(true);
    expect(existsSync(join(dir, ".cursor", "rules", "contexo.mdc"))).toBe(true);

    const cleared = clearCommand("all", { cwd: dir });
    expect(cleared.length).toBeGreaterThanOrEqual(3);
    expect(existsSync(join(dir, ".contexo", "handoff.md"))).toBe(false);
    expect(existsSync(join(dir, ".cursor", "rules", "contexo.mdc"))).toBe(false);

    const claudeRemaining = readFileSync(join(dir, "CLAUDE.md"), "utf8");
    expect(claudeRemaining).toContain("# Permanent Team Guide");
    expect(claudeRemaining).not.toContain("contexo:context:start");
  });

  it("provider-neutral compressContext works across OpenAI, Gemini, and Ollama", async () => {
    expect(detectCompressionProvider("ollama")).toBe("ollama");

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("openai.com")) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "# Task\nOpenAI brief\n\n# Next step\nShip it." } }],
            usage: { prompt_tokens: 120, completion_tokens: 18 },
          }),
          { status: 200 },
        );
      }
      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "# Task\nGemini brief\n\n# Next step\nTest it." }] } }],
            usageMetadata: { promptTokenCount: 110, candidatesTokenCount: 16 },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          message: { content: "# Task\nOllama local brief\n\n# Next step\nRun local." },
          prompt_eval_count: 95,
          eval_count: 15,
        }),
        { status: 200 },
      );
    });

    const oa = await compressContext("raw text", { provider: "openai", apiKey: "sk-test" });
    expect(oa.providerUsed).toBe("openai");
    expect(oa.compressed).toContain("OpenAI brief");

    const gm = await compressContext("raw text", { provider: "gemini", apiKey: "gm-test" });
    expect(gm.providerUsed).toBe("gemini");
    expect(gm.compressed).toContain("Gemini brief");

    const ol = await compressContext("raw text", { provider: "ollama", model: "qwen2.5-coder" });
    expect(ol.providerUsed).toBe("ollama");
    expect(ol.compressed).toContain("Ollama local brief");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
