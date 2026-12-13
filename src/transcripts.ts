import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { flattenClaudeJsonlTranscript } from "./commands/hook.js";
import { normalizeProjectRoot } from "./git.js";
import type { HarnessId } from "./adapters/types.js";

export type ImportSource = "claude-code" | "codex" | "gemini" | "cursor" | "auto";

export type ImportedTranscript = {
  source: HarnessId;
  filePath: string;
  sessionIdHint: string | null;
  text: string;
  mtimeMs: number;
};

function walkFiles(dir: string, exts: string[], maxDepth = 5, depth = 0): string[] {
  if (depth > maxDepth || !existsSync(dir)) return [];
  const results: string[] = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      results.push(...walkFiles(full, exts, maxDepth, depth + 1));
    } else if (e.isFile() && exts.includes(extname(e.name).toLowerCase())) {
      results.push(full);
    }
  }
  return results;
}

export function flattenCodexJsonlTranscript(jsonlText: string): { text: string; cwd?: string; sessionId?: string } {
  const lines = jsonlText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const parts: string[] = [];
  let cwd: string | undefined;
  let sessionId: string | undefined;

  for (const line of lines) {
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const type = entry.type;
    const payload = (entry.payload as Record<string, unknown> | undefined) ?? entry;

    if (type === "session_meta") {
      if (typeof payload.cwd === "string") cwd = payload.cwd;
      if (typeof payload.id === "string") sessionId = payload.id;
      continue;
    }
    if (type === "turn_context") {
      if (!cwd && typeof payload.cwd === "string") cwd = payload.cwd;
      if (typeof payload.user_input === "string" && payload.user_input.trim()) {
        parts.push(`[User]\n${payload.user_input.trim()}`);
      }
      continue;
    }
    if (type === "response_item") {
      const role = payload.role === "user" ? "User" : "Assistant";
      if (payload.type === "function_call" && typeof payload.name === "string") {
        const argsStr = typeof payload.arguments === "string" ? payload.arguments.slice(0, 140) : "";
        parts.push(`[Assistant]\n[tool:${payload.name}${argsStr ? ` ${argsStr}` : ""}]`);
        continue;
      }
      const content = payload.content;
      if (typeof content === "string" && content.trim()) {
        parts.push(`[${role}]\n${content.trim()}`);
      } else if (Array.isArray(content)) {
        const chunks: string[] = [];
        for (const item of content) {
          if (!item || typeof item !== "object") continue;
          const b = item as Record<string, unknown>;
          if (typeof b.text === "string" && b.text.trim()) {
            chunks.push(b.text.trim());
          }
        }
        if (chunks.length > 0) parts.push(`[${role}]\n${chunks.join("\n")}`);
      }
      continue;
    }
    if (type === "event_msg") {
      const evType = payload.type ?? payload.event;
      if (evType === "user_message" && typeof payload.message === "string" && payload.message.trim()) {
        parts.push(`[User]\n${payload.message.trim()}`);
      } else if (evType === "agent_message" && typeof payload.message === "string" && payload.message.trim()) {
        parts.push(`[Assistant]\n${payload.message.trim()}`);
      } else if ((evType === "exec_command" || evType === "shell") && typeof payload.command === "string") {
        parts.push(`[Assistant]\n[tool:shell ${payload.command.slice(0, 120)}]`);
      } else if (evType === "apply_patch") {
        parts.push(`[Assistant]\n[tool:apply_patch]`);
      }
    }
  }

  return { text: parts.join("\n\n").trim(), cwd, sessionId };
}

export function flattenGeminiTranscript(jsonText: string): string {
  let data: unknown;
  try {
    data = JSON.parse(jsonText);
  } catch {
    return "";
  }
  const messages = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as Record<string, unknown>).messages)
      ? ((data as Record<string, unknown>).messages as unknown[])
      : data && typeof data === "object" && Array.isArray((data as Record<string, unknown>).history)
        ? ((data as Record<string, unknown>).history as unknown[])
        : [];

  const parts: string[] = [];
  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    const msg = m as Record<string, unknown>;
    const role = msg.role === "user" ? "User" : "Assistant";
    if (typeof msg.content === "string" && msg.content.trim()) {
      parts.push(`[${role}]\n${msg.content.trim()}`);
      continue;
    }
    if (Array.isArray(msg.parts)) {
      const chunks: string[] = [];
      for (const p of msg.parts) {
        if (!p || typeof p !== "object") continue;
        const part = p as Record<string, unknown>;
        if (typeof part.text === "string" && part.text.trim()) {
          chunks.push(part.text.trim());
        } else if (part.functionCall && typeof part.functionCall === "object") {
          const fc = part.functionCall as Record<string, unknown>;
          if (typeof fc.name === "string") chunks.push(`[tool:${fc.name}]`);
        }
      }
      if (chunks.length > 0) parts.push(`[${role}]\n${chunks.join("\n")}`);
    }
  }
  return parts.join("\n\n").trim();
}

function encodeClaudeProjectSlug(cwd: string): string {
  return resolve(cwd).replace(/[:\\/._]/g, "-");
}

function sameDir(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return normalizeProjectRoot(a).toLowerCase() === normalizeProjectRoot(b).toLowerCase();
}

