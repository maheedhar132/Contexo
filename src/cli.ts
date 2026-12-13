import { Command } from "commander";
import kleur from "kleur";
import { saveCommand } from "./commands/save.js";
import { sessionsList, sessionShow, sessionDelete } from "./commands/sessions.js";
import { handoffCommand } from "./commands/handoff.js";
import { estimateCommand } from "./commands/estimate.js";
import { statsCommand } from "./commands/stats.js";
import { budgetRun, budgetSet, budgetShow } from "./commands/budget.js";
import { hookCommand } from "./commands/hook.js";
import { startMcpServer } from "./mcp.js";
import { VERSION } from "./version.js";
import { DEFAULT_MODEL, type ModelId } from "./cost.js";
import { HANDOFF_TARGETS, HARNESS_IDS, isHandoffTarget } from "./adapters/index.js";

const program = new Command();

program
  .name("contexo")
  .description("Portable AI context and cost control across every AI coding harness.")
  .version(VERSION);

program
  .command("save")
  .description("Save the current context as a Contexo session")
  .option("-n, --name <name>", "Session name")
  .option("-f, --file <path>", "Read context from file (use - for stdin)")
  .option("-t, --text <text>", "Inline context string")
  .option("-m, --model <model>", "Model for token counting", DEFAULT_MODEL)
  .option("--from <harness>", `Source harness (${HARNESS_IDS.join(" | ")})`)
  .option("-c, --continues <id>", "Chain this session onto a prior one (id or prefix), for cumulative handoff")
  .action(async (opts) => {
    await saveCommand({
      name: opts.name,
      file: opts.file,
      text: opts.text,
      model: opts.model as ModelId,
      from: opts.from,
      continues: opts.continues,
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
  .description("List recent sessions")
  .action(() => sessionsList());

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
  .option("--api-key <key>", "Anthropic API key (falls back to ANTHROPIC_API_KEY)")
  .option("--skip-compression", "Write raw context without compressing")
  .option("--local", "Store full brief in gitignored .contexo/handoff.md and write lightweight bridge pointers")
  .action(async (target: string, opts) => {
    if (!isHandoffTarget(target)) exitBadTarget(target);
    await handoffCommand(target, {
      session: opts.session,
      apiKey: opts.apiKey,
      skipCompression: opts.skipCompression,
      local: Boolean(opts.local),
    });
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
  .description("Run a wrapped agent with hard budget enforcement: contexo run -- <cmd> [args...]")
  .allowUnknownOption()
  .allowExcessArguments()
  .action(async (_opts, cmd) => {
    const argv = cmd.args ?? [];
    const code = await budgetRun(argv);
    process.exit(code);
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
