import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Adapter } from "./types.js";
import { replaceContexoBlock, stripContexoBlock } from "./types.js";

export const copilot: Adapter = {
  id: "copilot",
  displayName: "GitHub Copilot",
  configFileName: ".github/copilot-instructions.md",
  supportsAtImport: false,
  detect(cwd) {
    return (
      existsSync(join(cwd, ".github", "copilot-instructions.md")) ||
      existsSync(join(cwd, ".github", "instructions"))
    );
  },
  read(cwd) {
    const p = join(cwd, ".github", "copilot-instructions.md");
    return existsSync(p) ? readFileSync(p, "utf8") : null;
  },
  writeContexoBlock(cwd, block) {
    mkdirSync(join(cwd, ".github"), { recursive: true });
    const p = join(cwd, ".github", "copilot-instructions.md");
    const existing = existsSync(p) ? readFileSync(p, "utf8") : "";
    const next = replaceContexoBlock(existing, block);
    writeFileSync(p, next, "utf8");
    return p;
  },
  removeContexoBlock(cwd) {
    const p = join(cwd, ".github", "copilot-instructions.md");
    if (!existsSync(p)) return null;
    const { changed, next } = stripContexoBlock(readFileSync(p, "utf8"));
    if (!changed) return null;
    if (!next.trim()) unlinkSync(p);
    else writeFileSync(p, next, "utf8");
    return p;
  },
};
