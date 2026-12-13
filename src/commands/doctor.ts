import { existsSync } from "node:fs";
import { join } from "node:path";
import kleur from "kleur";
import { detectHarnesses } from "../adapters/index.js";
import { detectCompressionProvider } from "../compress.js";
import { formatUsd, listModels } from "../cost.js";
import { db, getBudget, listSessions } from "../db.js";
import { inspectGitContext } from "../git.js";
import { getContexoHome, getDbPath } from "../paths.js";
import { VERSION } from "../version.js";

export type DoctorReport = {
  version: string;
  nodeVersion: string;
  nodeSupported: boolean;
  dbPath: string;
  dbHealthy: boolean;
  totalSessions: number;
  projectRoot: string;
  isGitRepo: boolean;
  gitBranch: string | null;
  detectedHarnesses: string[];
  dailyBudgetUsd: number | null;
  customPricingOverride: boolean;
  modelsCount: number;
  defaultCompressionProvider: string | null;
};

export function inspectDoctor(cwd: string = process.cwd()): DoctorReport {
  const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
  let dbHealthy = false;
  let totalSessions = 0;
  let dailyBudgetUsd: number | null = null;
  try {
    db().prepare("SELECT 1").get();
    dbHealthy = true;
    totalSessions = listSessions(1000, { allProjects: true }).length;
    dailyBudgetUsd = getBudget("daily");
  } catch {
    dbHealthy = false;
  }

  const git = inspectGitContext(cwd);
  const detectedHarnesses = detectHarnesses(cwd).map((a) => a.id);
  const customPricingOverride = existsSync(join(getContexoHome(), "pricing.json"));
  const defaultCompressionProvider = detectCompressionProvider();

  return {
    version: VERSION,
    nodeVersion: process.versions.node,
    nodeSupported: nodeMajor >= 22,
    dbPath: getDbPath(),
    dbHealthy,
    totalSessions,
    projectRoot: git.projectRoot,
    isGitRepo: git.isGitRepo,
    gitBranch: git.branch,
    detectedHarnesses,
    dailyBudgetUsd,
    customPricingOverride,
    modelsCount: listModels().length,
    defaultCompressionProvider,
  };
}

export function doctorCommand(opts: { cwd?: string; json?: boolean } = {}): DoctorReport {
  const r = inspectDoctor(opts.cwd ?? process.cwd());
  if (opts.json) {
    console.log(JSON.stringify(r, null, 2));
    return r;
  }

  const ok = kleur.green("✓");
  const warn = kleur.yellow("!");

  console.log(kleur.bold(`Contexo Doctor (v${r.version})`));
  console.log(`  ${r.nodeSupported ? ok : warn} ${kleur.dim("Node.js")}           v${r.nodeVersion} ${r.nodeSupported ? "" : kleur.yellow("(requires >=22)")}`);
  console.log(`  ${r.dbHealthy ? ok : warn} ${kleur.dim("SQLite store")}      ${r.dbPath} (${r.totalSessions} saved session${r.totalSessions === 1 ? "" : "s"})`);
  console.log(
    `  ${r.isGitRepo ? ok : warn} ${kleur.dim("Workspace")}         ${r.projectRoot}${r.gitBranch ? ` (${r.gitBranch})` : " (not a git repo)"}`,
  );
  console.log(
    `  ${ok} ${kleur.dim("Harnesses here")}    ${r.detectedHarnesses.length > 0 ? r.detectedHarnesses.join(", ") : kleur.dim("(none yet — run contexo handoff all)")}`,
  );
  console.log(
    `  ${ok} ${kleur.dim("Pricing table")}     ${r.modelsCount} models${r.customPricingOverride ? " (+ custom pricing.json)" : ""}`,
  );
  console.log(
    `  ${ok} ${kleur.dim("Daily budget")}      ${r.dailyBudgetUsd !== null ? formatUsd(r.dailyBudgetUsd) : kleur.dim("(unset)")}`,
  );
  console.log(
    `  ${ok} ${kleur.dim("CLI compression")}   ${r.defaultCompressionProvider ?? kleur.dim("MCP agent self-compression (no CLI key set)")}`,
  );
  return r;
}
