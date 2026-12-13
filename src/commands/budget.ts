import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import kleur from "kleur";
import { getBudget, setBudget, spendSince, recordRun } from "../db.js";
import { formatUsd } from "../cost.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export function budgetShow(): void {
  const daily = getBudget("daily");
  const spent = spendSince(Date.now() - DAY_MS);
  console.log(kleur.bold("Contexo budget"));
  console.log(`  ${kleur.dim("daily cap")}   ${daily === null ? kleur.dim("(unset)") : formatUsd(daily)}`);
  console.log(`  ${kleur.dim("last 24h")}    ${formatUsd(spent)}`);
  if (daily !== null) {
    const pct = Math.min(100, Math.round((spent / daily) * 100));
    const bar = "█".repeat(Math.floor(pct / 5)) + "░".repeat(20 - Math.floor(pct / 5));
    const color = pct >= 90 ? kleur.red : pct >= 70 ? kleur.yellow : kleur.green;
    console.log(`  ${color(bar)} ${pct}%`);
  }
}

export function budgetSet(daily: number): void {
  if (!(daily > 0)) throw new Error("Daily cap must be a positive number of USD.");
  setBudget("daily", daily);
  console.log(kleur.green("✓") + ` Daily cap set to ${formatUsd(daily)}`);
  console.log(
    kleur.dim(
      "  Note: enforcement requires wrapping your agent with `contexo run -- <cmd>` " +
        "so Contexo can watch spend and kill the process at the cap. See `contexo run --help` " +
        "for the honest limits of this — it watches known cost lines printed to stdout/stderr.",
    ),
  );
}

function killProcessTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }
}

const CUMULATIVE_PATTERNS: RegExp[] = [
  /(?:total\s+(?:cost|spend|spent)|session\s+(?:cost|spend|spent)|cumulative\s+cost)\s*[:=]?\s*\$([0-9]+(?:\.[0-9]{1,6})?)/i,
  /\$([0-9]+(?:\.[0-9]{2,6})?)\s+session\b/i,
];

const INCREMENTAL_PATTERNS: RegExp[] = [
  /(?:\b(?:turn|step|request|run|api|message)\s+cost|\bcost(?:\s+this\s+turn|\s+usd)?|\bspent|\bspend)\s*[:=]?\s*\$([0-9]+(?:\.[0-9]{1,6})?)/i,
];

export type CostScannerState = {
  lastCumulative: number;
};

// Extracts incremental spend from a single output line while distinguishing
// running-total lines ("Total cost: $0.40") from per-turn cost lines
// ("this turn cost $1.25") and ignoring unrelated dollar figures ("price = $9.99").
export function parseCostDeltaFromLine(line: string, state: CostScannerState): number {
  const clean = line.replace(/\x1b\[[0-9;]*m/g, "");
  for (const re of CUMULATIVE_PATTERNS) {
    const m = clean.match(re);
    if (m?.[1]) {
      const amt = Number.parseFloat(m[1]);
      if (!Number.isNaN(amt) && amt >= 0 && amt < 10_000) {
        const delta = Math.max(0, amt - state.lastCumulative);
        state.lastCumulative = Math.max(state.lastCumulative, amt);
        return delta;
      }
    }
  }
  for (const re of INCREMENTAL_PATTERNS) {
    const m = clean.match(re);
    if (m?.[1]) {
      const amt = Number.parseFloat(m[1]);
      if (!Number.isNaN(amt) && amt > 0 && amt < 10_000) {
        return amt;
      }
    }
  }
  return 0;
}

export function budgetRun(argv: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    if (argv.length === 0) return reject(new Error("Usage: contexo run -- <command> [args...]"));
    const cap = getBudget("daily");
    if (cap === null) {
      console.log(kleur.yellow("!") + " No daily cap set. Running unbounded. Set one: contexo budget set 5");
    }
    const [cmd, ...rest] = argv as [string, ...string[]];
    const child = spawn(cmd, rest, {
      stdio: ["inherit", "pipe", "pipe"],
      shell: false,
      detached: process.platform !== "win32",
    });

    const spent = { total: spendSince(Date.now() - DAY_MS) };
    const scannerState: CostScannerState = { lastCumulative: 0 };
    let sawAnyCost = false;
    let terminatedByCap = false;
    let stdoutCarry = "";
    let stderrCarry = "";

    const processLine = (line: string) => {
      const clean = line.replace(/\x1b\[[0-9;]*m/g, "");
      const mentionsCostPattern =
        CUMULATIVE_PATTERNS.some((re) => re.test(clean)) ||
        INCREMENTAL_PATTERNS.some((re) => re.test(clean));
      if (mentionsCostPattern) sawAnyCost = true;

      const delta = parseCostDeltaFromLine(clean, scannerState);
      if (delta > 0) {
        spent.total += delta;
        try {
          recordRun({
            id: randomUUID(),
            session_id: null,
            provider: "unknown",
            model: "wrapped",
            input_tokens: 0,
            output_tokens: 0,
            cost_usd: delta,
          });
        } catch {
          // Never allow a metrics write error to crash the supervisor while the child keeps running.
        }
      }
      if (!terminatedByCap && cap !== null && spent.total >= cap) {
        terminatedByCap = true;
        console.log(
          kleur.red("\n! Budget cap hit ") +
            kleur.dim(`(${formatUsd(spent.total)} >= ${formatUsd(cap)}). Terminating.`),
        );
        killProcessTree(child);
      }
    };

    const feedChunk = (chunk: Buffer, target: NodeJS.WriteStream, isStderr: boolean) => {
      target.write(chunk);
      const combined = (isStderr ? stderrCarry : stdoutCarry) + chunk.toString("utf8");
      const lines = combined.split(/\r?\n/);
      const restLine = lines.pop() ?? "";
      if (isStderr) stderrCarry = restLine;
      else stdoutCarry = restLine;
      for (const line of lines) {
        if (line.trim()) processLine(line);
      }
    };

    child.stdout.on("data", (c: Buffer) => feedChunk(c, process.stdout, false));
    child.stderr.on("data", (c: Buffer) => feedChunk(c, process.stderr, true));
    child.on("close", (code) => {
      if (stdoutCarry.trim()) processLine(stdoutCarry);
      if (stderrCarry.trim()) processLine(stderrCarry);
      if (cap !== null && !sawAnyCost) {
        console.log(
          kleur.yellow("\n! ") +
            "No cost output detected from this run — Contexo could not verify spend, " +
            "so the budget cap was NOT enforced. This CLI's output format isn't recognized " +
            "(see `contexo budget set` for details).",
        );
      }
      resolve(code ?? 0);
    });
    child.on("error", reject);
  });
}
