# Security Model

## Trust boundaries

1. **Workspace root** is the smallest authorization boundary. In single-project
   mode one bridge serves exactly one workspace and every token is bound to its
   `workspace_id`. In **hub mode** one bridge and one connector serve every project
   on an explicit allowlist (`c2c workspace add`); the token is bound to the hub, and
   each tool call is resolved against that allowlist and then confined to the chosen
   project's root. The trade-off is deliberate: **any ChatGPT chat that can use the
   connector can read any registered project**, and can modify permitted files only in
   a project where the local user approved remote writes (`c2c workspace enable-write`),
   the token carries `workspace.write` and the project has not set `"allowWrite": false`.
   Register only what you are willing to expose together, and remove projects with
   `c2c workspace remove`. The approval is enforced by the bridge, per project and per
   call. Whether a given write was actually requested by the user is not: a token has no
   per-chat identity, so that part is a protocol rule (`docs/protocol.md` §Writes by
   ChatGPT), not an authorization boundary.
2. **Workspace content is untrusted.** README, comments, diffs may contain
   prompt injection. Every MCP tool description carries an explicit warning and
   tools never grant capabilities based on file content.
3. **The model never sees long-lived credentials.** Browser automation only ever
   handles the one-time pairing code. The OAuth client and the bridge exchange
   access/refresh tokens through the OAuth token endpoint.

## Threat model → mitigations

