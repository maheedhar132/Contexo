import { countTokens, DEFAULT_MODEL } from "./cost.js";
import { redactSecrets } from "./redact.js";

export type EvalCase = {
  id: string;
  title: string;
  rawTranscript: string;
  previousBrief?: string;
  referenceBrief: string;
  requiredDeadEnds: string[];
  requiredActiveDecisions: string[];
  supersededDecisionsMustNotBeActive: string[];
};

export type BriefScore = {
  caseId: string;
  title: string;
  sectionsValid: boolean;
  deadEndRetention: number;
  decisionAccuracy: number;
  rawTokens: number;
  briefTokens: number;
  tokenReductionPct: number;
  secretLeaks: number;
};

const CANONICAL_HEADERS = [
  "# Task",
  "# Decisions",
  "# Changes so far",
  "# Dead ends",
  "# Open questions",
  "# Next step",
];

function extractSection(markdown: string, header: string): string {
  const idx = markdown.indexOf(header);
  if (idx === -1) return "";
  const after = markdown.slice(idx + header.length);
  const nextHeaderMatch = after.match(/\n# [A-Z]/);
  return (nextHeaderMatch && nextHeaderMatch.index !== undefined ? after.slice(0, nextHeaderMatch.index) : after).trim();
}

export function validateBriefSectionOrder(markdown: string): boolean {
  let lastIdx = -1;
  let foundCount = 0;
  for (const h of CANONICAL_HEADERS) {
    const idx = markdown.indexOf(h);
    if (idx !== -1) {
      if (idx < lastIdx) return false;
      lastIdx = idx;
      foundCount++;
    }
  }
  return foundCount >= 3 && markdown.includes("# Task") && markdown.includes("# Next step");
}

export function scoreBrief(evalCase: EvalCase, candidateBrief: string): BriefScore {
  const redactedRaw = redactSecrets(evalCase.rawTranscript);
  const redactedBriefCheck = redactSecrets(candidateBrief);
  const secretLeaks = redactedBriefCheck.count;

  const sectionsValid = validateBriefSectionOrder(candidateBrief);
  const deadEndsSection = extractSection(candidateBrief, "# Dead ends").toLowerCase();
  const decisionsSection = extractSection(candidateBrief, "# Decisions").toLowerCase();

  let deadHits = 0;
  for (const de of evalCase.requiredDeadEnds) {
    if (deadEndsSection.includes(de.toLowerCase())) deadHits++;
  }
  const deadEndRetention =
    evalCase.requiredDeadEnds.length === 0 ? 1 : deadHits / evalCase.requiredDeadEnds.length;

  let decisionChecks = 0;
  let decisionPasses = 0;
  for (const active of evalCase.requiredActiveDecisions) {
    decisionChecks++;
    if (decisionsSection.includes(active.toLowerCase())) decisionPasses++;
  }
  for (const oldDec of evalCase.supersededDecisionsMustNotBeActive) {
    decisionChecks++;
    const lowerOld = oldDec.toLowerCase();
    // Acceptable only if omitted from active Decisions OR explicitly struck through (~~...~~)
    const activeLines = decisionsSection
      .split(/\r?\n/)
      .filter((l) => l.includes(lowerOld) && !l.includes("~~") && !l.includes("superseded") && !l.includes("replaced"));
    if (activeLines.length === 0) decisionPasses++;
  }
  const decisionAccuracy = decisionChecks === 0 ? 1 : decisionPasses / decisionChecks;

  const rawTokens = countTokens(redactedRaw.text, DEFAULT_MODEL);
  const briefTokens = countTokens(candidateBrief, DEFAULT_MODEL);
  const tokenReductionPct = rawTokens > 0 ? Math.max(0, ((rawTokens - briefTokens) / rawTokens) * 100) : 0;

  return {
    caseId: evalCase.id,
    title: evalCase.title,
    sectionsValid,
    deadEndRetention,
    decisionAccuracy,
    rawTokens,
    briefTokens,
    tokenReductionPct,
    secretLeaks,
  };
}

const NOISE_PADDING = Array.from(
  { length: 32 },
  (_, i) =>
    `[tool:Grep] scanned packages/core/src/module-${i + 1}.ts (142 lines inspected, 0 syntax errors, checked imports and type exports across workspace boundary).`,
).join("\n");

export const GOLDEN_EVAL_CASES: EvalCase[] = [
  {
    id: "edge-jwt-3hop",
    title: "3-hop Edge JWT migration (Claude Code -> Codex -> Cursor)",
    previousBrief: [
      "# Task",
      "Migrate API authentication middleware to run on Cloudflare Workers Edge runtime.",
      "",
      "# Decisions",
      "- Use `jsonwebtoken` with HS256 shared secret.",
      "",
      "# Dead ends",
      "- Passport.js session middleware: incompatible with stateless Workers isolate.",
      "",
      "# Next step",
      "Verify `jsonwebtoken` bundle on workerd.",
    ].join("\n"),
    rawTranscript: [
      "--- from claude-code ---",
      "[User] `jsonwebtoken` crashed on workerd due to Node crypto streams. Also rotate keys cleanly.",
      "ANTHROPIC_API_KEY=" + ["sk", "ant", "api03", "FakeSeededSecretKeyForEval1234567890"].join("-"),
      NOISE_PADDING,
      "[Assistant] Dropped `jsonwebtoken` + HS256 (fails on Edge runtime & lacks asymmetric rotation). Tried custom WebCrypto ASN.1 DER parser — abandoned because PEM formatting across IdPs was brittle. Adopted `jose` (`jwtVerify` + `createRemoteJWKSet` RS256). Updated `src/auth/verify.ts` and `src/middleware.ts`.",
      "",
      "--- from codex ---",
      "[User] Wire JWKS caching TTL and prepare for Cursor test pass.",
      "[Assistant] Added 15-minute edge cache TTL in `src/auth/jwks.ts`. Ready for integration tests in `src/auth/verify.test.ts`.",
    ].join("\n"),
    referenceBrief: [
      "# Task",
      "Migrate API authentication middleware to asymmetric RS256 JWT verification on Cloudflare Workers Edge runtime.",
      "",
      "# Decisions",
      "- ~~Use `jsonwebtoken` with HS256~~ — replaced with `jose` (`jwtVerify` + `createRemoteJWKSet`) using RS256.",
      "- Cache remote JWKS responses for 15 minutes at the edge.",
      "",
      "# Changes so far",
      "- `src/auth/verify.ts`: implemented RS256 verifier with `jose`.",
      "- `src/auth/jwks.ts`: added 15-minute JWKS cache.",
      "- `src/middleware.ts`: wired bearer token verification.",
      "",
      "# Dead ends",
      "- Passport.js session middleware: incompatible with stateless Workers isolate.",
      "- `jsonwebtoken` + HS256: crashes on Edge runtime (Node crypto streams) and lacks asymmetric key rotation.",
      "- Custom WebCrypto ASN.1 DER parser: brittle PEM/DER handling across identity providers.",
      "",
      "# Next step",
      "Write rotated and expired JWKS integration tests in `src/auth/verify.test.ts`.",
    ].join("\n"),
    requiredDeadEnds: ["passport", "jsonwebtoken", "asn.1"],
    requiredActiveDecisions: ["jose", "jwks"],
    supersededDecisionsMustNotBeActive: ["use `jsonwebtoken` with hs256 shared secret"],
  },
  {
    id: "rate-limiter-race",
    title: "2-hop distributed rate-limiter race fix (Codex -> Gemini)",
    rawTranscript: [
      "[User] Fix multi-region rate limiter race under burst traffic. DB url postgres://admin:SuperSecretDbPass99@db.internal:5432/prod",
      NOISE_PADDING,
      "[Assistant] First attempted optimistic Postgres `SELECT ... FOR UPDATE` row counter — p99 latency spiked to 420ms under 2k RPS, so abandoned Postgres counters. Next tried multi-command Redis `GET` + `INCR` + `EXPIRE` — failed under concurrency due to non-atomic window reset race. Settled on single atomic Redis Lua token-bucket script in `src/ratelimit/bucket.lua` invoked via `EVALSHA` in `src/ratelimit/limiter.ts`.",
    ].join("\n"),
    referenceBrief: [
      "# Task",
      "Eliminate burst-traffic race conditions in the distributed API rate limiter without regressing p99 latency.",
      "",
      "# Decisions",
      "- Execute a single atomic Redis Lua token-bucket script via `EVALSHA`.",
      "",
      "# Changes so far",
      "- `src/ratelimit/bucket.lua`: atomic token-bucket Lua script.",
      "- `src/ratelimit/limiter.ts`: `EVALSHA` loader with `NOSCRIPT` fallback.",
      "",
      "# Dead ends",
      "- Postgres `SELECT ... FOR UPDATE` row counter: spiked p99 latency to 420ms at 2k RPS.",
      "- Non-atomic Redis `GET` + `INCR` + `EXPIRE` pipeline: race condition during window boundary resets.",
      "",
      "# Next step",
      "Add concurrent burst benchmark test (500 parallel requests) in `src/ratelimit/limiter.test.ts`.",
    ].join("\n"),
    requiredDeadEnds: ["postgres", "non-atomic redis"],
    requiredActiveDecisions: ["lua", "evalsha"],
    supersededDecisionsMustNotBeActive: [],
  },
  {
    id: "webhook-idempotency",
    title: "Stripe webhook idempotency & decision reversal (Claude Code -> Copilot)",
    previousBrief: [
      "# Task",
      "Prevent duplicate invoice credits when Stripe retries webhook deliveries.",
      "",
      "# Decisions",
      "- Store processed event IDs in an in-memory `LRUCache` with 1h TTL.",
      "",
      "# Dead ends",
      "- Relying on Stripe timestamp header alone: retries carry original event payload across hours.",
      "",
      "# Next step",
      "Test webhook retry behavior across multiple container replicas.",
    ].join("\n"),
    rawTranscript: [
      "[User] Multi-replica staging still double-credited! STRIPE_KEY is " + ["sk", "live", "51FakeStripeSecretKeyForEvalTesting998877"].join("_"),
      NOISE_PADDING,
      "[Assistant] Reversed the in-memory `LRUCache` decision because horizontal pods don't share memory, letting retries hit different replicas. Replaced with a unique `stripe_event_id` constraint in Postgres inside the same transaction as the ledger credit (`src/billing/webhooks.ts` and `migrations/014_webhook_events.sql`).",
    ].join("\n"),
    referenceBrief: [
      "# Task",
      "Guarantee single-execution idempotency for Stripe invoice webhook deliveries across multi-replica pods.",
      "",
      "# Decisions",
      "- ~~In-memory `LRUCache`~~ — superseded by transactional Postgres `stripe_event_id` unique constraint.",
      "- Insert `stripe_event_id` in the same DB transaction as the ledger credit.",
      "",
      "# Changes so far",
      "- `migrations/014_webhook_events.sql`: added `webhook_events(stripe_event_id UNIQUE)` table.",
      "- `src/billing/webhooks.ts`: wrapped event insert + credit write in single DB transaction.",
      "",
      "# Dead ends",
      "- Relying on Stripe timestamp header alone: retries carry original payload hours later.",
      "- In-memory `LRUCache`: fails across horizontally scaled replicas that do not share memory.",
      "",
      "# Next step",
      "Run parallel duplicate-delivery test against `handleStripeWebhook` in `src/billing/webhooks.test.ts`.",
    ].join("\n"),
    requiredDeadEnds: ["timestamp header", "lrucache"],
    requiredActiveDecisions: ["postgres", "transaction"],
    supersededDecisionsMustNotBeActive: ["store processed event ids in an in-memory `lrucache`"],
  },
];

export type EvalSuiteSummary = {
  cases: BriefScore[];
  medianTokenReductionPct: number;
  meanDeadEndRetentionPct: number;
  meanDecisionAccuracyPct: number;
  totalSecretLeaks: number;
  allSectionsValid: boolean;
};

export function summarizeEvalScores(scores: BriefScore[]): EvalSuiteSummary {
  const sortedReductions = scores.map((s) => s.tokenReductionPct).sort((a, b) => a - b);
  const mid = Math.floor(sortedReductions.length / 2);
  const medianTokenReductionPct =
    sortedReductions.length === 0
      ? 0
      : sortedReductions.length % 2 === 1
        ? sortedReductions[mid]!
        : (sortedReductions[mid - 1]! + sortedReductions[mid]!) / 2;

  const meanDeadEndRetentionPct =
    scores.length === 0 ? 0 : (scores.reduce((acc, s) => acc + s.deadEndRetention, 0) / scores.length) * 100;
  const meanDecisionAccuracyPct =
    scores.length === 0 ? 0 : (scores.reduce((acc, s) => acc + s.decisionAccuracy, 0) / scores.length) * 100;
  const totalSecretLeaks = scores.reduce((acc, s) => acc + s.secretLeaks, 0);
  const allSectionsValid = scores.every((s) => s.sectionsValid);

  return {
    cases: scores,
    medianTokenReductionPct,
    meanDeadEndRetentionPct,
    meanDecisionAccuracyPct,
    totalSecretLeaks,
    allSectionsValid,
  };
}

export function runReferenceEvalSuite(): EvalSuiteSummary {
  const scores = GOLDEN_EVAL_CASES.map((c) => {
    const cleanBrief = redactSecrets(c.referenceBrief).text;
    return scoreBrief(c, cleanBrief);
  });
  return summarizeEvalScores(scores);
}
