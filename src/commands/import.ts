import { randomUUID } from "node:crypto";
import kleur from "kleur";
import { saveSession } from "../db.js";
import { countTokens, DEFAULT_MODEL, resolveModel, type ModelId } from "../cost.js";
import { formatGitSnapshotMarkdown, inspectGitContext } from "../git.js";
import { redactSecrets } from "../redact.js";
import { resolveSessionByIdOrPrefix } from "../resolve.js";
import {
  discoverLatestTranscript,
  importFromExplicitFile,
  type ImportSource,
} from "../transcripts.js";

export type ImportOptions = {
  from?: ImportSource;
  file?: string;
  name?: string;
  cwd?: string;
  model?: ModelId;
  continues?: string;
  anyProject?: boolean;
  redact?: boolean;
};

export async function importCommand(
  opts: ImportOptions = {},
): Promise<{ id: string; tokens: number; source: string; redactedCount: number }> {
  const cwd = opts.cwd ?? process.cwd();
  const git = inspectGitContext(cwd);

  const imported = opts.file
    ? importFromExplicitFile(opts.file, opts.from ?? "auto")
    : discoverLatestTranscript({
        source: opts.from ?? "auto",
        cwd: git.projectRoot,
        anyProject: Boolean(opts.anyProject),
      });

  if (!imported || !imported.text.trim()) {
    throw new Error(
      `No native transcript found for ${opts.from ?? "auto"} in ${git.projectRoot}. ` +
        "Pass --file <transcript-path> or --any-project to search across all projects.",
    );
  }

  const shouldRedact = opts.redact !== false;
  const redaction = shouldRedact ? redactSecrets(imported.text) : { text: imported.text, count: 0, types: [] };

  const gitBlock = formatGitSnapshotMarkdown(git);
  const enrichedContext = gitBlock ? `${redaction.text}\n\n${gitBlock}` : redaction.text;

  const resolvedModel = resolveModel(opts.model ?? DEFAULT_MODEL);
  if (resolvedModel.warning) {
    console.log(kleur.yellow("! ") + resolvedModel.warning);
  }
  const tokens = countTokens(enrichedContext, resolvedModel.model);

  let parentSessionId: string | null = null;
  if (opts.continues) {
    const parent = resolveSessionByIdOrPrefix(opts.continues);
    if (!parent) {
      throw new Error(`--continues ${opts.continues}: no matching session found.`);
    }
    parentSessionId = parent.id;
  }

  const id = randomUUID();
  const name =
    opts.name ??
    `${imported.source}-${imported.sessionIdHint ? imported.sessionIdHint.slice(0, 8) : new Date().toISOString().slice(0, 16).replace("T", "-")}`;

  saveSession({
    id,
    name,
    harnessSource: imported.source,
    rawContext: enrichedContext,
    rawTokens: tokens,
    parentSessionId,
    projectRoot: git.projectRoot,
    gitBranch: git.branch,
    gitHead: git.headSha,
  });

  console.log(kleur.green("✓") + ` Imported session ${kleur.bold(id.slice(0, 8))} (${kleur.dim(name)})`);
  console.log(`  ${kleur.dim("source")}   ${imported.source} ${kleur.dim(`(${imported.filePath})`)}`);
  console.log(`  ${kleur.dim("tokens")}   ${tokens.toLocaleString()}`);
  if (git.isGitRepo) {
    console.log(
      `  ${kleur.dim("git")}      ${git.branch ?? "detached"}${git.headSha ? `@${git.headSha}` : ""} (${git.statusLines.length} changed)`,
    );
  }
  if (parentSessionId) {
    console.log(`  ${kleur.dim("continues")} ${parentSessionId.slice(0, 8)}`);
  }
  if (redaction.count > 0) {
    console.log(`  ${kleur.dim("redacted")} ${redaction.count} secret(s) (${redaction.types.join(", ")})`);
  }

  return { id, tokens, source: imported.source, redactedCount: redaction.count };
}
