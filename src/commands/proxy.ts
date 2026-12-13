import { spawn, type ChildProcess } from "node:child_process";
import kleur from "kleur";
import { getBudget } from "../db.js";
import { formatUsd } from "../cost.js";
import { startMeteringProxy } from "../proxy.js";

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

export async function proxyCommand(opts: {
  port?: number;
  argv?: string[];
  quiet?: boolean;
}): Promise<number> {
  const argv = opts.argv ?? [];
  const cap = getBudget("daily");

  let wrappedChild: ChildProcess | null = null;
  let capTriggered = false;

  const proxy = await startMeteringProxy({
    port: opts.port ?? (argv.length > 0 ? 0 : 4319),
    onRunRecorded: (info) => {
      if (!opts.quiet) {
        console.error(
          kleur.dim(
            `[contexo proxy] ${info.model}: ${info.inputTokens.toLocaleString()} in / ${info.outputTokens.toLocaleString()} out ` +
              `(${formatUsd(info.costUsd)} | 24h: ${formatUsd(info.totalLast24hUsd)}${cap !== null ? ` / ${formatUsd(cap)}` : ""})`,
          ),
        );
      }
    },
    onCapExceeded: (spent, limit) => {
      if (capTriggered) return;
      capTriggered = true;
      console.error(
        kleur.red(`\n! Contexo proxy budget cap hit `) +
          kleur.dim(`(${formatUsd(spent)} >= ${formatUsd(limit)}). Blocking further API requests.`),
      );
      if (wrappedChild) {
        killProcessTree(wrappedChild);
      }
    },
  });

  if (argv.length === 0) {
    console.log(kleur.green("✓") + ` Contexo exact metering proxy listening on port ${kleur.bold(String(proxy.port))}`);
    console.log(`  ${kleur.dim("daily cap")}            ${cap === null ? kleur.yellow("(unset — run contexo budget set 5)") : formatUsd(cap)}`);
    console.log(`  ${kleur.dim("ANTHROPIC_BASE_URL")}   ${proxy.anthropicBaseUrl}`);
    console.log(`  ${kleur.dim("OPENAI_BASE_URL")}      ${proxy.openaiBaseUrl}`);
    console.log(kleur.dim("\nOr wrap any CLI directly: contexo proxy -- claude \"fix tests\""));

    await new Promise<void>((resolve) => {
      const shutdown = () => {
        proxy.close().then(resolve);
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    });
    return 0;
  }

  const [cmd, ...rest] = argv as [string, ...string[]];
  return new Promise<number>((resolve, reject) => {
    wrappedChild = spawn(cmd, rest, {
      stdio: "inherit",
      shell: false,
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        ANTHROPIC_BASE_URL: proxy.anthropicBaseUrl,
        OPENAI_BASE_URL: proxy.openaiBaseUrl,
      },
    });
    wrappedChild.on("close", async (code) => {
      await proxy.close();
      resolve(capTriggered ? 137 : (code ?? 0));
    });
    wrappedChild.on("error", async (err) => {
      await proxy.close();
      reject(err);
    });
  });
}
