# Roadmap

Status notes for work that is decided but not yet scheduled. Newest first.

## Deferred: multi-model / multi-site support (recorded 2026-11-04)

**Decision:** the current stage stays single-model (ChatGPT as planner/reviewer,
Claude as executor). Multi-model is *not* being built now, but it is the next
priority after the current stage and must not be designed out.

**What a code review on 2026-11-04 found (verified locally):**

- The bridge itself is client-agnostic. Dynamic client registration accepts any
  `https` redirect URI (`src/auth/oauth.ts` `isAllowedRedirectUri`), so any MCP
  client that speaks remote MCP + OAuth 2.1/PKCE can connect with no server change.
  Only the authorize page copy is ChatGPT-specific (`src/auth/oauth.ts`, the
  "ChatGPT is requesting access" line).
- The ChatGPT coupling lives in the Skill (`skill/agents-with-chatgpt/SKILL.md`
  and its agent-specific `references/`): browser driving, the `[C2C]` message
  protocol, connector setup. Adding another site by copying the Skill would
  duplicate that text. Split it into a core protocol plus small per-platform
  adapters first.
- This bridge already implements scoped file mutations (five write tools). Whether
  another platform can *call* MCP tools that write, run background tasks, or
  control other conversations must be verified per platform. MCP support does not
  imply any of those.
- Prefer official APIs / MCP. Browser automation is a fallback only, and must
  not use hidden sessions, bypass authentication, or rotate accounts to evade
  quotas.

**Shape to aim for when it is scheduled:** describe each surface by declared
capabilities (interactive, official API, MCP, files, long-running tasks,
structured results) and select by capability, not brand. The tunnel layer already
follows this pattern (`TunnelProvider` in `src/tunnel/provider.ts`).

**Prerequisite shared with the current stage:** per-principal authorization.
Today a hub token is valid for every registered project (`createHubContext().resolve`
in `src/hub/registry.ts` only checks the allowlist). Adding more clients before
that is fixed multiplies the blast radius, and write-capable hub tokens
(`workspace.write` is granted by default) make that blast radius larger than a
read-only token's: one token can now change every registered project that has not
set `allowWrite: false`.
