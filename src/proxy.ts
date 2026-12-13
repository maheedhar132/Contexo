import http from "node:http";
import { randomUUID } from "node:crypto";
import { getBudget, recordRun, spendSince } from "./db.js";
import { formatUsd, resolveModel, type Provider } from "./cost.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export type ProxyServerOptions = {
  port?: number;
  host?: string;
  upstreamAnthropic?: string;
  upstreamOpenai?: string;
  upstreamGemini?: string;
  onCapExceeded?: (spentUsd: number, capUsd: number) => void;
  onRunRecorded?: (info: {
    provider: Provider;
    model: string;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    totalLast24hUsd: number;
  }) => void;
};

export type RunningProxy = {
  port: number;
  host: string;
  anthropicBaseUrl: string;
  openaiBaseUrl: string;
  geminiBaseUrl: string;
  close: () => Promise<void>;
};

type UsageExtraction = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
};

function extractUsageFromJsonObject(obj: Record<string, unknown>, fallbackModel: string): UsageExtraction {
  const model = typeof obj.model === "string" && obj.model ? obj.model : fallbackModel;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;

  // Anthropic Messages API format
  if (obj.usage && typeof obj.usage === "object") {
    const u = obj.usage as Record<string, unknown>;
    if (typeof u.input_tokens === "number") inputTokens = Math.max(inputTokens, u.input_tokens);
    if (typeof u.output_tokens === "number") outputTokens = Math.max(outputTokens, u.output_tokens);
    if (typeof u.cache_read_input_tokens === "number") {
      cacheReadTokens = Math.max(cacheReadTokens, u.cache_read_input_tokens);
    }
    // OpenAI Chat / Responses API format
    if (typeof u.prompt_tokens === "number") inputTokens = Math.max(inputTokens, u.prompt_tokens);
    if (typeof u.completion_tokens === "number") outputTokens = Math.max(outputTokens, u.completion_tokens);
  }

  // Anthropic message_start wraps message.usage
  if (obj.message && typeof obj.message === "object") {
    const m = obj.message as Record<string, unknown>;
    const nested = extractUsageFromJsonObject(m, model);
    inputTokens = Math.max(inputTokens, nested.inputTokens);
    outputTokens = Math.max(outputTokens, nested.outputTokens);
    cacheReadTokens = Math.max(cacheReadTokens, nested.cacheReadTokens);
  }

  // Gemini generateContent usageMetadata format
  if (obj.usageMetadata && typeof obj.usageMetadata === "object") {
    const g = obj.usageMetadata as Record<string, unknown>;
    if (typeof g.promptTokenCount === "number") inputTokens = Math.max(inputTokens, g.promptTokenCount);
    if (typeof g.candidatesTokenCount === "number") outputTokens = Math.max(outputTokens, g.candidatesTokenCount);
  }

  return { model, inputTokens, outputTokens, cacheReadTokens };
}

export function extractUsageFromSsePayload(sseText: string, fallbackModel: string): UsageExtraction {
  let model = fallbackModel;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;

  for (const line of sseText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const dataStr = trimmed.slice(5).trim();
    if (!dataStr || dataStr === "[DONE]") continue;
    try {
      const obj = JSON.parse(dataStr) as Record<string, unknown>;
      const u = extractUsageFromJsonObject(obj, model);
      if (u.model && u.model !== fallbackModel) model = u.model;
      inputTokens = Math.max(inputTokens, u.inputTokens);
      outputTokens = Math.max(outputTokens, u.outputTokens);
      cacheReadTokens = Math.max(cacheReadTokens, u.cacheReadTokens);
    } catch {
      continue;
    }
  }

  return { model, inputTokens, outputTokens, cacheReadTokens };
}

export function computeExactCostUsd(
  modelInput: string,
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens = 0,
): { provider: Provider; model: string; costUsd: number } {
  const { model, entry } = resolveModel(modelInput);
  const regularCost = (inputTokens / 1_000_000) * entry.input;
  const cachedCost = (cacheReadTokens / 1_000_000) * (entry.input * 0.1);
  const outCost = (outputTokens / 1_000_000) * entry.output;
  return {
    provider: entry.provider,
    model,
    costUsd: regularCost + cachedCost + outCost,
  };
}