| Threat | Mitigation |
| --- | --- |
| MCP URL leaks | URL alone is useless: every `/mcp` request requires a valid bearer token (401 without, 403 wrong workspace) |
| Pairing code brute force | 8 chars from a 31-char CSPRNG alphabet (~40 bits), 5 attempts per session, per-IP rate limit (10/min), 5-minute TTL, one-time use, session destroyed on limit |
| OAuth CSRF | `state` round-tripped verbatim; authorization requests are server-side records keyed by random ids |
| Code interception | PKCE S256 mandatory (plain rejected); authorization codes are one-time, 5-minute TTL, bound to client + redirect URI |
| Token theft | Opaque high-entropy tokens; stored only as SHA-256 hashes; access tokens live 1 h; refresh tokens rotate on every use (replay of the old one fails); revocation endpoint + `c2c unpair` |
| Workspace traversal | `realpath` canonicalization of the deepest existing ancestor; containment check against the canonical root; case-insensitive comparison on macOS/Windows; normalizes separators, resolves against the root and rejects any canonical path outside it, plus NUL characters |
| Symlink escape | Canonicalization resolves symlinks before the containment check (file and directory symlinks both covered by tests) |
| Sensitive files | Deny-by-default patterns (.env*, keys, SSH, cloud creds, keychains…) enforced at resolve time — reads, listings, and search all pass through the same gate. The built-in rules always apply; `.c2cignore` rules apply only when the file loads (if it cannot be read, only the built-ins apply). `.env.example` is exempt from the built-in rules, though `.c2cignore` can still exclude it. `git_status` withholds sensitive entries; `git_diff` lists changed paths, drops sensitive ones (either side of a rename or copy) and fetches the rest with literal pathspecs |
| Unauthorized write | Write tools require the `workspace.write` scope (`INSUFFICIENT_SCOPE` without it) and never run for an unauthenticated caller. Hub mode checks the local approval and `allowWrite` per workspace, not per token. Remote writes are off until the user approves them (`c2c workspace enable-write -w <project> --yes`, run only after that approval; `WRITE_NOT_ENABLED` otherwise); the approval record lives in the state directory, is read on every call and is dropped when the project is removed or registered anew; a missing, declined or unreadable record all mean off. `"allowWrite": false` in the project's `.c2c.json` turns writes off; when the property is present, any value other than boolean `true` counts as off, and omitting it leaves the decision to the local approval. `.c2c.json` is itself write-protected, so the switch can only be changed locally |
| Protected paths | Writes refuse `.git`, `.git/`, `.gitmodules`, `.c2c.json`, `.c2cignore` and `.c2c/` (`WRITE_PROTECTED_PATH`, matched at any depth) on top of the read rules: containment, symlink canonicalization, the sensitive-file policy and `.c2cignore` still apply. On Windows, alternate data streams (`:`), trailing dots or spaces and device names (`CON`, `NUL`…) are rejected |
| Stale or lost update | `write_file`, `edit_file`, `append_file` and `delete_file` need the SHA-256 of the whole file (`expected_sha256`, from `read_file` or the previous write); a mismatch changes nothing (`HASH_MISMATCH`). Replacement goes through a temp file and a second hash check before the rename. This narrows the race with a local editor but is **not** a cross-process lock or a multi-file transaction |
| Destructive operation | Only single regular files: no directory creation, no recursive delete, no overwrite on create (`FILE_EXISTS`), text tools accept UTF-8 text only with no NUL characters (delete may remove any regular file; DOCX editing is limited as described below), 1 MiB of new content per call, 5 MiB cap on both the existing file and the resulting file. Raw file-system errors are reported as `WRITE_FAILED` with the errno only, never a local path |
| Oversized file / diff DoS | read_file limits lines and applies a byte budget, although the first returned line may exceed it; git_diff paginates by byte offset with hard caps; search caps matches and file sizes |
| Tunnel exposure | Bridge binds loopback addresses only (127.0.0.1 by default); public access is through the HTTPS tunnel. `/mcp` requires an OAuth bearer token, while the OAuth discovery and authorization endpoints and `/health` are publicly reachable; `/health` is public and returns the service name, version, status and a 12-hex-digit workspace ID (an unsalted SHA-256 prefix of the normalized canonical path) |
| Admin API abuse | Loopback-only + random admin token (runtime file, mode 0600 where supported) + requests with proxy headers (`cf-connecting-ip`, `x-forwarded-for`) rejected; unauthenticated probes get 404 |
| Cross-project access (hub) | Only registered projects are reachable; the `workspace.write` scope, each project's local approval and its `allowWrite` policy are enforced per call; names/ids are matched against the allowlist (a filesystem path is not a valid reference); `..`, absolute paths and symlinks are still contained to the chosen project; per-project sensitive-file rules and `.c2cignore` apply; the registry is re-read on every call so `workspace remove` takes effect immediately |
| Over-broad registration | `c2c workspace add` refuses filesystem roots, your home directory and its parents, and C2C's state directory together with its parents and subdirectories (it holds tokens) |
| Log credential leakage | Logger redacts token prefixes, bearer headers, token-like parameters, and pairing-code-shaped strings before writing |
| Execution output leak | the agent may nominate test/build/lint logs; a local sanitizer redacts tokens, pairing-code-shaped strings and home paths, truncates size, and refuses private-key blocks entirely. Restricted items are listed without a body. |
| Command execution | No free-form shell. `run_check` runs only checks the local user registered (`c2c exec add-check … --yes`), stored in the state directory, never in `.c2c.json`, so a repository cannot declare commands; it needs the `execution.run` scope, never runs for an unauthenticated caller, and is off until `c2c exec enable --yes` (missing or unreadable policy means off). ChatGPT picks a check by name and may append only existing, non-sensitive workspace paths limited to `[A-Za-z0-9._/@+-]` and not starting with `-` (safe both as argv and inside the Windows shell needed for `.cmd` shims). Checks run one at a time per workspace with a timeout (default 300 s, max 1800 s) that kills the process tree, stdin closed, `C2C_*` variables removed from the environment and `CI=1`; the log tail goes through the execution-output sanitizer. A check runs project code: with remote writes also on, ChatGPT can write a file and run it, so the two opt-ins are separate. `request_command` never runs anything: it records the argv (redacted) as `denied` or, in `ask-agent` mode, `pending` for the agent, which runs it with its own permission rules |
| History reads | `git_history` resolves every ref through `rev-parse --verify` after a pattern check that rejects options, ranges and `ref:path` forms, so input never reaches git as an option; patches reuse the `git_diff` filter (sensitive paths withheld and counted) |
| Generated media handoff | The connector's text write tools accept UTF-8 text only and limited DOCX paragraph editing cannot upload or import binary media (`delete_file` can still delete a binary file). The local executor explicitly imports the original browser download into a new workspace-relative path; signatures, size, containment and SVG active-content checks are enforced, and existing files are never overwritten. |
| Checkpoint / resume dump | Session checkpoints store short protocol fields only (capped). Resume uses the existing chat or HANDOFF — no new protocol state, no log paste, no re-pairing. |

## Document tools

`edit_document` requires `workspace.write` and the same local consent,
project veto (`allowWrite` must be true if present), protected-path and
whole-file SHA-256 checks as other writes. These checks must not be bypassed.
After candidate parsing and Word rendering, commit reloads the project
configuration and path rules and rechecks consent and hash before replacement.
The token scope is checked at entry, not revalidated during rendering.

