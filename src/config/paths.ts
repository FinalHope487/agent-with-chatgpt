import os from "node:os";
import path from "node:path";
import fs from "node:fs";

export const STATE_DIR_NAME = "agent-with-chatgpt";

/**
 * Directory names used before the Claude and Codex editions were merged. An
 * existing one holds this machine's tokens, pairings, registry and tunnel
 * settings, so it keeps being used rather than silently starting over.
 * Order matters when both exist: the first one listed wins.
 */
export const LEGACY_STATE_DIR_NAMES = ["claude-with-chatgpt", "codex-with-chatgpt"] as const;
const STATE_DIR_NAMES = [STATE_DIR_NAME, ...LEGACY_STATE_DIR_NAMES];

function hasRegisteredWorkspaces(dir: string): boolean {
  const file = path.join(dir, "registry", "workspaces.json");
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw new Error(`Cannot inspect Hub registry at ${file}. Set C2C_STATE_DIR to the intended Hub.`, { cause: error });
  }
  let registry;
  try {
    registry = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid Hub registry at ${file}. Set C2C_STATE_DIR to the intended Hub.`, { cause: error });
  }
  if (!Array.isArray(registry?.workspaces) || !registry.workspaces.every(
    (entry: unknown) => entry && typeof entry === "object" &&
      ["id", "name", "root", "addedAt"].every((key) => typeof (entry as Record<string, unknown>)[key] === "string"),
  )) {
    throw new Error(`Invalid Hub registry at ${file}. Set C2C_STATE_DIR to the intended Hub.`);
  }
  return registry.workspaces.length > 0;
}

function stateBaseDir(): string {
  const home = os.homedir();
  switch (process.platform) {
    case "darwin":
      return path.join(home, "Library", "Application Support");
    case "win32":
      return process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
    default:
      return process.env.XDG_STATE_HOME ?? path.join(home, ".local", "state");
  }
}

/**
 * State directory resolution, following OS conventions.
 * Override with C2C_STATE_DIR (used heavily by tests).
 * Preference: the current name if it exists, else the first existing legacy
 * name, else the current name (fresh install).
 */
export function getStateDir(): string {
  const override = process.env.C2C_STATE_DIR;
  if (override && override.trim() !== "") return path.resolve(override);
  const base = stateBaseDir();
  if (process.platform === "win32" && /[\\/]Packages[\\/]openai\.codex_[^\\/]+[\\/]AC[\\/]#!sandbox\.[^\\/]+[\\/]?$/i.test(base)) {
    const local = path.join(os.homedir(), "AppData", "Local");
    const sandboxHub = STATE_DIR_NAMES.map((name) => path.join(base, name)).filter(hasRegisteredWorkspaces);
    const userHub = STATE_DIR_NAMES.map((name) => path.join(local, name)).filter(hasRegisteredWorkspaces);
    const candidates = [...sandboxHub, ...userHub];
    if (candidates.length > 1) throw new Error("Multiple registered Hubs found. Set C2C_STATE_DIR to the intended Hub.");
    if (candidates.length === 1) return candidates[0]!;
  }
  const current = path.join(base, STATE_DIR_NAME);
  if (fs.existsSync(current)) return current;
  for (const legacy of LEGACY_STATE_DIR_NAMES) {
    const candidate = path.join(base, legacy);
    if (fs.existsSync(candidate)) return candidate;
  }
  return current;
}

export function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function stateSubdir(name: string): string {
  return ensureDir(path.join(getStateDir(), name));
}

/** Write a JSON file with owner-only permissions. */
export function writeSecureJson(file: string, data: unknown): void {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // best effort on platforms without chmod semantics
  }
}

export function readJsonIfExists<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

export const DEFAULT_PORT = 48765;
export const DEFAULT_HOST = "127.0.0.1";
