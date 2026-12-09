import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from "node:child_process";
import fs from "node:fs";
import { Workspace, WorkspaceError } from "../workspace/manager.js";
import { readExecPolicy, type CheckDefinition } from "./policy.js";
import { saveExecutionOutput } from "./output.js";
import { MAX_OUTPUT_LINES } from "./sanitize.js";

/**
 * Runs a check the local user registered (see policy.ts) on ChatGPT's request.
 *
 * ChatGPT picks a check by name and, for checks that take paths, up to
 * MAX_PATH_ARGS workspace paths. Paths are resolved through the workspace (so
 * sensitive and outside paths are refused), must exist, and are limited to a
 * conservative character set so they stay plain arguments even where Windows
 * needs a shell to start .cmd shims. One check runs per workspace at a time.
 */

export const MAX_PATH_ARGS = 20;
const DEFAULT_WAIT_MS = 50_000;
const TAIL_BYTES = 1024 * 1024;
const SAFE_ARG = /^[A-Za-z0-9._/@+-]+$/;

export interface CheckRunResult {
  runId: number;
  check: string;
  args: string[];
  startedAt: string;
  status: "running" | "finished";
  exitCode?: number | null;
  timedOut?: boolean;
  durationMs?: number;
  outputId?: number;
  outputReadable?: boolean;
}

interface WorkspaceRuns {
  running: CheckRunResult | null;
  recent: CheckRunResult[];
}

const runs = new Map<string, WorkspaceRuns>();
let nextRunId = 1;

function stateFor(workspaceId: string): WorkspaceRuns {
  let state = runs.get(workspaceId);
  if (!state) {
    state = { running: null, recent: [] };
    runs.set(workspaceId, state);
  }
  return state;
}

export function checkRuns(workspaceId: string): { running: CheckRunResult | null; recent: CheckRunResult[] } {
  const state = stateFor(workspaceId);
  return { running: state.running, recent: [...state.recent] };
}

/** For tests. */
export function resetCheckRuns(): void {
  runs.clear();
}

export function validatePathArgs(workspace: Workspace, paths: string[]): string[] {
  if (paths.length > MAX_PATH_ARGS) {
    throw new WorkspaceError("INVALID_ARGUMENT", `At most ${MAX_PATH_ARGS} paths per run.`);
  }
  return paths.map((requested) => {
    const { abs, rel } = workspace.resolve(requested);
    if (rel === "" || !SAFE_ARG.test(rel) || rel.startsWith("-")) {
      throw new WorkspaceError(
        "INVALID_ARGUMENT",
        `Path '${requested.slice(0, 80)}' is not allowed as an argument (letters, digits, . _ / @ + - only).`
      );
    }
    if (!fs.existsSync(abs)) throw new WorkspaceError("FILE_NOT_FOUND", `Not found: ${rel}`);
    return rel;
  });
}

function quoteForCmd(arg: string): string {
  return /^[A-Za-z0-9._/:\\=@+-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;
}

function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.toUpperCase().startsWith("C2C_")) env[key] = value;
  }
  return { ...env, CI: "1", NO_COLOR: "1", FORCE_COLOR: "0" };
}

function killTree(pid: number): void {
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      process.kill(-pid, "SIGKILL");
    }
  } catch {
    // already gone
  }
}

/** Keep the end of the log: failures and summaries come last, and the sanitizer keeps the head. */
function lastLines(text: string): string {
  const lines = text.split(/\r?\n/);
  const keep = MAX_OUTPUT_LINES - 1;
  if (lines.length <= keep) return text;
  return `…[${lines.length - keep} earlier lines omitted]\n${lines.slice(-keep).join("\n")}`;
}

function launch(workspace: Workspace, check: CheckDefinition, args: string[]): ChildProcess {
  const argv = [...check.argv, ...args];
  const common: SpawnOptions = { cwd: workspace.root, env: childEnv(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] };
  if (process.platform === "win32") {
    // .cmd/.bat shims (pnpm, npx) need a shell on Windows; every argument is quoted or safe-listed.
    return spawn(argv.map(quoteForCmd).join(" "), { ...common, shell: true });
  }
  return spawn(argv[0], argv.slice(1), { ...common, detached: true });
}

export async function runCheck(
  workspace: Workspace,
  name: string,
  paths: string[] = [],
  opts: { waitMs?: number } = {}
): Promise<CheckRunResult> {
  const policy = readExecPolicy(workspace.id);
  if (!policy.enabled) {
    throw new WorkspaceError(
      "EXEC_NOT_ENABLED",
      "Running checks is not enabled for this workspace. Do not retry; tell the agent."
    );
  }
  const check = policy.checks[name];
  if (!check) {
    const known = Object.keys(policy.checks).join(", ") || "none";
    throw new WorkspaceError("CHECK_NOT_FOUND", `No check named '${name}'. Registered checks: ${known}.`);
  }
  if (check.args === "none" && paths.length > 0) {
    throw new WorkspaceError("INVALID_ARGUMENT", `Check '${name}' takes no arguments.`);
  }
  const args = validatePathArgs(workspace, paths);
  const state = stateFor(workspace.id);
  if (state.running) {
    throw new WorkspaceError(
      "CHECK_BUSY",
      `Check '${state.running.check}' (run ${state.running.runId}) is still running. Try again after it finishes.`
    );
  }

  const run: CheckRunResult = {
    runId: nextRunId++,
    check: name,
    args,
    startedAt: new Date().toISOString(),
    status: "running",
  };
  state.running = run;
  const started = Date.now();

  const finished = new Promise<CheckRunResult>((resolveRun) => {
    let tail = "";
    let timedOut = false;
    const append = (chunk: Buffer): void => {
      tail += chunk.toString("utf8");
      if (tail.length > TAIL_BYTES) tail = tail.slice(-TAIL_BYTES);
    };
    let timer: NodeJS.Timeout | undefined;
    const done = (exitCode: number | null, extra = ""): void => {
      if (timer) clearTimeout(timer);
      const saved = saveExecutionOutput(workspace.id, {
        command: `check:${name}${args.length ? ` ${args.join(" ")}` : ""}`,
        raw: lastLines(tail + extra),
        exitCode,
      });
      Object.assign(run, {
        status: "finished",
        exitCode,
        timedOut,
        durationMs: Date.now() - started,
        outputId: saved.id,
        outputReadable: saved.allowed,
      });
      state.running = null;
      state.recent = [run, ...state.recent].slice(0, 10);
      resolveRun(run);
    };

    let child: ChildProcess;
    try {
      child = launch(workspace, check, args);
    } catch (error) {
      done(null, `\n[check could not start: ${(error as Error).message}]`);
      return;
    }
    timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) killTree(child.pid);
    }, check.timeoutSec * 1000);
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    let settled = false;
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      done(null, `\n[check could not start: ${error.message}]`);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      done(code, timedOut ? `\n[killed after ${check.timeoutSec}s timeout]` : "");
    });
  });

  const waitMs = opts.waitMs ?? DEFAULT_WAIT_MS;
  const pending = new Promise<CheckRunResult>((resolveWait) => {
    const timer = setTimeout(() => resolveWait({ ...run }), waitMs);
    void finished.then(() => clearTimeout(timer));
  });
  return Promise.race([finished.then((result) => ({ ...result })), pending]);
}
