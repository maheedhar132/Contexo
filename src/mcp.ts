import { randomUUID } from "node:crypto";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { listSessions, saveSession, setCompressed, getStatsSummary } from "./db.js";
import { countTokens, DEFAULT_MODEL, estimateCost, listModels, resolveModel, usdSavedForTokens } from "./cost.js";
import { VERSION } from "./version.js";
import { BRIEF_FORMAT } from "./compress.js";
import {
  executeHandoffWrite,
  HANDOFF_TARGETS,
  HARNESS_IDS,
  type HandoffTarget,
} from "./adapters/index.js";
import { resolveSessionByIdOrPrefix, resolveTargetSession } from "./resolve.js";

async function resolveSafeCwd(mcpServer: McpServer, requestedCwd?: string): Promise<string> {
  let rootDirs: string[] = [];
  try {
    const caps = mcpServer.server.getClientCapabilities();
    if (caps?.roots) {
      const rootsRes = await mcpServer.server.listRoots();
      rootDirs = (rootsRes.roots ?? [])
        .map((r) => r.uri)
        .filter((u) => u.startsWith("file://"))
        .map((u) => resolve(fileURLToPath(u)));
    }
  } catch {
    rootDirs = [];
  }

  const baseDefault = rootDirs[0] ?? resolve(process.cwd());
  const candidate = requestedCwd ? resolve(requestedCwd) : baseDefault;

  if (rootDirs.length > 0) {
    const isInsideRoot = rootDirs.some((root) => {
      const normRoot = root.toLowerCase();
      const normCand = candidate.toLowerCase();
      return normCand === normRoot || normCand.startsWith(normRoot.endsWith(sep) ? normRoot : normRoot + sep);
    });
    if (!isInsideRoot) {
      throw new Error(
        `Refusing to write outside workspace roots (${rootDirs.join(", ")}). Requested: ${candidate}`,
      );
    }
  }
  return candidate;
}

