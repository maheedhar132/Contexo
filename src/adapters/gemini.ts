import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Adapter } from "./types.js";
import { replaceContexoBlock, stripContexoBlock } from "./types.js";

export const gemini: Adapter = {
  id: "gemini",
  displayName: "Gemini CLI",
  configFileName: "GEMINI.md",
  supportsAtImport: true,
  detect(cwd) {
    return (
      existsSync(join(cwd, "GEMINI.md")) ||
      existsSync(join(cwd, ".gemini")) ||
      existsSync(join(cwd, "gemini-extension.json"))
    );
  },
  read(cwd) {
    const p = join(cwd, "GEMINI.md");
    return existsSync(p) ? readFileSync(p, "utf8") : null;
  },
  writeContexoBlock(cwd, block) {
    const p = join(cwd, "GEMINI.md");
    const existing = existsSync(p) ? readFileSync(p, "utf8") : "";
    const next = replaceContexoBlock(existing, block);
    writeFileSync(p, next, "utf8");
    return p;
  },
  removeContexoBlock(cwd) {
    const p = join(cwd, "GEMINI.md");
    if (!existsSync(p)) return null;
    const { changed, next } = stripContexoBlock(readFileSync(p, "utf8"));
    if (!changed) return null;
    if (!next.trim()) unlinkSync(p);
    else writeFileSync(p, next, "utf8");
    return p;
  },
};
