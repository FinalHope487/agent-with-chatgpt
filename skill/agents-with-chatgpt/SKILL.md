---
name: agents-with-chatgpt
description: >
  Use ChatGPT (web) as the planning and review brain for a coding agent, while
  the agent keeps full execution ownership. Use when the user says
  "使用 Claude with ChatGPT ..." / "Set up Claude with ChatGPT" or
  "使用 Codex with ChatGPT ..." / "Set up Codex with ChatGPT" / "用 ChatGPT 规划",
  when they ask to connect ChatGPT to the current workspace, disconnect it,
  or run a task through the ChatGPT planning loop. Also consult it when deciding
  whether a task (planning, read-only review or exploration, writing prose)
  should be handed to ChatGPT, and when the user asks to set up or change when
  ChatGPT should be used ("設定 ChatGPT 介入偏好").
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
through the ChatGPT loop. The document you read is the Skill for that request;
everything in it ("Hub mode", "Workflow: first-time setup", the checkout path,
the machine paths) applies as written. Paths in this folder are relative to this
file.

## When to bring in ChatGPT

You decide by task scope: when to call ChatGPT, whether to open a new ChatGPT
chat or continue one, and what result to ask for. ChatGPT is a read-only
reviewer. It never edits files or runs commands; you do. When you involve ChatGPT
in a task that mixes read-only and implementation work, it takes only the
read-only part (planning, investigation, review); you keep every edit and command.
Explicit user requests and the ChatGPT-loop workflow in your reference document
take precedence over the defaults below.

Default, when the user has given no preference:

- **Bring ChatGPT in** for: a plan before a non-trivial or multi-file change;
  independent review of a finished diff; hard read-only investigation (a failure
  that resists your first attempts, design trade-offs); read-only work you would
  otherwise give to a subagent, since ChatGPT starts with a cold context. Also
  when your current direction looks wrong: no new information after repeated
  failures, drift from the goal, over-design, or an unverified assumption you
  are building on.
- **Do it yourself**: routine or small edits, renames, formatting, trivial text
  changes, running tests and commands, anything already specified precisely.
- **Ask back**: for a plan, a spec you can follow without re-reading the whole
  source (files, functions, the exact edit, tests to add). If you are a stronger
  model, ask only for concise findings and facts and keep the decisions. For a
  review, a findings report you judge yourself. For prose, a usable draft.
- **Give it**: the goal, constraints, relevant paths, and decisions already made
  or rejected. Do not paste files, diffs or logs; ChatGPT reads them through the
  connector.
- **Anchors**: before editing from a plan, check that the files it names still
  match. If they do not, send the mismatch back instead of guessing.

This is guidance for your judgment, not a gate.

If `<agent-home>/agents-with-chatgpt-involvement.md` exists (`<agent-home>` is
your `CODEX_HOME` / `~/.codex` or `CLAUDE_CONFIG_DIR` / `~/.claude`), read it
before deciding. It is the user's advice on which situations to use ChatGPT for,
which not, what extra information to give it first, and what form of result to
ask back (a complete follow-along spec, a text draft, or a general report you
judge yourself). Follow it where it speaks; where it is silent, use your own
judgment. It never overrides the workflow rules in your reference document. To
change it, follow `references/involvement-setup.md`.
If the file is missing, read `references/involvement-setup.md` and run it once before continuing.
