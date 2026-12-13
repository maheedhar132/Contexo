import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, getSession, getStatsSummary, saveSession, setBudget, setCompressed, spendSince } from "./db.js";
import { budgetRun, parseCostDeltaFromLine, type CostScannerState } from "./commands/budget.js";
import { hookCommand } from "./commands/hook.js";
import { cursor } from "./adapters/cursor.js";
import { wrapContexoBlock } from "./adapters/types.js";
import { estimateCost, resolveModel } from "./cost.js";
import { AmbiguousSessionPrefixError, resolveSessionByIdOrPrefix } from "./resolve.js";

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "contexo-p0-"));
  process.env.CONTEXO_HOME = join(tmpDir, ".contexo");
});

afterEach(() => {
  closeDb();
  delete process.env.CONTEXO_HOME;
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("Phase 0 regressions", () => {
  it("D1 & D2: budgetRun handles same-ms cumulative cost lines without crashing or double-counting", async () => {
    setBudget("daily", 1.0);
    const code = await budgetRun([
      process.execPath,
      "-e",
      "console.log('Total cost: $0.40'); console.log('Total cost: $0.40'); console.log('Total cost: $0.40'); console.log('price = $9.99');",
    ]);
    expect(code).toBe(0);
    expect(spendSince(Date.now() - 60_000)).toBeCloseTo(0.4, 4);
  });

  it("D2: parseCostDeltaFromLine distinguishes cumulative totals, incremental turns, and non-cost lines", () => {
    const state: CostScannerState = { lastCumulative: 0 };
    expect(parseCostDeltaFromLine("const itemPrice = '$49.99';", state)).toBe(0);
    expect(parseCostDeltaFromLine("Total cost: $0.40", state)).toBeCloseTo(0.4, 5);
    expect(parseCostDeltaFromLine("Total cost: $0.40", state)).toBe(0);
    expect(parseCostDeltaFromLine("Total cost: $0.65", state)).toBeCloseTo(0.25, 5);
    expect(parseCostDeltaFromLine("[agent] working on step 1... this turn cost $1.25", state)).toBeCloseTo(1.25, 5);
  });

  it("D3: hookCommand parses Claude Code PreCompact/SessionEnd JSON payload and saves transcript_path", async () => {
    const transcriptPath = join(tmpDir, "session-abc12345.jsonl");
    const jsonl = [
      JSON.stringify({ type: "user", message: { content: "Migrate auth to JWT RS256" } }),
      JSON.stringify({
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "Tried HS256 first, rejected for key rotation. Implementing RS256." },
            { type: "tool_use", name: "Edit", input: { file_path: "src/auth.ts" } },
          ],
        },
      }),
    ].join("\n");
    writeFileSync(transcriptPath, jsonl, "utf8");

    const res = await hookCommand({
      input: JSON.stringify({
        hook_event_name: "PreCompact",
        session_id: "abc12345-6789-0000-1111-222233334444",
        transcript_path: transcriptPath,
      }),
    });
    expect(res.saved).toBe(true);
    const saved = getSession("abc12345-6789-0000-1111-222233334444");
    expect(saved?.harness_source).toBe("claude-code");
    expect(saved?.raw_context).toContain("Migrate auth to JWT RS256");
    expect(saved?.raw_context).toContain("[tool:Edit src/auth.ts]");
  });

  it("D4: Cursor .mdc adapter writes YAML frontmatter with alwaysApply: true outside Contexo markers", () => {
    const proj = join(tmpDir, "proj");
    mkdirSync(join(proj, ".cursor"), { recursive: true });
    const block1 = wrapContexoBlock("# Task\nFirst pass", "s1", "claude-code");
    const outPath = cursor.writeContexoBlock(proj, block1);
    expect(outPath).toContain("contexo.mdc");

    const content1 = readFileSync(outPath, "utf8");
    expect(content1.startsWith("---\n")).toBe(true);
    expect(content1).toContain("alwaysApply: true");
    expect(content1).toContain("# Task\nFirst pass");

    // Second handoff replaces the Contexo block while preserving frontmatter once
    const block2 = wrapContexoBlock("# Task\nSecond pass", "s2", "codex");
    cursor.writeContexoBlock(proj, block2);
    const content2 = readFileSync(outPath, "utf8");
    expect(content2.match(/alwaysApply: true/g)?.length).toBe(1);
    expect(content2).toContain("# Task\nSecond pass");
    expect(content2).not.toContain("First pass");
  });

  it("D5 & D9: unknown models fall back gracefully with warning, Gemini models work, and user pricing.json overrides work", () => {
    const geminiEst = estimateCost("Hello Gemini!", "gemini-2.5-pro");
    expect(geminiEst.provider).toBe("google");
    expect(geminiEst.warning).toBeUndefined();

    const unknown = resolveModel("totally-unknown-model-v99");
    expect(unknown.model).toBe("claude-sonnet-4-5");
    expect(unknown.warning).toContain("totally-unknown-model-v99");

    mkdirSync(process.env.CONTEXO_HOME!, { recursive: true });
    writeFileSync(
      join(process.env.CONTEXO_HOME!, "pricing.json"),
      JSON.stringify({ "custom-corp-llm": { provider: "openai", input: 0.5, output: 1.5 } }),
      "utf8",
    );
    const customEst = estimateCost("Custom prompt", "custom-corp-llm");
    expect(customEst.model).toBe("custom-corp-llm");
    expect(customEst.warning).toBeUndefined();
  });

  it("D7: getStatsSummary clamps tokensSaved >= 0 when compressed brief exceeds tiny raw input", () => {
    saveSession({ id: "tiny", name: "tiny", harnessSource: null, rawContext: "hi", rawTokens: 5 });
    setCompressed("tiny", "longer structured brief", 30);
    const stats = getStatsSummary();
    expect(stats.tokensSaved).toBe(0);
  });

  it("D11: resolveSessionByIdOrPrefix throws AmbiguousSessionPrefixError on ambiguous prefix", () => {
    saveSession({ id: "deadbeef-1111", name: "one", harnessSource: null, rawContext: "a", rawTokens: 1 });
    saveSession({ id: "deadbeef-2222", name: "two", harnessSource: null, rawContext: "b", rawTokens: 1 });
    expect(() => resolveSessionByIdOrPrefix("deadbeef")).toThrow(AmbiguousSessionPrefixError);
    expect(resolveSessionByIdOrPrefix("deadbeef-1")?.id).toBe("deadbeef-1111");
  });
});
