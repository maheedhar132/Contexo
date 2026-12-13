import Anthropic from "@anthropic-ai/sdk";
import { countTokens, DEFAULT_MODEL } from "./cost.js";

export const BRIEF_FORMAT = `Produce a Markdown document with EXACTLY these sections, in this order. Omit any that would be empty.

# Task
One paragraph. What the user is trying to accomplish, in their own words if possible.

# Decisions
Bulleted. Each = a concrete decision currently in force (technology, naming, approach). No provisional talk.

# Changes so far
Bulleted list of files created/modified with a one-line "why" per file, across the whole session. Prefer ground-truth file paths from any [Git Ground Truth] block when present.

# Dead ends
Bulleted. Each = an approach that was tried and abandoned or rejected, with
a one-line reason why. This is the single most important section for
saving the next agent's time — its whole purpose is stopping the next
agent from re-attempting something already ruled out and walking straight
back into the same dead end. Only include things the raw context actually
shows were tried and abandoned — do not infer a dead end from a decision
that was simply made without an alternative being attempted first. This
section is cumulative: if a previous brief already listed a dead end,
carry it forward even if it isn't mentioned again — never let one quietly
disappear, since that's exactly how it gets re-attempted.

# Open questions
Bulleted. Only questions the next agent must resolve to proceed. Do not invent questions.

# Next step
A single, unambiguous next action the new session should take.`;

export const COMPRESSION_PROMPT = `You are compressing an AI-coding session (possibly spanning multiple harnesses/tools in sequence) so another AI harness can pick up work with zero re-onboarding.

${BRIEF_FORMAT}

Rules:
- Never invent facts. If unsure, say "unclear from context".
- No preamble, no closing remarks, no meta commentary.
- Assume the reader has zero prior context but is a competent engineer.
- Target 400-800 tokens output. Prefer terse over verbose.
- If the input spans multiple harness hops (marked with "--- from <harness> ---" separators), treat it as one continuous session — later hops take precedence over earlier ones when they conflict, EXCEPT Dead ends: those accumulate across every hop and are never dropped just because a later hop doesn't re-mention them. A dead end stays a dead end regardless of which harness discovered it.`;

export const DIFF_ADDENDUM = `
You are ALSO given the PREVIOUS handoff brief that's currently written into the target file (below, inside <previous_brief>). Do not silently drop or restate anything from it unchanged — reconcile it against the new session content:
- If a previous Decision or Change no longer holds given the new session content, do not carry it forward as if still true. Either omit it or, if it's directly relevant to avoiding a repeated mistake, note it under Decisions as superseded (e.g. "~~Use X~~ — replaced with Y").
- Dead ends are the one section that is cumulative, not reconciled: carry every dead end from the previous brief forward even if the new session content doesn't mention it again, and add any new ones the new content reveals. Never let a previously-identified dead end silently disappear — that's exactly the failure mode this section exists to prevent.
- If nothing in the previous brief changed for a section, it's fine for that section to stay the same.
- Never present a superseded fact as current.`;

export type CompressionProvider = "anthropic" | "openai" | "gemini" | "ollama";

export type CompressOptions = {
  apiKey?: string;
  previousBrief?: string | null;
  provider?: CompressionProvider;
  model?: string;
  maxOutputTokens?: number;
};

export type CompressResult = {
  compressed: string;
  providerUsed: CompressionProvider;
  modelUsed: string;
  inputTokens: number;
  outputTokens: number;
};

export function detectCompressionProvider(explicit?: CompressionProvider, apiKey?: string): CompressionProvider | null {
  if (explicit) return explicit;
  if (apiKey || process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) return "gemini";
  if (process.env.CONTEXO_OLLAMA_MODEL) return "ollama";
  return null;
}

