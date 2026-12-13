# Contexo — Gemini CLI Extension Context

Contexo preserves working memory across AI coding harnesses (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/contexo.mdc`, `.github/copilot-instructions.md`, `GEMINI.md`, `.windsurf/rules/contexo.md`, and `.clinerules/contexo.md`) with automatic secret redaction, Git ground-truth snapshots, and cost/budget tracking.

## Available MCP Tools

When the `contexo` MCP server is active, use these tools directly:

- `save_context`: Save raw session text and/or a pre-compressed handoff brief (`# Task`, `# Decisions`, `# Changes so far`, `# Dead ends`, `# Open questions`, `# Next step`). Automatically redacts secrets and records Git branch/HEAD/status.
- `write_handoff`: Write the handoff brief to `AGENTS.md` and target harness files (`target: "all"` or `"gemini"`), or keep a local copy in `.contexo/handoff.md`.
- `load_context`: Load a saved session by ID or prefix and check Git staleness warnings.
- `list_sessions`: List saved sessions for the current repository and view token/USD savings.
- `estimate_cost`: Count tokens and estimate USD cost across Claude, OpenAI, and Gemini models.
