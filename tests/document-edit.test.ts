import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { editDocument, readDocument, documentPage, workerFailure, type DocumentEdit } from "../src/documents/docx.js";
import { Workspace, WorkspaceError } from "../src/workspace/manager.js";
import { setWriteConsent } from "../src/config/write-consent.js";
import { getStateDir } from "../src/config/paths.js";
import { cleanup, makeTmpDir, isolateStateDir, write } from "./helpers.js";

const python = process.env.C2C_PYTHON_PATH || "python";
const pythonAvailable = spawnSync(python, ["-I", "-c", "import lxml.etree"], { windowsHide: true }).status === 0;
const wordAvailable = process.platform === "win32" &&
  spawnSync("reg", ["query", "HKCR\\Word.Application"], { windowsHide: true }).status === 0;
const popplerAvailable = !spawnSync(process.env.C2C_PDFTOPPM_PATH || "pdftoppm", ["-v"], { windowsHide: true }).error;
const fixture = fileURLToPath(new URL("./fixtures/document.docx", import.meta.url));
const fixtureSha = "70e5032de45b5d4a41356746801d642f56278f24e8c59a8d48a98234ff4a69f8";
const doc = "document.docx";
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const heading = (new_text = "New heading"): DocumentEdit => ({ id: "p:0", expected_text: "Editable heading", new_text });

function restoreEnv(name: string, previous: string | undefined): void {
  if (previous === undefined) delete process.env[name];
  else process.env[name] = previous;
}

async function withWorkspace(action: (root: string, ws: Workspace) => Promise<void>): Promise<void> {
  const previousState = process.env.C2C_STATE_DIR;
  const previousPython = process.env.C2C_PYTHON_PATH;
  const previousPoppler = process.env.C2C_PDFTOPPM_PATH;
  const root = makeTmpDir("document-edit");
  let state: string | undefined;
  try {
    state = isolateStateDir();
    fs.copyFileSync(fixture, path.join(root, doc));
    await action(root, new Workspace(root));
  } finally {
    restoreEnv("C2C_STATE_DIR", previousState);
    restoreEnv("C2C_PYTHON_PATH", previousPython);
    restoreEnv("C2C_PDFTOPPM_PATH", previousPoppler);
    cleanup(root);
    if (state) cleanup(state);
  }
}

async function rejection(action: () => Promise<unknown>, code?: string): Promise<WorkspaceError> {
  let caught: unknown;
  try {
    await action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(WorkspaceError);
  if (!(caught instanceof WorkspaceError)) throw new Error("Expected WorkspaceError");
  if (code !== undefined) expect(caught.code).toBe(code);
  return caught;
}

async function unchanged(file: string, action: () => Promise<unknown>, code: string): Promise<WorkspaceError> {
  const before = fs.readFileSync(file);
  const beforeSha = sha(before);
  try {
    return await rejection(action, code);
  } finally {
    const after = fs.readFileSync(file);
    expect(after.equals(before)).toBe(true);
    expect(sha(after)).toBe(beforeSha);
  }
}

function edit(ws: Workspace, edits: DocumentEdit[] = [heading()], expected = fixtureSha, requested = doc) {
  return editDocument(ws, { path: requested, expected_sha256: expected, edits });
}

function workDirs(): string[] {
  const dir = path.join(getStateDir(), "documents");
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.startsWith("work-")).sort() : [];
}

describe("document edit gates without external workers", () => {
  it("requires local write consent", () => withWorkspace(async (root, ws) => {
    await unchanged(path.join(root, doc), () => edit(ws), "WRITE_NOT_ENABLED");
  }));

  it("honors the project allowWrite veto", () => withWorkspace(async (root, ws) => {
    setWriteConsent(ws.id, true);
    write(root, ".c2c.json", JSON.stringify({ allowWrite: false }));
    await unchanged(path.join(root, doc), () => edit(new Workspace(root)), "WRITE_DISABLED");
  }));

  it("denies protected Git paths", () => withWorkspace(async (root, ws) => {
    setWriteConsent(ws.id, true);
    fs.mkdirSync(path.join(root, ".git"));
    const rel = ".git/protected.docx";
    fs.copyFileSync(fixture, path.join(root, rel));
    await unchanged(path.join(root, rel), () => edit(ws, [heading()], fixtureSha, rel), "WRITE_PROTECTED_PATH");
  }));

  it("rejects a stale source hash", () => withWorkspace(async (root, ws) => {
    setWriteConsent(ws.id, true);
    await unchanged(path.join(root, doc), () => edit(ws, [heading()], "0".repeat(64)), "HASH_MISMATCH");
  }));

  it("rejects a non-DOCX path", () => withWorkspace(async (root, ws) => {
    setWriteConsent(ws.id, true);
    const file = write(root, "note.txt", "plain text");
    await unchanged(file, () => edit(ws, [heading()], sha(fs.readFileSync(file)), "note.txt"), "UNSUPPORTED_DOCUMENT");
  }));

  it("rejects empty edits", () => withWorkspace(async (root, ws) => {
    setWriteConsent(ws.id, true);
    await unchanged(path.join(root, doc), () => edit(ws, []), "DOCUMENT_EDIT_UNSUPPORTED");
  }));

  it("checks consent before attempting to launch Python", () => withWorkspace(async (root, ws) => {
    process.env.C2C_PYTHON_PATH = path.join(root, "missing-python");
    expect(fs.existsSync(process.env.C2C_PYTHON_PATH)).toBe(false);
    await unchanged(path.join(root, doc), () => edit(ws), "WRITE_NOT_ENABLED");
  }));
});