function extractClaudeJsonlCwd(raw: string): string | null {
  const firstLines = raw.split(/\r?\n/).slice(0, 15);
  for (const l of firstLines) {
    if (!l.includes('"cwd"')) continue;
    try {
      const obj = JSON.parse(l) as Record<string, unknown>;
      if (typeof obj.cwd === "string") return obj.cwd;
    } catch {
      continue;
    }
  }
  return null;
}

export function importFromExplicitFile(filePath: string, sourceHint?: ImportSource): ImportedTranscript {
  const abs = resolve(filePath);
  const raw = readFileSync(abs, "utf8");
  const mtimeMs = statSync(abs).mtimeMs;
  const ext = extname(abs).toLowerCase();

  if (sourceHint === "codex" || (sourceHint === "auto" && basename(abs).startsWith("rollout-"))) {
    const parsed = flattenCodexJsonlTranscript(raw);
    return {
      source: "codex",
      filePath: abs,
      sessionIdHint: parsed.sessionId ?? null,
      text: parsed.text || raw.trim(),
      mtimeMs,
    };
  }
  if (sourceHint === "gemini" || ext === ".json") {
    const text = flattenGeminiTranscript(raw);
    return {
      source: "gemini",
      filePath: abs,
      sessionIdHint: null,
      text: text || raw.trim(),
      mtimeMs,
    };
  }
  if (sourceHint === "cursor" || ext === ".md" || ext === ".txt") {
    return {
      source: sourceHint && sourceHint !== "auto" ? sourceHint : "cursor",
      filePath: abs,
      sessionIdHint: null,
      text: raw.trim(),
      mtimeMs,
    };
  }

  // Default JSONL handling: try Claude format first, then Codex format
  const claudeText = flattenClaudeJsonlTranscript(raw);
  if (claudeText) {
    return {
      source: "claude-code",
      filePath: abs,
      sessionIdHint: basename(abs, ext),
      text: claudeText,
      mtimeMs,
    };
  }
  const codexParsed = flattenCodexJsonlTranscript(raw);
  return {
    source: "codex",
    filePath: abs,
    sessionIdHint: codexParsed.sessionId ?? basename(abs, ext),
    text: codexParsed.text || raw.trim(),
    mtimeMs,
  };
}

export function discoverLatestTranscript(opts: {
  source?: ImportSource;
  cwd?: string;
  anyProject?: boolean;
}): ImportedTranscript | null {
  const source = opts.source ?? "auto";
  const cwd = resolve(opts.cwd ?? process.cwd());
  const candidates: ImportedTranscript[] = [];

  const claudeBase = process.env.CONTEXO_CLAUDE_DIR ?? join(homedir(), ".claude", "projects");
  const codexBase = process.env.CONTEXO_CODEX_DIR ?? join(homedir(), ".codex", "sessions");
  const geminiBase = process.env.CONTEXO_GEMINI_DIR ?? join(homedir(), ".gemini");

  if (source === "auto" || source === "claude-code") {
    const slug = encodeClaudeProjectSlug(cwd);
    const exactDir = join(claudeBase, slug);
    const files = existsSync(exactDir)
      ? walkFiles(exactDir, [".jsonl"], 2)
      : walkFiles(claudeBase, [".jsonl"], 3);

    const sorted = files
      .map((f) => ({ f, mtimeMs: statSync(f).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 25);

    for (const { f, mtimeMs } of sorted) {
      const raw = readFileSync(f, "utf8");
      const entryCwd = extractClaudeJsonlCwd(raw);
      const matchesProject = existsSync(exactDir) || opts.anyProject || sameDir(entryCwd, cwd);
      if (!matchesProject) continue;
      const text = flattenClaudeJsonlTranscript(raw);
      if (text) {
        candidates.push({
          source: "claude-code",
          filePath: f,
          sessionIdHint: basename(f, ".jsonl"),
          text,
          mtimeMs,
        });
        break;
      }
    }
  }

  if (source === "auto" || source === "codex") {
    const files = walkFiles(codexBase, [".jsonl"], 5)
      .map((f) => ({ f, mtimeMs: statSync(f).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 25);

    let fallbackCandidate: ImportedTranscript | null = null;
    for (const { f, mtimeMs } of files) {
      const raw = readFileSync(f, "utf8");
      const parsed = flattenCodexJsonlTranscript(raw);
      if (!parsed.text) continue;
      const item: ImportedTranscript = {
        source: "codex",
        filePath: f,
        sessionIdHint: parsed.sessionId ?? basename(f, ".jsonl"),
        text: parsed.text,
        mtimeMs,
      };
      if (!fallbackCandidate) fallbackCandidate = item;
      if (opts.anyProject || (parsed.cwd && sameDir(parsed.cwd, cwd))) {
        candidates.push(item);
        fallbackCandidate = null;
        break;
      }
    }
    if (fallbackCandidate && (source === "codex" || opts.anyProject)) {
      candidates.push(fallbackCandidate);
    }
  }

  if (source === "auto" || source === "gemini") {
    const files = walkFiles(geminiBase, [".json"], 5)
      .filter((f) => f.toLowerCase().includes("chat") || f.toLowerCase().includes("session"))
      .map((f) => ({ f, mtimeMs: statSync(f).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 15);

    for (const { f, mtimeMs } of files) {
      const raw = readFileSync(f, "utf8");
      const text = flattenGeminiTranscript(raw);
      if (text) {
        candidates.push({
          source: "gemini",
          filePath: f,
          sessionIdHint: basename(f, ".json"),
          text,
          mtimeMs,
        });
        break;
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0] ?? null;
}