export async function startMeteringProxy(opts: ProxyServerOptions = {}): Promise<RunningProxy> {
  const host = opts.host ?? "127.0.0.1";
  const upstreamAnthropic = (
    opts.upstreamAnthropic ??
    process.env.CONTEXO_UPSTREAM_ANTHROPIC ??
    "https://api.anthropic.com"
  ).replace(/\/+$/, "");
  const upstreamOpenai = (
    opts.upstreamOpenai ??
    process.env.CONTEXO_UPSTREAM_OPENAI ??
    "https://api.openai.com"
  ).replace(/\/+$/, "");
  const upstreamGemini = (
    opts.upstreamGemini ??
    process.env.CONTEXO_UPSTREAM_GEMINI ??
    "https://generativelanguage.googleapis.com"
  ).replace(/\/+$/, "");

  const server = http.createServer(async (req, res) => {
    try {
      const urlPath = req.url ?? "/";

      // Preflight budget cap check BEFORE forwarding request upstream!
      const cap = getBudget("daily");
      const currentSpend = spendSince(Date.now() - DAY_MS);
      if (cap !== null && currentSpend >= cap) {
        opts.onCapExceeded?.(currentSpend, cap);
        res.writeHead(429, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              type: "contexo_budget_exceeded",
              message: `Contexo daily budget cap reached (${formatUsd(currentSpend)} >= ${formatUsd(cap)}). Request blocked.`,
            },
          }),
        );
        return;
      }

      let upstreamBase: string;
      let forwardPath: string;
      let defaultModel = "claude-sonnet-4-5";

      if (urlPath.startsWith("/anthropic")) {
        upstreamBase = upstreamAnthropic;
        forwardPath = urlPath.slice("/anthropic".length) || "/";
        defaultModel = "claude-sonnet-4-5";
      } else if (urlPath.startsWith("/openai")) {
        upstreamBase = upstreamOpenai;
        forwardPath = urlPath.slice("/openai".length) || "/";
        defaultModel = "gpt-4.1";
      } else if (urlPath.startsWith("/gemini")) {
        upstreamBase = upstreamGemini;
        forwardPath = urlPath.slice("/gemini".length) || "/";
        defaultModel = "gemini-2.5-flash";
      } else if (urlPath.startsWith("/v1/messages")) {
        upstreamBase = upstreamAnthropic;
        forwardPath = urlPath;
        defaultModel = "claude-sonnet-4-5";
      } else {
        upstreamBase = upstreamOpenai;
        forwardPath = urlPath;
        defaultModel = "gpt-4.1";
      }

      const bodyChunks: Buffer[] = [];
      for await (const chunk of req) {
        bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const reqBodyBuf = Buffer.concat(bodyChunks);

      let reqModel = defaultModel;
      if (reqBodyBuf.length > 0) {
        try {
          const parsedReq = JSON.parse(reqBodyBuf.toString("utf8")) as Record<string, unknown>;
          if (typeof parsedReq.model === "string" && parsedReq.model) {
            reqModel = parsedReq.model;
          }
        } catch {
          // Non-JSON request body
        }
      }

      const forwardHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        const lower = k.toLowerCase();
        if (lower === "host" || lower === "content-length" || lower === "connection" || lower === "accept-encoding") {
          continue;
        }
        if (typeof v === "string") forwardHeaders[k] = v;
        else if (Array.isArray(v)) forwardHeaders[k] = v.join(", ");
      }

      const upstreamRes = await fetch(`${upstreamBase}${forwardPath}`, {
        method: req.method ?? "POST",
        headers: forwardHeaders,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : reqBodyBuf,
      });

      const resHeaders: Record<string, string> = {};
      upstreamRes.headers.forEach((val, key) => {
        const lower = key.toLowerCase();
        if (lower === "content-encoding" || lower === "content-length" || lower === "transfer-encoding") {
          return;
        }
        resHeaders[key] = val;
      });
      res.writeHead(upstreamRes.status, resHeaders);

      const contentType = (upstreamRes.headers.get("content-type") ?? "").toLowerCase();
      const collectedChunks: Buffer[] = [];

      if (upstreamRes.body) {
        const reader = upstreamRes.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const buf = Buffer.from(value);
          collectedChunks.push(buf);
          res.write(buf);
        }
      }
      res.end();

      // Meter usage from response body (both JSON and SSE streaming)
      if (upstreamRes.ok && collectedChunks.length > 0) {
        const fullText = Buffer.concat(collectedChunks).toString("utf8");
        let usage: UsageExtraction = { model: reqModel, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };

        if (contentType.includes("text/event-stream") || fullText.trimStart().startsWith("event:") || fullText.trimStart().startsWith("data:")) {
          usage = extractUsageFromSsePayload(fullText, reqModel);
        } else {
          try {
            const parsed = JSON.parse(fullText) as Record<string, unknown>;
            usage = extractUsageFromJsonObject(parsed, reqModel);
          } catch {
            // Non-JSON response (e.g. /models list)
          }
        }

        if (usage.inputTokens > 0 || usage.outputTokens > 0 || usage.cacheReadTokens > 0) {
          const priced = computeExactCostUsd(
            usage.model,
            usage.inputTokens,
            usage.outputTokens,
            usage.cacheReadTokens,
          );
          try {
            recordRun({
              id: randomUUID(),
              session_id: null,
              provider: priced.provider,
              model: priced.model,
              input_tokens: usage.inputTokens + usage.cacheReadTokens,
              output_tokens: usage.outputTokens,
              cost_usd: priced.costUsd,
            });
          } catch {
            // Do not crash proxy on metrics error
          }
          const updatedTotal = spendSince(Date.now() - DAY_MS);
          opts.onRunRecorded?.({
            provider: priced.provider,
            model: priced.model,
            inputTokens: usage.inputTokens + usage.cacheReadTokens,
            outputTokens: usage.outputTokens,
            costUsd: priced.costUsd,
            totalLast24hUsd: updatedTotal,
          });
          if (cap !== null && updatedTotal >= cap) {
            opts.onCapExceeded?.(updatedTotal, cap);
          }
        }
      }
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
      }
      res.end(
        JSON.stringify({
          error: {
            type: "contexo_proxy_error",
            message: err instanceof Error ? err.message : String(err),
          },
        }),
      );
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : (opts.port ?? 4319);
  const base = `http://${host}:${actualPort}`;

  return {
    port: actualPort,
    host,
    anthropicBaseUrl: `${base}/anthropic`,
    openaiBaseUrl: `${base}/openai/v1`,
    geminiBaseUrl: `${base}/gemini`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
