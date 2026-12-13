import { readFileSync } from "node:fs";
import kleur from "kleur";
import { DEFAULT_MODEL, estimateCost, formatUsd, listModels, resolveModel, type ModelId } from "../cost.js";

export type EstimateOptions = {
  file?: string;
  text?: string;
  model?: ModelId;
  expectedOutput?: number;
  all?: boolean;
};

export function estimateCommand(opts: EstimateOptions): void {
  const raw =
    opts.text ??
    (opts.file && opts.file !== "-" ? readFileSync(opts.file, "utf8") : readStdinSync());
  if (!raw.trim()) throw new Error("No input. Use --file, --text, or pipe stdin.");

  let models: string[];
  if (opts.all) {
    models = listModels();
  } else {
    const resolved = resolveModel(opts.model ?? DEFAULT_MODEL);
    if (resolved.warning) {
      console.log(kleur.yellow("! ") + resolved.warning);
    }
    models = [resolved.model];
  }

  console.log(
    kleur.dim("model".padEnd(24)) +
      kleur.dim("input".padStart(10)) +
      kleur.dim("out~".padStart(10)) +
      kleur.dim("cost~".padStart(12)),
  );
  let anyApprox = false;
  for (const m of models) {
    const e = estimateCost(raw, m, { expectedOutputTokens: opts.expectedOutput });
    if (e.isApproximate) anyApprox = true;
    const marker = e.isApproximate ? kleur.dim(" ~") : "  ";
    console.log(
      e.model.padEnd(24) +
        e.inputTokens.toLocaleString().padStart(10) +
        e.estimatedOutputTokens.toLocaleString().padStart(10) +
        formatUsd(e.totalCostUsd).padStart(12) +
        marker,
    );
  }
  if (anyApprox) {
    console.log(kleur.dim("\n~ Non-OpenAI providers have no bundled offline tokenizer; count is approximate (±10%)."));
  }
}

function readStdinSync(): string {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}
