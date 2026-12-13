import { Command } from "commander";
import kleur from "kleur";
import { saveCommand } from "./commands/save.js";
import { importCommand } from "./commands/import.js";
import { clearCommand } from "./commands/clear.js";
import { sessionsList, sessionShow, sessionDelete } from "./commands/sessions.js";
import { handoffCommand } from "./commands/handoff.js";
import { estimateCommand } from "./commands/estimate.js";
import { statsCommand } from "./commands/stats.js";
import { budgetRun, budgetSet, budgetShow } from "./commands/budget.js";
import { proxyCommand } from "./commands/proxy.js";
import { evalCommand } from "./commands/eval.js";
import { doctorCommand } from "./commands/doctor.js";
import { hookCommand } from "./commands/hook.js";
import { startMcpServer } from "./mcp.js";
import { VERSION } from "./version.js";
import { DEFAULT_MODEL, type ModelId } from "./cost.js";
import { HANDOFF_TARGETS, HARNESS_IDS, isHandoffTarget } from "./adapters/index.js";
import type { CompressionProvider } from "./compress.js";
import type { ImportSource } from "./transcripts.js";

const program = new Command();

program
  .name("contexo")
  .description("Portable AI context and cost control across every AI coding harness.")
  .version(VERSION);

program
  .command("save")
  .description("Save the current context as a Contexo session (or --auto to import latest transcript)")
  .option("-n, --name <name>", "Session name")
  .option("-f, --file <path>", "Read context from file (use - for stdin)")
  .option("-t, --text <text>", "Inline context string")
  .option("--auto", "Automatically discover and import the latest native harness transcript for this repo")
  .option("-m, --model <model>", "Model for token counting", DEFAULT_MODEL)
  .option("--from <harness>", `Source harness (${HARNESS_IDS.join(" | ")})`)
  .option("-c, --continues <id>", "Chain this session onto a prior one (id or prefix), for cumulative handoff")
  .option("--no-redact", "Disable automatic secret redaction before saving")
  .action(async (opts) => {
    await saveCommand({
      name: opts.name,
      file: opts.file,
      text: opts.text,
      auto: Boolean(opts.auto),
      model: opts.model as ModelId,
      from: opts.from,
      continues: opts.continues,
      redact: Boolean(opts.redact),
    });
  });

program
  .command("import")
  .description("Import the latest native session transcript from Claude Code, Codex CLI, Gemini CLI, or a file")
  .option("--from <source>", "Transcript source: auto | claude-code | codex | gemini | cursor", "auto")
  .option("-f, --file <path>", "Explicit transcript file path (.jsonl / .json / .md)")
  .option("-n, --name <name>", "Session name")
  .option("-m, --model <model>", "Model for token counting", DEFAULT_MODEL)
  .option("-c, --continues <id>", "Chain onto a prior session id or prefix")
  .option("--any-project", "Allow importing the newest transcript even if saved from another directory")
  .option("--no-redact", "Disable automatic secret redaction before saving")
  .action(async (opts) => {
    await importCommand({
      from: opts.from as ImportSource,
      file: opts.file,
      name: opts.name,
      model: opts.model as ModelId,
      continues: opts.continues,
      anyProject: Boolean(opts.anyProject),
      redact: Boolean(opts.redact),
    });
  });

program
  .command("hook")
  .description("Handle harness lifecycle hooks (PreCompact / SessionEnd JSON on stdin)")
  .action(async () => {
    await hookCommand();
  });

program
  .command("sessions")
  .description("List recent sessions for the current repository (or --all across machine)")
  .option("-a, --all", "List sessions across all projects on this machine")
  .action((opts) => sessionsList({ all: Boolean(opts.all) }));

program
  .command("show <id>")
  .description("Show a session (accepts id prefix)")
  .action((id: string) => sessionShow(id));

program
  .command("delete <id>")
  .description("Delete a session (accepts id prefix)")
  .action((id: string) => sessionDelete(id));

