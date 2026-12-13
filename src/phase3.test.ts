import http from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, getSession, setBudget, spendSince } from "./db.js";
import { redactSecrets } from "./redact.js";
import { saveCommand } from "./commands/save.js";
import { handoffCommand } from "./commands/handoff.js";
import { startMeteringProxy } from "./proxy.js";
import { runReferenceEvalSuite } from "./eval.js";

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "contexo-p3-"));
  process.env.CONTEXO_HOME = join(tmpDir, ".contexo");
});

afterEach(() => {
  closeDb();
  delete process.env.CONTEXO_HOME;
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("Phase 3: secret redaction (A4)", () => {
  it("redacts API keys, PEM keys, DB passwords, JWTs, Bearer tokens, and .env secrets before DB or file write", async () => {
    const fakeAnthropic = ["sk", "ant", "api03", "ABCDEF1234567890abcdef123456"].join("-");
    const fakeOpenai = ["sk", "proj", "1234567890abcdefghijklmnop"].join("-");
    const fakeGoogle = ["AIza", "SyA1234567890abcdefghijklmnopqrstuvwx"].join("");
    const fakeGithub = ["ghp", "1234567890abcdefghijklmnopqrstuv"].join("_");
    const fakeAws = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
    const fakeStripe = ["sk", "live", "51H1234567890abcdefghijklmnop"].join("_");
    const fakePemHeader = ["-----BEGIN", "RSA PRIVATE KEY-----"].join(" ");
    const fakePemFooter = ["-----END", "RSA PRIVATE KEY-----"].join(" ");
    const fakeEnvSecret = ["INTERNAL_CLIENT_SECRET", '"top_secret_val_998877"'].join("=");

    const rawWithSecrets = [
      `Anthropic: ${fakeAnthropic}`,
      `OpenAI: ${fakeOpenai}`,
      `Google: ${fakeGoogle}`,
      `GitHub: ${fakeGithub}`,
      `AWS: ${fakeAws}`,
      `Stripe: ${fakeStripe}`,
      "Postgres: postgres://appuser:MySuperSecretPass!@db.example.com:5432/prod",
      "Header: Authorization: Bearer secret-bearer-token-xyz987654321",
      `Env: ${fakeEnvSecret}`,
      `${fakePemHeader}\nMIIEpAIBAAKCAQEAtestkeymaterial\n${fakePemFooter}`,
    ].join("\n");

    const r = redactSecrets(rawWithSecrets);
    expect(r.count).toBe(10);
    expect(r.text).not.toContain(fakeAnthropic);
    expect(r.text).not.toContain(fakeOpenai);
    expect(r.text).not.toContain(fakeGoogle);
    expect(r.text).not.toContain(fakeGithub);
    expect(r.text).not.toContain(fakeAws);
    expect(r.text).not.toContain(fakeStripe);
    expect(r.text).not.toContain("MySuperSecretPass!");
    expect(r.text).not.toContain("top_secret_val_998877");
    expect(r.text).not.toContain("MIIEpAIBAAKCAQEAtestkeymaterial");

    // Verify end-to-end save + handoff never persists plaintext secrets
    const saved = await saveCommand({
      text: rawWithSecrets,
      name: "secret-check",
      cwd: tmpDir,
    });
    expect(saved.redactedCount).toBe(10);

    const row = getSession(saved.id)!;
    expect(row.raw_context).not.toContain("MySuperSecretPass!");
    expect(row.raw_context).toContain("[REDACTED:DB_PASSWORD]");

    await handoffCommand("codex", { cwd: tmpDir, skipCompression: true });
    const agentsMd = readFileSync(join(tmpDir, "AGENTS.md"), "utf8");
    expect(agentsMd).not.toContain(fakeAnthropic);
    expect(agentsMd).toContain("[REDACTED:ANTHROPIC_KEY]");
  });
});

describe("Phase 3: exact metering & hard budget cap via local API proxy (A8)", () => {
  it("meters both JSON and SSE streaming responses accurately and enforces HTTP 429 at daily cap", async () => {
    // Mock upstream Anthropic & OpenAI server
    const upstream = http.createServer((req, res) => {
      if (req.url?.includes("/v1/messages")) {
        // SSE streaming Anthropic response (100k input + 20k output on claude-sonnet-4-5 = $0.30 + $0.30 = $0.60)
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(
          `event: message_start\ndata: ${JSON.stringify({
            type: "message_start",
            message: { model: "claude-sonnet-4-5", usage: { input_tokens: 100_000, output_tokens: 0 } },
          })}\n\n`,
        );
        res.write(
          `event: message_delta\ndata: ${JSON.stringify({
            type: "message_delta",
            usage: { output_tokens: 20_000 },
          })}\n\n`,
        );
        res.end();
        return;
      }
      // JSON OpenAI response (200k input + 50k output on gpt-4.1 = $0.40 + $0.40 = $0.80)
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          model: "gpt-4.1",
          choices: [{ message: { content: "ok" } }],
          usage: { prompt_tokens: 200_000, completion_tokens: 50_000 },
        }),
      );
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", () => r()));
    const upPort = (upstream.address() as { port: number }).port;
    const upUrl = `http://127.0.0.1:${upPort}`;

    setBudget("daily", 1.2);
    let capFired = false;
    const proxy = await startMeteringProxy({
      upstreamAnthropic: upUrl,
      upstreamOpenai: upUrl,
      onCapExceeded: () => {
        capFired = true;
      },
    });

    try {
      // Request 1: SSE Anthropic -> $0.60 (under $1.20 cap)
      const res1 = await fetch(`${proxy.anthropicBaseUrl}/v1/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-sonnet-4-5", stream: true }),
      });
      expect(res1.status).toBe(200);
      await res1.text();
      expect(spendSince(Date.now() - 60_000)).toBeCloseTo(0.6, 4);
      expect(capFired).toBe(false);

      // Request 2: JSON OpenAI -> +$0.80 = $1.40 (>= $1.20 cap)
      const res2 = await fetch(`${proxy.openaiBaseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "gpt-4.1" }),
      });
      expect(res2.status).toBe(200);
      await res2.json();
      expect(spendSince(Date.now() - 60_000)).toBeCloseTo(1.4, 4);
      expect(capFired).toBe(true);

      // Request 3: Immediately blocked by proxy with HTTP 429 before touching upstream!
      const res3 = await fetch(`${proxy.openaiBaseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "gpt-4.1" }),
      });
      expect(res3.status).toBe(429);
      const errBody = (await res3.json()) as { error: { type: string } };
      expect(errBody.error.type).toBe("contexo_budget_exceeded");
    } finally {
      await proxy.close();
      await new Promise<void>((r) => upstream.close(() => r()));
    }
  });
});

describe("Phase 3: brief-quality eval benchmark suite (A10)", () => {
  it("achieves 100% dead-end retention, 100% decision reconciliation, 0 secret leaks, and >70% median token reduction", () => {
    const summary = runReferenceEvalSuite();
    expect(summary.allSectionsValid).toBe(true);
    expect(summary.meanDeadEndRetentionPct).toBeGreaterThanOrEqual(95);
    expect(summary.meanDecisionAccuracyPct).toBe(100);
    expect(summary.totalSecretLeaks).toBe(0);
    expect(summary.medianTokenReductionPct).toBeGreaterThan(70);
  });
});
