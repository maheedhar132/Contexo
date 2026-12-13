import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

if (process.platform === "win32") {
  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `Compress-Archive -Path '${join(skillDir, "*")}' -DestinationPath '${outZip}' -Force`,
    ],
    { stdio: "inherit" },
  );
} else {
  execFileSync("zip", ["-FSr", outZip, "."], { cwd: skillDir, stdio: "inherit" });
}

console.log(`Packaged Agensi skill bundle: ${outZip}`);
