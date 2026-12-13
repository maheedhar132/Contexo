import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync } from "node:fs";

export function getContexoHome(): string {
  return process.env.CONTEXO_HOME ?? join(homedir(), ".contexo");
}

export function getDbPath(): string {
  return join(getContexoHome(), "contexo.db");
}

export const CONTEXO_HOME = getContexoHome();
export const DB_PATH = getDbPath();
export const LOGS_DIR = join(CONTEXO_HOME, "logs");

export function ensureContexoHome(): void {
  mkdirSync(getContexoHome(), { recursive: true });
}

export function ensureLogsDir(): void {
  mkdirSync(join(getContexoHome(), "logs"), { recursive: true });
}
