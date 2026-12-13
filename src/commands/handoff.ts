import kleur from "kleur";
import { setCompressed, getSessionChain } from "../db.js";
import {
  executeHandoffWrite,
  getAdapter,
  readExistingBrief,
  type HandoffTarget,
} from "../adapters/index.js";
import { compressContext, buildCumulativeRawContext } from "../compress.js";
import { countTokens, DEFAULT_MODEL, formatUsd, resolveModel, usdSavedForTokens } from "../cost.js";
import { resolveTargetSession } from "../resolve.js";

export type HandoffOptions = {
  session?: string;
  cwd?: string;
  apiKey?: string;
  skipCompression?: boolean;
  local?: boolean;
};

export async function handoffCommand(target: HandoffTarget, opts: HandoffOptions = {}): Promise<void> {
  const cwd = opts.cwd ?? process.cwd();
  const sessionRow = resolveTargetSession(opts.session);
  if (!sessionRow) {
    console.log(kleur.red("No session found. Save one first: contexo save --file <path>"));
    process.exitCode = 1;
    return;
  }

  const chain = getSessionChain(sessionRow.id);
  const cumulative = chain.length > 1;
  const rawTokensTotal = chain.reduce((sum, s) => sum + s.raw_tokens, 0);

  const previousBrief = readExistingBrief(target, cwd, Boolean(opts.local));

  let body = opts.skipCompression ? null : sessionRow.compressed_context;
  if (body && (cumulative || previousBrief)) body = null;
  let compressedTokens = opts.skipCompression ? rawTokensTotal : sessionRow.compressed_tokens ?? 0;

  if (!body && !opts.skipCompression) {
    const rawInput = cumulative ? buildCumulativeRawContext(chain) : sessionRow.raw_context;
    const label = [cumulative && `${chain.length} chained sessions`, previousBrief && "diffing against existing handoff"]
      .filter(Boolean)
      .join(", ");
    console.log(
      kleur.dim(`Compressing${label ? ` (${label})` : ""} (using your ANTHROPIC_API_KEY, ~$0.001 per compression)...`),
    );
    try {
      const result = await compressContext(rawInput, opts.apiKey, previousBrief);
      body = result.compressed;
      compressedTokens = countTokens(body, DEFAULT_MODEL);
      if (!cumulative && !previousBrief) setCompressed(sessionRow.id, body, compressedTokens);
      const { entry } = resolveModel(result.modelUsed);
      const compressionCost =
        (result.inputTokens * entry.input + result.outputTokens * entry.output) / 1_000_000;
      console.log(
        kleur.dim(
          `  compression: ${result.inputTokens} in → ${result.outputTokens} out ` +
            `(${formatUsd(compressionCost)})`,
        ),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(kleur.yellow("! ") + msg);
      console.log(kleur.dim("Falling back to raw context (larger, but still works)."));
      body = cumulative ? buildCumulativeRawContext(chain) : sessionRow.raw_context;
      compressedTokens = rawTokensTotal;
    }
  }

  const fallbackRaw = cumulative ? buildCumulativeRawContext(chain) : sessionRow.raw_context;
  const writeRes = executeHandoffWrite({
    target,
    cwd,
    body: body ?? fallbackRaw,
    sessionId: sessionRow.id,
    sourceHarness: sessionRow.harness_source,
    local: opts.local,
  });

  const displayName = target === "all" ? "All detected harnesses (AGENTS.md-first)" : getAdapter(target).displayName;
  console.log(
    kleur.green("✓") +
      ` Handoff ready: ${kleur.bold(displayName)}` +
      kleur.dim(` (${writeRes.primaryPath})`),
  );
  if (writeRes.bridged.length > 0) {
    console.log(kleur.dim(`  bridged     ${writeRes.bridged.join(", ")}`));
  }
  if (cumulative) {
    console.log(kleur.dim(`  cumulative across ${chain.length} sessions: ${chain.map((s) => s.harness_source ?? "?").join(" → ")}`));
  }
  if (previousBrief) {
    console.log(kleur.dim("  diffed against the existing handoff already in this file"));
  }
  const hasRealSavings = !opts.skipCompression && rawTokensTotal > 0 && compressedTokens > 0 && compressedTokens < rawTokensTotal;
  const savedPct = hasRealSavings ? ((1 - compressedTokens / rawTokensTotal) * 100).toFixed(1) : null;
  const skipNote = opts.skipCompression ? kleur.dim("  (raw, compression skipped)") : "";
  console.log(
    `  ${kleur.dim("raw")}         ${rawTokensTotal.toLocaleString()} tokens\n` +
      `  ${kleur.dim("handoff")}     ${compressedTokens.toLocaleString()} tokens` +
      (savedPct ? kleur.green(`  (-${savedPct}%)`) : skipNote),
  );
  if (hasRealSavings) {
    const usdSaved = usdSavedForTokens(rawTokensTotal - compressedTokens);
    console.log(
      kleur.dim(
        `  Saved ~${(rawTokensTotal - compressedTokens).toLocaleString()} tokens (~${formatUsd(usdSaved)}) vs. replaying full history.`,
      ),
    );
  }
  console.log(kleur.dim(`\nOpen ${displayName} in this folder to continue with full context.`));
}
