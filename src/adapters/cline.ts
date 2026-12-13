import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Adapter } from "./types.js";
import { replaceContexoBlock, stripContexoBlock } from "./types.js";

function preferredPath(cwd: string): { path: string; isDir: boolean } {
  const base = join(cwd, ".clinerules");
  if (existsSync(base) && statSync(base).isFile()) {
    return { path: base, isDir: false };
  }
  return { path: join(base, "contexo.md"), isDir: true };
}

export const cline: Adapter = {
  id: "cline",
  displayName: "Cline / Roo Code",
  configFileName: ".clinerules/contexo.md or .clinerules",
  supportsAtImport: false,
  detect(cwd) {
    return existsSync(join(cwd, ".clinerules"));
  },
  read(cwd) {
    const { path } = preferredPath(cwd);
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  },
  writeContexoBlock(cwd, block) {
    const { path, isDir } = preferredPath(cwd);
    if (isDir) mkdirSync(join(cwd, ".clinerules"), { recursive: true });
    const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
    const next = replaceContexoBlock(existing, block);
    writeFileSync(path, next, "utf8");
    return path;
  },
  removeContexoBlock(cwd) {
    const base = join(cwd, ".clinerules");
    if (!existsSync(base)) return null;
    if (statSync(base).isDirectory()) {
      const f = join(base, "contexo.md");
      if (!existsSync(f)) return null;
      unlinkSync(f);
      return f;
    }
    const { changed, next } = stripContexoBlock(readFileSync(base, "utf8"));
    if (!changed) return null;
    if (!next.trim()) unlinkSync(base);
    else writeFileSync(base, next, "utf8");
    return base;
  },
};
