import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgPath = join(root, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
const targetVersion = process.argv[2] ?? pkg.version;

if (process.argv[2] && pkg.version !== targetVersion) {
  pkg.version = targetVersion;
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
}

const manifests = [
  "plugin.json",
  ".claude-plugin/plugin.json",
  "gemini-extension.json",
];

for (const rel of manifests) {
  const full = join(root, rel);
  if (!existsSync(full)) continue;
  const json = JSON.parse(readFileSync(full, "utf8"));
  if (json.version !== targetVersion) {
    json.version = targetVersion;
    writeFileSync(full, JSON.stringify(json, null, 2) + "\n", "utf8");
  }
}

console.log(`Synced version ${targetVersion} across manifests.`);
