import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { closeDb, saveSession, setBudget } from "./db.js";
import { inspectDoctor } from "./commands/doctor.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "contexo-p4-"));
  process.env.CONTEXO_HOME = join(tmpDir, ".contexo");
});

afterEach(() => {
  closeDb();
  delete process.env.CONTEXO_HOME;
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("Phase 4 (v1.0.0): release readiness, doctor, and Agensi skill bundle", () => {
  it("inspectDoctor reports healthy SQLite, detected harnesses, and daily budget", () => {
    const proj = join(tmpDir, "proj");
    mkdirSync(join(proj, ".claude"), { recursive: true });
    mkdirSync(join(proj, ".cursor"), { recursive: true });
    saveSession({ id: "doc-s1", name: "doc", harnessSource: "claude-code", rawContext: "hi", rawTokens: 2 });
    setBudget("daily", 7.5);

    const report = inspectDoctor(proj);
    expect(report.nodeSupported).toBe(true);
    expect(report.dbHealthy).toBe(true);
    expect(report.totalSessions).toBe(1);
    expect(report.dailyBudgetUsd).toBe(7.5);
    expect(report.detectedHarnesses.sort()).toEqual(["claude-code", "cursor"]);
    expect(report.modelsCount).toBeGreaterThanOrEqual(18);
  });

  it("ships a self-contained skills/contexo/ package with SKILL.md, mcp-config.json, and SETUP.md", () => {
    const skillDir = join(REPO_ROOT, "skills", "contexo");
    expect(existsSync(join(skillDir, "SKILL.md"))).toBe(true);
    expect(existsSync(join(skillDir, "mcp-config.json"))).toBe(true);
    expect(existsSync(join(skillDir, "SETUP.md"))).toBe(true);

    const mcpCfg = JSON.parse(readFileSync(join(skillDir, "mcp-config.json"), "utf8")) as {
      mcpServers: { contexo: { command: string; args: string[] } };
    };
    expect(mcpCfg.mcpServers.contexo.command).toBe("npx");
    expect(mcpCfg.mcpServers.contexo.args).toEqual(["-y", "@maheedhar132/contexo", "mcp"]);

    const skillMd = readFileSync(join(skillDir, "SKILL.md"), "utf8");
    expect(skillMd).toContain("mcp-config.json");
    expect(skillMd).toContain("SETUP.md");
    expect(skillMd).toContain("npx -y @maheedhar132/contexo");
  });

  it("keeps version synchronized across all 4 manifests", () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as { version: string };
    const plugin = JSON.parse(readFileSync(join(REPO_ROOT, "plugin.json"), "utf8")) as { version: string };
    const claudePlugin = JSON.parse(readFileSync(join(REPO_ROOT, ".claude-plugin", "plugin.json"), "utf8")) as {
      version: string;
    };
    const geminiExt = JSON.parse(readFileSync(join(REPO_ROOT, "gemini-extension.json"), "utf8")) as {
      version: string;
    };

    expect(plugin.version).toBe(pkg.version);
    expect(claudePlugin.version).toBe(pkg.version);
    expect(geminiExt.version).toBe(pkg.version);
  });
});