describe("workerFailure mapping without external dependencies", () => {
  const cases: Array<["python" | "word" | "pdftoppm", string, string]> = [
    ["python", "ModuleNotFoundError: No module named 'lxml'", "DOCUMENT_LXML_UNAVAILABLE"],
    ["python", "ValueError: ANCHOR_MISMATCH", "DOCUMENT_TEXT_MISMATCH"],
    ...["COMPLEX_PARAGRAPH_EDIT_DENIED", "MIXED_FORMATTING_EDIT_DENIED", "INVALID_PARAGRAPH"].map(
      (reason): ["python", string, string] => ["python", "ValueError: " + reason, "DOCUMENT_EDIT_UNSUPPORTED"]
    ),
    ["python", "ValueError: FILE_TOO_LARGE", "FILE_TOO_LARGE"],
    ...["DOCX_EXPANSION_LIMIT", "DUPLICATE_ZIP_ENTRY", "UNSAFE_ZIP_PATH", "UNSAFE_XML", "ACTIVE_OR_EMBEDDED_OBJECT", "EXTERNAL_RELATIONSHIP", "DOCUMENT_FIELDS_UNSUPPORTED"].map(
      (reason): ["python", string, string] => ["python", "ValueError: " + reason, "DOCUMENT_REJECTED"]
    ),
    ["python", "BadZipFile: File is not a zip file", "DOCUMENT_REJECTED"],
    ["word", "80040154 Class not registered", "DOCUMENT_WORD_UNAVAILABLE"],
    ["pdftoppm", "unknown failure", "DOCUMENT_WORKER_FAILED"],
    ["python", "RuntimeError: lxml parser failed unexpectedly", "DOCUMENT_WORKER_FAILED"],
  ];
  it.each(cases)("%s: %s -> %s", (worker, diagnostic, code) => {
    const error = workerFailure(worker, diagnostic);
    expect(error).toBeInstanceOf(WorkspaceError);
    expect(error.code).toBe(code);
  });
});

const modifyZip = [
  "import sys, zipfile",
  "src, dst, variant = sys.argv[1:]",
  "with zipfile.ZipFile(src) as z:",
  "    entries = {i.filename: z.read(i) for i in z.infolist()}",
  "if variant == 'mixed':",
  "    runs = '<w:r><w:rPr><w:b/></w:rPr><w:t>Editable </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>heading</w:t></w:r>'",
  "elif variant == 'tab':",
  "    runs = '<w:r><w:t>Editable</w:t><w:tab/><w:t>heading</w:t></w:r>'",
  "elif variant == 'namespace':",
  "    runs = '<w:r><w:t>Editable heading</w:t><x:t xmlns:x=\"urn:evil\">extra</x:t></w:r>'",
  "else:",
  "    raise ValueError('Unknown test variant')",
  "entries['word/document.xml'] = ('<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body><w:p>' + runs + '</w:p></w:body></w:document>').encode('utf-8')",
  "with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED) as z:",
  "    for name, data in entries.items():",
  "        z.writestr(name, data)",
].join("\n");

function runPython(script: string, ...args: string[]): string {
  const result = spawnSync(python, ["-I", "-c", script, ...args], { encoding: "utf8", windowsHide: true });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}