program
  .command("handoff <target>")
  .description(`Hand off latest (or --session) context to a harness: ${HANDOFF_TARGETS.join(" | ")}`)
  .option("-s, --session <id>", "Session id or prefix")
  .option("-p, --provider <provider>", "Compression provider: anthropic | openai | gemini | ollama")
  .option("--compress-model <model>", "Override model used for terminal compression")
  .option("--api-key <key>", "Provider API key (falls back to ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY)")
  .option("--skip-compression", "Write raw context without compressing")
  .option("--local", "Store full brief in gitignored .contexo/handoff.md and write lightweight bridge pointers")
  .option("--max-tokens <n>", "Brief token budget warning threshold", (v) => Number.parseInt(v, 10))
  .option("--any-project", "Allow handing off the newest session from any project")
  .option("--no-redact", "Disable automatic secret redaction before writing handoff files")
  .action(async (target: string, opts) => {
    if (!isHandoffTarget(target)) exitBadTarget(target);
    await handoffCommand(target, {
      session: opts.session,
      provider: opts.provider as CompressionProvider | undefined,
      compressModel: opts.compressModel,
      apiKey: opts.apiKey,
      skipCompression: opts.skipCompression,
      local: opts.local ? true : undefined,
      maxTokens: opts.maxTokens,
      allProjects: Boolean(opts.anyProject),
      redact: Boolean(opts.redact),
    });
  });

program
  .command("clear [target]")
  .description("Remove Contexo handoff blocks from harness configs (default: all)")
  .action((target?: string) => {
    const chosen = target ?? "all";
    if (!isHandoffTarget(chosen)) exitBadTarget(chosen);
    clearCommand(chosen);
  });

program
  .command("estimate")
  .description("Estimate the token cost of a prompt before sending it")
  .option("-f, --file <path>", "Read text from file (use - for stdin)")
  .option("-t, --text <text>", "Inline text")
  .option("-m, --model <model>", "Model", DEFAULT_MODEL)
  .option("--expected-output <n>", "Expected output tokens", (v) => Number.parseInt(v, 10))
  .option("--all", "Compare across all supported models")
  .action((opts) => {
    estimateCommand({
      file: opts.file,
      text: opts.text,
      model: opts.model as ModelId,
      expectedOutput: opts.expectedOutput,
      all: Boolean(opts.all),
    });
  });

program
  .command("stats")
  .description("Show approximately how much Contexo has saved you, locally")
  .action(() => statsCommand());

const budget = program.command("budget").description("View or set spending budget");
budget
  .command("show", { isDefault: true })
  .description("Show current budget and last 24h spend")
  .action(() => budgetShow());
budget
  .command("set <daily>")
  .description("Set daily USD cap")
  .action((amount: string) => budgetSet(Number.parseFloat(amount)));

program
  .command("run")
  .description("Run a wrapped agent with output-scanned budget enforcement: contexo run -- <cmd> [args...]")
  .allowUnknownOption()
  .allowExcessArguments()
  .action(async (_opts, cmd) => {
    const argv = cmd.args ?? [];
    const code = await budgetRun(argv);
    process.exit(code);
  });

program
  .command("proxy")
  .description("Start local API proxy for exact provider token metering & hard budget caps (or wrap: contexo proxy -- <cmd>)")
  .option("-p, --port <port>", "Local port to listen on (default 4319, or ephemeral when wrapping a command)", (v) =>
    Number.parseInt(v, 10),
  )
  .option("-q, --quiet", "Suppress per-request token log lines")
  .allowUnknownOption()
  .allowExcessArguments()
  .action(async (opts, cmd) => {
    const code = await proxyCommand({
      port: opts.port,
      quiet: Boolean(opts.quiet),
      argv: cmd.args ?? [],
    });
    process.exit(code);
  });

program
  .command("eval")
  .description("Run the brief-quality benchmark suite (Dead-end retention, decision accuracy, token reduction, 0 secret leaks)")
  .option("--live", "Run compression live through a configured LLM provider instead of the golden reference corpus")
  .option("-p, --provider <provider>", "Provider for --live: anthropic | openai | gemini | ollama")
  .option("--model <model>", "Override model for --live")
  .option("--json", "Output JSON summary")
  .action(async (opts) => {
    await evalCommand({
      live: Boolean(opts.live),
      provider: opts.provider as CompressionProvider | undefined,
      model: opts.model,
      json: Boolean(opts.json),
    });
  });

program
  .command("doctor")
  .description("Check Node version, SQLite health, detected harnesses, pricing table, and budget configuration")
  .option("--json", "Output JSON report")
  .action((opts) => {
    doctorCommand({ json: Boolean(opts.json) });
  });

program
  .command("mcp")
  .description("Start the Contexo MCP server on stdio (attach from Claude Code, Cursor, Copilot, Gemini, Cline, etc.)")
  .action(async () => {
    await startMcpServer();
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(kleur.red("error: ") + (err instanceof Error ? err.message : String(err)));
  process.exit(1);
});

function exitBadTarget(t: string): never {
  console.error(kleur.red(`Unknown harness: ${t}. Use one of: ${HANDOFF_TARGETS.join(", ")}`));
  process.exit(1);
}
