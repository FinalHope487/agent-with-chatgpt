---
name: agents-with-chatgpt
description: >
  Use ChatGPT (web) as the planning and review brain for a coding agent, while
  the agent keeps full execution ownership. Use when the user says
  "使用 Claude with ChatGPT ..." / "Set up Claude with ChatGPT" or
  "使用 Codex with ChatGPT ..." / "Set up Codex with ChatGPT" / "用 ChatGPT 规划",
  when they ask to connect ChatGPT to the current workspace, disconnect it,
  or run a task through the ChatGPT planning loop.
---

# Agents with ChatGPT

One entry point for the two bridges. Each has a complete, self-contained Skill
document; read only the one for the agent you are running as.

| You are | Read this document, then follow it in full |
|---|---|
| Claude Code | `references/claude-with-chatgpt.md` |
| Codex | `references/codex-with-chatgpt.md` |

The two documents are optional reading: do not open either unless the user's
request is about ChatGPT planning, connecting, disconnecting, or running a task
through the ChatGPT loop. Delegate all reasoning processes that do not edit
files or run tests, or that only read files, to ChatGPT. The document you
read is the Skill for that request; everything in it ("Hub mode", "Workflow:
first-time setup", the checkout path, the machine paths) applies as written.
Paths in this folder are relative to this file.
