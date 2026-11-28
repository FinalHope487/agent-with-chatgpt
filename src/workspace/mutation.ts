import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { MAX_EDITABLE_BYTES, Workspace, WorkspaceError } from "./manager.js";
import { isWriteConsented } from "../config/write-consent.js";

/** Largest content a single create/write/append/edit call may carry. */
export const MAX_WRITE_BYTES = 1024 * 1024;

export type MutationAction = "create" | "write" | "edit" | "append" | "delete";

export interface MutationResult {
  path: string;
  action: MutationAction;
  sizeBytes: number;
  /** SHA-256 of the file after the change; null after delete. */
  sha256: string | null;
  /** SHA-256 the file had before the change; null for create. */
  previousSha256: string | null;
}

// ignoreBOM keeps a leading BOM in the string so decode -> encode round-trips byte for byte.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

const sha256 = (buf: Buffer): string => createHash("sha256").update(buf).digest("hex");

/**
 * Resolve a path for writing. Stricter than reading: the connector's own
 * configuration and git internals are off limits, the local user must have approved
 * remote writes for this workspace, and a per-project veto applies.
 */
function resolveWritable(workspace: Workspace, requested: string): { abs: string; rel: string } {
  if (workspace.projectConfig.allowWrite === false) {
    throw new WorkspaceError("WRITE_DISABLED", "Remote writes are turned off for this workspace (.c2c.json allowWrite=false).");
  }
  // Re-read on every call so a revoke applies at once. Missing, denied or unreadable all mean no.
  if (!isWriteConsented(workspace.id)) {
    throw new WorkspaceError(
      "WRITE_NOT_ENABLED",
      "Remote writes are not enabled for this workspace: the user has not approved them. Do not retry; tell the agent in your reply."
    );
  }
  if (process.platform === "win32" && typeof requested === "string") {
    // NTFS alias tricks: alternate data streams (a:b), trailing dots/spaces and device names
    // would reach protected files or hardware through a different spelling.
    for (const segment of requested.split(/[\\/]/)) {
      if (segment.includes(":") && !/^workspace:$/i.test(segment)) {
        throw new WorkspaceError("INVALID_PATH", "Path segments may not contain ':'");
      }
      if (/[. ]$/.test(segment) && segment !== "." && segment !== "..") {
        throw new WorkspaceError("INVALID_PATH", "Path segments may not end with '.' or a space");
      }
      if (WINDOWS_DEVICE.test(segment)) {
        throw new WorkspaceError("INVALID_PATH", "Reserved device names are not allowed");
      }
    }
  }
  const resolved = workspace.resolve(requested);
  if (workspace.ignoreRules.isWriteProtected(resolved.rel)) {
    throw new WorkspaceError("WRITE_PROTECTED_PATH", `'${resolved.rel || "."}' is protected and cannot be changed remotely.`);
  }
  return resolved;
}

function assertText(buf: Buffer, rel: string): string {
  if (buf.includes(0)) throw new WorkspaceError("BINARY_FILE", `Binary file: ${rel}. Only UTF-8 text can be changed.`);
  try {
    return utf8.decode(buf);
  } catch {
    throw new WorkspaceError("INVALID_TEXT", `${rel} is not valid UTF-8 text.`);
  }
}

function encodeContent(content: string): Buffer {
  if (content.includes("\0")) throw new WorkspaceError("INVALID_TEXT", "Content may not contain NUL characters.");
  const buf = Buffer.from(content, "utf8");
  if (buf.length > MAX_WRITE_BYTES) {
    throw new WorkspaceError("CONTENT_TOO_LARGE", `Content is ${buf.length} bytes; the limit per call is ${MAX_WRITE_BYTES}.`);
  }
  return buf;
}

