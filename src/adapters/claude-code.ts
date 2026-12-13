import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Adapter } from "./types.js";
import { replaceContexoBlock, stripContexoBlock } from "./types.js";

export const claudeCode: Adapter = {
  id: "claude-code",
  displayName: "Claude Code",
  configFileName: "CLAUDE.md",
  supportsAtImport: true,
  detect(cwd) {
    return existsSync(join(cwd, "CLAUDE.md")) || existsSync(join(cwd, ".claude"));
  },
  read(cwd) {
    const p = join(cwd, "CLAUDE.md");
    return existsSync(p) ? readFileSync(p, "utf8") : null;
  },
  writeContexoBlock(cwd, block) {
    const p = join(cwd, "CLAUDE.md");
    const existing = existsSync(p) ? readFileSync(p, "utf8") : "";
    const next = replaceContexoBlock(existing, block);
    writeFileSync(p, next, "utf8");
    return p;
  },
  removeContexoBlock(cwd) {
    const p = join(cwd, "CLAUDE.md");
    if (!existsSync(p)) return null;
    const { changed, next } = stripContexoBlock(readFileSync(p, "utf8"));
    if (!changed) return null;
    if (!next.trim()) unlinkSync(p);
    else writeFileSync(p, next, "utf8");
    return p;
  },
};
