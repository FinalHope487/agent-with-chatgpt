import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getStateDir } from "../src/config/paths.js";
import { checkStateDirWritable } from "../src/config/state-dir-check.js";
import { isCodexInstalled } from "../src/config/sandbox-allow.js";
import { cleanup, makeTmpDir } from "./helpers.js";

const CLI = path.join(process.cwd(), "bin", "c2c.js");

/** The env var that decides the OS state base on this platform (macOS uses the home dir, so it is skipped). */
const BASE_ENV = process.platform === "win32" ? "LOCALAPPDATA" : "XDG_STATE_HOME";
const hasBaseEnv = process.platform !== "darwin";

describe("state directory resolution", () => {
  const saved: Record<string, string | undefined> = {};
  let base: string;

  beforeEach(() => {
    for (const key of ["C2C_STATE_DIR", BASE_ENV]) saved[key] = process.env[key];
    delete process.env.C2C_STATE_DIR;
    base = makeTmpDir("state-base");
    process.env[BASE_ENV] = base;
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    cleanup(base);
  });

  it.skipIf(!hasBaseEnv)("defaults to agent-with-chatgpt on a fresh machine", () => {
    expect(getStateDir()).toBe(path.join(base, "agent-with-chatgpt"));
  });

  it.skipIf(!hasBaseEnv)("keeps using an existing claude-with-chatgpt directory so tokens and pairings survive", () => {
    fs.mkdirSync(path.join(base, "claude-with-chatgpt"));
    expect(getStateDir()).toBe(path.join(base, "claude-with-chatgpt"));
  });

  it.skipIf(!hasBaseEnv)("keeps using an existing codex-with-chatgpt directory", () => {
    fs.mkdirSync(path.join(base, "codex-with-chatgpt"));
    expect(getStateDir()).toBe(path.join(base, "codex-with-chatgpt"));
  });

  it.skipIf(!hasBaseEnv)("prefers the new directory once it exists, even if legacy ones remain", () => {
    fs.mkdirSync(path.join(base, "claude-with-chatgpt"));
    fs.mkdirSync(path.join(base, "codex-with-chatgpt"));
    fs.mkdirSync(path.join(base, "agent-with-chatgpt"));
    expect(getStateDir()).toBe(path.join(base, "agent-with-chatgpt"));
  });

  it.skipIf(!hasBaseEnv)("picks claude over codex when only legacy directories exist, deterministically", () => {
    fs.mkdirSync(path.join(base, "codex-with-chatgpt"));
    fs.mkdirSync(path.join(base, "claude-with-chatgpt"));
    expect(getStateDir()).toBe(path.join(base, "claude-with-chatgpt"));
  });

  it("C2C_STATE_DIR still overrides everything", () => {
    fs.mkdirSync(path.join(base, "claude-with-chatgpt"));
    const forced = path.join(base, "forced");
    process.env.C2C_STATE_DIR = forced;
    expect(getStateDir()).toBe(path.resolve(forced));
  });
});

describe("checkStateDirWritable", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs) cleanup(dir);
    dirs.length = 0;
  });

  it("creates and probes a writable directory", () => {
    const parent = makeTmpDir("probe");
    dirs.push(parent);
    const target = path.join(parent, "nested", "state");
    const result = checkStateDirWritable(target);
    expect(result).toEqual({ ok: true, stateDir: path.resolve(target) });
    expect(fs.readdirSync(target)).toEqual([]); // probe file removed
  });

  it("reports the directory and the error when it cannot be written", () => {
    const parent = makeTmpDir("probe-bad");
    dirs.push(parent);
    const blocker = path.join(parent, "a-file");
    fs.writeFileSync(blocker, "x");
    const result = checkStateDirWritable(path.join(blocker, "state"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stateDir).toBe(path.resolve(blocker, "state"));
      expect(result.error.length).toBeGreaterThan(0);
    }
  });
});

describe("isCodexInstalled", () => {
  const saved = process.env.CODEX_HOME;
  const dirs: string[] = [];
  afterEach(() => {
    if (saved === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = saved;
    for (const dir of dirs) cleanup(dir);
    dirs.length = 0;
  });

  it("is true when CODEX_HOME points at an existing directory", () => {
    const home = makeTmpDir("codex-home");
    dirs.push(home);
    process.env.CODEX_HOME = home;
    expect(isCodexInstalled()).toBe(true);
  });

  it("is false when CODEX_HOME points at a directory that does not exist", () => {
    const home = makeTmpDir("codex-home-gone");
    cleanup(home);
    process.env.CODEX_HOME = home;
    expect(isCodexInstalled()).toBe(false);
  });
});

describe("c2c CLI without Codex installed", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs) cleanup(dir);
    dirs.length = 0;
  });

  function c2c(env: Record<string, string>, ...args: string[]) {
    const result = spawnSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      env: { ...process.env, ...env },
      timeout: 60_000,
    });
    let json: Record<string, any> = {};
    try {
      json = JSON.parse(result.stdout);
    } catch {
      // read stdout instead
    }
    return { status: result.status, json, stdout: result.stdout, stderr: result.stderr };
  }

  it("state-dir --json reports the writable settings directory", () => {
    const stateDir = makeTmpDir("cli-sd");
    dirs.push(stateDir);
    const result = c2c({ C2C_STATE_DIR: stateDir }, "state-dir", "--json");
    expect(result.status).toBe(0);
    expect(result.json).toEqual({ ok: true, stateDir: path.resolve(stateDir) });
  });

  it("doctor checks the state dir and skips the Codex sandbox check when Codex is absent", () => {
    const stateDir = makeTmpDir("cli-doc-sd");
    const project = makeTmpDir("cli-doc-proj");
    const codexGone = makeTmpDir("cli-doc-codex");
    cleanup(codexGone);
    dirs.push(stateDir, project);
    const result = c2c({ C2C_STATE_DIR: stateDir, CODEX_HOME: codexGone }, "doctor", "--no-fix", "--json", "-w", project);
    expect(result.json.report.stateDir).toMatchObject({ ok: true });
    expect(result.json.report.sandbox).toBeUndefined();
    expect(fs.existsSync(codexGone)).toBe(false); // diagnosing never creates Codex config
  });

  it("doctor still checks the Codex sandbox allowlist when Codex is installed", () => {
    const stateDir = makeTmpDir("cli-doc-sd2");
    const project = makeTmpDir("cli-doc-proj2");
    const codexHome = makeTmpDir("cli-doc-codex2");
    dirs.push(stateDir, project, codexHome);
    const result = c2c({ C2C_STATE_DIR: stateDir, CODEX_HOME: codexHome }, "doctor", "--no-fix", "--json", "-w", project);
    expect(result.json.report.stateDir).toMatchObject({ ok: true });
    expect(result.json.report.sandbox).toMatchObject({ ok: false });
  });
});
