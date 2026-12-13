import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const skillDir = join(root, "skills", "contexo");
const outDir = process.argv[2] ? process.argv[2] : join(root, "dist");
mkdirSync(outDir, { recursive: true });

const outZip = join(outDir, `contexo-agensi-skill-v${pkg.version}.zip`);

for (const reqFile of ["SKILL.md", "mcp-config.json", "SETUP.md"]) {
  if (!existsSync(join(skillDir, reqFile))) {
    throw new Error(`Missing required Agensi skill file: skills/contexo/${reqFile}`);
  }
}

// Agensi packaging recommends a single top-level folder (`contexo/SKILL.md`, ...)
// and flags external links to GitHub/websites in new listings during review.
const stageRoot = join(tmpdir(), `contexo-agensi-stage-${Date.now()}`);
const stageSkillDir = join(stageRoot, "contexo");
mkdirSync(stageSkillDir, { recursive: true });
cpSync(skillDir, stageSkillDir, { recursive: true });

const rawSkillMd = readFileSync(join(stageSkillDir, "SKILL.md"), "utf8");
if (!rawSkillMd.includes("version:")) {
  const patchedSkillMd = rawSkillMd.replace(
    /^---\r?\nname:\s*contexo\r?\n/,
    `---\nname: contexo\nsummary: Save, hand off, redact secrets, and budget-cap AI coding sessions across 7+ coding agents.\nversion: "${pkg.version}"\ntags:\n  - context-management\n  - developer-tools\n  - cost-control\n  - mcp\n  - workflow\n`,
  );
  writeFileSync(join(stageSkillDir, "SKILL.md"), patchedSkillMd, "utf8");
}

const rawSetup = readFileSync(join(stageSkillDir, "SETUP.md"), "utf8");
const cleanSetup = rawSetup
  .replace(/\s*\(or install full plugin with hooks:.*?\)/g, "")
  .replace(/\s*\(or install extension:.*?\)/g, "");
writeFileSync(join(stageSkillDir, "SETUP.md"), cleanSetup, "utf8");

try {
  if (process.platform === "win32") {
    execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Compress-Archive -Path '${stageSkillDir}' -DestinationPath '${outZip}' -Force`,
      ],
      { stdio: "inherit" },
    );
  } else {
    execFileSync("zip", ["-FSr", outZip, "contexo"], { cwd: stageRoot, stdio: "inherit" });
  }
} finally {
  rmSync(stageRoot, { recursive: true, force: true });
}

console.log(`Packaged Agensi skill bundle: ${outZip}`);
