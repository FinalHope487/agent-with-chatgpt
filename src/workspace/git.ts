import { spawnSync } from "node:child_process";
import { IgnoreRules } from "./ignore.js";

export interface GitCommandResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  code: number | null;
}

export function runGit(root: string, args: string[], input?: string): GitCommandResult {
  const result = spawnSync("git", args, {
    cwd: root,
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 30_000,
    windowsHide: true,
  });
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    code: result.status,
  };
}

export interface GitInfo {
  isRepo: boolean;
  branch: string | null;
  commit: string | null;
  dirty: boolean;
}

export function gitInfo(root: string): GitInfo {
  const check = runGit(root, ["rev-parse", "--is-inside-work-tree"]);
  if (!check.ok || check.stdout.trim() !== "true") {
    return { isRepo: false, branch: null, commit: null, dirty: false };
  }
  const branch = runGit(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const commit = runGit(root, ["rev-parse", "--short", "HEAD"]);
  // Pathspec confines the result to the workspace subtree even when the
  // workspace root sits inside a larger repository.
  const status = runGit(root, ["status", "--porcelain", "--", "."]);
  return {
    isRepo: true,
    branch: branch.ok ? branch.stdout.trim() : null,
    commit: commit.ok ? commit.stdout.trim() : null,
    dirty: status.ok ? status.stdout.trim().length > 0 : false,
  };
}

export interface WorkspaceLike {
  root: string;
  ignoreRules?: IgnoreRules;
}

export type GitTarget = string | WorkspaceLike;

export interface GitStatusResult {
  isRepo: boolean;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  staged: { path: string; change: string }[];
  unstaged: { path: string; change: string }[];
  untracked: string[];
  conflicted: string[];
  /** Sensitive entries withheld. `conflicts` stays separate so a merge is not reported as clean. */
  hidden: { changes: number; conflicts: number };
}

export function gitStatus(target: GitTarget): GitStatusResult {
  const root = typeof target === "string" ? target : target.root;
  const ignoreRules =
    typeof target === "object" && target.ignoreRules ? target.ignoreRules : new IgnoreRules(root);
  const empty: GitStatusResult = {
    isRepo: false,
    branch: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged: [],
    untracked: [],
    conflicted: [],
    hidden: { changes: 0, conflicts: 0 },
  };
  const result = runGit(root, ["status", "--porcelain=v2", "--branch", "--", "."]);
  if (!result.ok) return empty;
  const out: GitStatusResult = { ...empty, hidden: { ...empty.hidden }, isRepo: true };
  const withheld = (paths: string[]): boolean => paths.some((p) => ignoreRules.isSensitive(p));

  for (const line of result.stdout.split("\n")) {
    if (line.startsWith("# branch.head ")) {
      out.branch = line.slice("# branch.head ".length).trim();
    } else if (line.startsWith("# branch.upstream ")) {
      out.upstream = line.slice("# branch.upstream ".length).trim();
    } else if (line.startsWith("# branch.ab ")) {
      const m = line.match(/\+(\d+) -(\d+)/);
      if (m) {
        out.ahead = parseInt(m[1], 10);
        out.behind = parseInt(m[2], 10);
      }
    } else if (line.startsWith("1 ") || line.startsWith("2 ")) {
      const parts = line.split(" ");
      const xy = parts[1] ?? "";
      const isRename = line.startsWith("2 ");
      const destination = isRename
        ? (line.split("\t")[0]?.split(" ").slice(9).join(" ") ?? "")
        : parts.slice(8).join(" ");
      const origin = isRename ? (line.split("\t")[1] ?? "") : null;
      const rawPaths = origin === null ? [destination] : [destination, origin];
      const filePath = origin === null ? destination : `${destination} -> ${origin}`;
      if (withheld(rawPaths)) {
        out.hidden.changes += (xy[0] !== "." ? 1 : 0) + (xy[1] !== "." ? 1 : 0);
        continue;
      }
      if (xy[0] !== ".") out.staged.push({ path: filePath, change: xy[0] });
      if (xy[1] !== ".") out.unstaged.push({ path: filePath, change: xy[1] });
    } else if (line.startsWith("? ")) {
      const filePath = line.slice(2);
      if (withheld([filePath])) out.hidden.changes += 1;
      else out.untracked.push(filePath);
    } else if (line.startsWith("u ")) {
      const filePath = line.split(" ").slice(10).join(" ");
      if (withheld([filePath])) out.hidden.conflicts += 1;
      else out.conflicted.push(filePath);
    }
  }
  return out;
}

export type DiffMode = "unstaged" | "staged" | "head";

export interface GitDiffOptions {
  mode?: DiffMode;
  path?: string;
  offset?: number;
  maxBytes?: number;
}

export interface GitDiffResult {
  isRepo: boolean;
  mode: DiffMode;
  totalBytes: number;
  offset: number;
  returnedBytes: number;
  hasMore: boolean;
  nextOffset: number | null;
  diff: string;
  /**
   * Set when git ran in a repository but the diff could not be produced. The
   * diff is then empty and must not be read as "no changes".
   */
  error: { code: DiffErrorCode; message: string } | null;
  /** Changed or untracked entries withheld by the sensitive-file policy. */
  hidden: number;
  /**
   * Untracked files in scope (unstaged/head modes only). git diff never shows
   * their content; read them with read_file.
   */
  untracked: string[];
  untrackedTruncated: boolean;
}

const MAX_UNTRACKED_LISTED = 200;

function getDiffModeArgs(mode: DiffMode): string[] {
  if (mode === "staged") return ["--cached"];
  if (mode === "head") return ["HEAD"];
  return [];
}

function chunkSafePaths(paths: string[], maxCount = 50, maxBytes = 32 * 1024): string[][] {
  const batches: string[][] = [];
  let currentBatch: string[] = [];
  let currentBytes = 0;

  for (const p of paths) {
    const pBytes = Buffer.byteLength(p, "utf8") + 12; // overhead for ":(literal)"
    if (
      currentBatch.length > 0 &&
      (currentBatch.length >= maxCount || currentBytes + pBytes > maxBytes)
    ) {
      batches.push(currentBatch);
      currentBatch = [];
      currentBytes = 0;
    }
    currentBatch.push(p);
    currentBytes += pBytes;
  }
  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }
  return batches;
}

