import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import kleur from "kleur";
import { saveSession } from "../db.js";
import { countTokens, DEFAULT_MODEL, resolveModel, type ModelId } from "../cost.js";
import { detectHarnesses } from "../adapters/index.js";
import { formatGitSnapshotMarkdown, inspectGitContext } from "../git.js";
import { redactSecrets } from "../redact.js";
import { resolveSessionByIdOrPrefix } from "../resolve.js";
import { importCommand } from "./import.js";
import type { ImportSource } from "../transcripts.js";

export type SaveOptions = {
  name?: string;
  file?: string;
  text?: string;
  model?: ModelId;
  cwd?: string;
  continues?: string;
  from?: string;
  auto?: boolean;
  redact?: boolean;
};

export async function saveCommand(opts: SaveOptions): Promise<{ id: string; tokens: number; redactedCount?: number }> {
  const cwd = opts.cwd ?? process.cwd();

  if (opts.auto) {
    const res = await importCommand({
      from: (opts.from as ImportSource | undefined) ?? "auto",
      name: opts.name,
      cwd,
      model: opts.model,
      continues: opts.continues,
      redact: opts.redact,
    });
    return { id: res.id, tokens: res.tokens, redactedCount: res.redactedCount };
  }

  const raw = resolveInput(opts);
  if (!raw.trim()) {
    throw new Error("No context provided. Use --auto, --file <path>, --text <str>, or pipe stdin.");
  }

  const shouldRedact = opts.redact !== false;
  const redaction = shouldRedact ? redactSecrets(raw) : { text: raw, count: 0, types: [] };

  const git = inspectGitContext(cwd);
  const gitBlock = formatGitSnapshotMarkdown(git);
  const enriched =
    gitBlock && !redaction.text.includes("[Git Ground Truth]")
      ? `${redaction.text.trim()}\n\n${gitBlock}`
      : redaction.text;

  const resolvedModel = resolveModel(opts.model ?? DEFAULT_MODEL);
  if (resolvedModel.warning) {
    console.log(kleur.yellow("! ") + resolvedModel.warning);
  }
  const tokens = countTokens(enriched, resolvedModel.model);
  const id = randomUUID();
  const name = opts.name ?? `session-${new Date().toISOString().slice(0, 16).replace("T", "-")}`;
  const detectedHarnesses = detectHarnesses(cwd);
  const detected =
    opts.from ?? (detectedHarnesses.length === 1 ? detectedHarnesses[0]!.id : null);

  let parentSessionId: string | null = null;
  if (opts.continues) {
    const parent = resolveSessionByIdOrPrefix(opts.continues);
    if (!parent) {
      throw new Error(`--continues ${opts.continues}: no matching session found.`);
    }
    parentSessionId = parent.id;
  }

  saveSession({
    id,
    name,
    harnessSource: detected,
    rawContext: enriched,
    rawTokens: tokens,
    parentSessionId,
    projectRoot: git.projectRoot,
    gitBranch: git.branch,
    gitHead: git.headSha,
  });

  console.log(kleur.green("✓") + ` Saved session ${kleur.bold(id.slice(0, 8))} (${kleur.dim(name)})`);
  console.log(`  ${kleur.dim("tokens")}   ${tokens.toLocaleString()}`);
  if (detected) console.log(`  ${kleur.dim("source")}   ${detected}`);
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
  return { id, tokens, redactedCount: redaction.count };
}

function resolveInput(opts: SaveOptions): string {
  if (opts.text) return opts.text;
  if (opts.file && opts.file !== "-") return readFileSync(opts.file, "utf8");
  return readStdinSync();
}

function readStdinSync(): string {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}
