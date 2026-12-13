import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import kleur from "kleur";
import { allAdapters, getAdapter, type HandoffTarget } from "../adapters/index.js";

export type ClearOptions = {
  cwd?: string;
};

export function clearCommand(target: HandoffTarget = "all", opts: ClearOptions = {}): string[] {
  const cwd = opts.cwd ?? process.cwd();
  const cleared: string[] = [];

  const adapters = target === "all" ? allAdapters() : [getAdapter(target)];
  for (const adapter of adapters) {
    const removed = adapter.removeContexoBlock?.(cwd);
    if (removed) cleared.push(removed);
  }

  if (target === "all") {
    const localFile = join(cwd, ".contexo", "handoff.md");
    if (existsSync(localFile)) {
      unlinkSync(localFile);
      cleared.push(localFile);
    }
  }

  if (cleared.length === 0) {
    console.log(kleur.dim("No Contexo handoff blocks found to clear."));
  } else {
    console.log(kleur.green("✓") + ` Cleared Contexo handoff from ${cleared.length} file(s):`);
    for (const p of cleared) {
      console.log(`  ${kleur.dim(p)}`);
    }
  }
  return cleared;
}