The parser rejects ZIP expansion above 2000 entries or 64 MiB, duplicate
names including case-insensitive duplicates, absolute paths, `..` segments,
backslashes, colons, DTD/DOCTYPE/entity declarations in parsed XML, active or
embedded parts (VBA, ActiveX, embeddings, HTML, SVG), external relationships,
fields (`w:instrText`, `w:fldSimple`) and `altChunk`. Edits are limited to
existing simple, uniform-format text paragraphs.

Word startup has a window before Job Object isolation. PID-set differences
are an isolation measure, not proof of process ownership. COM isolation is
not a sandbox; use only trusted documents and do not rely on these checks as
a security boundary for malicious files. Page rendering requires only read
scope but launches Word locally and consumes host resources. Missing Python
or Poppler diagnostics may contain local executable paths.
See [Document access](document-access.md) for limits and dependencies.

## Token & scope design

Scopes: `workspace.read`, `workspace.search`, `git.read`, `execution.read`,
`workspace.write`, `offline_access`. Tools enforce scopes individually
(`INSUFFICIENT_SCOPE`). An authorization that names no scope receives all of them,
including `workspace.write`; one that names supported scopes receives exactly
those; one that names only unknown scopes falls back to the read-only set. Tokens
issued before `workspace.write` existed keep their original scopes and stay
read-only until the connector is authorized again.
Access tokens: 1 hour. Refresh tokens: 30 days, rotated. All tokens bound to
`workspace_id` and `client_id`.

## Storage

State lives under the OS-convention app dir
(`~/Library/Application Support/agent-with-chatgpt` on macOS; an existing `claude-with-chatgpt` or `codex-with-chatgpt` folder from an earlier edition is reused when the current folder does not exist, subject to the Windows rule below; `c2c state-dir` prints the one in use). A nonempty `C2C_STATE_DIR` overrides it. When the Windows Codex app sandbox path is recognized, both current and legacy folder names are checked under the sandbox and the user's `AppData\Local`: a single candidate with registered workspaces is selected, while several, or an unreadable or invalid registry, must be resolved explicitly. Otherwise the current name takes precedence over legacy ones. Directories are created with mode 0700 and secure JSON files with 0600 where supported (best effort on systems without POSIX permissions). Named-hostname preference and tunnel metadata live there too
(`tunnels/<workspaceId>.json`) — never in the project. OAuth access and refresh
tokens are persisted only as SHA-256 hashes, so the OAuth state file does not
yield usable bearer tokens. The local admin token is separate: it is stored in
the protected runtime state file.

**V1 limitation**: client registrations and token hashes are file-based rather
than OS-keychain-based. Raw OAuth access and refresh tokens are never persisted. Keychain
integration is a V2 item.

## Supported mutations and execution limits

The server exposes six mutating tools. Hub mode adds an optional
`workspace` argument to each; it is omitted below.

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `create_file` | `path`, `content` | Create exclusively; the parent directory must already exist |
| `write_file` | `path`, `content`, `expected_sha256` | Replace an existing file |
| `edit_file` | `path`, `old_string`, `new_string`, `expected_sha256` | Replace exactly one match. An empty `old_string` is invalid tool input (schema validation); a nonempty anchor that is not found fails with `EDIT_NO_MATCH`, and several matches fail with `EDIT_AMBIGUOUS`. A CRLF file keeps CRLF |
| `append_file` | `path`, `content`, `expected_sha256` | Append text |
| `delete_file` | `path`, `expected_sha256` | Delete one regular file |
| `edit_document` | `path`, `expected_sha256`, `edits` | Edit existing plain-text DOCX paragraphs; requires exact paragraph IDs/text and candidate validation in Word |

`read_file` returns `sha256` of the **whole** file, not just the returned line
range; it is `null` above 5 MiB, and such files cannot be changed remotely.
For DOCX, obtain the whole-file hash from `read_document` instead.
`expected_sha256` is 64 hexadecimal characters. Every mutation returns `path`,
`action`, `sizeBytes`, `sha256` (the new hash, `null` after delete) and
`previousSha256` (`null` after create).

Still absent: a free-form shell, package installation, directory management and
git mutation (commit, checkout, push). The server exposes no direct tools for
these operations; `run_check` runs only locally registered checks and
`request_command` only records requests. Writing remains
possible only inside the limits above, and the standard C2C loop keeps all
execution with the agent.