function isPathInScope(filePath: string, scope?: string): boolean {
  if (!scope || scope === ".") return true;
  return filePath === scope || filePath.startsWith(scope + "/");
}

function emptyDiff(mode: DiffMode, isRepo: boolean): GitDiffResult {
  return {
    isRepo,
    mode,
    totalBytes: 0,
    offset: 0,
    returnedBytes: 0,
    hasMore: false,
    nextOffset: null,
    diff: "",
    error: null,
    hidden: 0,
    untracked: [],
    untrackedTruncated: false,
  };
}

function isInsideWorkTree(root: string): boolean {
  const check = runGit(root, ["rev-parse", "--is-inside-work-tree"]);
  return check.ok && check.stdout.trim() === "true";
}

export type DiffErrorCode = "GIT_COMMAND_FAILED" | "DIFF_TOO_LARGE";

export interface FilteredDiff {
  /** False when listing the changes failed (callers decide whether that means "not a repo"). */
  listed: boolean;
  error: { code: DiffErrorCode; message: string } | null;
  hidden: number;
  text: string;
}

export function resolveTarget(target: GitTarget): { root: string; ignoreRules: IgnoreRules } {
  const root = typeof target === "string" ? target : target.root;
  const ignoreRules =
    typeof target === "object" && target.ignoreRules ? target.ignoreRules : new IgnoreRules(root);
  return { root, ignoreRules };
}

/**
 * The patch for `revArgs` (e.g. [], ["--cached"], ["HEAD"], [a, b]) with every
 * sensitive path withheld and counted. Shared by git_diff and git_history so both
 * apply the same policy. Fails closed: an error never comes with a partial patch.
 */
