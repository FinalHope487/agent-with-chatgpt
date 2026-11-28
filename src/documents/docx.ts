import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { readBounded } from "../workspace/io.js";
import { Workspace, WorkspaceError, MAX_EDITABLE_BYTES, type WorkspaceErrorCode } from "../workspace/manager.js";
import { getStateDir } from "../config/paths.js";
import { prepareDocumentMutation, commitDocumentMutation, MAX_WRITE_BYTES, type MutationResult } from "../workspace/mutation.js";

const DOCUMENT_LIMIT = 32 * 1024 * 1024;
const IMAGE_LIMIT = 10 * 1024 * 1024;
const OUTPUT_LIMIT = 100 * 1024 * 1024;
const scripts = fileURLToPath(new URL("../../scripts/document-access/", import.meta.url));
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const renderLocks = new Map<string, Promise<unknown>>();

async function serialized<T>(key: string, action: () => Promise<T>): Promise<T> {
  const previous = renderLocks.get(key) ?? Promise.resolve();
  const next = previous.then(action, action);
  renderLocks.set(key, next);
  try {
    return await next;
  } finally {
    if (renderLocks.get(key) === next) renderLocks.delete(key);
  }
}

interface Media { id: string; data: string; sha256: string; sizeBytes: number }
interface DocumentData { blocks: unknown[]; media: Media[]; warnings: string[] }
export interface DocumentEdit { id: string; expected_text: string; new_text: string }
export interface DocumentEditRequest {
  path: string;
  expected_sha256: string;
  edits: DocumentEdit[];
}

type Worker = "python" | "word" | "pdftoppm";
const unavailable: Record<Worker, WorkspaceErrorCode> = {
  python: "DOCUMENT_PYTHON_UNAVAILABLE",
  word: "DOCUMENT_WORD_UNAVAILABLE",
  pdftoppm: "DOCUMENT_PDFTOPPM_UNAVAILABLE",
};

export function workerFailure(worker: Worker, diagnostic: string): WorkspaceError {
  if (worker === "python") {
    if (/ModuleNotFoundError: No module named ['"]lxml(?:[.'"])/i.test(diagnostic) ||
        /ImportError:.*lxml/i.test(diagnostic)) {
      return new WorkspaceError("DOCUMENT_LXML_UNAVAILABLE", "Install lxml in the selected local Python environment. " + diagnostic);
    }
    if (/ValueError: ANCHOR_MISMATCH\b/.test(diagnostic)) {
      return new WorkspaceError("DOCUMENT_TEXT_MISMATCH", "Paragraph text changed; read the document again.");
    }
    if (/ValueError: (COMPLEX_PARAGRAPH_EDIT_DENIED|MIXED_FORMATTING_EDIT_DENIED|INVALID_PARAGRAPH)\b/.test(diagnostic)) {
      return new WorkspaceError("DOCUMENT_EDIT_UNSUPPORTED", diagnostic);
    }
    if (/ValueError: FILE_TOO_LARGE\b/.test(diagnostic)) {
      return new WorkspaceError("FILE_TOO_LARGE", diagnostic);
    }
    if (/ValueError: (DOCX_EXPANSION_LIMIT|DUPLICATE_ZIP_ENTRY|UNSAFE_ZIP_PATH|UNSAFE_XML|ACTIVE_OR_EMBEDDED_OBJECT|EXTERNAL_RELATIONSHIP|DOCUMENT_FIELDS_UNSUPPORTED)\b|BadZipFile:|XMLSyntaxError:/.test(diagnostic)) {
      return new WorkspaceError("DOCUMENT_REJECTED", diagnostic);
    }
  }
  if (worker === "word" && /80040154|Class not registered|New-Object.*ComObject Word\.Application|REGDB_E_CLASSNOTREG/i.test(diagnostic)) {
    return new WorkspaceError("DOCUMENT_WORD_UNAVAILABLE", "Microsoft Word could not be started. " + diagnostic);
  }
  return new WorkspaceError("DOCUMENT_WORKER_FAILED", worker + ": " + diagnostic);
}

function run(worker: Worker, exe: string, args: string[], input: object, timeout = 30000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = "";
    let failure: WorkspaceError | undefined;
    let inputError: Error | undefined;
    const stop = (error: WorkspaceError) => {
      failure ??= error;
      child.kill();
    };
    const timer = setTimeout(() => stop(new WorkspaceError("DOCUMENT_WORKER_TIMEOUT", worker + " exceeded its timeout.")), timeout);
    child.stdout.on("data", (chunk: Buffer) => {
      if (failure) return;
      size += chunk.length;
      if (size > OUTPUT_LIMIT) {
        stop(new WorkspaceError("DOCUMENT_OUTPUT_LIMIT", "Document worker output exceeds its limit."));
      } else {
        chunks.push(chunk);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(failure ?? new WorkspaceError(unavailable[worker], exe + ": " + error.message));
    });
    child.stdin.on("error", (error) => { inputError = error; });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (failure) reject(failure);
      else if (code !== 0) reject(workerFailure(worker, stderr.trim() || `exit ${code ?? signal}`));
      else if (inputError) reject(new WorkspaceError("DOCUMENT_WORKER_FAILED", inputError.message));
      else resolve(Buffer.concat(chunks, size).toString("utf8"));
    });
    child.stdin.end(JSON.stringify(input) + "\n");
  });
}

