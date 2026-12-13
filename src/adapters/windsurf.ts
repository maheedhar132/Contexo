import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Adapter } from "./types.js";
import { replaceContexoBlock, stripContexoBlock } from "./types.js";

const WINDSURF_FRONTMATTER = ["---", "trigger: always_on", "---"].join("\n");

function preferredPath(cwd: string): { path: string; isRulesDir: boolean } {
  if (existsSync(join(cwd, ".windsurf"))) {
    return { path: join(cwd, ".windsurf", "rules", "contexo.md"), isRulesDir: true };
  }
  return { path: join(cwd, ".windsurfrules"), isRulesDir: false };
}

export const windsurf: Adapter = {
  id: "windsurf",
  displayName: "Windsurf",
  configFileName: ".windsurf/rules/contexo.md or .windsurfrules",
  supportsAtImport: false,
  detect(cwd) {
    return existsSync(join(cwd, ".windsurfrules")) || existsSync(join(cwd, ".windsurf"));
  },
  read(cwd) {
    const { path } = preferredPath(cwd);
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  },
  writeContexoBlock(cwd, block) {
    const { path, isRulesDir } = preferredPath(cwd);
    if (isRulesDir) mkdirSync(join(cwd, ".windsurf", "rules"), { recursive: true });
    let existing = existsSync(path) ? readFileSync(path, "utf8") : "";
    if (isRulesDir && !existing.trimStart().startsWith("---")) {
      existing = existing.trim() ? `${WINDSURF_FRONTMATTER}\n\n${existing.trim()}` : `${WINDSURF_FRONTMATTER}\n`;
    }
    const next = replaceContexoBlock(existing, block);
    writeFileSync(path, next, "utf8");
    return path;
  },
  removeContexoBlock(cwd) {
    const rulesFile = join(cwd, ".windsurf", "rules", "contexo.md");
    if (existsSync(rulesFile)) {
      unlinkSync(rulesFile);
      return rulesFile;
    }
    const legacy = join(cwd, ".windsurfrules");
    if (!existsSync(legacy)) return null;
    const { changed, next } = stripContexoBlock(readFileSync(legacy, "utf8"));
    if (!changed) return null;
    if (!next.trim()) unlinkSync(legacy);
    else writeFileSync(legacy, next, "utf8");
    return legacy;
  },
};
