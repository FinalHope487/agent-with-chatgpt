import fs from "node:fs";
import path from "node:path";
import { getStateDir, stateSubdir, writeSecureJson } from "./paths.js";

/**
 * The local user's decision about remote (ChatGPT) writes, one file per workspace.
 *
 * It lives in the state directory, not in the project: `.c2c.json` travels with the
 * repository, so it cannot show that this machine's user agreed. A workspace id is a
 * 12-hex hash of the real path, so moving a project drops its consent (fail closed).
 * One file per workspace also keeps `enable` / `disable` free of read-modify-write
 * races between concurrent CLI calls.
 *
 * Every write checks the file again, so `disable` takes effect on the next call without
 * restarting the bridge. Anything but a readable `{ "enabled": true }` means off.
 */

export type WriteConsentState = "enabled" | "disabled" | "unset" | "unreadable";

export interface WriteConsent {
  state: WriteConsentState;
  /** ISO time of the last decision; absent when unset or unreadable. */
  updatedAt?: string;
}

const ID_PATTERN = /^[0-9a-f]{12}$/;

function consentFile(workspaceId: string): string {
  // The id becomes a file name: accept only what Workspace.id can produce.
  if (!ID_PATTERN.test(workspaceId)) throw new Error("Invalid workspace id.");
  return path.join(getStateDir(), "write-consent", `${workspaceId}.json`);
}

export function readWriteConsent(workspaceId: string): WriteConsent {
  let raw: string;
  try {
    raw = fs.readFileSync(consentFile(workspaceId), "utf8");
  } catch (error) {
    return { state: (error as NodeJS.ErrnoException).code === "ENOENT" ? "unset" : "unreadable" };
  }
  try {
    const data = JSON.parse(raw) as { enabled?: unknown; updatedAt?: unknown } | null;
    const updatedAt = typeof data?.updatedAt === "string" ? data.updatedAt : undefined;
    if (data?.enabled === true) return { state: "enabled", updatedAt };
    if (data?.enabled === false) return { state: "disabled", updatedAt };
  } catch {
    // fall through: corrupt content is "unreadable", never "enabled"
  }
  return { state: "unreadable" };
}

export function isWriteConsented(workspaceId: string): boolean {
  return readWriteConsent(workspaceId).state === "enabled";
}

/** Record the user's decision (write-then-rename, so a crash never leaves a half-written file). */
export function setWriteConsent(workspaceId: string, enabled: boolean): WriteConsent {
  const file = consentFile(workspaceId);
  stateSubdir("write-consent");
  const updatedAt = new Date().toISOString();
  const tmp = `${file}.${process.pid}.tmp`;
  writeSecureJson(tmp, { enabled, updatedAt });
  fs.renameSync(tmp, file);
  return { state: enabled ? "enabled" : "disabled", updatedAt };
}

/** Forget the decision, so a project registered again must be approved again. */
export function clearWriteConsent(workspaceId: string): void {
  fs.rmSync(consentFile(workspaceId), { force: true });
}