async function parse(bytes: Buffer, edits?: DocumentEdit[]): Promise<DocumentData & { data?: string }> {
  const output = await run("python", process.env.C2C_PYTHON_PATH || "python", ["-I", path.join(scripts, "docx.py")], {
    data: bytes.toString("base64"), edits,
  });
  try {
    return JSON.parse(output) as DocumentData & { data?: string };
  } catch (error) {
    throw new WorkspaceError("DOCUMENT_WORKER_FAILED", "Invalid Python worker response: " + String(error));
  }
}

function bounded(file: string, limit: number): Buffer {
  try {
    return readBounded(file, limit);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "FILE_TOO_LARGE" || message === "FILE_TOO_LARGE_OR_NOT_REGULAR") {
      throw new WorkspaceError("FILE_TOO_LARGE", message);
    }
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new WorkspaceError("FILE_NOT_FOUND", "Document or rendered image does not exist.");
    }
    throw new WorkspaceError("DOCUMENT_WORKER_FAILED", message);
  }
}

function source(ws: Workspace, requested: string, expected?: string) {
  const target = ws.resolve(requested);
  if (!/\.docx$/i.test(target.rel)) throw new WorkspaceError("UNSUPPORTED_DOCUMENT", "Only .docx documents are supported.");
  const bytes = bounded(target.abs, DOCUMENT_LIMIT);
  const version = digest(bytes);
  if (expected !== undefined && expected.trim().toLowerCase() !== version) {
    throw new WorkspaceError("HASH_MISMATCH", "Document changed; call read_document again.");
  }
  return { ...target, bytes, version };
}

function assertRenderPlatform(): void {
  if (process.platform !== "win32") {
    throw new WorkspaceError("DOCUMENT_RENDER_UNSUPPORTED", "Word rendering requires Windows and locally installed Microsoft Word.");
  }
}

async function renderWord(snapshot: string, pdf: string): Promise<void> {
  assertRenderPlatform();
  await run("word", "powershell.exe", [
    "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
    path.join(scripts, "render-word.ps1"),
  ], { source: snapshot, pdf }, 60000);
  if (!fs.existsSync(pdf) || !fs.statSync(pdf).isFile() || fs.statSync(pdf).size === 0) {
    throw new WorkspaceError("DOCUMENT_WORKER_FAILED", "Word did not produce a complete PDF.");
  }
}

