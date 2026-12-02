import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isUpdateAvailable, type RunGit } from "../src/update/check.js";
import { cleanup, git, makeTmpDir } from "./helpers.js";

describe("update-check: is there anything on the remote that this checkout lacks", () => {
  let repo: string;
  let base: string;
  let head: string;
  let side: string;

  const run: RunGit = (args) => {
    try {
      return { ok: true, stdout: git(repo, ...args).trim() };
    } catch {
      return { ok: false, stdout: "" };
    }
  };

  function commit(message: string): string {
    git(repo, "commit", "--allow-empty", "-m", message);
    return git(repo, "rev-parse", "HEAD").trim();
  }

  // base ── head   (checked out)
  //    └─── side
  beforeAll(() => {
    repo = makeTmpDir("update-check");
    git(repo, "init", "-b", "main");
    base = commit("base");
    side = commit("side");
    git(repo, "checkout", "--detach", base);
    head = commit("head");
  });

  afterAll(() => cleanup(repo));

  it("same commit: no update", () => {
    expect(isUpdateAvailable(run, head)).toBe(false);
  });

  it("local is ahead of the remote: no update", () => {
    expect(isUpdateAvailable(run, base)).toBe(false);
  });

  it("histories diverged: update", () => {
    expect(isUpdateAvailable(run, side)).toBe(true);
  });

  it("local is behind the remote: update", () => {
    git(repo, "checkout", "--detach", base);
    try {
      expect(isUpdateAvailable(run, head)).toBe(true);
    } finally {
      git(repo, "checkout", "--detach", head);
    }
  });

  it("remote commit was never fetched: update", () => {
    expect(isUpdateAvailable(run, "0123456789abcdef0123456789abcdef01234567")).toBe(true);
  });
});
