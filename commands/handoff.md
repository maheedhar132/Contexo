---
description: Compress the current session and write a Contexo handoff brief for another harness (default: all)
argument-hint: "[all | claude-code | codex | cursor | copilot | gemini | windsurf | cline]"
---

Compress the current session using Contexo's exact brief format (`# Task`, `# Decisions`, `# Changes so far`, `# Dead ends`, `# Open questions`, `# Next step`).

1. Read `AGENTS.md` (or the target harness config file) if it exists so you preserve every previously recorded Dead end and reconcile superseded Decisions.
2. Call `save_context` with our session history as `context`, `harness_source: "claude-code"`, and your brief as `compressed_context`.
3. Call `write_handoff` with `target` set to `$ARGUMENTS` (default to `"all"` if empty) and your brief as `body`.
