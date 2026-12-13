---
name: contexo
description: Save, hand off, and cost-check AI coding sessions across Claude Code, Codex, Cursor, Copilot, Gemini CLI, Windsurf, and Cline using the Contexo MCP tools.
---

Contexo gives you five MCP tools backed by a local SQLite store at `~/.contexo`, plus MCP prompts (`handoff-to`, `resume-session`) and the `contexo://sessions/latest` resource:

- **save_context** — save the current session (raw text + automatic Git branch/HEAD/status ground truth, scoped to the current repository) so it can be resumed later or handed off to another harness.
  - Pass `continues_session_id` (the id or prefix of a prior session) when this session continues earlier work in another harness — making the next handoff cumulative across the entire chain.
  - Pass `compressed_context` with your own compression of `context`, written in the exact format the tool description gives you (`# Task`, `# Decisions`, `# Changes so far`, `# Dead ends`, `# Open questions`, `# Next step`). **You already have model access — do this yourself** so no second LLM API call or API key is needed.
- **write_handoff** — writes a finished handoff brief straight into the target harness config (`all`, `claude-code`, `codex`, `cursor`, `copilot`, `gemini`, `windsurf`, `cline`).
  - Prefer `target: "all"` (`AGENTS.md`-first + automatic `@AGENTS.md` / `.mdc` bridges for detected harnesses) when the user hasn't named a single tool.
  - Pass `local: true` when the user wants the brief stored in self-gitignored `.contexo/handoff.md` instead of inline inside tracked files.
  - Before calling `write_handoff`: read `AGENTS.md` or the target config file if present and reconcile against any existing Contexo block — **carry every Dead end forward permanently** and strike through or replace superseded Decisions.
- **load_context** — load a previously-saved session by id or unique prefix. Returns compressed context if available (else raw) plus `staleness_warnings` if Git `HEAD` or branch moved since the session was saved.
- **estimate_cost** — tokenize a prompt against any supported Claude, OpenAI, or Gemini model (or custom `~/.contexo/pricing.json` entries) and return USD cost estimates.
- **list_sessions** — list recent saved sessions for the current repository (`all_projects: true` to view across the whole machine), plus `savings_summary` (sessions compressed, tokens saved, approximate USD saved).

## The self-compression path (default — no API key needed)

When the user asks to save or hand off context inside a live agent session: compress the conversation yourself using `save_context`'s `compressed_context` format, pass it to `save_context`, then call `write_handoff` (typically `target: "all"` or the named harness). Two tool calls, zero external API calls.

## Zero-touch hooks & CLI importers

- **Claude Code plugin hooks:** `hooks/hooks.json` fires `contexo hook` automatically on `PreCompact` and `SessionEnd` to persist the native JSONL transcript + Git snapshot before context is discarded (opt out anytime with `CONTEXO_DISABLE_HOOKS=1`).
- **Native transcript import:** `contexo import` (or `contexo save --auto`) auto-discovers and imports the latest local transcript from Claude Code (`~/.claude/projects`), Codex CLI (`~/.codex/sessions`), or Gemini CLI (`~/.gemini`) with zero copy-paste.
- **Provider-neutral terminal handoff:** `contexo handoff <target>` from a bare terminal works with `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, or local `ollama` (`--provider ollama`).
- **Clean up when finished:** `contexo clear` removes Contexo handoff blocks once a task ships.

## Save proactively — don't wait to be asked

For harnesses without `PreCompact` / `SessionEnd` lifecycle hooks, call `save_context` (with `compressed_context`) proactively at natural checkpoints, after major architectural decisions or discovered dead ends, and when a session is wrapping up.
