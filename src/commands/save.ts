import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import kleur from "kleur";
import { saveSession } from "../db.js";
import { countTokens, DEFAULT_MODEL, resolveModel, type ModelId } from "../cost.js";
import { detectHarnesses } from "../adapters/index.js";
import { resolveSessionByIdOrPrefix } from "../resolve.js";

export type SaveOptions = {
  name?: string;
  file?: string;
  text?: string;
  model?: ModelId;
  cwd?: string;
  continues?: string;
  from?: string;
};

export async function saveCommand(opts: SaveOptions): Promise<{ id: string; tokens: number }> {
  const cwd = opts.cwd ?? process.cwd();
  const raw = resolveInput(opts);
  if (!raw.trim()) throw new Error("No context provided. Use --file <path>, --text <str>, or pipe stdin.");

  const resolvedModel = resolveModel(opts.model ?? DEFAULT_MODEL);
  if (resolvedModel.warning) {
    console.log(kleur.yellow("! ") + resolvedModel.warning);
  }
  const tokens = countTokens(raw, resolvedModel.model);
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

  saveSession({ id, name, harnessSource: detected, rawContext: raw, rawTokens: tokens, parentSessionId });

  console.log(kleur.green("✓") + ` Saved session ${kleur.bold(id.slice(0, 8))} (${kleur.dim(name)})`);
  console.log(`  ${kleur.dim("tokens")}   ${tokens.toLocaleString()}`);
  if (detected) console.log(`  ${kleur.dim("source")}   ${detected}`);
  if (parentSessionId) {
    console.log(`  ${kleur.dim("continues")} ${parentSessionId.slice(0, 8)}`);
  }
  return { id, tokens };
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