describe.skipIf(!pythonAvailable)("DOCX edit rejection (需要 Python+lxml，可用 C2C_PYTHON_PATH 指定)", () => {
  const cases: Array<[string, DocumentEdit[], string]> = [
    ["wrong expected text", [{ ...heading(), expected_text: "wrong" }], "DOCUMENT_TEXT_MISMATCH"],
    ["formula paragraph", [{ id: "p:2", expected_text: "1x", new_text: "changed" }], "DOCUMENT_EDIT_UNSUPPORTED"],
    ["out of range ID", [{ ...heading(), id: "p:999" }], "DOCUMENT_EDIT_UNSUPPORTED"],
    ["duplicate ID", [heading(), heading()], "DOCUMENT_EDIT_UNSUPPORTED"],
    ...["abc", "0", "p:", "p:x", "p:-1", "p:01"].map(
      (id): [string, DocumentEdit[], string] => ["malformed ID " + id, [{ ...heading(), id }], "DOCUMENT_EDIT_UNSUPPORTED"]
    ),
    ["newline in replacement", [heading("new\nheading")], "DOCUMENT_EDIT_UNSUPPORTED"],
    ["tab in replacement", [heading("new\theading")], "DOCUMENT_EDIT_UNSUPPORTED"],
  ];
  it.each(cases)("rejects %s", (_label, edits, code) => withWorkspace(async (root, ws) => {
    setWriteConsent(ws.id, true);
    const error = await unchanged(path.join(root, doc), () => edit(ws, edits), code);
    expect(error.message).not.toMatch(/IndexError|invalid literal|Traceback/i);
    expect(workDirs()).toEqual([]);
  }));

  it.each([
    ["mixed", "Editable heading", "MIXED_FORMATTING_EDIT_DENIED"],
    ["tab", "Editable\theading", "COMPLEX_PARAGRAPH_EDIT_DENIED"],
    ["namespace", "Editable heading", "COMPLEX_PARAGRAPH_EDIT_DENIED"],
  ])("rejects a paragraph containing %s", (variant, expected_text, reason) => withWorkspace(async (root, ws) => {
    setWriteConsent(ws.id, true);
    const file = path.join(root, doc);
    runPython(modifyZip, fixture, file, variant);
    const error = await unchanged(file, () => edit(ws, [{ ...heading(), expected_text }], sha(fs.readFileSync(file))), "DOCUMENT_EDIT_UNSUPPORTED");
    expect(error.message).toContain(reason);
    expect(workDirs()).toEqual([]);
  }));
});

const compareParts = [
  "import sys, zipfile",
  "with zipfile.ZipFile(sys.argv[1]) as a, zipfile.ZipFile(sys.argv[2]) as b:",
  "    assert set(a.namelist()) == set(b.namelist()), 'ZIP entry set changed'",
  "    for name in a.namelist():",
  "        if name != 'word/document.xml':",
  "            assert a.read(name) == b.read(name), 'Changed part: ' + name",
].join("\n");

describe.skipIf(!pythonAvailable || !wordAvailable)("DOCX edit success (需要 Python+lxml，可用 C2C_PYTHON_PATH 指定；需要 Windows + Microsoft Word)", () => {
  it("edits only the target paragraph, preserves other parts and rejects a stale hash", () => withWorkspace(async (root, ws) => {
    setWriteConsent(ws.id, true);
    const file = path.join(root, doc);
    expect(sha(fs.readFileSync(file))).toBe(fixtureSha);
    const before = await readDocument(ws, doc);
    const dirs = workDirs();
    try {
      const result = await edit(ws);
      const actualSha = sha(fs.readFileSync(file));
      expect(result).toMatchObject({ path: doc, action: "edit", previousSha256: fixtureSha, sha256: actualSha });
      expect(actualSha).not.toBe(fixtureSha);
      const after = await readDocument(ws, doc);
      expect(after.sha256).toBe(actualSha);
      expect(after.blocks).toHaveLength(3);
      expect(after.blocks[0]).toMatchObject({ id: "p:0", text: "New heading" });
      expect(after.blocks.slice(1)).toEqual(before.blocks.slice(1));
      runPython(compareParts, fixture, file);
      await unchanged(file, () => edit(ws, [heading("Another heading")], fixtureSha), "HASH_MISMATCH");
    } finally {
      expect(workDirs()).toEqual(dirs);
    }
  }), 120000);
});

describe.skipIf(!pythonAvailable || !wordAvailable || !popplerAvailable)("DOCX page rendering (需要 Python+lxml，可用 C2C_PYTHON_PATH 指定；需要 Windows + Microsoft Word；需要 Poppler pdftoppm)", () => {
  it("renders page one as a PNG and removes temporary files", () => withWorkspace(async (_root, ws) => {
    const dirs = workDirs();
    try {
      const image = await documentPage(ws, doc, fixtureSha, 1);
      expect(image.mimeType).toBe("image/png");
      const bytes = Buffer.from(image.data, "base64");
      expect(bytes.subarray(0, 4).toString("hex")).toBe("89504e47");
      expect(bytes.length).toBeGreaterThan(1000);
    } finally {
      expect(workDirs()).toEqual(dirs);
    }
  }), 120000);

  it("rejects a nonexistent page and removes temporary files", () => withWorkspace(async (_root, ws) => {
    const dirs = workDirs();
    try {
      await rejection(() => documentPage(ws, doc, fixtureSha, 99));
    } finally {
      expect(workDirs()).toEqual(dirs);
    }
  }), 120000);
});