export function createContexoMcpServer(): McpServer {
  const mcpServer = new McpServer({
    name: "contexo",
    version: VERSION,
  });

  mcpServer.registerTool(
    "save_context",
    {
      title: "Save AI Session Context",
      description:
        "Save the current AI session context to Contexo so it can be handed off to another harness later. Returns a session id. " +
        "You (the calling agent) already have model access — compress the context yourself and pass it as " +
        "compressed_context instead of relying on Contexo to call an LLM separately.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      inputSchema: {
        name: z.string().optional().describe("Human-readable label for the session"),
        context: z.string().min(1).describe("Full raw context to save"),
        harness_source: z
          .string()
          .optional()
          .describe(`Harness this context came from (e.g. ${HARNESS_IDS.join(", ")})`),
        model: z
          .string()
          .optional()
          .describe(`Model to use for token counting; defaults to ${DEFAULT_MODEL}`),
        continues_session_id: z
          .string()
          .optional()
          .describe("Id (or prefix) of a prior session this one continues, for cumulative cross-harness handoff"),
        compressed_context: z
          .string()
          .optional()
          .describe(
            "Optional: your own compression of `context`, written in this exact format:\n\n" +
              BRIEF_FORMAT +
              "\n\nReconcile against any existing Contexo block in the target file: carry Dead ends forward always.",
          ),
      },
    },
    async (a) => {
      try {
        const resolvedModel = resolveModel(a.model ?? DEFAULT_MODEL);
        let parentSessionId: string | null = null;
        if (a.continues_session_id) {
          const parent = resolveSessionByIdOrPrefix(a.continues_session_id);
          if (!parent) {
            return textResult({ error: `continues_session_id ${a.continues_session_id}: no matching session found` }, true);
          }
          parentSessionId = parent.id;
        }

        const id = randomUUID();
        const name = a.name ?? `mcp-session-${new Date().toISOString().slice(0, 16)}`;
        const rawTokens = countTokens(a.context, resolvedModel.model);
        saveSession({
          id,
          name,
          harnessSource: a.harness_source ?? null,
          rawContext: a.context,
          rawTokens,
          parentSessionId,
        });

        let compressedTokens: number | null = null;
        if (a.compressed_context) {
          compressedTokens = countTokens(a.compressed_context, resolvedModel.model);
          setCompressed(id, a.compressed_context, compressedTokens);
        }

        return textResult({
          id,
          name,
          raw_tokens: rawTokens,
          tokens: rawTokens,
          continues: parentSessionId,
          compressed_tokens: compressedTokens,
          ...(resolvedModel.warning ? { warning: resolvedModel.warning } : {}),
        });
      } catch (err) {
        return textResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    },
  );

  mcpServer.registerTool(
    "load_context",
    {
      title: "Load Saved Session Context",
      description:
        "Load a previously-saved session by id (or id prefix). Returns compressed context if available, else raw.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        id: z.string().min(2).describe("Session UUID or unique prefix"),
      },
    },
    async (a) => {
      try {
        const s = resolveSessionByIdOrPrefix(a.id);
        if (!s) return textResult({ error: `session ${a.id} not found` }, true);
        return textResult({
          id: s.id,
          name: s.name,
          harness_source: s.harness_source,
          raw_tokens: s.raw_tokens,
          compressed_tokens: s.compressed_tokens,
          context: s.compressed_context ?? s.raw_context,
          compressed: Boolean(s.compressed_context),
        });
      } catch (err) {
        return textResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    },
  );

  mcpServer.registerTool(
    "estimate_cost",
    {
      title: "Estimate Prompt Token Cost",
      description: "Estimate the input+output token cost of sending a text to a model. Returns costs in USD.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        text: z.string().min(1).describe("Prompt text to tokenize"),
        model: z
          .string()
          .optional()
          .describe(`One of: ${listModels().join(", ")} (or custom model in ~/.contexo/pricing.json)`),
        expected_output_tokens: z.number().int().positive().optional(),
      },
    },
    async (a) => {
      try {
        const e = estimateCost(a.text, a.model ?? DEFAULT_MODEL, {
          expectedOutputTokens: a.expected_output_tokens,
        });
        return textResult(e);
      } catch (err) {
        return textResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    },
  );

  mcpServer.registerTool(
    "list_sessions",
    {
      title: "List Contexo Sessions",
      description:
        "List recent Contexo sessions, newest first. Also returns savings_summary: local, approximate " +
        "tokens/$ saved across every compressed session on this machine.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        limit: z.number().int().positive().max(200).optional().describe("Max sessions to return (default 20)"),
      },
    },
    async (a) => {
      try {
        const rows = listSessions(a.limit ?? 20).map((r) => ({
          id: r.id,
          name: r.name,
          harness_source: r.harness_source,
          raw_tokens: r.raw_tokens,
          compressed_tokens: r.compressed_tokens,
          updated_at: r.updated_at,
        }));
        const summary = getStatsSummary();
        return textResult({
          sessions: rows,
          savings_summary: {
            sessions_compressed: summary.sessionsCompressed,
            tokens_saved: summary.tokensSaved,
            usd_saved_approx: usdSavedForTokens(summary.tokensSaved),
          },
        });
      } catch (err) {
        return textResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    },
  );

  mcpServer.registerTool(
    "write_handoff",
    {
      title: "Write Cross-Harness Handoff Brief",
      description:
        `Write a finished handoff brief directly into another harness's config file (${HANDOFF_TARGETS.join(" | ")}) ` +
        "without Contexo ever calling an LLM. Use target='all' for AGENTS.md-first output with automatic bridges to " +
        "detected harnesses, and local=true to keep the full brief inside gitignored .contexo/handoff.md.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      inputSchema: {
        target: z.enum(HANDOFF_TARGETS).describe("Target harness or 'all' (AGENTS.md-first + bridges)"),
        body: z.string().min(1).describe("Finished, already-compressed handoff brief Markdown"),
        session_id: z
          .string()
          .optional()
          .describe("Session id (or prefix) this handoff represents; defaults to the most recent session"),
        cwd: z.string().optional().describe("Project directory to write into; defaults to workspace root"),
        local: z
          .boolean()
          .optional()
          .describe("If true, writes full brief to gitignored .contexo/handoff.md and bridges target configs"),
      },
    },
    async (a) => {
      try {
        const session = resolveTargetSession(a.session_id);
        if (!session) return textResult({ error: "No session found. Call save_context first." }, true);

        const safeCwd = await resolveSafeCwd(mcpServer, a.cwd);
        const res = executeHandoffWrite({
          target: a.target as HandoffTarget,
          cwd: safeCwd,
          body: a.body,
          sessionId: session.id,
          sourceHarness: session.harness_source,
          local: a.local,
        });
        return textResult({
          written_to: res.primaryPath,
          all_written: res.writtenTo,
          bridged: res.bridged,
          target: a.target,
          session_id: session.id,
          local: Boolean(a.local),
        });
      } catch (err) {
        return textResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    },
  );

  mcpServer.registerResource(
    "latest-session",
    "contexo://sessions/latest",
    {
      title: "Latest Contexo Session Brief",
      description: "The most recently saved Contexo session (compressed brief if available, else raw).",
      mimeType: "text/markdown",
    },
    async (uri) => {
      const latest = listSessions(1)[0];
      const text = latest
        ? latest.compressed_context ?? latest.raw_context
        : "_No Contexo sessions saved yet._";
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text,
          },
        ],
      };
    },
  );

  mcpServer.registerPrompt(
    "handoff-to",
    {
      title: "Hand Off Current Session",
      description: "Compress the current conversation and write a Contexo handoff brief for another harness.",
      argsSchema: {
        target: z
          .string()
          .optional()
          .describe(`Target harness (${HANDOFF_TARGETS.join(", ")}); defaults to 'all'`),
      },
    },
    async ({ target }) => {
      const chosen = target && (HANDOFF_TARGETS as readonly string[]).includes(target) ? target : "all";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text:
                `Compress our current session using Contexo's exact brief format:\n\n${BRIEF_FORMAT}\n\n` +
                `1. First inspect the target config file (or AGENTS.md) if present so you preserve every prior Dead end and reconcile superseded Decisions.\n` +
                `2. Call \`save_context\` with the session summary as \`context\` and your brief as \`compressed_context\`.\n` +
                `3. Call \`write_handoff\` with \`target: "${chosen}"\` and your brief as \`body\`.`,
            },
          },
        ],
      };
    },
  );

  mcpServer.registerPrompt(
    "resume-session",
    {
      title: "Resume Latest Contexo Session",
      description: "Load the most recent Contexo session and continue from its Next step without repeating Dead ends.",
      argsSchema: {
        session_id: z.string().optional().describe("Optional session id or prefix"),
      },
    },
    async ({ session_id }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: session_id
              ? `Call Contexo's \`load_context\` with id "${session_id}", review the Task, Decisions, and Dead ends (do NOT re-attempt any Dead end), and proceed with the Next step.`
              : `Call Contexo's \`list_sessions\` (limit 1) and \`load_context\` on the newest session, review the Task, Decisions, and Dead ends (do NOT re-attempt any Dead end), and proceed with the Next step.`,
          },
        },
      ],
    }),
  );

  return mcpServer;
}

export async function startMcpServer(): Promise<void> {
  const mcpServer = createContexoMcpServer();
  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
}

function textResult(payload: unknown, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}
