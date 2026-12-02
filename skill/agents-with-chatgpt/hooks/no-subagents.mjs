// PreToolUse hook declared in SKILL.md. While this Skill is active, refuse every subagent spawn and say to use
// ChatGPT instead. It is not a one-shot: SKILL.md leaves out `once`, so it runs on every matching call.
// Any failure here (unreadable input, crash) exits 1, which never blocks the tool call. Only the JSON below does.
import { readFileSync } from "node:fs";

// Not spawns of a thinking subagent: web-fetch stands in for a missing fetch tool, Codex review/rescue is
// another model's work, not a read-only investigation that ChatGPT should do, and a fork carries on this
// conversation's own work, edits and tests included.
const ALLOWED = new Set(["web-fetch", "codex:codex-rescue", "fork"]);

const call = JSON.parse(readFileSync(0, "utf8"));
if (call.tool_name !== "Agent" && call.tool_name !== "Task") process.exit(0);

const type = call.tool_input?.subagent_type || "general-purpose";
if (ALLOWED.has(type)) process.exit(0);

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        `agents-with-chatgpt is active, so subagents are off (blocked: ${type}). Send read-only reasoning, ` +
        "investigation and review to ChatGPT instead: open or continue a ChatGPT chat as the Skill's reference " +
        "describes, and keep file edits, commands and tests yourself. fork, web-fetch and codex:codex-rescue are still allowed.",
    },
  }),
);
