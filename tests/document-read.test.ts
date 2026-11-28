import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDocument, documentImage } from "../src/documents/docx.js";
import { Workspace, WorkspaceError } from "../src/workspace/manager.js";
import { cleanup, makeTmpDir, write } from "./helpers.js";

const python = process.env.C2C_PYTHON_PATH || "python";
const available = spawnSync(python, ["-I", "-c", "import lxml.etree"], { windowsHide: true }).status === 0;
const fixture = fileURLToPath(new URL("./fixtures/document.docx", import.meta.url));
const fixtureSha = "70e5032de45b5d4a41356746801d642f56278f24e8c59a8d48a98234ff4a69f8";
const imageSha = "2142f54f2bd88700b1fdf7eb233fb97568eaba7a4e1d5faa03a8993eaa320b5a";
const imageId = "word/media/image1.png";
const formulaWarning = "Math tokens are not a faithful formula conversion; inspect rendered pages.";
const doc = "document.docx";

let root: string;
let ws: Workspace;
beforeEach(() => {
  root = makeTmpDir("document-read");
  fs.copyFileSync(fixture, path.join(root, doc));
  ws = new Workspace(root);
});
afterEach(() => cleanup(root));

async function expectWorkspaceError(action: () => Promise<unknown>, code: string): Promise<void> {
  let caught: unknown;
  try {
    await action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(WorkspaceError);
  expect(caught).toMatchObject({ code });
  expect((caught as Error).message).not.toContain(root);
}

const modifyZip = [
  "import sys, zipfile",
  "src, dst, variant = sys.argv[1:]",
  "with zipfile.ZipFile(src) as z:",
  "    entries = {i.filename: z.read(i) for i in z.infolist()}",
  "name = 'word/document.xml'",
  "if variant == 'utf16-dtd':",
  "    xml = '<?xml version=\"1.0\" encoding=\"UTF-16\"?><!DOCTYPE w:document [<!ENTITY example \"test\">]><w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body><w:p><w:r><w:t>&example;</w:t></w:r></w:p></w:body></w:document>'",
  "    entries[name] = xml.encode('utf-16')",
  "elif variant == 'drive-path':",
  "    entries['C:evil.xml'] = b'<x/>'",
  "elif variant == 'case-duplicate':",
  "    entries['word/Document.xml'] = entries[name]",
  "elif variant == 'external-rels':",
  "    rel = 'word/_rels/document.xml.rels'",
  "    entries.pop(rel, None)",
  "    entries['word/_rels/document.xml.RELS'] = b'<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink\" Target=\"https://example.invalid/\" TargetMode=\"External\"/></Relationships>'",
  "elif variant == 'vba':",
  "    entries['word/vbaProject.bin'] = b'test fixture marker'",
  "elif variant == 'field':",
  "    entries[name] = b'<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body><w:p><w:r><w:instrText>TEST</w:instrText></w:r></w:p></w:body></w:document>'",
  "else:",
  "    raise ValueError('Unknown test variant')",
  "with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED) as z:",
  "    for name, data in entries.items():",
  "        z.writestr(name, data)",
].join("\n");

describe.skipIf(!available)("DOCX reading (需要 Python+lxml，可用 C2C_PYTHON_PATH 指定)", () => {
  it("returns paragraph, table, formula, image metadata and warnings", async () => {
    const result = await readDocument(ws, doc);
    expect(result).toMatchObject({
      path: doc, sha256: fixtureSha, offset: 0, totalBlocks: 3, nextOffset: null,
    });
    expect(result.blocks).toHaveLength(3);
    expect(result.blocks[0]).toEqual({
      type: "paragraph", id: "p:0", text: "Editable heading", formulas: [], images: [],
    });
    expect(result.blocks[1]).toEqual({
      type: "table", rows: [[{
        paragraphs: [{ id: "p:1", text: "Table value", formulas: [], images: [] }],
        properties: expect.stringContaining("<w:tcPr"),
      }]],
    });
    expect(result.blocks[2]).toEqual({
      type: "paragraph", id: "p:2", text: "1x", images: [],
      formulas: [{ xml: expect.stringContaining("<m:oMath"), tokens: "1x", visualRequired: true }],
    });
    expect(result.images).toEqual([{ id: imageId, sizeBytes: 67, sha256: imageSha }]);
    expect(result.images[0]).not.toHaveProperty("data");
    expect(result.warnings).toContain(formulaWarning);
  });

  it("paginates body blocks and returns an empty page beyond the end", async () => {
    const table = await readDocument(ws, doc, 1, 1);
    expect(table).toMatchObject({ offset: 1, nextOffset: 2, totalBlocks: 3 });
    expect(table.blocks).toHaveLength(1);
    expect(table.blocks[0]).toMatchObject({ type: "table" });
    const first = await readDocument(ws, doc, 0, 1);
    expect(first).toMatchObject({ offset: 0, nextOffset: 1, totalBlocks: 3 });
    expect(first.blocks).toHaveLength(1);
    expect(first.blocks[0]).toMatchObject({ id: "p:0" });
    const past = await readDocument(ws, doc, 10, 1);
    expect(past).toMatchObject({ offset: 10, blocks: [], nextOffset: null, totalBlocks: 3 });
  });

  it("returns actual embedded PNG bytes with the expected hash", async () => {
    const image = await documentImage(ws, doc, fixtureSha, imageId);
    expect(image.mimeType).toBe("image/png");
    const bytes = Buffer.from(image.data, "base64");
    expect(bytes.subarray(0, 4).toString("hex")).toBe("89504e47");
    expect(bytes.length).toBe(67);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(imageSha);
  });

  it("rejects an unknown embedded image ID", async () => {
    await expectWorkspaceError(() => documentImage(ws, doc, fixtureSha, "word/media/missing.png"), "IMAGE_NOT_FOUND");
  });

  it.each([
    ["UTF-16 DTD and entity", "utf16-dtd", "UNSAFE_XML"],
    ["drive-letter ZIP entry", "drive-path", "UNSAFE_ZIP_PATH"],
    ["case-insensitive duplicate ZIP entry", "case-duplicate", "DUPLICATE_ZIP_ENTRY"],
    ["uppercase relationship with external target", "external-rels", "EXTERNAL_RELATIONSHIP"],
    ["VBA project", "vba", "ACTIVE_OR_EMBEDDED_OBJECT"],
    ["Word instruction field", "field", "DOCUMENT_FIELDS_UNSUPPORTED"],
  ])("rejects %s without leaking the workspace path", async (_label, variant, reason) => {
    const rel = variant + ".docx";
    const generated = spawnSync(python, ["-I", "-c", modifyZip, fixture, path.join(root, rel), variant], {
      encoding: "utf8", windowsHide: true,
    });
    expect(generated.error).toBeUndefined();
    expect(generated.status, generated.stderr).toBe(0);
    let caught: unknown;
    try {
      await readDocument(ws, rel);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(WorkspaceError);
    expect(caught).toMatchObject({ code: "DOCUMENT_REJECTED" });
    expect((caught as Error).message).toContain(reason);
    expect((caught as Error).message).not.toContain(root);
  });
});

describe("DOCX read preconditions without external dependencies", () => {
  it("rejects a mismatched source hash before parsing", async () => {
    await expectWorkspaceError(() => documentImage(ws, doc, "0".repeat(64), imageId), "HASH_MISMATCH");
  });

  it("rejects a non-DOCX path", async () => {
    write(root, "note.txt", "plain text");
    await expectWorkspaceError(() => readDocument(ws, "note.txt"), "UNSUPPORTED_DOCUMENT");
  });

  it("reports a missing DOCX file", async () => {
    await expectWorkspaceError(() => readDocument(ws, "missing.docx"), "FILE_NOT_FOUND");
  });

  it("reports a missing Python executable and restores the environment", async () => {
    const previous = process.env.C2C_PYTHON_PATH;
    const missing = path.join(root, "missing-python");
    expect(fs.existsSync(missing)).toBe(false);
    process.env.C2C_PYTHON_PATH = missing;
    try {
      const result = readDocument(ws, doc);
      await expect(result).rejects.toBeInstanceOf(WorkspaceError);
      await expect(result).rejects.toMatchObject({ code: "DOCUMENT_PYTHON_UNAVAILABLE" });
    } finally {
      if (previous === undefined) delete process.env.C2C_PYTHON_PATH;
      else process.env.C2C_PYTHON_PATH = previous;
    }
  });
});
