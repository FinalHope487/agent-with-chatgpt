import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const SKILL_DIR = path.resolve(__dirname, "..", "skill", "agents-with-chatgpt");
const frontmatter = fs.readFileSync(path.join(SKILL_DIR, "SKILL.md"), "utf8").split(/^---\s*$/m)[1] ?? "";

/** The hook command exactly as the Skill declares it. */
function declaredCommand(): string {
  const line = frontmatter.split(/\r?\n/).find((l) => /command:/.test(l)) ?? "";
  return line.replace(/^\s*(?:-\s*)?command:\s*/, "").trim().replace(/^'(.*)'$/, "$1");
}

// The harness runs the command in a bash-like shell, which expands ${CLAUDE_CONFIG_DIR:-$HOME/.claude}. Give it a
// config dir holding a copy of the hooks folder, so the test runs the command string as written.
const CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "awc-hook-"));
const INSTALLED = path.join(CONFIG_DIR, "skills", "agents-with-chatgpt", "hooks");
fs.mkdirSync(INSTALLED, { recursive: true });
fs.cpSync(path.join(SKILL_DIR, "hooks"), INSTALLED, { recursive: true });
afterAll(() => fs.rmSync(CONFIG_DIR, { recursive: true, force: true }));

function runHook(stdin: string) {
  const env = { ...process.env, CLAUDE_CONFIG_DIR: CONFIG_DIR.replaceAll("\\", "/") };
  delete env.CLAUDE_SKILL_DIR;
  const run = spawnSync("bash", ["-c", declaredCommand()], { input: stdin, env, encoding: "utf8" });
  return { code: run.status, out: run.stdout, err: run.stderr };
}

const spawnCall = (subagent_type?: string, tool_name = "Agent") =>
  JSON.stringify({
    hook_event_name: "PreToolUse",
    tool_name,
    tool_input: { description: "x", prompt: "y", ...(subagent_type ? { subagent_type } : {}) },
  });

describe("agents-with-chatgpt: no subagents while the Skill is active", () => {
  it("declares a PreToolUse hook on the subagent tool that never removes itself", () => {
    expect(frontmatter).toMatch(/^hooks:/m);
    expect(frontmatter).toMatch(/PreToolUse:/);
    expect(frontmatter).toMatch(/matcher:\s*"Agent\|Task"/);
    expect(declaredCommand()).toContain("hooks/no-subagents.mjs");
    // Claude Code fills ${CLAUDE_SKILL_DIR} into a skill's text, not into its hook commands' environment: it is empty there
    expect(declaredCommand()).not.toContain("CLAUDE_SKILL_DIR");
    // once: true would remove the hook after its first run; it has to fire every time
    expect(frontmatter).not.toMatch(/\bonce:/);
  });

  it.each(["general-purpose", "Explore", "Plan", "verifier", "claude-code-guide", undefined])(
    "denies a %s subagent and points at ChatGPT",
    (type) => {
      const { code, out } = runHook(spawnCall(type));
      expect(code).toBe(0);
      const decision = JSON.parse(out).hookSpecificOutput;
      expect(decision.hookEventName).toBe("PreToolUse");
      expect(decision.permissionDecision).toBe("deny");
      expect(decision.permissionDecisionReason).toContain("ChatGPT");
      expect(decision.permissionDecisionReason).toContain(type ?? "general-purpose");
    },
  );

  it("denies every call, not only the first", () => {
    for (let call = 0; call < 5; call++) {
      expect(JSON.parse(runHook(spawnCall("general-purpose")).out).hookSpecificOutput.permissionDecision).toBe("deny");
    }
  });

  it("denies the older tool name Task too", () => {
    expect(JSON.parse(runHook(spawnCall("general-purpose", "Task")).out).hookSpecificOutput.permissionDecision).toBe("deny");
  });

  it.each(["web-fetch", "codex:codex-rescue", "fork"])("lets %s through", (type) => {
    const { code, out } = runHook(spawnCall(type));
    expect(code).toBe(0);
    expect(out.trim()).toBe("");
  });

  it("ignores other tools", () => {
    const { code, out } = runHook(JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } }));
    expect(code).toBe(0);
    expect(out.trim()).toBe("");
  });

  it("never blocks when it cannot read the call: exit 1 with stderr, not the blocking 2", () => {
    const { code, out, err } = runHook("not json");
    expect(code).toBe(1);
    expect(out.trim()).toBe("");
    expect(err).not.toBe("");
  });
});
