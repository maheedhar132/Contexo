# Contexo

**Portable AI context and cost control across every AI coding harness.**

Stop re-explaining your codebase every time you switch tools or hit a usage limit. Contexo captures your work in one harness (**Claude Code, Codex, Cursor, GitHub Copilot, Gemini CLI, Windsurf, Cline…**) and hands it off to every other harness in a single command — distilled into a structured brief with cumulative **Dead ends** and **Git ground truth**, so the next session starts immediately without repeating failed approaches.

<p align="center">
  <img src="assets/contexo-handoff.gif" alt="Contexo v0.6.0 importing a Claude Code transcript with Git ground truth and handing off across every detected harness via AGENTS.md and bridges" width="820">
</p>

**Zero copy-paste.** `contexo import` discovers your latest local transcript, attaches live Git branch/`HEAD`/diff state, compresses it (~80–90% smaller than replaying raw transcripts), and writes `AGENTS.md` plus native bridges (`@AGENTS.md` in `CLAUDE.md`/`GEMINI.md`, `alwaysApply: true` in `.cursor/rules/contexo.mdc`).

<p align="center">
  <img src="assets/contexo-budget-cap.gif" alt="Contexo v0.6.0 enforcing a hard $5.00 daily spend cap on a wrapped agent process" width="820">
</p>

**A wrapped agent that keeps spending gets terminated the instant it crosses your daily cap.** Cumulative-aware spend tracking — no $200 end-of-month surprise.

## Install

```bash
npm i -g @maheedhar132/contexo
# or run on demand without installing
npx -y @maheedhar132/contexo --help
```

Requires **Node.js 22+**. The package name is scoped (`@maheedhar132/contexo`); the CLI binary is `contexo`.

## 30-second tour

```bash
# 1. Zero-touch import of your latest local Claude Code / Codex / Gemini transcript (+ Git state)
contexo import

# 2. Or save from a file, inline text, or stdin
contexo save --file ./notes.md --name "auth refactor"

# 3. Inspect sessions for the current repo (--all for machine-wide)
contexo sessions

# 4. Hand off everywhere (AGENTS.md-first + native bridges), or target one harness
contexo handoff all
# Add --local to keep the full brief in gitignored .contexo/handoff.md instead of tracked files:
contexo handoff all --local

# 5. Preflight prompt cost across Claude, OpenAI, and Gemini models
echo "Refactor this module to use zod v4" | contexo estimate --all

# 6. Set a daily spend cap and enforce it on a wrapped CLI
contexo budget set 5.00
contexo run -- claude "fix the failing integration tests"

# 7. Check local token/USD savings, and clean up handoff blocks when a feature ships
contexo stats
contexo clear
```

## What Contexo does

- **Universal cross-harness handoff (`AGENTS.md`-first + 7 adapters).** First-class support for `claude-code` (`CLAUDE.md`), `codex` (`AGENTS.md`), `cursor` (`.cursor/rules/contexo.mdc` with `alwaysApply: true` or `.cursorrules`), `copilot` (`.github/copilot-instructions.md`), `gemini` (`GEMINI.md`), `windsurf` (`.windsurf/rules/contexo.md`), and `cline` (`.clinerules/contexo.md`). Running `contexo handoff all` writes the canonical brief once to `AGENTS.md` (read natively by 15+ agents) and writes lightweight bridges into every other detected harness.
- **Zero-touch native transcript capture.** Bundled Claude Code `PreCompact` and `SessionEnd` plugin hooks capture transcripts automatically before compaction discards detail, and `contexo import` (or `contexo save --auto`) parses local JSONL/JSON logs from `~/.claude/projects`, `~/.codex/sessions`, and `~/.gemini`.
- **Dead ends accumulate permanently.** Every brief has a dedicated `# Dead ends` section for approaches that were tried and abandoned, with why. While superseded `# Decisions` are reconciled across hops (`contexo save --continues <id>`), Dead ends strictly accumulate so the next agent never walks back into an already-failed approach.
- **Git-grounded & project-scoped.** Saves automatically record the active Git branch, `HEAD` SHA, modified files (`git status`), and `git diff --stat`. `contexo sessions` filters to the current repository by default and warns when `HEAD` or branch has moved since a session was saved.
- **Gitignored `--local` mode.** Pass `--local` (or `local: true` in MCP) to store the full brief inside self-gitignored `.contexo/handoff.md` and keep tracked instruction files clean.
- **Cost preflight & daily budget cap.** `contexo estimate` prices prompts across 18 built-in Claude, OpenAI, and Gemini models (extensible via `~/.contexo/pricing.json`), and `contexo run` enforces daily USD caps on wrapped CLIs.
- **100% local & offline-ready.** Backed by SQLite at `~/.contexo`. No account required.

## Architecture

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Claude Code  Codex CLI  Cursor  Copilot  Gemini CLI  Windsurf  Cline/Roo  │
└──────┬───────────┬─────────┬────────┬─────────┬──────────┬─────────┬───────┘
       │ Hooks+MCP │AGENTS.md│ .mdc   │ .github │Extension │ .windsurf│ MCP
       ▼           ▼         ▼        ▼         ▼          ▼         ▼
   ┌──────────────────────────────────────────────────────────────────────┐
   │  Contexo CLI + MCP Server (Node 22+ / TypeScript, Apache 2.0)        │
   │  • local SQLite session store (~/.contexo, repo-scoped)              │
   │  • native transcript importers + Git ground-truth snapshots          │
   │  • AGENTS.md-first bridges + self-gitignored .contexo/handoff.md     │
   │  • zero-key MCP self-compression + multi-provider CLI fallback       │
   │  • multi-provider cost table + wrapped process budget supervisor     │
   └──────────────────────────────────────────────────────────────────────┘
