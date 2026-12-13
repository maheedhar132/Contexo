# Contexo Setup Guide (Local MCP & CLI)

Contexo runs **100% locally** on your machine (backed by SQLite at `~/.contexo`, requires **Node.js 22+**). There is no hosted server or account required.

---

## Option A: Connect the Local MCP Server (Recommended)

Copy the `contexo` entry from [`mcp-config.json`](./mcp-config.json) into your coding agent's local MCP configuration:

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

### Where each harness stores its MCP config

| Harness | Config path / command |
|---|---|
| **Claude Code** | `~/.claude.json` or `.mcp.json` (or install full plugin with hooks: `/plugin marketplace add maheedhar132/Contexo` then `/plugin install contexo`) |
| **Cursor** | `~/.cursor/mcp.json` or `.cursor/mcp.json` |
| **Codex CLI** | `~/.codex/config.toml` → `[mcp_servers.contexo]` with `command = "npx"` and `args = ["-y", "@maheedhar132/contexo", "mcp"]` |
| **GitHub Copilot / VS Code** | `.vscode/mcp.json` (under `"servers"` instead of `"mcpServers"`) |
| **Gemini CLI** | `~/.gemini/settings.json` (or install extension: `gemini extensions install https://github.com/maheedhar132/Contexo`) |
| **Windsurf** | `~/.codeium/windsurf/mcp_config.json` |
| **Cline / Roo Code** | Cline MCP Settings → `cline_mcp_settings.json` |

---

## Option B: Use Directly via `npx` (Zero Config Needed)

Even before MCP is configured, your agent (or you) can run Contexo immediately from any terminal:

```bash
# Check environment & detected harnesses
npx -y @maheedhar132/contexo doctor

# Auto-import latest local session transcript (+ Git branch/HEAD/status)
npx -y @maheedhar132/contexo import

# Or save a session brief directly from stdin / text
npx -y @maheedhar132/contexo save --name "feature-checkpoint" --file -

# Hand off across all detected harnesses (AGENTS.md-first + bridges)
npx -y @maheedhar132/contexo handoff all

# Keep handoffs out of tracked files (.contexo/handoff.md)
npx -y @maheedhar132/contexo handoff all --local

# Enforce a hard daily spend cap via the local API metering proxy
npx -y @maheedhar132/contexo budget set 5.00
npx -y @maheedhar132/contexo proxy -- claude "fix failing tests"
```
