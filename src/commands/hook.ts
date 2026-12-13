import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { saveSession } from "../db.js";
import { countTokens, DEFAULT_MODEL } from "../cost.js";
import { formatGitSnapshotMarkdown, inspectGitContext } from "../git.js";
import { redactSecrets } from "../redact.js";

export type HookPayload = {
  hook_event_name?: string;
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  reason?: string;
  trigger?: string;
};

export function flattenClaudeJsonlTranscript(jsonlText: string): string {
  const lines = jsonlText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const parts: string[] = [];

  for (const line of lines) {
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const type = entry.type;
    if (type !== "user" && type !== "assistant") continue;

    const msg = (entry.message as Record<string, unknown> | undefined) ?? entry;
    const content = msg.content;
    const roleLabel = type === "user" ? "User" : "Assistant";

    if (typeof content === "string" && content.trim()) {
      parts.push(`[${roleLabel}]\n${content.trim()}`);
      continue;
    }
    if (Array.isArray(content)) {
      const blockTexts: string[] = [];
      for (const block of content) {
        if (!block || typeof block !== "object") continue;
        const b = block as Record<string, unknown>;
        if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
          blockTexts.push(b.text.trim());
        } else if (b.type === "tool_use" && typeof b.name === "string") {
          const input = b.input && typeof b.input === "object" ? (b.input as Record<string, unknown>) : {};
          const target = input.file_path ?? input.path ?? input.command ?? "";
          blockTexts.push(`[tool:${b.name}${target ? ` ${String(target).slice(0, 120)}` : ""}]`);
        } else if (b.type === "tool_result" && b.is_error === true) {
          const errText = typeof b.content === "string" ? b.content.slice(0, 300) : "tool error";
          blockTexts.push(`[tool_error: ${errText}]`);
        }
      }
      if (blockTexts.length > 0) {
        parts.push(`[${roleLabel}]\n${blockTexts.join("\n")}`);
      }
    }
  }

  return parts.join("\n\n").trim();
}

function readStdinSafe(): string {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

// Lifecycle hook handler (e.g. Claude Code PreCompact / SessionEnd).
// Always exits cleanly (code 0) so a hook failure can never block the user's harness.
export async function hookCommand(opts: { input?: string } = {}): Promise<{ saved: boolean; id?: string }> {
  if (process.env.CONTEXO_DISABLE_HOOKS === "1" || process.env.CONTEXO_DISABLE_HOOKS === "true") {
    return { saved: false };
  }
  try {
    const rawStdin = opts.input ?? readStdinSafe();
    if (!rawStdin.trim()) return { saved: false };

    let payload: HookPayload | null = null;
    try {
      const parsed = JSON.parse(rawStdin);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        payload = parsed as HookPayload;
      }
    } catch {
      payload = null;
    }

    if (payload && (payload.transcript_path || payload.hook_event_name || payload.session_id)) {
      const transcriptPath = payload.transcript_path;
      if (!transcriptPath || !existsSync(transcriptPath)) {
        return { saved: false };
      }
      const rawJsonl = readFileSync(transcriptPath, "utf8");
      const flattened = flattenClaudeJsonlTranscript(rawJsonl);
      if (!flattened) return { saved: false };
      const shouldRedact = process.env.CONTEXO_NO_REDACT !== "1";
      const cleanFlattened = shouldRedact ? redactSecrets(flattened).text : flattened;

      const id = payload.session_id && payload.session_id.length >= 8 ? payload.session_id : randomUUID();
      const event = (payload.hook_event_name ?? "hook").toLowerCase();
      const name = `claude-${event}-${id.slice(0, 8)}`;
      const git = inspectGitContext(payload.cwd ?? process.cwd());
      const gitBlock = formatGitSnapshotMarkdown(git);
      const enriched = gitBlock ? `${cleanFlattened}\n\n${gitBlock}` : cleanFlattened;
      const rawTokens = countTokens(enriched, DEFAULT_MODEL);

      saveSession({
        id,
        name,
        harnessSource: "claude-code",
        rawContext: enriched,
        rawTokens,
        projectRoot: git.projectRoot,
        gitBranch: git.branch,
        gitHead: git.headSha,
      });
      return { saved: true, id };
    }

    // Plain-text pipe fallback
    const id = randomUUID();
    const shouldRedact = process.env.CONTEXO_NO_REDACT !== "1";
    const cleanStdin = shouldRedact ? redactSecrets(rawStdin).text : rawStdin;
    const rawTokens = countTokens(cleanStdin, DEFAULT_MODEL);
    saveSession({
      id,
      name: `hook-${new Date().toISOString().slice(0, 16).replace("T", "-")}`,
      harnessSource: null,
      rawContext: cleanStdin,
      rawTokens,
    });
    return { saved: true, id };
  } catch {
    return { saved: false };
  }
}