```

## Install as a plugin — no global install required

Contexo launches via `npx`, so each harness's plugin or extension manager runs it on demand.

**Claude Code** (`.claude-plugin/` — installs MCP tools, `contexo` skill, `PreCompact`/`SessionEnd` hooks, and `/contexo:handoff` + `/contexo:resume` slash commands):

```text
/plugin marketplace add maheedhar132/Contexo
/plugin install contexo
```

**Gemini CLI** (`gemini-extension.json`):

```bash
gemini extensions install https://github.com/maheedhar132/Contexo
```

**Codex, Cursor, GitHub Copilot, VS Code, Windsurf, Cline** (via [Agent Plugins 1.0](https://github.com/agentplugins/agent-plugins-spec) — `plugin.json` + `mcp.json` + `skills/` at the repo root): add this repo as a plugin source, or wire the MCP server directly:

```json
{
  "mcpServers": {
    "contexo": {
      "command": "npx",
      "args": ["-y", "@maheedhar132/contexo", "mcp"]
    }
  }
}
```

### What the MCP server exposes

- **5 tools** (with MCP safety annotations and workspace `roots` boundary enforcement):
  - `save_context` — persists raw context + Git ground truth + optional agent-authored `compressed_context` (zero extra API call).
  - `write_handoff` — writes the brief to `all` or any specific harness (`local: true` for `.contexo/handoff.md`), checking against the brief token budget.
  - `load_context` — loads compressed (or raw) context by ID/prefix with Git staleness warnings.
  - `list_sessions` — repo-scoped session list (`all_projects: true` for machine-wide) + `savings_summary`.
  - `estimate_cost` — input/output USD cost preflight across Claude, OpenAI, and Gemini models.
- **2 MCP prompts:** `handoff-to` and `resume-session` (surfaced as slash prompts in supporting clients).
- **1 MCP resource:** `contexo://sessions/latest` (`text/markdown`).

## Compression — zero-key MCP vs. multi-provider CLI

**Inside an agent via MCP (default — no API key needed).** Your active agent already has model access. It compresses the session into Contexo's `# Task / # Decisions / # Changes so far / # Dead ends / # Open questions / # Next step` format and passes `compressed_context` to `save_context`, then writes it via `write_handoff`. Zero extra LLM calls.

**From a bare terminal (`contexo handoff <target>`).** When no agent is in the loop, Contexo auto-detects whichever provider you already use (or override with `--provider`):

1. **Anthropic** (`ANTHROPIC_API_KEY`, default `claude-haiku-4-5`)
2. **OpenAI** (`OPENAI_API_KEY`, default `gpt-4.1-mini`)
3. **Google Gemini** (`GEMINI_API_KEY` or `GOOGLE_API_KEY`, default `gemini-2.5-flash`)
4. **Ollama (100% local, zero API key)** (`CONTEXO_OLLAMA_MODEL=qwen2.5-coder` or `contexo handoff all --provider ollama`)

## Automatic capture (Hooks + Skill)

When installed as a Claude Code plugin, `hooks/hooks.json` runs `contexo hook` automatically on `PreCompact` (right before native compaction discards raw turns) and `SessionEnd`, parsing `transcript_path` from the hook JSON payload and saving it alongside current Git state. Set `CONTEXO_DISABLE_HOOKS=1` to opt out at any time.

If you configure Claude Code hooks manually in `.claude/settings.json` instead of installing the plugin:

```json
{
  "hooks": {
    "PreCompact": [
      { "hooks": [{ "type": "command", "command": "npx -y @maheedhar132/contexo hook" }] }
    ],
    "SessionEnd": [
      { "hooks": [{ "type": "command", "command": "npx -y @maheedhar132/contexo hook" }] }
    ]
  }
}
```

For harnesses without lifecycle hooks, `skills/contexo/SKILL.md` instructs the agent to call `save_context` proactively at checkpoints and task wrap-up.

## Cost estimation — honest numbers

- OpenAI models use `tiktoken` (`o200k_base` / model encoding).
- Anthropic and Gemini models have no bundled offline Node tokenizer; Contexo estimates offline with `cl100k_base` (±5–10%) and marks approximate rows with `~`.
- Built-in pricing lives in [`src/pricing.json`](src/pricing.json). Override or add custom models anytime in `~/.contexo/pricing.json`.

## Development

```bash
git clone https://github.com/maheedhar132/Contexo.git
cd Contexo
npm install
npm run typecheck
npm test
npm run build
node dist/cli.js --help
```

Keep manifest versions (`package.json`, `plugin.json`, `.claude-plugin/plugin.json`, `gemini-extension.json`) in sync with `npm run version:sync`.

## License & Trademark

Licensed under [Apache 2.0](./LICENSE). "Contexo" and the Contexo logo are trademarks of the project maintainer — see [TRADEMARK.md](./TRADEMARK.md).
