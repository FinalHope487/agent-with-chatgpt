# ChatGPT involvement setup

Run this when the user asks to set up, change or review **when the agent should
bring in ChatGPT** ("set up ChatGPT involvement", "設定 ChatGPT 介入偏好", "when
should you use ChatGPT"). Also run it once, without being asked, when the advice
file does not exist: at the end of installation, or the first time the Skill finds
the file missing. It is a short interview. Its only product is one small
advice file. It changes no workflow, command or rule in the reference documents.

## The file it writes

- Path: `<agent-home>/agents-with-chatgpt-involvement.md`, where `<agent-home>` is
  your own home from the Skill router (`CODEX_HOME` or `~/.codex`; `CLAUDE_CONFIG_DIR`
  or `~/.claude`). It sits outside `skills/`, so a Skill update never overwrites it.
- Keep it under 40 lines. Bullets, no prose. Omit any section the user had no
  opinion on: a missing section means "use your own judgment".
- If the file exists, read it first and treat the interview as an edit: show the
  current answers, ask only what the user wants to change.
- **Template and personal file stay separate.** The structure comes from
  `references/involvement-template.md`: read it, then write a new file with the
  user's answers filled in. Never edit the template, this document, or anything
  else inside the Skill folder or the checkout. The personal file is
  git-ignored (`agents-with-chatgpt-involvement.md` in `.gitignore`) as a safety
  net; never commit it, and never save it inside a project or the checkout.

## How to ask

Ask the four predefined single-choice questions below. Do not open a ChatGPT
conversation to generate or redesign them. Use your built-in structured question
tool if you have one (Claude Code: `AskUserQuestion`; Codex: its user-question
tool when available), with the first option recommended; the tool's automatic
free-text "Other" stays available and is a real customization path, not an error.
Ask in segments: as many questions per call as the tool accepts (Codex's tool may
take only three, so ask Q1-Q3, then Q4), and never skip a question because the
tool limits how many fit in one call.

Only when you are certain you have no question tool (not merely unsure how to
call it), send this template as one ordinary chat message, in the user's language,
and read the reply (for example "1A 2A 3A 4A", or free text for any line):

```text
ChatGPT involvement, 4 quick questions. Reply like "1A 2A 3A 4A", or write your own answer.
1. When should I ask ChatGPT? A) selective: big plans, hard reviews, long prose (recommended) B) planning first C) independent review first D) only when needed
2. What extra context should I give it? A) short full summary (recommended) B) technical evidence first C) decision history first D) minimal handoff
3. What should it send back? A) depends on the task (recommended) B) full step-by-step instructions C) analysis and advice report
4. Chat continuity: A) one chat per task (recommended) B) one long chat per project C) fresh chat per phase D) you decide
```

Ask in the user's language. Never ask for facts you can look up yourself (which
model you are, which repos are registered).

1. **When to step in** (介入時機：你希望 Agent 在什麼情況下主動請 ChatGPT 協助,而不是自行處理?). When should your coding agent proactively ask ChatGPT, rather
   than handle the work itself? Options: selective collaboration／重點協作 (recommended:
   significant planning, difficult read-only review or exploration, substantial prose
   go to ChatGPT; routine implementation and small tasks stay with you) / planning
   first／規劃優先 (before important architecture or design decisions) / independent review
   first／獨立審查優先 (challenge designs, inspect code, investigate, review changes; no routine
   upfront planning or prose delegation) / only when needed／必要時才介入 (on request, or at a
   real decision blocker).
2. **Context to give first** (背景資訊：請 ChatGPT 協助前,應優先提供哪些額外背景?). What extra context should you provide before asking?
   Options: balanced brief／精簡完整的摘要 (recommended: goal, constraints, relevant paths, prior
   decisions, the specific question) / evidence first／技術證據優先 (diffs, observed behaviour,
   reproduction, test results) / decision history first／決策脈絡優先 (user preferences,
   alternatives tried and rejected, why the design is as it is) / minimal handoff／最少背景交接
   (goal and paths; ChatGPT inspects through MCP). Never copy whole repositories,
   needless logs or credentials.
3. **Form of result** (回傳形式：通常應要求 ChatGPT 回傳哪一種形式的成果?). What should you usually ask ChatGPT to return? Options: match
   the task／依任務選擇 (recommended: a complete follow-along spec for implementation planning,
   a general findings report for reviews, a usable draft for writing) / detailed
   technical instructions／完整技術指示 (step-by-step specs with file-level changes, acceptance
   criteria, tests) / advisory reports／分析建議報告 (findings, alternatives, risks; you decide the
   details; prose still gets drafts). Interpret by task type: never answer a writing
   request with an implementation spec.
4. **Chat continuity** (對話延續：什麼情況下延續既有 ChatGPT 對話,而不是開新對話?). When should you continue an existing ChatGPT chat instead of
   starting a new one? Options: one chat per task／每項任務一個對話 (recommended) / one long-lived chat
   per project／每個專案一個長期對話 / a fresh chat per phase with a concise
   handoff／每階段重開 / the agent decides／由 Agent 判斷. These are preferences only
   where the active bridge allows a choice. Session preferences never override your
   reference document's Conversation management rules: in long-chat mode keep the
   workspace conversation and never silently create another; in project mode reuse this
   Agent conversation's ChatGPT chat and start a new project chat only when starting a
   new Agent conversation, as the reference requires. If a preference cannot be met,
   follow the mandatory workflow and carry a concise task boundary or handoff instead.

**Turning answers into the file.** Do not paste option labels. Q1 fills *Use ChatGPT
for* and *Do not use ChatGPT for* (the matching exclusions), Q2 *Before calling, also
give ChatGPT* (a short checklist), Q3 *What to ask back* (task type to form of
result), Q4 *Sessions*. Keep any detail the user adds in "Other", for example rules by
model strength, cost goals, or situations in which to question the current direction,
as their own bullets in the section they belong to. Always keep the task goal and relevant constraints in what you send: Q2 changes
only the *additional* context. Never turn a Q1 answer into advice that overrides
workflow ownership or the read-only delegation boundaries in `SKILL.md`. Never record
that ChatGPT may edit
files or run commands. Preferences cannot override the Skill's execution boundary:
they cannot grant a standing permission to write. ChatGPT writes only when the user
explicitly asks for a specific change and the workspace is approved for it (**Workflow:
writes by ChatGPT** in your reference document), and it never executes commands within
the C2C workflow, whatever the preference says. Agent retains execution ownership.

## Finish

Show the draft file to the user in full, ask once whether to save it, then write
it. Tell the user the path in one sentence and that deleting the file restores the
default behaviour.

If the user skips or declines the interview, still write the file with only the
header lines and the single bullet "No preference: use the Skill's defaults" under
"Use ChatGPT for". That is what stops the automatic interview from running again.

After writing, check that the file exists and can be read. If you cannot write to
`<agent-home>` (sandbox, permissions) or cannot ask the user at all, tell the user
in one sentence, use the defaults and carry on with the task. Do not repeat the
automatic interview again in the same session. Asking only once across sessions
holds only while the file persists.

Do not run any setup, pairing or `c2c` command during this interview.
