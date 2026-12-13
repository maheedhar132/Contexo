import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const HARNESS_IDS = [
  "claude-code",
  "codex",
  "cursor",
  "copilot",
  "gemini",
  "windsurf",
  "cline",
] as const;

export type HarnessId = (typeof HARNESS_IDS)[number];

export const HANDOFF_TARGETS = [...HARNESS_IDS, "all"] as const;
export type HandoffTarget = (typeof HANDOFF_TARGETS)[number];

export function isHarnessId(value: string): value is HarnessId {
  return (HARNESS_IDS as readonly string[]).includes(value);
}

export function isHandoffTarget(value: string): value is HandoffTarget {
  return (HANDOFF_TARGETS as readonly string[]).includes(value);
}

export type Adapter = {
  id: HarnessId;
  displayName: string;
  configFileName: string;
  supportsAtImport?: boolean;
  detect(cwd: string): boolean;
  read(cwd: string): string | null;
  writeContexoBlock(cwd: string, block: string): string;
  removeContexoBlock?(cwd: string): string | null;
};

export const CONTEXO_BLOCK_START = "<!-- contexo:context:start -->";
export const CONTEXO_BLOCK_END = "<!-- contexo:context:end -->";

export function wrapContexoBlock(body: string, sessionId: string, sourceHarness: string | null): string {
  const header = `> Contexo context handoff — session \`${sessionId}\`${
    sourceHarness ? ` from \`${sourceHarness}\`` : ""
  }. Do not edit inside the markers; regenerate with \`contexo handoff\`.`;
  return `${CONTEXO_BLOCK_START}\n${header}\n\n${body.trim()}\n${CONTEXO_BLOCK_END}`;
}

export function wrapBridgeBlock(
  targetRelPath: string,
  supportsAtImport: boolean,
  sessionId: string,
  sourceHarness: string | null,
): string {
  const normalized = targetRelPath.replace(/\\/g, "/");
  const body = supportsAtImport
    ? `Active Contexo handoff brief imported below:\n@${normalized}`
    : `Active Contexo handoff brief is stored in \`${normalized}\`. Read \`${normalized}\` at session start before making changes (carry all Dead ends forward).`;
  return wrapContexoBlock(body, sessionId, sourceHarness);
}

export function writeLocalHandoffFile(cwd: string, block: string): { fullPath: string; relPath: string } {
  const dir = join(cwd, ".contexo");
  mkdirSync(dir, { recursive: true });
  const gitignorePath = join(dir, ".gitignore");
  if (!existsSync(gitignorePath)) {
    writeFileSync(gitignorePath, "*\n", "utf8");
  }
  const fullPath = join(dir, "handoff.md");
  writeFileSync(fullPath, block + "\n", "utf8");
  return { fullPath, relPath: ".contexo/handoff.md" };
}

export function extractContexoBlockBody(existing: string): string | null {
  const startIdx = existing.indexOf(CONTEXO_BLOCK_START);
  const endIdx = existing.indexOf(CONTEXO_BLOCK_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return null;
  const inner = existing.slice(startIdx + CONTEXO_BLOCK_START.length, endIdx).trim();
  const withoutHeader = inner.replace(/^>.*\r?\n\r?\n?/, "").trim();
  if (!withoutHeader || withoutHeader.startsWith("Active Contexo handoff brief")) return null;
  return withoutHeader;
}

export function replaceContexoBlock(existing: string, block: string): string {
  const startIdx = existing.indexOf(CONTEXO_BLOCK_START);
  const endIdx = existing.indexOf(CONTEXO_BLOCK_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return existing.trim() + (existing.trim() ? "\n\n" : "") + block + "\n";
  }
  const before = existing.slice(0, startIdx).replace(/\s+$/, "");
  const after = existing.slice(endIdx + CONTEXO_BLOCK_END.length).replace(/^\s+/, "");
  const parts = [before, block, after].filter((p) => p.length > 0);
  return parts.join("\n\n") + "\n";
}

export function stripContexoBlock(existing: string): { changed: boolean; next: string } {
  const startIdx = existing.indexOf(CONTEXO_BLOCK_START);
  const endIdx = existing.indexOf(CONTEXO_BLOCK_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return { changed: false, next: existing };
  }
  const before = existing.slice(0, startIdx).replace(/\s+$/, "");
  const after = existing.slice(endIdx + CONTEXO_BLOCK_END.length).replace(/^\s+/, "");
  const parts = [before, after].filter((p) => p.length > 0);
  return { changed: true, next: parts.length > 0 ? parts.join("\n\n") + "\n" : "" };
}
