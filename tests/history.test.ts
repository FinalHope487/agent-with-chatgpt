import { describe, it, expect, beforeAll, afterAll } from "vitest";
import path from "node:path";
import { gitBlame, gitLog, gitRangeDiff, gitShow, resolveCommit } from "../src/workspace/history.js";
import { WorkspaceError } from "../src/workspace/manager.js";
import { makeTmpDir, cleanup, write, makeGitRepo, git } from "./helpers.js";

let repo: string;
let plain: string;
let featureSha: string;
let secretSha: string;

beforeAll(() => {
  repo = makeTmpDir("history-repo");
  makeGitRepo(repo);
  write(repo, "src/index.ts", "export const answer = 42;\nexport const second = 2;\n");
  git(repo, "commit", "-am", "add second export");
  git(repo, "checkout", "-b", "feature");
  write(repo, "src/feature.ts", "export const feature = true;\n");
  git(repo, "add", "src/feature.ts");
  git(repo, "commit", "-m", "add feature module");
  featureSha = git(repo, "rev-parse", "HEAD").trim();
  write(repo, ".env", "TOKEN=history-secret\n");
  write(repo, "notes.md", "public note\n");
  git(repo, "add", "-f", ".env", "notes.md");
  git(repo, "commit", "-m", "notes and env");
  secretSha = git(repo, "rev-parse", "HEAD").trim();
  git(repo, "checkout", "main");
  write(repo, "hello.txt", "main moved on\n");
  git(repo, "commit", "-am", "main-only change");
  plain = makeTmpDir("history-plain");
  process.env.GIT_CEILING_DIRECTORIES = path.dirname(plain);
});

afterAll(() => {
  delete process.env.GIT_CEILING_DIRECTORIES;
  cleanup(repo);
  cleanup(plain);
});

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof WorkspaceError ? error.code : `other:${String(error)}`;
  }
  return undefined;
}

describe("resolveCommit", () => {
  it("rejects refs that could be read as options or ranges", () => {
    for (const ref of ["--output=x", "-p", "main..feature", "HEAD;rm", "a b", "", "HEAD:hello.txt"]) {
      expect(codeOf(() => resolveCommit(repo, ref))).toBe("INVALID_REF");
    }
  });

  it("resolves branches and relative refs, and reports unknown ones", () => {
    expect(resolveCommit(repo, "feature")).toBe(secretSha);
    expect(resolveCommit(repo, "feature~1")).toBe(featureSha);
    expect(codeOf(() => resolveCommit(repo, "no-such-branch"))).toBe("REF_NOT_FOUND");
  });
});

describe("gitLog", () => {
  it("lists commits newest first and pages with skip", () => {
    const first = gitLog(repo, { ref: "feature", limit: 2 });
    expect(first.commits.map((c) => c.subject)).toEqual(["notes and env", "add feature module"]);
    expect(first.hasMore).toBe(true);
    const second = gitLog(repo, { ref: "feature", limit: 2, skip: first.nextSkip! });
    expect(second.commits.map((c) => c.subject)).toEqual(["add second export", "initial commit"]);
    expect(second.hasMore).toBe(false);
    expect(second.nextSkip).toBeNull();
  });

  it("filters by path", () => {
    const log = gitLog(repo, { ref: "feature", path: "src/feature.ts" });
    expect(log.commits.map((c) => c.subject)).toEqual(["add feature module"]);
  });

  it("reports a non-repository as NOT_A_REPO", () => {
    expect(codeOf(() => gitLog(plain))).toBe("NOT_A_REPO");
  });
});

describe("gitShow", () => {
  it("shows metadata and the patch against the first parent", () => {
    const shown = gitShow(repo, featureSha);
    expect(shown.commit.subject).toBe("add feature module");
    expect(shown.commit.parents).toHaveLength(1);
    expect(shown.diff).toContain("src/feature.ts");
    expect(shown.diff).toContain("+export const feature = true;");
    expect(shown.hidden).toBe(0);
    expect(shown.error).toBeNull();
  });

  it("withholds sensitive files and counts them", () => {
    const shown = gitShow(repo, secretSha);
    expect(shown.diff).toContain("public note");
    expect(shown.diff).not.toContain("history-secret");
    expect(shown.diff).not.toContain(".env");
    expect(shown.hidden).toBe(1);
  });

  it("shows a root commit against the empty tree", () => {
    const root = git(repo, "rev-list", "--max-parents=0", "HEAD").trim();
    const shown = gitShow(repo, root);
    expect(shown.commit.parents).toEqual([]);
    expect(shown.diff).toContain("+Hello from Codex with ChatGPT!");
  });

  it("paginates like git_diff", () => {
    const page = gitShow(repo, featureSha, { maxBytes: 1024, offset: 0 });
    expect(page.totalBytes).toBeGreaterThan(0);
    expect(page.offset).toBe(0);
  });
});

describe("gitRangeDiff", () => {
  it("shows only the head side from the merge base by default", () => {
    const diff = gitRangeDiff(repo, "main", "feature");
    expect(diff.mergeBase).not.toBeNull();
    expect(diff.diff).toContain("src/feature.ts");
    // main's own later change is not part of base...head
    expect(diff.diff).not.toContain("main moved on");
    expect(diff.hidden).toBe(1);
  });

  it("compares the two tips directly when merge_base is false", () => {
    const diff = gitRangeDiff(repo, "main", "feature", { mergeBase: false });
    expect(diff.mergeBase).toBeNull();
    expect(diff.diff).toContain("main moved on");
  });

  it("can be limited to a path", () => {
    const diff = gitRangeDiff(repo, "main", "feature", { path: "notes.md" });
    expect(diff.diff).toContain("notes.md");
    expect(diff.diff).not.toContain("src/feature.ts");
  });
});

describe("gitBlame", () => {
  it("attributes each line to its commit", () => {
    const blame = gitBlame(repo, "src/index.ts", { startLine: 1, endLine: 2 });
    expect(blame.lines.map((l) => l.text)).toEqual(["export const answer = 42;", "export const second = 2;"]);
    const [first, second] = blame.lines;
    expect(blame.commits[first.sha].summary).toBe("initial commit");
    expect(blame.commits[second.sha].summary).toBe("add second export");
  });

  it("blames at a ref", () => {
    const blame = gitBlame(repo, "src/feature.ts", { ref: "feature" });
    expect(blame.lines).toHaveLength(1);
    expect(blame.commits[blame.lines[0].sha].summary).toBe("add feature module");
  });

  it("caps the range at 400 lines", () => {
    const blame = gitBlame(repo, "src/index.ts", { startLine: 1, endLine: 5000 });
    expect(blame.lines.length).toBeLessThanOrEqual(400);
  });
});
