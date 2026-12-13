import kleur from "kleur";
import { compressContext, type CompressionProvider } from "../compress.js";
import { redactSecrets } from "../redact.js";
import { GOLDEN_EVAL_CASES, runReferenceEvalSuite, scoreBrief, summarizeEvalScores } from "../eval.js";

export async function evalCommand(opts: {
  live?: boolean;
  provider?: CompressionProvider;
  model?: string;
  json?: boolean;
} = {}): Promise<void> {
  let summary;
  if (opts.live) {
    const scores = [];
    for (const c of GOLDEN_EVAL_CASES) {
      const redactedInput = redactSecrets(c.rawTranscript).text;
      const res = await compressContext(redactedInput, {
        previousBrief: c.previousBrief ?? null,
        provider: opts.provider,
        model: opts.model,
      });
      const cleanBrief = redactSecrets(res.compressed).text;
      scores.push(scoreBrief(c, cleanBrief));
    }
    summary = summarizeEvalScores(scores);
  } else {
    summary = runReferenceEvalSuite();
  }

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  console.log(
    kleur.bold(`Contexo Brief Quality Benchmark (${opts.live ? "live model" : "golden reference corpus"})`),
  );
  console.log(
    kleur.dim("case".padEnd(24)) +
      kleur.dim("raw→brief".padStart(16)) +
      kleur.dim("saved".padStart(10)) +
      kleur.dim("dead-ends".padStart(12)) +
      kleur.dim("decisions".padStart(12)) +
      kleur.dim("leaks".padStart(8)),
  );
  for (const s of summary.cases) {
    console.log(
      s.caseId.padEnd(24) +
        `${s.rawTokens}→${s.briefTokens}`.padStart(16) +
        kleur.green(`-${s.tokenReductionPct.toFixed(1)}%`.padStart(10)) +
        `${(s.deadEndRetention * 100).toFixed(0)}%`.padStart(12) +
        `${(s.decisionAccuracy * 100).toFixed(0)}%`.padStart(12) +
        (s.secretLeaks === 0 ? kleur.green("0".padStart(8)) : kleur.red(String(s.secretLeaks).padStart(8))),
    );
  }
  console.log();
  console.log(`  ${kleur.dim("median token reduction")}  ${kleur.green(`-${summary.medianTokenReductionPct.toFixed(1)}%`)}`);
  console.log(`  ${kleur.dim("dead-end retention")}      ${kleur.bold(`${summary.meanDeadEndRetentionPct.toFixed(1)}%`)}`);
  console.log(`  ${kleur.dim("decision accuracy")}       ${kleur.bold(`${summary.meanDecisionAccuracyPct.toFixed(1)}%`)}`);
  console.log(`  ${kleur.dim("secret leaks")}            ${summary.totalSecretLeaks === 0 ? kleur.green("0") : kleur.red(String(summary.totalSecretLeaks))}`);
}
