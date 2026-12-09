import fs from "node:fs";
import path from "node:path";
import { getStateDir, stateSubdir, writeSecureJson } from "../config/paths.js";

/**
 * What ChatGPT may run in one workspace, decided by the local user.
 *
 * Like write consent it lives in the state directory, never in `.c2c.json`: a
 * repository must not be able to declare commands that this machine then runs on
 * ChatGPT's request. Running a check executes project code, so together with the
 * write tools it amounts to code execution; it therefore has its own opt-in.
 *
 * Anything but a readable, well-formed file means "disabled".
 */

export type ArgKind = "none" | "paths";
export type UnlistedMode = "deny" | "ask-agent";

export interface CheckDefinition {
  /** Fixed argv, set locally. ChatGPT can only append validated workspace paths. */
  argv: string[];
  args: ArgKind;
  timeoutSec: number;
}

export interface ExecPolicy {
  enabled: boolean;
  unlisted: UnlistedMode;
  checks: Record<string, CheckDefinition>;
  updatedAt?: string;
}

export const CHECK_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,39}$/;
export const DEFAULT_TIMEOUT_SEC = 300;
export const MAX_TIMEOUT_SEC = 1800;
const ID_PATTERN = /^[0-9a-f]{12}$/;

function policyFile(workspaceId: string): string {
  if (!ID_PATTERN.test(workspaceId)) throw new Error("Invalid workspace id.");
  return path.join(getStateDir(), "exec-policy", `${workspaceId}.json`);
}

export function defaultPolicy(): ExecPolicy {
  return { enabled: false, unlisted: "deny", checks: {} };
}

function parseCheck(value: unknown): CheckDefinition | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.argv) || raw.argv.length === 0) return null;
  if (!raw.argv.every((part) => typeof part === "string" && part.length > 0)) return null;
  const args: ArgKind = raw.args === "paths" ? "paths" : "none";
  const timeout = typeof raw.timeoutSec === "number" ? raw.timeoutSec : DEFAULT_TIMEOUT_SEC;
  return {
    argv: raw.argv as string[],
    args,
    timeoutSec: Math.min(MAX_TIMEOUT_SEC, Math.max(1, Math.floor(timeout))),
  };
}

export function readExecPolicy(workspaceId: string): ExecPolicy {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(fs.readFileSync(policyFile(workspaceId), "utf8")) as Record<string, unknown>;
  } catch {
    return defaultPolicy();
  }
  if (!data || typeof data !== "object") return defaultPolicy();
  const checks: Record<string, CheckDefinition> = {};
  if (data.checks && typeof data.checks === "object") {
    for (const [name, value] of Object.entries(data.checks as Record<string, unknown>)) {
      const check = parseCheck(value);
      if (CHECK_NAME_PATTERN.test(name) && check) checks[name] = check;
    }
  }
  return {
    enabled: data.enabled === true,
    unlisted: data.unlisted === "ask-agent" ? "ask-agent" : "deny",
    checks,
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : undefined,
  };
}

/** Write-then-rename, so a crash never leaves a half-written policy. */
export function writeExecPolicy(workspaceId: string, policy: ExecPolicy): ExecPolicy {
  const file = policyFile(workspaceId);
  stateSubdir("exec-policy");
  const next = { ...policy, updatedAt: new Date().toISOString() };
  const tmp = `${file}.${process.pid}.tmp`;
  writeSecureJson(tmp, next);
  fs.renameSync(tmp, file);
  return next;
}

export function updateExecPolicy(workspaceId: string, change: (policy: ExecPolicy) => ExecPolicy): ExecPolicy {
  return writeExecPolicy(workspaceId, change(readExecPolicy(workspaceId)));
}
