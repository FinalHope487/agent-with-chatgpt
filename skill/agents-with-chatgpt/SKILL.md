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
hooks:
  PreToolUse:
    - matcher: "Agent|Task"
      hooks:
        - type: command
          command: 'node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/agents-with-chatgpt/hooks/no-subagents.mjs"'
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
file. Delegate all reasoning processes that do not edit files or run tests, or
that only read files, to ChatGPT. This is the default for non-routine work;
routine small tasks stay with you as specified below.

## When to bring in ChatGPT

Within that default, you decide by task scope: when to call ChatGPT, whether to open a new ChatGPT
chat or continue one, and what result to ask for. The MCP connector can write files, but
by default ChatGPT does not: it works as a read-only planner and reviewer, and you own
every file change, command, test and commit. Writing is off until the user approves it
for the workspace. The one case where you hand ChatGPT a file change is an explicit
user request for it (see **Workflow: writes by ChatGPT** in your reference document);
without such a request, the tools being available changes nothing. When you involve
ChatGPT in a task that mixes read-only and implementation work, it takes only the
read-only part (planning, investigation, review); you keep every edit and command
unless the user asked otherwise.
Explicit user requests and the ChatGPT-loop workflow in your reference document
take precedence over the defaults below.

For `.docx`, use `read_document`, not the text-only `read_file`; use `read_document_image` for images or layout.
`edit_document` is a write tool: use it only on explicit user request, with `workspace.write`, local write consent,
project write policy, protected-path checks and `expected_sha256`, just like other writes.
Use document tools only for trusted files. Missing dependencies (Python+lxml, Word, Poppler) return structured errors;
install them locally when needed, never through ChatGPT or MCP. See `docs/document-access.md` in the checkout.

Default, when the user has given no preference:

- **Bring ChatGPT in** for: a plan before a non-trivial or multi-file change;
  independent review of a finished diff; hard read-only investigation (a failure
  that resists your first attempts, design trade-offs); read-only work you would
  otherwise give to a subagent, since ChatGPT starts with a cold context. Also
  when your current direction looks wrong: no new information after repeated
  failures, drift from the goal, over-design, or an unverified assumption you
  are building on. For a finished diff without a PLAN loop, send an INIT
  requesting independent review; ChatGPT answers DONE, or PLAN if fixes are needed.
- **Do it yourself**: routine or small edits, renames, formatting, trivial text
  changes, running tests and commands, anything already specified precisely.
- **Ask back**: for a plan, implementation instructions per file: path, current
  signatures for existing functions/methods (section headings for documents/config
  files; path and contents for new files), and an exact edit or precise steps that
  leave no design to invent. For a review, findings and a DONE or PLAN result that
  you assess yourself. For prose, a usable draft.
- **Give it**: the goal, constraints, relevant paths, decisions already made or
  rejected, and your own model id. Do not paste files, diffs or logs; ChatGPT
  reads them through the connector, except for minimal actual lines needed to
  report an anchor mismatch.
- **Anchors**: before editing from a plan, check that the files it names still
  match. If they do not, send the mismatch back instead of guessing.
- **Think once before you propose**: before you present the user with a
  substantive technical option, recommendation or course of action, ask ChatGPT
  once to think about it from only the goal and objective facts you give it: the
  user's goals, approved decisions and constraints, what you observed in the code, test results and
  error messages, a neutral list of the options, and what you do not know. Leave
  out your preference, any ranking, guesses stated as facts, and earlier
  recommendations. Use a fresh ChatGPT chat when the bridge allows it; where you
  must stay in one chat, begin with "Ignore earlier discussion in this chat; use
  only the goal and facts below." That instruction requests a fresh assessment; it
  does not erase the chat's history. Fold the reply into your own answer; you stay
  responsible for the recommendation. Do not ask again for the same decision
  unless new facts change it. Skip it for routine status, explanations, running an
  approved plan, a decision a ChatGPT PLAN or review already covered in this task,
  or when the user says not to.

This is guidance for your judgment, not a gate.

If `<agent-home>/agents-with-chatgpt-involvement.md` exists (`<agent-home>` is
your `CODEX_HOME` / `~/.codex` or `CLAUDE_CONFIG_DIR` / `~/.claude`), read it
before deciding. It is the user's advice on which situations to use ChatGPT for,
which not, what extra information to give it first, and what form of result to
ask back (a complete follow-along spec, a text draft, or a general report you
judge yourself). Follow it where it speaks; where it is silent, use your own
judgment. It never overrides the workflow rules in your reference document. To
change it, follow `references/involvement-setup.md`.
If the file is missing, read `references/involvement-setup.md` and run it once before continuing; if the user explicitly requests an unrelated action, such as disconnecting or checking status, do that first and run the one-time interview later.