/** Load an existing regular text file and verify the caller saw its current content. */
function loadVerified(
  abs: string,
  rel: string,
  expectedSha256: string,
  requireText = true
): { buf: Buffer; text: string; mode: number } {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    throw new WorkspaceError("FILE_NOT_FOUND", `File not found: ${rel}`);
  }
  if (!stat.isFile()) throw new WorkspaceError("NOT_A_FILE", `Not a regular file: ${rel}`);
  if (stat.size > MAX_EDITABLE_BYTES) {
    throw new WorkspaceError("FILE_TOO_LARGE", `${rel} is larger than ${MAX_EDITABLE_BYTES} bytes and cannot be changed remotely.`);
  }
  const buf = fs.readFileSync(abs);
  if (sha256(buf) !== expectedSha256.trim().toLowerCase()) {
    throw new WorkspaceError("HASH_MISMATCH", `${rel} changed since it was read. Call read_file again and retry with the new sha256.`);
  }
  return { buf, text: requireText ? assertText(buf, rel) : "", mode: stat.mode & 0o777 };
}

/**
 * Replace a file via temp file + rename so readers never see a half-written file.
 * The hash is checked again right before the rename to narrow the window in which a
 * concurrent local edit could be overwritten. This is not a cross-process lock.
 */
function replaceAtomically(abs: string, rel: string, next: Buffer, mode: number, expectedSha256: string): void {
  const tmp = path.join(path.dirname(abs), `.c2c-tmp-${randomBytes(6).toString("hex")}`);
  try {
    fs.writeFileSync(tmp, next, { flag: "wx", mode });
    if (sha256(fs.readFileSync(abs)) !== expectedSha256.trim().toLowerCase()) {
      throw new WorkspaceError("HASH_MISMATCH", `${rel} changed while the write was in progress. Read it again and retry.`);
    }
    fs.renameSync(tmp, abs);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

function finish(rel: string, action: MutationAction, next: Buffer | null, previous: string | null): MutationResult {
  return {
    path: rel,
    action,
    sizeBytes: next ? next.length : 0,
    sha256: next ? sha256(next) : null,
    previousSha256: previous,
  };
}

function guardResultSize(next: Buffer, rel: string): void {
  if (next.length > MAX_EDITABLE_BYTES) {
    throw new WorkspaceError("CONTENT_TOO_LARGE", `The resulting file ${rel} would exceed ${MAX_EDITABLE_BYTES} bytes.`);
  }
}

/** Prepare a DOCX snapshot under the same write gate as the text tools. */
export function prepareDocumentMutation(
  workspace: Workspace,
  requested: string,
  expectedSha256: string
): { path: string; bytes: Buffer } {
  const { abs, rel } = resolveWritable(workspace, requested);
  if (!/\.docx$/i.test(rel)) {
    throw new WorkspaceError("UNSUPPORTED_DOCUMENT", "Only .docx documents are supported.");
  }
  const current = loadVerified(abs, rel, expectedSha256, false);
  if (current.buf.length > MAX_EDITABLE_BYTES) {
    throw new WorkspaceError("FILE_TOO_LARGE", "Document exceeds the editable file size limit.");
  }
  return { path: rel, bytes: current.buf };
}

/** Commit a validated DOCX candidate; refresh the project veto after async rendering. */
export function commitDocumentMutation(
  workspace: Workspace,
  requested: string,
  next: Buffer,
  expectedSha256: string
): MutationResult {
  const fresh = new Workspace(workspace.root);
  if (fresh.id !== workspace.id) {
    throw new WorkspaceError("PATH_OUTSIDE_WORKSPACE", "Workspace identity changed during document editing.");
  }
  const { abs, rel } = resolveWritable(fresh, requested);
  if (!/\.docx$/i.test(rel)) {
    throw new WorkspaceError("UNSUPPORTED_DOCUMENT", "Only .docx documents are supported.");
  }
  guardResultSize(next, rel);
  const current = loadVerified(abs, rel, expectedSha256, false);
  if (current.buf.length > MAX_EDITABLE_BYTES) {
    throw new WorkspaceError("FILE_TOO_LARGE", "Document exceeds the editable file size limit.");
  }
  replaceAtomically(abs, rel, next, current.mode, expectedSha256);
  return finish(rel, "edit", next, sha256(current.buf));
}

/** Create a new file. Fails if the path exists or its parent directory is missing. */
export function createFile(workspace: Workspace, requested: string, content: string): MutationResult {
  const { abs, rel } = resolveWritable(workspace, requested);
  const buf = encodeContent(content);
  let parent: fs.Stats | undefined;
  try {
    parent = fs.statSync(path.dirname(abs));
  } catch {
    parent = undefined;
  }
  if (!parent?.isDirectory()) {
    throw new WorkspaceError("PARENT_NOT_FOUND", `Parent directory of ${rel} does not exist. Directories are not created automatically.`);
  }
  try {
    fs.writeFileSync(abs, buf, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new WorkspaceError("FILE_EXISTS", `${rel} already exists. Use write_file or edit_file with its sha256.`);
    }
    throw error;
  }
  return finish(rel, "create", buf, null);
}

/** Replace the whole content of an existing file. */
export function writeFile(workspace: Workspace, requested: string, content: string, expectedSha256: string): MutationResult {
  const { abs, rel } = resolveWritable(workspace, requested);
  const next = encodeContent(content);
  const current = loadVerified(abs, rel, expectedSha256);
  replaceAtomically(abs, rel, next, current.mode, expectedSha256);
  return finish(rel, "write", next, sha256(current.buf));
}

/** Replace exactly one occurrence of oldString with newString. */
export function editFile(
  workspace: Workspace,
  requested: string,
  oldString: string,
  newString: string,
  expectedSha256: string
): MutationResult {
  const { abs, rel } = resolveWritable(workspace, requested);
  if (oldString === "") throw new WorkspaceError("EDIT_NO_MATCH", "old_string must not be empty.");
  encodeContent(newString);
  const current = loadVerified(abs, rel, expectedSha256);

  // A CRLF file is edited with CRLF so a model that writes plain "\n" does not mix line endings.
  const crlf = current.text.includes("\r\n") && !/(?<!\r)\n/.test(current.text);
  const toFile = (value: string): string => (crlf ? value.replace(/\r?\n/g, "\r\n") : value);
  const find = toFile(oldString);
  const first = current.text.indexOf(find);
  if (first === -1) throw new WorkspaceError("EDIT_NO_MATCH", `old_string was not found in ${rel}.`);
  if (current.text.indexOf(find, first + find.length) !== -1) {
    throw new WorkspaceError("EDIT_AMBIGUOUS", `old_string matches more than once in ${rel}. Include more surrounding context.`);
  }
  const updated = current.text.slice(0, first) + toFile(newString) + current.text.slice(first + find.length);
  const next = Buffer.from(updated, "utf8");
  guardResultSize(next, rel);
  replaceAtomically(abs, rel, next, current.mode, expectedSha256);
  return finish(rel, "edit", next, sha256(current.buf));
}

/** Append text to the end of an existing file. */
export function appendFile(workspace: Workspace, requested: string, content: string, expectedSha256: string): MutationResult {
  const { abs, rel } = resolveWritable(workspace, requested);
  const addition = encodeContent(content);
  const current = loadVerified(abs, rel, expectedSha256);
  const next = Buffer.concat([current.buf, addition]);
  guardResultSize(next, rel);
  replaceAtomically(abs, rel, next, current.mode, expectedSha256);
  return finish(rel, "append", next, sha256(current.buf));
}

/** Delete one regular file (never a directory). */
export function deleteFile(workspace: Workspace, requested: string, expectedSha256: string): MutationResult {
  const { abs, rel } = resolveWritable(workspace, requested);
  const current = loadVerified(abs, rel, expectedSha256, false);
  fs.unlinkSync(abs);
  return finish(rel, "delete", null, sha256(current.buf));
}
