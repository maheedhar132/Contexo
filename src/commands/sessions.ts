import kleur from "kleur";
import { listSessions, deleteSession } from "../db.js";
import { checkSessionStaleness, inspectGitContext } from "../git.js";
import { resolveSessionByIdOrPrefix } from "../resolve.js";

export function sessionsList(opts: { cwd?: string; all?: boolean } = {}): void {
  const git = inspectGitContext(opts.cwd ?? process.cwd());
  const rows = listSessions(20, {
    projectRoot: git.projectRoot,
    allProjects: Boolean(opts.all),
  });
  if (rows.length === 0) {
    console.log(
      kleur.dim(
        opts.all
          ? 'No sessions yet. Try: contexo import --from auto'
          : 'No sessions in this project yet. Try: contexo import (or contexo sessions --all)',
      ),
    );
    return;
  }
  for (const r of rows) {
    const compressed = r.compressed_tokens
      ? kleur.green(`→ ${r.compressed_tokens.toLocaleString()}`)
      : kleur.dim("(uncompressed)");
    const stale = checkSessionStaleness(r, git).length > 0 ? kleur.yellow(" [stale]") : "";
    const branchTag = r.git_branch ? kleur.dim(` (${r.git_branch})`) : "";
    console.log(
      `${kleur.bold(r.id.slice(0, 8))}  ${(r.name + branchTag).padEnd(34)}  ` +
        `${kleur.dim(r.raw_tokens.toLocaleString().padStart(7))}  ${compressed}${stale}`,
    );
  }
}

export function sessionShow(id: string, opts: { cwd?: string } = {}): void {
  const s = resolveSessionByIdOrPrefix(id);
  if (!s) {
    console.log(kleur.red(`Session ${id} not found.`));
    process.exitCode = 1;
    return;
  }
  const git = inspectGitContext(opts.cwd ?? process.cwd());
  const staleness = checkSessionStaleness(s, git);

  console.log(kleur.bold(s.name));
  console.log(`${kleur.dim("id")}          ${s.id}`);
  console.log(`${kleur.dim("source")}      ${s.harness_source ?? "(unknown)"}`);
  if (s.project_root) console.log(`${kleur.dim("project")}     ${s.project_root}`);
  if (s.git_branch || s.git_head) {
    console.log(`${kleur.dim("git")}         ${s.git_branch ?? "detached"}${s.git_head ? `@${s.git_head}` : ""}`);
  }
  console.log(`${kleur.dim("raw tokens")}  ${s.raw_tokens.toLocaleString()}`);
  if (s.compressed_tokens && s.raw_tokens > 0) {
    const ratio = ((1 - s.compressed_tokens / s.raw_tokens) * 100).toFixed(1);
    console.log(`${kleur.dim("compressed")}  ${s.compressed_tokens.toLocaleString()} (${ratio}% smaller)`);
  }
  for (const w of staleness) {
    console.log(kleur.yellow("! ") + w);
  }
  console.log();
  console.log(s.compressed_context ?? s.raw_context);
}

export function sessionDelete(id: string): void {
  const s = resolveSessionByIdOrPrefix(id);
  if (!s) {
    console.log(kleur.red(`Session ${id} not found.`));
    process.exitCode = 1;
    return;
  }
  deleteSession(s.id);
  console.log(kleur.green("✓") + ` Deleted ${s.id.slice(0, 8)} (${s.name})`);
}