export async function compressContext(
  rawContext: string,
  apiKeyOrOpts?: string | CompressOptions,
  legacyPreviousBrief?: string | null,
): Promise<CompressResult> {
  const opts: CompressOptions =
    typeof apiKeyOrOpts === "string" || apiKeyOrOpts === undefined
      ? { apiKey: apiKeyOrOpts, previousBrief: legacyPreviousBrief }
      : apiKeyOrOpts;

  const provider = detectCompressionProvider(opts.provider, opts.apiKey);
  if (!provider) {
    throw new Error(
      "Terminal compression requires an LLM provider: set ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, " +
        "or CONTEXO_OLLAMA_MODEL (or pass --provider ollama).\n" +
        "Inside an active MCP agent session, use save_context + write_handoff for zero-API-key self-compression.",
    );
  }

  const system = opts.previousBrief ? COMPRESSION_PROMPT + "\n" + DIFF_ADDENDUM : COMPRESSION_PROMPT;
  const userContent = opts.previousBrief
    ? `<previous_brief>\n${opts.previousBrief}\n</previous_brief>\n\nCompress this session:\n\n<session>\n${rawContext}\n</session>`
    : `Compress this session:\n\n<session>\n${rawContext}\n</session>`;
  const maxTokens = opts.maxOutputTokens ?? 1500;

  if (provider === "anthropic") {
    const key = opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
    if (!key) throw new Error("Anthropic compression requires ANTHROPIC_API_KEY or --api-key.");
    const client = new Anthropic({ apiKey: key });
    const model = opts.model ?? "claude-haiku-4-5";
    const response = await client.messages.create({
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: userContent }],
    });
    const compressed = response.content
      .filter((c): c is Anthropic.TextBlock => c.type === "text")
      .map((c) => c.text)
      .join("\n")
      .trim();
    return {
      compressed,
      providerUsed: "anthropic",
      modelUsed: model,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  }

  if (provider === "openai") {
    const key = opts.apiKey ?? process.env.OPENAI_API_KEY;
    if (!key) throw new Error("OpenAI compression requires OPENAI_API_KEY or --api-key.");
    const model = opts.model ?? "gpt-4.1-mini";
    const baseUrl = (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        messages: [
          { role: "system", content: system },
          { role: "user", content: userContent },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI compression failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const compressed = json.choices?.[0]?.message?.content?.trim() ?? "";
    if (!compressed) throw new Error("OpenAI compression returned empty content.");
    return {
      compressed,
      providerUsed: "openai",
      modelUsed: model,
      inputTokens: json.usage?.prompt_tokens ?? countTokens(system + userContent, model),
      outputTokens: json.usage?.completion_tokens ?? countTokens(compressed, model),
    };
  }

  if (provider === "gemini") {
    const key = opts.apiKey ?? process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
    if (!key) throw new Error("Gemini compression requires GEMINI_API_KEY (or GOOGLE_API_KEY) or --api-key.");
    const model = opts.model ?? "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: userContent }] }],
        generationConfig: { maxOutputTokens: maxTokens },
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini compression failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    }
    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const compressed =
      json.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("\n")
        .trim() ?? "";
    if (!compressed) throw new Error("Gemini compression returned empty content.");
    return {
      compressed,
      providerUsed: "gemini",
      modelUsed: model,
      inputTokens: json.usageMetadata?.promptTokenCount ?? countTokens(system + userContent, model),
      outputTokens: json.usageMetadata?.candidatesTokenCount ?? countTokens(compressed, model),
    };
  }

  // Ollama local provider (zero API key)
  const model = opts.model ?? process.env.CONTEXO_OLLAMA_MODEL ?? "llama3.2";
  const host = (process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434").replace(/\/+$/, "");
  const res = await fetch(`${host}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        { role: "system", content: system },
        { role: "user", content: userContent },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`Ollama compression failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  const json = (await res.json()) as {
    message?: { content?: string };
    prompt_eval_count?: number;
    eval_count?: number;
  };
  const compressed = json.message?.content?.trim() ?? "";
  if (!compressed) throw new Error("Ollama compression returned empty content.");
  return {
    compressed,
    providerUsed: "ollama",
    modelUsed: model,
    inputTokens: json.prompt_eval_count ?? countTokens(system + userContent, DEFAULT_MODEL),
    outputTokens: json.eval_count ?? countTokens(compressed, DEFAULT_MODEL),
  };
}

export function buildCumulativeRawContext(
  chain: { harness_source: string | null; raw_context: string }[],
): string {
  if (chain.length === 1) return chain[0]!.raw_context;
  return chain
    .map((s) => `--- from ${s.harness_source ?? "unknown"} ---\n${s.raw_context}`)
    .join("\n\n");
}
