# Architecture

```
             ┌───────────────────────────┐
             │    ChatGPT Web / Sol      │
             │  Reason / Plan / Review   │
             └──────────┬──────────▲─────┘
                        │          │
               MCP      │          │ Built-in browser
            Data Plane  │          │ Control Plane
                        ▼          │
             ┌─────────────────────┐
             │      C2C Bridge     │
             │  MCP Server         │
             │  OAuth AS + PRM     │
             │  Pairing Manager    │
             │  Tunnel Manager     │
             │  Admin API (local)  │
             └──────────┬──────────┘
                        │  read / scoped write
                        ▼
             ┌─────────────────────┐
             │   Local Workspace   │
             └──────────▲──────────┘
                        │ edit / shell / git / test
             ┌──────────┴──────────┐
             │  Agent Harness      │
             └─────────────────────┘
```

## Principles

- **ChatGPT thinks. Your agent works (Claude Code or Codex).** The bridge never re-implements a coding harness.
- **Built-in browser = control plane**: the agent's supported built-in ChatGPT browser
  carries `[C2C]` state messages (Agent → ChatGPT messages stay under 1 KB).
- **MCP = data plane**: ChatGPT pulls files/diffs/search results itself.
- **Capability and policy are separate**: the server offers scoped file mutations
  (six tools: five text tools plus `edit_document`; `workspace.write` granted by default when the client requests no explicit
  scopes; off per project until the local user approves, plus a per-project `allowWrite`
  veto); it has no shell, test runner or git-mutation tool. By default the C2C loop
  still reserves every edit, command, test and commit for the agent; ChatGPT writes
  only on an explicit user request.
- **Workspace is the security boundary**: in single-project mode one bridge = one
  workspace = one token audience; in hub mode one bridge serves an allowlist of
  workspaces and every call is resolved and confined to the chosen one.

## Components (src/)

| Module | Responsibility |
| --- | --- |
| `bridge/` | Express app assembly, loopback-only listener, port fallback, runtime state, admin API |
| `mcp/` | McpServer with 12 read, search, git, document and execution-inspection tools (including bounded image and DOCX reads) plus 6 file-mutation tools; hub mode adds `list_workspaces` (19 tools; 18 in single-project mode). Stateless Streamable HTTP transport (fresh server per request, JSON responses) |
| `documents/` | DOCX parsing, limited paragraph editing and Word/Poppler page rendering through local worker processes (optional dependencies; see [Document access](document-access.md)) |
| `auth/` | OAuth 2.1 authorization server: discovery metadata (RFC 8414 + Protected Resource Metadata), dynamic client registration (RFC 7591), authorization-code + PKCE (S256 only), refresh rotation, revocation (RFC 7009). Opaque tokens stored as SHA-256 hashes |
| `pairing/` | PairingCode lifecycle: CSPRNG generation, TTL, attempt limits, IP rate limit, one-time use |
| `workspace/` | Canonical-path containment (realpath of deepest existing ancestor), sensitive-file policy, `.c2cignore`, paginated read/list, bounded image reads, ripgrep search with Node fallback, git status/diff with pagination, `mutation.ts` (file creation and SHA-256-guarded existing-file mutations, write-protected paths) |
| `tunnel/` | `TunnelProvider` interface + Cloudflare Quick and workspace-configured Named Tunnel implementations; business logic is vendor-agnostic |
| `execution/` | JSONL execution records plus optional sanitized command output (`execution_output`) |
| `process/` | Daemon spawn/reuse, health probing, graceful shutdown |
| `cli/` | `c2c` commands; JSON output for the setup, diagnostic and inspection commands the Skill parses (not every command accepts `--json`) |
| `config/`, `logger/` | OS-convention state dir, secret-redacting logger |

## Request lifecycles

**MCP call**: ChatGPT → tunnel (https) → bridge `/mcp` → bearer middleware
(401/403) → stateless StreamableHTTP transport → tool handler → workspace layer
(path containment → ignore rules → pagination) → JSON result. Write tools add the common checks:
scope check (`workspace.write`; never for an unauthenticated caller) → target
workspace resolution → `allowWrite` check → local approval check (state directory, read on every call) → path containment and write-protected path
checks. Then per operation: `create_file` creates exclusively, with no existing-file
hash; `write_file`, `edit_file` and `append_file` validate `expected_sha256`, replace
through a temporary file and re-check the hash; `delete_file` validates
`expected_sha256`, then unlinks. `edit_document` validates the source hash and
paragraph anchors, creates and reparses a candidate, validates it by rendering in
Word, reloads the project policy and rechecks consent and hash before replacing.

**Authorization**: 401 with `WWW-Authenticate: resource_metadata=…` →
`/.well-known/oauth-protected-resource/mcp` → AS metadata → DCR →
`/oauth/authorize` (HTML pairing page) → pairing code verified → 302 with
authorization code → `/oauth/token` (PKCE S256) → access + refresh tokens.

**Ports**: prefer 48765, bind loopback addresses only (127.0.0.1 by default). On conflict, `/health` identifies
whether the occupant is a c2c bridge for the same workspace (reuse) or not
(fall back to an ephemeral port). Configuration follows automatically via the
runtime state file; users never see ports.

**Tunnel**: default is a Cloudflare Quick Tunnel (`cloudflared tunnel --url …`).
The URL changes per start, so `c2c doctor` can restart it and tell the Skill to
Delete + recreate that workspace's ChatGPT connector. A workspace may instead
choose a named hostname once (`c2c tunnel choose --mode named`). The Skill asks
before the first public URL exists; `cloudflared tunnel login` is the only extra
user step. Tunnel name, hostname and preference live under the OS state dir
(`tunnels/<workspaceId>.json`), never in the project. Named starts use
`cloudflared tunnel --url … run <name>` so the public URL stays stable. If named
provisioning fails, C2C falls back to Quick Tunnel. If a named tunnel later
drops, doctor reports `namedRepair` (follow its `userMessage`; it may ask for a
Cloudflare login or for the tunnel credential to be recovered) instead of
rotating the ChatGPT connector.