export function filteredDiff(
  root: string,
  ignoreRules: IgnoreRules,
  revArgs: string[],
  relPath?: string
): FilteredDiff {
  // 1. Full-workspace inventory using NUL separation and global rename detection
  const listResult = runGit(root, ["diff", "--name-status", "-z", "--find-renames=1%", ...revArgs, "--", "."]);
  if (!listResult.ok) {
    return {
      listed: false,
      error: { code: "GIT_COMMAND_FAILED", message: `git diff could not list changes (exit ${listResult.code}).` },
      hidden: 0,
      text: "",
    };
  }

  let hidden = 0;
  const tokens = listResult.stdout.split("\0");
  const safePaths: string[] = [];
  for (let i = 0; i < tokens.length; ) {
    const status = tokens[i++];
    if (!status) break;
    if (status.startsWith("R") || status.startsWith("C")) {
      const oldPath = tokens[i++];
      const newPath = tokens[i++];
      if (oldPath && newPath) {
        // Layer 1: Security - EITHER side sensitive -> completely unsafe
        const isSafe = !ignoreRules.isSensitive(oldPath) && !ignoreRules.isSensitive(newPath);
        // Layer 2: Scope - EITHER side in scope -> relevant
        const isRelevant = isPathInScope(oldPath, relPath) || isPathInScope(newPath, relPath);
        if (!isRelevant) continue;
        if (isSafe) safePaths.push(oldPath, newPath);
        else hidden += 1;
      }
    } else {
      const filePath = tokens[i++];
      if (filePath && isPathInScope(filePath, relPath)) {
        if (!ignoreRules.isSensitive(filePath)) safePaths.push(filePath);
        else hidden += 1;
      }
    }
  }

  // 2. Fetch diffs for safe paths in bounded batches (path count + argv bytes)
  let text = "";
  let totalBytes = 0;
  const MAX_AGGREGATE_DIFF_BYTES = 64 * 1024 * 1024;
  for (const batch of chunkSafePaths(safePaths)) {
    const pathspecs = batch.map((p) => `:(literal)${p}`);
    const diffResult = runGit(root, ["diff", "--no-color", "--find-renames=1%", ...revArgs, "--", ...pathspecs]);
    if (!diffResult.ok) {
      return {
        listed: true,
        error: { code: "GIT_COMMAND_FAILED", message: `git diff failed (exit ${diffResult.code}).` },
        hidden,
        text: "",
      };
    }
    const chunkBytes = Buffer.byteLength(diffResult.stdout, "utf8");
    if (totalBytes + chunkBytes > MAX_AGGREGATE_DIFF_BYTES) {
      return {
        listed: true,
        error: { code: "DIFF_TOO_LARGE", message: "The diff exceeds 64 MiB. Narrow it with path." },
        hidden,
        text: "",
      };
    }
    text += diffResult.stdout;
    totalBytes += chunkBytes;
  }
  return { listed: true, error: null, hidden, text };
}

export interface DiffPage {
  totalBytes: number;
  offset: number;
  returnedBytes: number;
  hasMore: boolean;
  nextOffset: number | null;
  diff: string;
}

/** One byte-offset page of a patch, never cut mid-line when more follows. */
export function paginateDiff(text: string, offset: number, maxBytes: number): DiffPage {
  const full = Buffer.from(text, "utf8");
  const slice = full.subarray(offset, offset + maxBytes);
  let page = slice.toString("utf8");
  let sliceLen = slice.length;
  if (offset + sliceLen < full.length) {
    const lastNewline = page.lastIndexOf("\n");
    if (lastNewline > 0) {
      page = page.slice(0, lastNewline + 1);
      sliceLen = Buffer.byteLength(page, "utf8");
    }
  }
  const hasMore = offset + sliceLen < full.length;
  return {
    totalBytes: full.length,
    offset,
    returnedBytes: sliceLen,
    hasMore,
    nextOffset: hasMore ? offset + sliceLen : null,
    diff: page,
  };
}

export function clampDiffPaging(opts: { offset?: number; maxBytes?: number }): { offset: number; maxBytes: number } {
  return {
    offset: Math.max(0, Math.floor(opts.offset ?? 0)),
    maxBytes: Math.min(256 * 1024, Math.max(1024, Math.floor(opts.maxBytes ?? 64 * 1024))),
  };
}

export function gitDiff(
  target: GitTarget,
  opts: GitDiffOptions = {},
  relPath?: string
): GitDiffResult {
  const { root, ignoreRules } = resolveTarget(target);
  const mode = opts.mode ?? "unstaged";
  const { offset, maxBytes } = clampDiffPaging(opts);

  const patch = filteredDiff(root, ignoreRules, getDiffModeArgs(mode), relPath);
  if (!patch.listed && !isInsideWorkTree(root)) return emptyDiff(mode, false);
  // Fail closed, but say so: an empty diff with no error reads as "no changes".
  if (!patch.listed) return { ...emptyDiff(mode, true), error: patch.error };

  // Untracked files never appear in git diff; list them so a review does not miss them.
  let hidden = patch.hidden;
  const untracked: string[] = [];
  let untrackedTruncated = false;
  if (mode !== "staged") {
    const others = runGit(root, ["ls-files", "--others", "--exclude-standard", "--full-name", "-z", "--", "."]);
    if (!others.ok) {
      return {
        ...emptyDiff(mode, true),
        error: { code: "GIT_COMMAND_FAILED", message: `git could not list untracked files (exit ${others.code}).` },
      };
    }
    for (const filePath of others.stdout.split("\0")) {
      if (!filePath || !isPathInScope(filePath, relPath)) continue;
      if (ignoreRules.isSensitive(filePath)) hidden += 1;
      else if (untracked.length < MAX_UNTRACKED_LISTED) untracked.push(filePath);
      else untrackedTruncated = true;
    }
  }

  const base: GitDiffResult = { ...emptyDiff(mode, true), hidden, untracked, untrackedTruncated };
  if (patch.error) return { ...base, error: patch.error };
  return { ...base, ...paginateDiff(patch.text, offset, maxBytes) };
}
