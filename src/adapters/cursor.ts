import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Adapter } from "./types.js";
import { replaceContexoBlock, stripContexoBlock } from "./types.js";

const MDC_FRONTMATTER = [
  "---",
  "description: Contexo handoff brief (current task, decisions, dead ends, next step)",
  "alwaysApply: true",
  "---",
].join("\n");

function preferredPath(cwd: string): { path: string; isMdc: boolean } {
  const rulesDir = join(cwd, ".cursor", "rules");
  if (existsSync(join(cwd, ".cursor"))) {
    return { path: join(rulesDir, "contexo.mdc"), isMdc: true };
  }
  return { path: join(cwd, ".cursorrules"), isMdc: false };
}

function ensureMdcFrontmatter(content: string): string {
  const trimmed = content.trimStart();
  if (trimmed.startsWith("---\n") || trimmed.startsWith("---\r\n")) {
    return content;
  }
  return trimmed.length > 0 ? `${MDC_FRONTMATTER}\n\n${trimmed}` : `${MDC_FRONTMATTER}\n`;
}

export const cursor: Adapter = {
  id: "cursor",
  displayName: "Cursor",
  configFileName: ".cursor/rules/contexo.mdc or .cursorrules",
  supportsAtImport: false,
  detect(cwd) {
    return (
      existsSync(join(cwd, ".cursorrules")) ||
      existsSync(join(cwd, ".cursor")) ||
      existsSync(join(cwd, ".cursor", "rules"))
    );
  },
  read(cwd) {
    const { path } = preferredPath(cwd);
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  },
  writeContexoBlock(cwd, block) {
    const { path, isMdc } = preferredPath(cwd);
    if (isMdc) mkdirSync(join(cwd, ".cursor", "rules"), { recursive: true });
    let existing = existsSync(path) ? readFileSync(path, "utf8") : "";
    if (isMdc) {
      existing = ensureMdcFrontmatter(existing);
    }
    const next = replaceContexoBlock(existing, block);
    writeFileSync(path, next, "utf8");
    return path;
  },
  removeContexoBlock(cwd) {
    const mdcPath = join(cwd, ".cursor", "rules", "contexo.mdc");
    if (existsSync(mdcPath)) {
      unlinkSync(mdcPath);
      return mdcPath;
    }
    const legacyPath = join(cwd, ".cursorrules");
    if (!existsSync(legacyPath)) return null;
    const { changed, next } = stripContexoBlock(readFileSync(legacyPath, "utf8"));
    if (!changed) return null;
    if (!next.trim()) unlinkSync(legacyPath);
    else writeFileSync(legacyPath, next, "utf8");
    return legacyPath;
  },
};
