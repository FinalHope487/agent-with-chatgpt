import fs from "node:fs";
import path from "node:path";
import { getStateDir } from "./paths.js";

export type StateDirCheck =
  | { ok: true; stateDir: string }
  | { ok: false; stateDir: string; error: string };

/**
 * Probe that the C2C state directory can be created and written.
 *
 * Some agent sandboxes block writes outside the project (Claude Code has no
 * allowlist file for C2C to edit, unlike Codex `writable_roots`). The write then
 * fails with EPERM; the Skill tells the user which directory to allow, using
 * `stateDir` from this result.
 */
export function checkStateDirWritable(stateDir: string = getStateDir(), probeWrite = true): StateDirCheck {
  const dir = path.resolve(stateDir);
  const probe = path.join(dir, `.write-probe-${process.pid}`);
  try {
    if (!probeWrite) {
      fs.accessSync(dir, fs.constants.W_OK);
      return { ok: true, stateDir: dir };
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(probe, "ok", { mode: 0o600 });
    fs.rmSync(probe, { force: true });
    return { ok: true, stateDir: dir };
  } catch (error) {
    return { ok: false, stateDir: dir, error: (error as Error).message };
  }
}
