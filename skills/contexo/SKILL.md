---
name: contexo
description: Save, hand off, redact secrets, and cost-cap AI coding sessions across Claude Code, Codex, Cursor, Copilot, Gemini CLI, Windsurf, and Cline.
---

# Contexo Skill — Cross-Harness Context Handoff & Cost Control

Contexo preserves an AI coding session's working memory (**Task, Decisions, Changes so far, cumulative Dead ends, Open questions, Next step**) and delivers it into every coding harness (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/contexo.mdc`, `.github/copilot-instructions.md`, `GEMINI.md`, `.windsurf/rules/contexo.md`, `.clinerules/contexo.md`) with automatic secret redaction and Git ground-truth snapshots.

---

## 1. Check whether Contexo MCP tools are connected

- **If `save_context`, `write_handoff`, `load_context`, `list_sessions`, and `estimate_cost` are in your tool list:** use the **Zero-Key MCP Self-Compression Path** below.
- **If those MCP tools are NOT connected yet (e.g. freshly installed as a skill package):**
  1. **Do NOT stop or block the user.** Complete the handoff immediately using your terminal tool via `npx -y @maheedhar132/contexo` (see **Zero-Config `npx` Fallback** below).
  2. Mention once that they can attach the local MCP server anytime by copying [`mcp-config.json`](./mcp-config.json) into their agent config (details in [`SETUP.md`](./SETUP.md)).

---

## 2. Standard Brief Format (Mandatory)

Whenever compressing a session (whether via MCP `compressed_context` or `npx`), produce Markdown with **exact** sections in this order (omit empty sections):

```markdown
# Task
One paragraph describing what the user is accomplishing.

# Decisions
- Concrete decisions currently in force. Strike through superseded ones if helpful (e.g. ~~Use X~~ — replaced with Y).

# Changes so far
- `path/to/file`: one-line reason why it was created or modified (prefer ground-truth Git status paths).

# Dead ends
- Approach tried and abandoned/rejected: one-line reason why. (STRICTLY CUMULATIVE — never drop a Dead end from an earlier brief!)

# Open questions
- Unresolved questions the next session must settle.

# Next step
Single unambiguous next action for the receiving session.
```

---

## 3. Zero-Key MCP Self-Compression Path (Preferred when MCP is active)

You already have LLM access inside this session — **compress the context yourself** so Contexo never needs a separate API key or second LLM call:

1. **Reconcile first:** Read `AGENTS.md` (or the target harness config file, or `.contexo/handoff.md`) if it exists. Carry **every** prior `# Dead ends` item forward permanently, and do not restate reversed `# Decisions` as active.
2. **Save:** Call `save_context` with:
   - `context`: concise raw summary of what happened this session
   - `compressed_context`: your structured brief in the exact format above
   - `harness_source`: your harness id (`claude-code`, `codex`, `cursor`, `copilot`, `gemini`, `windsurf`, `cline`)
   - `continues_session_id`: prior session ID/prefix if continuing an earlier handoff chain
   *(Secrets are redacted and Git branch/`HEAD`/status are attached automatically.)*
3. **Write handoff:** Call `write_handoff` with:
   - `target`: `"all"` (`AGENTS.md`-first + bridges to all detected harnesses) or a specific harness id
   - `body`: your finished brief
   - `local`: `true` if the user wants the full brief kept in gitignored `.contexo/handoff.md`

### Other MCP tools

- **`load_context`** (`id`): loads a saved session + reports `staleness_warnings` if Git `HEAD` or branch moved.
- **`list_sessions`** (`all_projects?`): lists sessions for the current repo + `savings_summary`.
- **`estimate_cost`** (`text`, `model?`): tokenizes & estimates USD cost across Claude, OpenAI, and Gemini models.

---

## 4. Zero-Config `npx` Fallback (When MCP is not wired yet)

If MCP tools aren't connected, write your compressed brief (following Section 2's exact format and reconciling against any existing `AGENTS.md` block), pipe it into `contexo save`, and write the handoff with `--skip-compression` (since you already compressed it!):

```bash
# 1. Save your already-compressed brief via stdin (redacts secrets + attaches Git state)
npx -y @maheedhar132/contexo save --name "handoff-brief" --file - << 'EOF'
# Task
...
EOF

# 2. Inject into AGENTS.md + bridge all detected harnesses (or pass --local for .contexo/handoff.md)
npx -y @maheedhar132/contexo handoff all --skip-compression
```

Useful terminal commands you can also run or recommend:
- `npx -y @maheedhar132/contexo import` — auto-import latest native transcript from Claude Code, Codex CLI, or Gemini CLI.
- `npx -y @maheedhar132/contexo clear` — remove Contexo handoff blocks once a task ships.
- `npx -y @maheedhar132/contexo budget set 5.00` & `npx -y @maheedhar132/contexo proxy -- <cmd>` — enforce an exact daily USD spend cap via Contexo's local API metering proxy.
- `npx -y @maheedhar132/contexo doctor` — verify Node 22+, SQLite store, detected harnesses, and budgets.

---

## 5. Save Proactively (Standing Auto-Compact Rule)

Do not wait until the user says "hand off" if the conversation is growing long: call `save_context` (with `compressed_context`) at natural checkpoints — right after an architectural decision lands, a dead end is ruled out, or a milestone passes tests.
