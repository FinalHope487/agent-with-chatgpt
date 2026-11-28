# Document access

Inspect or edit trusted DOCX files. Only .docx is supported. Formula XML and
tokens are not faithful mathematical notation; inspect rendered pages.

## Tools

Use workspace-relative paths and pass the registered `workspace` name or ID
in hub mode.

| Tool | Scope | Arguments and result |
| --- | --- | --- |
| `read_document` | `workspace.read` | `path`, integer `offset` >= 0 (default 0), integer `limit` 1–100 (default 20). Returns paragraphs/tables, formula data, whole-file sha256, totalBlocks, nextOffset (null at end), image IDs/hashes/sizes and warnings |
| `read_document_image` | `workspace.read` | `path`, `expected_sha256`, exactly one of nonempty `image_id` or integer `page` (1–500). Returns MCP image content and metadata |
| `edit_document` | `workspace.write` | `path`, `expected_sha256`, `edits` (1–100 entries with `id`, `expected_text`, `new_text`). Returns mutation metadata including previousSha256 and new sha256 |

IDs are limited to 100 characters; each text field to 100,000. The UTF-8 JSON
encoding of edits must not exceed 1 MiB. Use the whole-file SHA-256 (64 hex
characters) from read_document.

## Local dependencies

All tools need Python with lxml (see `scripts/document-access/requirements.txt`).
Set `C2C_PYTHON_PATH` to the executable or use python on PATH.
Editing and page rendering also need Windows and Microsoft Word installed
locally (`scripts/document-access/render-word.ps1` runs through PowerShell).
Page rendering additionally needs Poppler pdftoppm (`C2C_PDFTOPPM_PATH` or PATH).
Missing dependencies return structured errors. Install dependencies locally,
never through MCP; nothing is installed automatically.

## Editing workflow

1. Read the document; use its paragraph ID (e.g. p:0, p:1), exact text and hash.
   Edit only on explicit user request.
2. Prepare: require workspace.write, local consent, project policy allowing
   writes (.c2c.json), permitted path and matching hash.
3. Python generates the candidate; parse it again and render it in Word.
4. Commit: reload project policy and path rules, recheck consent and hash,
   then replace via temporary file and rename with a final hash check.

Failures before replacement leave the original unchanged. Replacement is
not a cross-process lock. Token scope is checked at entry, not during render.

Edit only existing plain-text paragraphs (including table cells) whose runs
have identical rPr. Empty new_text clears text without deleting a paragraph.
Other package entries retain their uncompressed bytes. Unsupported: adding
or deleting paragraphs, mixed formatting, formulas, changing images, complex
or foreign-namespace structures, tabs and line breaks in either paragraph
text or new_text (\t, \r, \n, w:tab, w:br). Fields and altChunk are rejected
even outside the target paragraph.

## Parsing and resource limits

The parser rejects ZIP expansion over 2000 entries or 64 MiB total, duplicate
names (including case-insensitive duplicates), unsafe paths (absolute, ..
segments, backslashes, colons), DTD/DOCTYPE/entity declarations in parsed XML,
active/embedded parts (VBA, ActiveX, embeddings, HTML, SVG, etc.), external
relationships, fields (w:instrText, w:fldSimple) and altChunk.

| Limit | Value |
| --- | --- |
| Read input | 32 MiB |
| Images / pages | 10 MiB; embedded PNG/JPEG only, rendered PNG |
| Edit input and result | 5 MiB (MAX_EDITABLE_BYTES) |
| Python / pdftoppm timeout | 30 s each |
| Word timeout | 60 s |
| Worker stdout | 100 MiB |

## Errors

| Code | Meaning and response |
| --- | --- |
| `UNSUPPORTED_DOCUMENT` | Not DOCX; select a supported file |
| `DOCUMENT_PYTHON_UNAVAILABLE` | Python could not start; check executable or C2C_PYTHON_PATH locally |
| `DOCUMENT_LXML_UNAVAILABLE` | lxml import failed; install locally in selected Python or select one with lxml |
| `DOCUMENT_WORD_UNAVAILABLE` | PowerShell could not start, or a recognized Word COM startup error (other Word failures are `DOCUMENT_WORKER_FAILED`); check local installation |
| `DOCUMENT_RENDER_UNSUPPORTED` | Not Windows; use Windows with Word for editing/rendering |
| `DOCUMENT_PDFTOPPM_UNAVAILABLE` | pdftoppm could not start; check Poppler or C2C_PDFTOPPM_PATH locally |
| `DOCUMENT_WORKER_TIMEOUT` | Worker timed out; inspect diagnostics and document complexity |
| `DOCUMENT_WORKER_FAILED` | Other worker failure; inspect diagnostic and local logs |
| `DOCUMENT_OUTPUT_LIMIT` | Worker stdout exceeded cap; use a smaller document |
| `DOCUMENT_REJECTED` | Invalid/disallowed package or XML; inspect locally, do not bypass |
| `DOCUMENT_EDIT_UNSUPPORTED` | Invalid/duplicate ID, mixed formatting or unsupported structure; reread and choose supported paragraph |
| `DOCUMENT_TEXT_MISMATCH` | expected_text differs; reread and reassess with fresh hash and text |
| `IMAGE_NOT_FOUND` | Unknown image ID; reread document |
| `UNSUPPORTED_IMAGE` | Not PNG/JPEG; use a rendered page if appropriate |
| `HASH_MISMATCH` | File changed; reread and reassess before retry |
| `WRITE_NOT_ENABLED` | Local consent missing; do not retry, tell the agent |
| `FILE_TOO_LARGE` | Input/image exceeds cap; use smaller file |
| `CONTENT_TOO_LARGE` | Edit request/result exceeds cap; reduce edit |
| `FILE_NOT_FOUND` | Document or rendered image missing; check path/page |

See [Troubleshooting](troubleshooting.md) for other permission errors.

## Known limitations

Word startup has a window before Job Object isolation. PID-set differences
help isolate instances but do not prove ownership. COM isolation is not a
sandbox; these defenses are not a security boundary for malicious files.
Use only documents you trust. Page rendering uses a read scope but launches
local Word and consumes host resources. Missing Python or Poppler errors may
include local executable paths; review diagnostics before sharing.

## Tests

Python-dependent cases explicitly skip without lxml. Set C2C_PYTHON_PATH to
a Python with lxml to run them. Word and Poppler cases skip separately if
unavailable. Skipping is not validation.
