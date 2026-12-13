# Changelog

## 0.4.1

- **Budget enforcement hardening:** Fixed a `UNIQUE constraint failed: runs.id` crash when multiple cost lines landed in the same millisecond, separated cumulative totals (`Total cost: $X.XX`) from per-turn costs so spend is never double-counted, ignored non-cost `$` figures in program output, and corrected the unset-budget CLI hint.
- **Lifecycle hook & stdin support:** `contexo save --file -` now reads `stdin`, and new `contexo hook` parses Claude Code `PreCompact` / `SessionEnd` hook JSON payloads (`transcript_path`) without blocking the harness.
- **Cursor `.mdc` auto-loading:** `.cursor/rules/contexo.mdc` now includes `alwaysApply: true` YAML frontmatter outside the Contexo markers so Cursor loads handoffs automatically.
- **Pricing & model resilience:** Added versioned `src/pricing.json` (Claude 4.5/4.6, GPT-4.1/4o/5/o3/o4-mini, Gemini 2.5 Pro/Flash) with `~/.contexo/pricing.json` override support and safe fallback warnings for unknown model IDs.
- **Session prefix & stats accuracy:** Unified prefix resolution with ambiguity detection, clamped `tokensSaved >= 0`, suppressed `(-0.0%)` on `--skip-compression`, upgraded dependencies (`npm audit` = 0 vulnerabilities), and added multi-OS Node 22/24 CI.
