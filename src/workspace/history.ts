import { WorkspaceError } from "./manager.js";
import {
  clampDiffPaging,
  filteredDiff,
  paginateDiff,
  resolveTarget,
  runGit,
  type DiffErrorCode,
  type DiffPage,
  type GitTarget,
} from "./git.js";

/**
 * Read-only views of committed history for git_history. Every ref ChatGPT names is
 * checked against a conservative pattern and resolved to a commit id before it
 * reaches any other git command, so no argument can be read as an option or a
 * range expression; patches go through the same sensitive-file filter as git_diff.
 */

const REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/~^@{}-]*$/;
const FIELD = "\x1f";
const RECORD = "\x1e";
const MAX_BLAME_LINES = 400;

export interface CommitSummary {
  sha: string;
  shortSha: string;
  author: string;
  date: string;
  subject: string;
}

export interface CommitDetail extends CommitSummary {
  parents: string[];
  message: string;
}

function ensureRepo(root: string): void {
  const check = runGit(root, ["rev-parse", "--is-inside-work-tree"]);
  if (!check.ok || check.stdout.trim() !== "true") {
    throw new WorkspaceError("NOT_A_REPO", "This workspace is not a git repository.");
  }
}

/** Resolve a user-supplied ref to a full commit id, or throw INVALID_REF / REF_NOT_FOUND. */
export function resolveCommit(root: string, ref: string): string {
  if (ref.length === 0 || ref.length > 200 || !REF_PATTERN.test(ref) || ref.includes("..")) {
    throw new WorkspaceError(
      "INVALID_REF",
      `Invalid ref '${ref.slice(0, 60)}'. Use a commit id, branch, tag, or forms like HEAD~2.`
    );
  }
  const result = runGit(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
  const sha = result.stdout.trim();
  if (!result.ok || !/^[0-9a-f]{40,64}$/.test(sha)) {
    throw new WorkspaceError("REF_NOT_FOUND", `No commit found for '${ref}'.`);
  }
  return sha;
}

function pathspec(relPath?: string): string {
  return relPath && relPath !== "." ? `:(literal)${relPath}` : ".";
}

function gitOrThrow(root: string, args: string[], what: string, input?: string): string {
  const result = runGit(root, args, input);
  if (!result.ok) throw new WorkspaceError("GIT_COMMAND_FAILED", `git could not ${what} (exit ${result.code}).`);
  return result.stdout;
}

export interface LogOptions {
  ref?: string;
  path?: string;
  limit?: number;
  skip?: number;
}

export function gitLog(
  target: GitTarget,
  opts: LogOptions = {}
): { ref: string; commits: CommitSummary[]; hasMore: boolean; nextSkip: number | null } {
  const { root } = resolveTarget(target);
  ensureRepo(root);
  const sha = resolveCommit(root, opts.ref ?? "HEAD");
  const limit = Math.min(100, Math.max(1, Math.floor(opts.limit ?? 20)));
  const skip = Math.max(0, Math.floor(opts.skip ?? 0));
  const out = gitOrThrow(
    root,
    [
      "log",
      `--format=%H${FIELD}%h${FIELD}%an${FIELD}%aI${FIELD}%s${RECORD}`,
      `--max-count=${limit + 1}`,
      `--skip=${skip}`,
      sha,
      "--",
      pathspec(opts.path),
    ],
    "read the log"
  );
  const commits = out
    .split(RECORD)
    .map((record) => record.replace(/^\n/, ""))
    .filter(Boolean)
    .map((record) => {
      const [fullSha, shortSha, author, date, subject] = record.split(FIELD);
      return { sha: fullSha, shortSha, author, date, subject: (subject ?? "").slice(0, 300) };
    });
  const hasMore = commits.length > limit;
  return { ref: sha, commits: commits.slice(0, limit), hasMore, nextSkip: hasMore ? skip + limit : null };
}

export interface PatchResult extends DiffPage {
  hidden: number;
  error: { code: DiffErrorCode; message: string } | null;
}

function patchBetween(
  target: GitTarget,
  from: string,
  to: string,
  opts: { path?: string; offset?: number; maxBytes?: number }
): PatchResult {
  const { root, ignoreRules } = resolveTarget(target);
  const { offset, maxBytes } = clampDiffPaging(opts);
  const patch = filteredDiff(root, ignoreRules, [from, to], opts.path);
  const empty = paginateDiff("", 0, maxBytes);
  if (patch.error) return { ...empty, hidden: patch.hidden, error: patch.error };
  return { ...paginateDiff(patch.text, offset, maxBytes), hidden: patch.hidden, error: null };
}

export function gitShow(
  target: GitTarget,
  ref: string,
  opts: { path?: string; offset?: number; maxBytes?: number } = {}
): { commit: CommitDetail } & PatchResult {
  const { root } = resolveTarget(target);
  ensureRepo(root);
  const sha = resolveCommit(root, ref);
  const meta = gitOrThrow(
    root,
    ["show", "-s", `--format=%H${FIELD}%h${FIELD}%an${FIELD}%aI${FIELD}%P${FIELD}%s${FIELD}%B`, sha],
    "read the commit"
  );
  const [fullSha, shortSha, author, date, parents, subject, ...body] = meta.split(FIELD);
  const parentList = (parents ?? "").split(" ").filter(Boolean);
  // A root commit is compared with the empty tree, which works for SHA-1 and SHA-256 repositories.
  const from = parentList[0] ?? gitOrThrow(root, ["hash-object", "-t", "tree", "--stdin"], "hash the empty tree", "").trim();
  const commit: CommitDetail = {
    sha: fullSha,
    shortSha,
    author,
    date,
    subject: (subject ?? "").slice(0, 300),
    parents: parentList,
    message: body.join(FIELD).trimEnd().slice(0, 8000),
  };
  return { commit, ...patchBetween(target, from, sha, opts) };
}

export function gitRangeDiff(
  target: GitTarget,
  base: string,
  head: string,
  opts: { mergeBase?: boolean; path?: string; offset?: number; maxBytes?: number } = {}
): { base: string; head: string; mergeBase: string | null } & PatchResult {
  const { root } = resolveTarget(target);
  ensureRepo(root);
  const baseSha = resolveCommit(root, base);
  const headSha = resolveCommit(root, head);
  let from = baseSha;
  let mergeBase: string | null = null;
  if (opts.mergeBase ?? true) {
    mergeBase = gitOrThrow(root, ["merge-base", baseSha, headSha], "find the merge base").trim();
    from = mergeBase;
  }
  return { base: baseSha, head: headSha, mergeBase, ...patchBetween(target, from, headSha, opts) };
}

export interface BlameLine {
  line: number;
  sha: string;
  text: string;
}

export function gitBlame(
  target: GitTarget,
  relPath: string,
  opts: { ref?: string; startLine?: number; endLine?: number } = {}
): {
  path: string;
  ref: string | null;
  startLine: number;
  endLine: number;
  lines: BlameLine[];
  commits: Record<string, { author: string; date: string; summary: string }>;
} {
  const { root } = resolveTarget(target);
  ensureRepo(root);
  const sha = opts.ref ? resolveCommit(root, opts.ref) : null;
  const startLine = Math.max(1, Math.floor(opts.startLine ?? 1));
  const endLine = Math.min(
    startLine + MAX_BLAME_LINES - 1,
    Math.max(startLine, Math.floor(opts.endLine ?? startLine + 99))
  );
  const args = ["blame", "--porcelain", "-L", `${startLine},${endLine}`];
  if (sha) args.push(sha);
  args.push("--", relPath);
  const out = gitOrThrow(root, args, `blame ${relPath}`);

  const lines: BlameLine[] = [];
  const commits: Record<string, { author: string; date: string; summary: string }> = {};
  let current = "";
  let finalLine = 0;
  let pending: { author?: string; time?: number; summary?: string } = {};
  for (const raw of out.split("\n")) {
    const header = raw.match(/^([0-9a-f]{40,64}) \d+ (\d+)/);
    if (header) {
      current = header[1].slice(0, 12);
      finalLine = parseInt(header[2], 10);
      pending = {};
    } else if (raw.startsWith("\t")) {
      if (!commits[current] && pending.author !== undefined) {
        commits[current] = {
          author: pending.author,
          date: pending.time ? new Date(pending.time * 1000).toISOString() : "",
          summary: (pending.summary ?? "").slice(0, 300),
        };
      }
      lines.push({ line: finalLine, sha: current, text: raw.slice(1).slice(0, 500) });
    } else if (raw.startsWith("author ")) {
      pending.author = raw.slice("author ".length);
    } else if (raw.startsWith("author-time ")) {
      pending.time = parseInt(raw.slice("author-time ".length), 10);
    } else if (raw.startsWith("summary ")) {
      pending.summary = raw.slice("summary ".length);
    }
  }
  return {
    path: relPath,
    ref: sha,
    startLine,
    endLine: lines.length ? lines[lines.length - 1].line : startLine,
    lines,
    commits,
  };
}
