import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { claudeCode } from "./claude-code.js";
import { cline } from "./cline.js";
import { codex } from "./codex.js";
import { copilot } from "./copilot.js";
import { cursor } from "./cursor.js";
import { gemini } from "./gemini.js";
import { windsurf } from "./windsurf.js";
import {
  extractContexoBlockBody,
  wrapBridgeBlock,
  wrapContexoBlock,
  writeLocalHandoffFile,
  type Adapter,
  type HandoffTarget,
  type HarnessId,
} from "./types.js";

export * from "./types.js";
export { claudeCode, codex, cursor, copilot, gemini, windsurf, cline };

export const ADAPTERS: Record<HarnessId, Adapter> = {
  "claude-code": claudeCode,
  codex,
  cursor,
  copilot,
  gemini,
  windsurf,
  cline,
};

export function getAdapter(id: HarnessId): Adapter {
  return ADAPTERS[id];
}

export function allAdapters(): Adapter[] {
  return Object.values(ADAPTERS);
}

export function detectHarnesses(cwd: string): Adapter[] {
  return allAdapters().filter((a) => a.detect(cwd));
}

export function readExistingBrief(target: HandoffTarget, cwd: string, local = false): string | null {
  const localPath = join(cwd, ".contexo", "handoff.md");
  if (local && existsSync(localPath)) {
    return extractContexoBlockBody(readFileSync(localPath, "utf8"));
  }
  if (target === "all") {
    const agentsContent = codex.read(cwd);
    if (agentsContent) {
      const b = extractContexoBlockBody(agentsContent);
      if (b) return b;
    }
    if (existsSync(localPath)) {
      const b = extractContexoBlockBody(readFileSync(localPath, "utf8"));
      if (b) return b;
    }
    return null;
  }
  const content = getAdapter(target).read(cwd);
  if (!content) return null;
  const direct = extractContexoBlockBody(content);
  if (direct) return direct;
  if (existsSync(localPath)) {
    return extractContexoBlockBody(readFileSync(localPath, "utf8"));
  }
  return null;
}

export type HandoffWriteResult = {
  primaryPath: string;
  writtenTo: string[];
  bridged: HarnessId[];
};

// Executes a handoff write:
// - If `local` is true: stores the full brief in gitignored `.contexo/handoff.md`
//   and writes lightweight bridge pointers into the target harness(es).
// - If `target === "all"`: AGENTS.md-first — writes the canonical brief to `AGENTS.md`
//   (read natively by Codex, Copilot, Cursor, Windsurf, Aider, Goose, Zed, etc.) and
//   bridges any other detected harnesses (`CLAUDE.md` via `@AGENTS.md`, `GEMINI.md` via `@AGENTS.md`,
//   `.cursor/rules/contexo.mdc` with `alwaysApply: true`, etc.).
export function executeHandoffWrite(input: {
  target: HandoffTarget;
  cwd: string;
  body: string;
  sessionId: string;
  sourceHarness: string | null;
  local?: boolean;
}): HandoffWriteResult {
  const { target, cwd, body, sessionId, sourceHarness, local } = input;
  const fullBlock = wrapContexoBlock(body, sessionId, sourceHarness);
  const writtenTo: string[] = [];
  const bridged: HarnessId[] = [];

  if (local) {
    const { fullPath, relPath } = writeLocalHandoffFile(cwd, fullBlock);
    writtenTo.push(fullPath);

    const adaptersToBridge =
      target === "all"
        ? (() => {
            const detected = detectHarnesses(cwd);
            return detected.length > 0 ? detected : [codex, claudeCode];
          })()
        : [getAdapter(target)];

    for (const adapter of adaptersToBridge) {
      const bridgeBlock = wrapBridgeBlock(relPath, Boolean(adapter.supportsAtImport), sessionId, sourceHarness);
      writtenTo.push(adapter.writeContexoBlock(cwd, bridgeBlock));
      bridged.push(adapter.id);
    }
    return { primaryPath: fullPath, writtenTo, bridged };
  }

  if (target === "all") {
    const primaryPath = codex.writeContexoBlock(cwd, fullBlock);
    writtenTo.push(primaryPath);

    for (const adapter of detectHarnesses(cwd)) {
      if (adapter.id === "codex") continue;
      const bridgeBlock = wrapBridgeBlock("AGENTS.md", Boolean(adapter.supportsAtImport), sessionId, sourceHarness);
      writtenTo.push(adapter.writeContexoBlock(cwd, bridgeBlock));
      bridged.push(adapter.id);
    }
    return { primaryPath, writtenTo, bridged };
  }

  const adapter = getAdapter(target);
  const primaryPath = adapter.writeContexoBlock(cwd, fullBlock);
  writtenTo.push(primaryPath);
  return { primaryPath, writtenTo, bridged };
}
