---
description: Load the latest Contexo session brief and resume work from its Next step
argument-hint: "[optional-session-id]"
---

1. If `$ARGUMENTS` is provided, call Contexo's `load_context` with `id: "$ARGUMENTS"`. Otherwise call `list_sessions` (`limit: 1`) and `load_context` on the most recent session.
2. Summarize the current `Task`, `Decisions`, and `Dead ends` in 3–5 lines (never re-attempt any listed Dead end).
3. Proceed directly with the `# Next step`.
