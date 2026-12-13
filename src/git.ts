import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

export type GitContext = {
  projectRoot: string;
  isGitRepo: boolean;
  branch: string | null;
  headSha: string | null;
  statusLines: string[];
  diffStat: string | null;
};

function runGit(cwd: string, args: string[]): string | null {
  try {
    const out = execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    });
    return out.trim();
  } catch {
    return null;
  }
}

export function normalizeProjectRoot(p: string): string {
  const abs = resolve(p);
  try {
    return realpathSync.native(abs).replace(/[\\/]+$/, "");
  } catch {
    return abs.replace(/[\\/]+$/, "");
  }
}

export function inspectGitContext(cwd: string = process.cwd()): GitContext {
  const absCwd = normalizeProjectRoot(cwd);
  const topLevel = runGit(absCwd, ["rev-parse", "--show-toplevel"]);
  if (!topLevel) {
    return {
      projectRoot: absCwd,
      isGitRepo: false,
      branch: null,
      headSha: null,
      statusLines: [],
      diffStat: null,
    };
  }

  const projectRoot = normalizeProjectRoot(topLevel);
  const branch = runGit(projectRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const headSha = runGit(projectRoot, ["rev-parse", "--short", "HEAD"]);
  const rawStatus = runGit(projectRoot, ["status", "--porcelain"]) ?? "";
  const statusLines = rawStatus
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0)
    .slice(0, 25);

  const diffStat =
    (headSha ? runGit(projectRoot, ["diff", "--stat", "HEAD"]) : runGit(projectRoot, ["diff", "--stat"])) ||
    null;

  return {
    projectRoot,
    isGitRepo: true,
    branch: branch || null,
    headSha: headSha || null,
    statusLines,
    diffStat: diffStat ? diffStat.split(/\r?\n/).slice(-15).join("\n") : null,
  };
}

export function formatGitSnapshotMarkdown(git: GitContext): string {
  if (!git.isGitRepo) return "";
  const lines: string[] = ["[Git Ground Truth]"];
  const refParts = [git.branch && `branch: ${git.branch}`, git.headSha && `HEAD: ${git.headSha}`].filter(Boolean);
  if (refParts.length > 0) lines.push(refParts.join(" | "));
  if (git.statusLines.length > 0) {
    lines.push("Working tree changes:");
    for (const s of git.statusLines) {
      lines.push(`  ${s}`);
    }
  } else {
    lines.push("Working tree: clean");
  }
  if (git.diffStat) {
    lines.push("Diff stat:");
    lines.push(git.diffStat);
  }
  return lines.join("\n");
}

export function checkSessionStaleness(
  session: {
    updated_at: number;
    git_branch?: string | null;
    git_head?: string | null;
  },
  currentGit: GitContext,
  maxAgeDays = 7,
): string[] {
  const warnings: string[] = [];
  const ageMs = Date.now() - session.updated_at;
  const ageDays = ageMs / (24 * 60 * 60 * 1000);
  if (ageDays >= maxAgeDays) {
    warnings.push(`Session is ${Math.floor(ageDays)} days old — verify decisions still apply.`);
  }
  if (session.git_branch && currentGit.branch && session.git_branch !== currentGit.branch) {
    warnings.push(`Saved on branch "${session.git_branch}", current branch is "${currentGit.branch}".`);
  }
  if (session.git_head && currentGit.headSha && session.git_head !== currentGit.headSha) {
    warnings.push(`Git HEAD moved since save (${session.git_head} → ${currentGit.headSha}).`);
  }
  return warnings;
}
