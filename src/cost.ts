import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { encoding_for_model, get_encoding, type TiktokenModel } from "tiktoken";
import { getContexoHome } from "./paths.js";
import builtinPricing from "./pricing.json" with { type: "json" };

export type Provider = "anthropic" | "openai" | "google" | "other";

export type BuiltinModelId = keyof typeof builtinPricing;
export type ModelId = BuiltinModelId | (string & {});

export type ModelPricingEntry = {
  provider: Provider;
  input: number;
  output: number;
};

export const DEFAULT_MODEL: BuiltinModelId = "claude-sonnet-4-5";

function loadPricingTable(): Record<string, ModelPricingEntry> {
  const table: Record<string, ModelPricingEntry> = { ...(builtinPricing as Record<string, ModelPricingEntry>) };
  const overridePath = join(getContexoHome(), "pricing.json");
  if (existsSync(overridePath)) {
    try {
      const raw = JSON.parse(readFileSync(overridePath, "utf8")) as Record<string, Partial<ModelPricingEntry>>;
      for (const [k, v] of Object.entries(raw)) {
        if (v && typeof v.input === "number" && typeof v.output === "number") {
          table[k] = {
            provider: (v.provider as Provider) ?? "other",
            input: v.input,
            output: v.output,
          };
        }
      }
    } catch {
      // Ignore malformed user override so CLI/MCP never crashes on startup.
    }
  }
  return table;
}

export function resolveModel(input?: string | null): {
  model: string;
  entry: ModelPricingEntry;
  warning?: string;
} {
  const table = loadPricingTable();
  const trimmed = input?.trim();
  if (!trimmed) {
    return { model: DEFAULT_MODEL, entry: table[DEFAULT_MODEL]! };
  }
  if (table[trimmed]) {
    return { model: trimmed, entry: table[trimmed]! };
  }
  const lower = trimmed.toLowerCase();
  if (table[lower]) {
    return { model: lower, entry: table[lower]! };
  }
  return {
    model: DEFAULT_MODEL,
    entry: table[DEFAULT_MODEL]!,
    warning: `Unknown model "${trimmed}"; falling back to ${DEFAULT_MODEL} for token/cost estimation.`,
  };
}

export function providerFor(model: ModelId): Provider {
  return resolveModel(model).entry.provider;
}

// Anthropic and Google don't ship offline tokenizers in Node; cl100k_base / o200k_base
// is close enough for offline cost preflight (typically within 5-10%) and flagged with isApproximate.
function encoderFor(model: string, provider: Provider): { encode: (text: string) => Uint32Array; free: () => void } {
  if (provider === "openai") {
    try {
      const enc = encoding_for_model(model as unknown as TiktokenModel);
      return { encode: (t) => enc.encode(t), free: () => enc.free() };
    } catch {
      const enc = get_encoding("o200k_base");
      return { encode: (t) => enc.encode(t), free: () => enc.free() };
    }
  }
  const enc = get_encoding("cl100k_base");
  return { encode: (t) => enc.encode(t), free: () => enc.free() };
}

export function countTokens(text: string, model: ModelId = DEFAULT_MODEL): number {
  const resolved = resolveModel(model);
  const enc = encoderFor(resolved.model, resolved.entry.provider);
  try {
    return enc.encode(text).length;
  } finally {
    enc.free();
  }
}

export type CostEstimate = {
  model: string;
  provider: Provider;
  inputTokens: number;
  estimatedOutputTokens: number;
  inputCostUsd: number;
  estimatedOutputCostUsd: number;
  totalCostUsd: number;
  isApproximate: boolean;
  warning?: string;
};

export function estimateCost(
  text: string,
  model: ModelId = DEFAULT_MODEL,
  opts: { expectedOutputTokens?: number } = {},
): CostEstimate {
  const resolved = resolveModel(model);
  const inputTokens = countTokens(text, resolved.model);
  const estimatedOutputTokens =
    opts.expectedOutputTokens ?? Math.min(4000, Math.round(inputTokens * 0.25));
  const { entry } = resolved;
  const inputCostUsd = (inputTokens / 1_000_000) * entry.input;
  const estimatedOutputCostUsd = (estimatedOutputTokens / 1_000_000) * entry.output;
  return {
    model: resolved.model,
    provider: entry.provider,
    inputTokens,
    estimatedOutputTokens,
    inputCostUsd,
    estimatedOutputCostUsd,
    totalCostUsd: inputCostUsd + estimatedOutputCostUsd,
    isApproximate: entry.provider !== "openai",
    ...(resolved.warning ? { warning: resolved.warning } : {}),
  };
}

export function listModels(): string[] {
  return Object.keys(loadPricingTable());
}

const SAVINGS_REFERENCE_MODEL: BuiltinModelId = DEFAULT_MODEL;

export function usdSavedForTokens(tokens: number, model: ModelId = SAVINGS_REFERENCE_MODEL): number {
  const safeTokens = Math.max(0, tokens);
  const { entry } = resolveModel(model);
  return (safeTokens / 1_000_000) * entry.input;
}

export function formatUsd(n: number): string {
  if (n < 0.01) return `$${n.toFixed(4)}`;
  if (n < 1) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}
