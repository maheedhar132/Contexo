import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ListRootsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { closeDb, saveSession } from "./db.js";
import { createContexoMcpServer } from "./mcp.js";
import { executeHandoffWrite, getAdapter, HARNESS_IDS } from "./adapters/index.js";

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "contexo-p1-"));
  process.env.CONTEXO_HOME = join(tmpDir, ".contexo");
});

afterEach(() => {
  closeDb();
  delete process.env.CONTEXO_HOME;
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("Phase 1: multi-harness adapters & AGENTS.md-first bridges", () => {
  it("round-trips all 7 adapters cleanly", () => {
    for (const id of HARNESS_IDS) {
      const dir = join(tmpDir, `adapter-${id}`);
      mkdirSync(dir, { recursive: true });
      if (id === "cursor") mkdirSync(join(dir, ".cursor"), { recursive: true });
      if (id === "windsurf") mkdirSync(join(dir, ".windsurf"), { recursive: true });

      const res = executeHandoffWrite({
        target: id,
        cwd: dir,
        body: `# Task\nVerify ${id}`,
        sessionId: "sess-1234",
        sourceHarness: "claude-code",
      });
      expect(existsSync(res.primaryPath)).toBe(true);
      const adapter = getAdapter(id);
      expect(adapter.read(dir)).toContain(`Verify ${id}`);
    }
  });

  it("target='all' writes canonical brief to AGENTS.md and bridges detected Claude, Gemini, and Cursor", () => {
    const dir = join(tmpDir, "multi");
    mkdirSync(join(dir, ".claude"), { recursive: true });
    mkdirSync(join(dir, ".gemini"), { recursive: true });
    mkdirSync(join(dir, ".cursor"), { recursive: true });

    const res = executeHandoffWrite({
      target: "all",
      cwd: dir,
      body: "# Task\nUniversal handoff\n\n# Dead ends\n- Old approach failed",
      sessionId: "sess-all",
      sourceHarness: "claude-code",
    });

    expect(res.primaryPath).toBe(join(dir, "AGENTS.md"));
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain("Universal handoff");
    expect(readFileSync(join(dir, "CLAUDE.md"), "utf8")).toContain("@AGENTS.md");
    expect(readFileSync(join(dir, "GEMINI.md"), "utf8")).toContain("@AGENTS.md");
    const cursorMdc = readFileSync(join(dir, ".cursor", "rules", "contexo.mdc"), "utf8");
    expect(cursorMdc).toContain("alwaysApply: true");
    expect(cursorMdc).toContain("AGENTS.md");
    expect(res.bridged.sort()).toEqual(["claude-code", "cursor", "gemini"]);
  });

  it("local=true writes self-gitignored .contexo/handoff.md and lightweight pointer bridges", () => {
    const dir = join(tmpDir, "local-mode");
    mkdirSync(join(dir, ".claude"), { recursive: true });
    writeFileSync(join(dir, "CLAUDE.md"), "# Team Rules\nAlways run tests.\n", "utf8");

    const res = executeHandoffWrite({
      target: "claude-code",
      cwd: dir,
      body: "# Task\nPrivate local brief",
      sessionId: "sess-local",
      sourceHarness: "codex",
      local: true,
    });

    expect(res.primaryPath).toBe(join(dir, ".contexo", "handoff.md"));
    expect(readFileSync(join(dir, ".contexo", ".gitignore"), "utf8").trim()).toBe("*");
    expect(readFileSync(join(dir, ".contexo", "handoff.md"), "utf8")).toContain("Private local brief");
    const claudeMd = readFileSync(join(dir, "CLAUDE.md"), "utf8");
    expect(claudeMd).toContain("# Team Rules");
    expect(claudeMd).toContain("@.contexo/handoff.md");
    expect(claudeMd).not.toContain("Private local brief");
  });
});

describe("Phase 1: modernized MCP server (annotations, prompts, resources, roots)", () => {
  it("exposes tool annotations, prompts, resources, and enforces client workspace roots", async () => {
    const allowedDir = join(tmpDir, "allowed-workspace");
    const forbiddenDir = join(tmpDir, "outside-workspace");
    mkdirSync(allowedDir, { recursive: true });
    mkdirSync(forbiddenDir, { recursive: true });

    const server = createContexoMcpServer();
    const client = new Client(
      { name: "test-client", version: "1.0.0" },
      { capabilities: { roots: {} } },
    );
    client.setRequestHandler(ListRootsRequestSchema, async () => ({
      roots: [{ uri: pathToFileURL(allowedDir).href, name: "workspace" }],
    }));

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "estimate_cost",
      "list_sessions",
      "load_context",
      "save_context",
      "write_handoff",
    ]);
    const writeTool = tools.find((t) => t.name === "write_handoff");
    expect(writeTool?.annotations?.destructiveHint).toBe(true);
    const loadTool = tools.find((t) => t.name === "load_context");
    expect(loadTool?.annotations?.readOnlyHint).toBe(true);

    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(["handoff-to", "resume-session"]);

    saveSession({
      id: "mcp-root-test-1234",
      name: "root-test",
      harnessSource: "claude-code",
      rawContext: "raw",
      rawTokens: 2,
    });

    const { resources } = await client.listResources();
    expect(resources.some((r) => r.uri === "contexo://sessions/latest")).toBe(true);
    const readRes = await client.readResource({ uri: "contexo://sessions/latest" });
    expect((readRes.contents[0] as { text: string }).text).toBe("raw");

    // Default cwd resolves to client root when omitted
    const okWrite = await client.callTool({
      name: "write_handoff",
      arguments: { target: "gemini", body: "# Task\nInside root" },
    });
    expect(okWrite.isError).toBeFalsy();
    expect(existsSync(join(allowedDir, "GEMINI.md"))).toBe(true);

    // Writing outside client root is rejected
    const blockedWrite = await client.callTool({
      name: "write_handoff",
      arguments: { target: "gemini", cwd: forbiddenDir, body: "# Task\nEscape root" },
    });
    expect(blockedWrite.isError).toBe(true);
    expect(existsSync(join(forbiddenDir, "GEMINI.md"))).toBe(false);

    await client.close();
    await server.close();
  });
});