function temporaryDirectory(): string {
  const root = path.join(getStateDir(), "documents");
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, "work-"));
}

export async function readDocument(ws: Workspace, requested: string, offset = 0, limit = 20) {
  const s = source(ws, requested);
  const data = await parse(s.bytes);
  return {
    path: s.rel, sha256: s.version,
    blocks: data.blocks.slice(offset, offset + limit),
    offset, nextOffset: offset + limit < data.blocks.length ? offset + limit : null,
    totalBlocks: data.blocks.length,
    images: data.media.map(({ data: _, ...media }) => media),
    warnings: data.warnings,
  };
}

export async function documentImage(ws: Workspace, requested: string, expected: string, imageId: string) {
  const s = source(ws, requested, expected);
  const data = await parse(s.bytes);
  const media = data.media.find((entry) => entry.id === imageId);
  if (!media) throw new WorkspaceError("IMAGE_NOT_FOUND", "Embedded image not found: " + imageId);
  const bytes = Buffer.from(media.data, "base64");
  if (bytes.length > IMAGE_LIMIT) throw new WorkspaceError("FILE_TOO_LARGE", "Embedded image exceeds 10 MiB.");
  const ext = path.extname(media.id).toLowerCase();
  const mimeType = ext === ".png" ? "image/png" : /\.jpe?g$/.test(ext) ? "image/jpeg" : null;
  if (!mimeType) throw new WorkspaceError("UNSUPPORTED_IMAGE", "Only PNG and JPEG embedded images are supported.");
  return { data: media.data, mimeType };
}

export async function documentPage(ws: Workspace, requested: string, expected: string, page: number) {
  const s = source(ws, requested, expected);
  await parse(s.bytes);
  assertRenderPlatform();
  const dir = temporaryDirectory();
  const snapshot = path.join(dir, "source.docx");
  const pdf = path.join(dir, "source.pdf");
  const prefix = path.join(dir, "page-" + randomUUID());
  try {
    fs.writeFileSync(snapshot, s.bytes, { flag: "wx" });
    await serialized("word", () => renderWord(snapshot, pdf));
    await run("pdftoppm", process.env.C2C_PDFTOPPM_PATH || "pdftoppm", [
      "-f", String(page), "-l", String(page), "-singlefile", "-scale-to", "1800", "-png", pdf, prefix,
    ], {});
    source(ws, requested, expected);
    return { data: bounded(prefix + ".png", IMAGE_LIMIT).toString("base64"), mimeType: "image/png" };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function editDocument(ws: Workspace, request: DocumentEditRequest): Promise<MutationResult> {
  const snapshot = prepareDocumentMutation(ws, request.path, request.expected_sha256);
  if (!request.edits.length) throw new WorkspaceError("DOCUMENT_EDIT_UNSUPPORTED", "At least one paragraph edit is required.");
  if (Buffer.byteLength(JSON.stringify(request.edits), "utf8") > MAX_WRITE_BYTES) {
    throw new WorkspaceError("CONTENT_TOO_LARGE", "Document edit request exceeds the write limit.");
  }
  const result = await parse(snapshot.bytes, request.edits);
  if (typeof result.data !== "string") throw new WorkspaceError("DOCUMENT_WORKER_FAILED", "Python did not return an edited document.");
  const bytes = Buffer.from(result.data, "base64");
  if (bytes.length > MAX_EDITABLE_BYTES) throw new WorkspaceError("CONTENT_TOO_LARGE", "Edited document exceeds the editable file size limit.");
  await parse(bytes);
  assertRenderPlatform();
  const dir = temporaryDirectory();
  const draft = path.join(dir, "draft.docx");
  const pdf = path.join(dir, "draft.pdf");
  try {
    fs.writeFileSync(draft, bytes, { flag: "wx" });
    await serialized("word", () => renderWord(draft, pdf));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return commitDocumentMutation(ws, snapshot.path, bytes, request.expected_sha256);
}
