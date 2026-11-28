import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startBridge, type Bridge } from "../src/bridge/server.js";
import { Workspace, WorkspaceError } from "../src/workspace/manager.js";
import { appendFile, createFile, deleteFile, editFile, writeFile, MAX_WRITE_BYTES } from "../src/workspace/mutation.js";
import { DEFAULT_SCOPES, READ_ONLY_SCOPES, filterScopes } from "../src/auth/store.js";
import { addWorkspace, removeWorkspace } from "../src/hub/registry.js";
import { clearWriteConsent, readWriteConsent, setWriteConsent } from "../src/config/write-consent.js";
import { getStateDir } from "../src/config/paths.js";
import { cleanup, isolateStateDir, makeGitRepo, makeTmpDir, write } from "./helpers.js";

const sha = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof WorkspaceError) return error.code;
    throw error;
  }
  return "NO_ERROR";
}

/** Names of every entry under dir, recursively, ignoring .git. */
function listAll(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .filter((rel) => !rel.startsWith(".git/"))
    .sort();
}

describe("write operations", () => {
  let root: string;
  let stateDir: string;
  let ws: Workspace;

  beforeEach(() => {
    stateDir = isolateStateDir();
    root = makeTmpDir("mutation");
    write(root, "src/a.ts", "const a = 1;\nconst b = 2;\n");
    write(root, ".env", "SECRET=1\n");
    fs.mkdirSync(path.join(root, ".git"));
    write(root, ".git/config", "[core]\n");
    write(root, ".c2cignore", "private/\n");
    ws = new Workspace(root);
    setWriteConsent(ws.id, true); // the local user approved remote writes; later tests withdraw it
  });

  afterEach(() => {
    cleanup(root);
    cleanup(stateDir);
    delete process.env.C2C_STATE_DIR;
  });

  it("create_file creates a new file and never creates directories", () => {
    const result = createFile(ws, "src/new.ts", "export {};\n");
    expect(result).toMatchObject({ path: "src/new.ts", action: "create", previousSha256: null, sha256: sha("export {};\n") });
    expect(fs.readFileSync(path.join(root, "src/new.ts"), "utf8")).toBe("export {};\n");

    expect(codeOf(() => createFile(ws, "src/new.ts", "x"))).toBe("FILE_EXISTS");
    expect(fs.readFileSync(path.join(root, "src/new.ts"), "utf8")).toBe("export {};\n");

    expect(codeOf(() => createFile(ws, "missing-dir/x.ts", "x"))).toBe("PARENT_NOT_FOUND");
    expect(fs.existsSync(path.join(root, "missing-dir"))).toBe(false);
  });

  it("write_file replaces content only with the current hash and leaves no temp file", () => {
    const file = path.join(root, "src/a.ts");
    const before = fs.readFileSync(file);
    const result = writeFile(ws, "src/a.ts", "const a = 9;\n", sha(before));
    expect(result).toMatchObject({ action: "write", previousSha256: sha(before), sha256: sha("const a = 9;\n") });
    expect(fs.readFileSync(file, "utf8")).toBe("const a = 9;\n");
    expect(listAll(root).some((name) => name.includes(".c2c-tmp-"))).toBe(false);
  });

  it("rejects a stale or wrong hash and changes nothing", () => {
    const file = path.join(root, "src/a.ts");
    const before = fs.readFileSync(file);
    for (const run of [
      () => writeFile(ws, "src/a.ts", "x", sha("something else")),
      () => editFile(ws, "src/a.ts", "const a = 1;", "const a = 5;", sha("something else")),
      () => appendFile(ws, "src/a.ts", "more\n", sha("something else")),
      () => deleteFile(ws, "src/a.ts", sha("something else")),
    ]) {
      expect(codeOf(run)).toBe("HASH_MISMATCH");
    }
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    expect(listAll(root).some((name) => name.includes(".c2c-tmp-"))).toBe(false);
  });

  it("accepts an upper-case hash", () => {
    const before = fs.readFileSync(path.join(root, "src/a.ts"));
    writeFile(ws, "src/a.ts", "ok\n", sha(before).toUpperCase());
    expect(fs.readFileSync(path.join(root, "src/a.ts"), "utf8")).toBe("ok\n");
  });

  it("edit_file replaces exactly one match and refuses none or several", () => {
    const file = path.join(root, "src/a.ts");
    const before = fs.readFileSync(file);
    expect(codeOf(() => editFile(ws, "src/a.ts", "nope", "x", sha(before)))).toBe("EDIT_NO_MATCH");
    expect(codeOf(() => editFile(ws, "src/a.ts", "const", "let", sha(before)))).toBe("EDIT_AMBIGUOUS");
    expect(codeOf(() => editFile(ws, "src/a.ts", "", "let", sha(before)))).toBe("EDIT_NO_MATCH");
    expect(fs.readFileSync(file).equals(before)).toBe(true);

    const result = editFile(ws, "src/a.ts", "const b = 2;", "const b = 3;", sha(before));
    expect(result.action).toBe("edit");
    expect(fs.readFileSync(file, "utf8")).toBe("const a = 1;\nconst b = 3;\n");
  });

  it("edit_file keeps CRLF files consistent and preserves a BOM", () => {
    write(root, "win.txt", "﻿one\r\ntwo\r\nthree\r\n");
    const before = fs.readFileSync(path.join(root, "win.txt"));
    editFile(ws, "win.txt", "one\ntwo", "uno\ndos", sha(before));
    expect(fs.readFileSync(path.join(root, "win.txt"), "utf8")).toBe("﻿uno\r\ndos\r\nthree\r\n");
  });

  it("append_file adds text and delete_file removes one regular file", () => {
    const before = fs.readFileSync(path.join(root, "src/a.ts"));
    const appended = appendFile(ws, "src/a.ts", "// end\n", sha(before));
    expect(appended.action).toBe("append");
    const after = fs.readFileSync(path.join(root, "src/a.ts"));
    expect(after.toString("utf8")).toBe("const a = 1;\nconst b = 2;\n// end\n");

    const deleted = deleteFile(ws, "src/a.ts", sha(after));
    expect(deleted).toMatchObject({ action: "delete", sha256: null, sizeBytes: 0, previousSha256: sha(after) });
    expect(fs.existsSync(path.join(root, "src/a.ts"))).toBe(false);
  });

  it("delete_file refuses directories and missing files; binary files can be deleted but not edited", () => {
    expect(codeOf(() => deleteFile(ws, "src", sha("x")))).toBe("NOT_A_FILE");
    expect(codeOf(() => deleteFile(ws, "src/none.ts", sha("x")))).toBe("FILE_NOT_FOUND");
    expect(fs.existsSync(path.join(root, "src"))).toBe(true);

    const binary = Buffer.from([0x89, 0x50, 0x00, 0x01]);
    fs.writeFileSync(path.join(root, "blob.bin"), binary);
    expect(codeOf(() => writeFile(ws, "blob.bin", "text", sha(binary)))).toBe("BINARY_FILE");
    expect(codeOf(() => appendFile(ws, "blob.bin", "text", sha(binary)))).toBe("BINARY_FILE");
    deleteFile(ws, "blob.bin", sha(binary));
    expect(fs.existsSync(path.join(root, "blob.bin"))).toBe(false);
  });

  it("refuses non-UTF-8 files, NUL content and oversized content", () => {
    const latin1 = Buffer.from([0x63, 0xe9, 0x0a]);
    fs.writeFileSync(path.join(root, "latin1.txt"), latin1);
    expect(codeOf(() => editFile(ws, "latin1.txt", "c", "d", sha(latin1)))).toBe("INVALID_TEXT");
    expect(codeOf(() => createFile(ws, "zero.txt", "a\0b"))).toBe("INVALID_TEXT");
    expect(codeOf(() => createFile(ws, "big.txt", "x".repeat(MAX_WRITE_BYTES + 1)))).toBe("CONTENT_TOO_LARGE");
    expect(fs.existsSync(path.join(root, "zero.txt"))).toBe(false);
    expect(fs.existsSync(path.join(root, "big.txt"))).toBe(false);
  });

  it("refuses protected, sensitive and escaping paths without touching anything", () => {
    const snapshot = listAll(root);
    const contents = Object.fromEntries(snapshot.map((rel) => [rel, fs.readFileSync(path.join(root, rel), "utf8")]));
    const cases: [string, string][] = [
      [".git/config", "WRITE_PROTECTED_PATH"],
      [".git/hooks/pre-commit", "WRITE_PROTECTED_PATH"],
      [".c2c.json", "WRITE_PROTECTED_PATH"],
      [".c2cignore", "WRITE_PROTECTED_PATH"],
      [".GIT/config", "WRITE_PROTECTED_PATH"],
      [".env", "ACCESS_DENIED_SENSITIVE_FILE"],
      ["../outside.txt", "PATH_OUTSIDE_WORKSPACE"],
      ["src/../../outside.txt", "PATH_OUTSIDE_WORKSPACE"],
      [".", "WRITE_PROTECTED_PATH"],
    ];
    for (const [requested, code] of cases) {
      expect(codeOf(() => createFile(ws, requested, "x")), `create ${requested}`).toBe(code);
      expect(codeOf(() => writeFile(ws, requested, "x", sha("x"))), `write ${requested}`).toBe(code);
      expect(codeOf(() => deleteFile(ws, requested, sha("x"))), `delete ${requested}`).toBe(code);
    }
    expect(listAll(root)).toEqual(snapshot);
    for (const rel of snapshot) expect(fs.readFileSync(path.join(root, rel), "utf8")).toBe(contents[rel]);
    expect(fs.existsSync(path.join(path.dirname(root), "outside.txt"))).toBe(false);
  });

  it("refuses a symlink that points outside the workspace", () => {
    const outside = makeTmpDir("outside");
    try {
      fs.writeFileSync(path.join(outside, "victim.txt"), "keep\n");
      try {
        fs.symlinkSync(outside, path.join(root, "link"), "junction");
      } catch {
        return; // symlinks unavailable on this machine
      }
      expect(codeOf(() => writeFile(ws, "link/victim.txt", "pwned", sha("keep\n")))).toBe("PATH_OUTSIDE_WORKSPACE");
      expect(codeOf(() => createFile(ws, "link/new.txt", "pwned"))).toBe("PATH_OUTSIDE_WORKSPACE");
      expect(fs.readFileSync(path.join(outside, "victim.txt"), "utf8")).toBe("keep\n");
      expect(fs.existsSync(path.join(outside, "new.txt"))).toBe(false);
    } finally {
      cleanup(outside);
    }
  });

  it("is switched off per project by .c2c.json allowWrite=false", () => {
    write(root, ".c2c.json", JSON.stringify({ allowWrite: false }));
    const locked = new Workspace(root);
    expect(codeOf(() => createFile(locked, "src/new.ts", "x"))).toBe("WRITE_DISABLED");
    expect(codeOf(() => writeFile(locked, "src/a.ts", "x", sha("x")))).toBe("WRITE_DISABLED");
    expect(fs.existsSync(path.join(root, "src/new.ts"))).toBe(false);
  });

  it("treats any non-true allowWrite value as off (fail closed)", () => {
    for (const value of ["false", 0, null, "no"]) {
      write(root, ".c2c.json", JSON.stringify({ allowWrite: value }));
      expect(codeOf(() => createFile(new Workspace(root), "src/x.ts", "x")), String(value)).toBe("WRITE_DISABLED");
    }
    write(root, ".c2c.json", JSON.stringify({ allowWrite: true }));
    expect(createFile(new Workspace(root), "src/x.ts", "x").action).toBe("create");
  });

  /** One call per write tool, all aimed at files that exist (or would be created) in `root`. */
  function writeCalls(target: Workspace): Array<[string, () => unknown]> {
    const hash = sha(fs.readFileSync(path.join(root, "src/a.ts")));
    return [
      ["create_file", () => createFile(target, "src/new.ts", "x")],
      ["write_file", () => writeFile(target, "src/a.ts", "x", hash)],
      ["edit_file", () => editFile(target, "src/a.ts", "const a", "let a", hash)],
      ["append_file", () => appendFile(target, "src/a.ts", "x", hash)],
      ["delete_file", () => deleteFile(target, "src/a.ts", hash)],
    ];
  }

  const consentPath = (id: string): string => path.join(getStateDir(), "write-consent", `${id}.json`);

  it("refuses every write tool until the user approves, whatever the record looks like", () => {
    const states: Array<[string, () => void]> = [
      ["never asked", () => clearWriteConsent(ws.id)],
      ["declined or revoked", () => setWriteConsent(ws.id, false)],
      ["corrupt record", () => write(stateDir, `write-consent/${ws.id}.json`, "not json")],
      ["record of the wrong shape", () => write(stateDir, `write-consent/${ws.id}.json`, JSON.stringify({ enabled: "yes" }))],
      ["unreadable record", () => fs.mkdirSync(consentPath(ws.id), { recursive: true })],
    ];
    const before = fs.readFileSync(path.join(root, "src/a.ts"));
    for (const [label, arrange] of states) {
      fs.rmSync(consentPath(ws.id), { recursive: true, force: true });
      arrange();
      for (const [tool, call] of writeCalls(ws)) {
        expect(codeOf(call), `${label}: ${tool}`).toBe("WRITE_NOT_ENABLED");
      }
      expect(fs.readFileSync(path.join(root, "src/a.ts")).equals(before), label).toBe(true);
      expect(fs.existsSync(path.join(root, "src/new.ts")), label).toBe(false);
    }
  });

  it("applies approval and revocation on the next call, without rebuilding the Workspace", () => {
    expect(createFile(ws, "src/one.ts", "1").action).toBe("create");
    setWriteConsent(ws.id, false);
    expect(codeOf(() => createFile(ws, "src/two.ts", "2"))).toBe("WRITE_NOT_ENABLED");
    expect(fs.existsSync(path.join(root, "src/two.ts"))).toBe(false);
    setWriteConsent(ws.id, true);
    expect(createFile(ws, "src/two.ts", "2").action).toBe("create");
  });

  it("keeps approval per workspace", () => {
    const other = makeTmpDir("mutation-other");
    try {
      const otherWs = new Workspace(other);
      expect(codeOf(() => createFile(otherWs, "x.txt", "x"))).toBe("WRITE_NOT_ENABLED");
      expect(createFile(ws, "src/mine.ts", "x").action).toBe("create");
      expect(fs.existsSync(path.join(other, "x.txt"))).toBe(false);
    } finally {
      cleanup(other);
    }
  });

  it("lets the project veto win over an approval", () => {
    expect(readWriteConsent(ws.id).state).toBe("enabled");
    write(root, ".c2c.json", JSON.stringify({ allowWrite: false }));
    expect(codeOf(() => createFile(new Workspace(root), "src/x.ts", "x"))).toBe("WRITE_DISABLED");
  });

  it("starts a re-registered project with writes off", () => {
    const entry = addWorkspace(root, { name: "m" }).workspace;
    setWriteConsent(entry.id, true);
    expect(addWorkspace(root, { name: "m" }).created).toBe(false);
    expect(readWriteConsent(entry.id).state).toBe("enabled"); // adding again changes nothing
    removeWorkspace("m");
    expect(readWriteConsent(entry.id).state).toBe("unset");
    setWriteConsent(entry.id, true); // an approval left over from before the project was registered
    addWorkspace(root, { name: "m" });
    expect(readWriteConsent(entry.id).state).toBe("unset");
  });

  it("never lets a malformed id name a file: reads fail closed and writes throw", () => {
    for (const bad of ["../x", "", "ABCDEF123456", "abc"]) {
      expect(readWriteConsent(bad).state, bad).toBe("unreadable");
      expect(() => setWriteConsent(bad, true), bad).toThrow();
    }
    expect(fs.existsSync(path.join(stateDir, "x.json"))).toBe(false);
    expect(fs.existsSync(path.join(stateDir, "write-consent", "x.json"))).toBe(false);
  });

  it.runIf(process.platform === "win32")("refuses NTFS alias spellings of protected paths", () => {
    for (const requested of [".git::$INDEX_ALLOCATION/x", ".git./config", "src/CON", "a.txt:stream"]) {
      expect(codeOf(() => createFile(ws, requested, "x")), requested).toBe("INVALID_PATH");
    }
  });

  it("read_file exposes the sha256 that the write tools expect", async () => {
    const read = await ws.readFile("src/a.ts");
    expect(read.sha256).toBe(sha(fs.readFileSync(path.join(root, "src/a.ts"))));
    writeFile(ws, "src/a.ts", "next\n", read.sha256!);
    expect((await ws.readFile("src/a.ts")).sha256).toBe(sha("next\n"));
  });
});

describe("scopes", () => {
  it("grants write by default but never by accident", () => {
    expect(filterScopes(undefined)).toEqual([...DEFAULT_SCOPES]);
    expect(filterScopes("")).toContain("workspace.write");
    expect(filterScopes("workspace.read workspace.write")).toEqual(["workspace.read", "workspace.write"]);
    expect(filterScopes("workspace.read git.read")).not.toContain("workspace.write");
    // only unknown scopes asked for: fall back to read-only, not to everything
    expect(filterScopes("bogus other")).toEqual([...READ_ONLY_SCOPES]);
    expect(READ_ONLY_SCOPES).not.toContain("workspace.write");
  });
});

describe("write tools over MCP", () => {
  let root: string;
  let stateDir: string;
  let bridge: Bridge;
  let writer: Client;
  let reader: Client;

  const text = (result: { content?: unknown }): string => (result.content as { text: string }[])?.[0]?.text ?? "";

  async function connect(token: string): Promise<Client> {
    const client = new Client({ name: "write-test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${bridge.localBaseUrl()}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      })
    );
    return client;
  }

  beforeAll(async () => {
    stateDir = isolateStateDir();
    root = makeTmpDir("mcp-write");
    makeGitRepo(root);
    setWriteConsent(new Workspace(root).id, true);
    bridge = await startBridge({
      workspaceRoot: root,
      port: 0,
      persistRuntime: false,
      authStoreFile: path.join(makeTmpDir("auth"), "store.json"),
    });
    const readScopes = ["workspace.read", "workspace.search", "git.read", "execution.read"];
    writer = await connect(bridge.authStore.issueTokens({ clientId: "w", scopes: [...readScopes, "workspace.write"] }).accessToken);
    reader = await connect(bridge.authStore.issueTokens({ clientId: "r", scopes: readScopes }).accessToken);
  });

  afterAll(async () => {
    await writer.close();
    await reader.close();
    await bridge.close();
    cleanup(root);
    cleanup(stateDir);
    delete process.env.C2C_STATE_DIR;
  });

  it("round-trips read_file sha256 into edit_file", async () => {
    const read = await writer.callTool({ name: "read_file", arguments: { path: "hello.txt" } });
    const { sha256 } = JSON.parse(text(read)) as { sha256: string };
    const edit = await writer.callTool({
      name: "edit_file",
      arguments: { path: "hello.txt", old_string: "Hello", new_string: "Howdy", expected_sha256: sha256 },
    });
    expect(edit.isError).toBeFalsy();
    expect(edit.structuredContent).toMatchObject({ action: "edit", previousSha256: sha256 });
    expect(fs.readFileSync(path.join(root, "hello.txt"), "utf8")).toBe("Howdy from Codex with ChatGPT!\n");
  });

  it("creates, appends to and deletes a file over MCP", async () => {
    const created = await writer.callTool({ name: "create_file", arguments: { path: "mcp-new.txt", content: "one\n" } });
    expect(created.isError).toBeFalsy();
    const first = (created.structuredContent as { sha256: string }).sha256;
    const appended = await writer.callTool({
      name: "append_file",
      arguments: { path: "mcp-new.txt", content: "two\n", expected_sha256: first },
    });
    expect(appended.isError).toBeFalsy();
    expect(fs.readFileSync(path.join(root, "mcp-new.txt"), "utf8")).toBe("one\ntwo\n");
    const second = (appended.structuredContent as { sha256: string }).sha256;
    const removed = await writer.callTool({ name: "delete_file", arguments: { path: "mcp-new.txt", expected_sha256: second } });
    expect(removed.isError).toBeFalsy();
    expect(fs.existsSync(path.join(root, "mcp-new.txt"))).toBe(false);
  });

  it("reports a raw file-system failure without leaking local paths", async () => {
    fs.mkdirSync(path.join(root, "locked-dir"));
    const result = await writer.callTool({ name: "create_file", arguments: { path: "locked-dir", content: "x" } });
    expect(result.isError).toBe(true);
    expect(text(result)).not.toContain(root);
  });

  it("a token without workspace.write is refused and the file is unchanged", async () => {
    const before = fs.readFileSync(path.join(root, "hello.txt"));
    const calls: [string, Record<string, unknown>][] = [
      ["create_file", { path: "nope.txt", content: "x" }],
      ["write_file", { path: "hello.txt", content: "x", expected_sha256: sha(before) }],
      ["edit_file", { path: "hello.txt", old_string: "Howdy", new_string: "x", expected_sha256: sha(before) }],
      ["append_file", { path: "hello.txt", content: "x", expected_sha256: sha(before) }],
      ["delete_file", { path: "hello.txt", expected_sha256: sha(before) }],
    ];
    for (const [name, args] of calls) {
      const result = await reader.callTool({ name, arguments: args });
      expect(result.isError, name).toBe(true);
      expect(JSON.parse(text(result)).error, name).toBe("INSUFFICIENT_SCOPE");
    }
    expect(fs.readFileSync(path.join(root, "hello.txt")).equals(before)).toBe(true);
    expect(fs.existsSync(path.join(root, "nope.txt"))).toBe(false);
  });

  it("returns tool errors with codes for bad hashes and protected paths", async () => {
    const stale = await writer.callTool({
      name: "write_file",
      arguments: { path: "hello.txt", content: "x", expected_sha256: sha("stale") },
    });
    expect(JSON.parse(text(stale)).error).toBe("HASH_MISMATCH");

    const protectedPath = await writer.callTool({ name: "create_file", arguments: { path: ".c2cignore", content: "" } });
    expect(JSON.parse(text(protectedPath)).error).toBe("WRITE_PROTECTED_PATH");
    expect(fs.existsSync(path.join(root, ".c2cignore"))).toBe(false);

    const badHash = await writer.callTool({
      name: "write_file",
      arguments: { path: "hello.txt", content: "x", expected_sha256: "not-a-hash" },
    });
    expect(badHash.isError).toBe(true);
  });

  it("refuses a write-scoped token until the user approves, and honors a revoke at once", async () => {
    const id = new Workspace(root).id;
    const before = fs.readFileSync(path.join(root, "hello.txt"));
    setWriteConsent(id, false);
    try {
      const calls: [string, Record<string, unknown>][] = [
        ["create_file", { path: "unapproved.txt", content: "x" }],
        ["write_file", { path: "hello.txt", content: "x", expected_sha256: sha(before) }],
        ["edit_file", { path: "hello.txt", old_string: "Hello", new_string: "x", expected_sha256: sha(before) }],
        ["append_file", { path: "hello.txt", content: "x", expected_sha256: sha(before) }],
        ["delete_file", { path: "hello.txt", expected_sha256: sha(before) }],
      ];
      for (const [name, args] of calls) {
        const result = await writer.callTool({ name, arguments: args });
        expect(result.isError, name).toBe(true);
        expect(JSON.parse(text(result)).error, name).toBe("WRITE_NOT_ENABLED");
        expect(text(result), name).not.toContain(root);
      }
      expect(fs.readFileSync(path.join(root, "hello.txt")).equals(before)).toBe(true);
      expect(fs.existsSync(path.join(root, "unapproved.txt"))).toBe(false);
    } finally {
      setWriteConsent(id, true);
    }
    const again = await writer.callTool({ name: "create_file", arguments: { path: "approved-again.txt", content: "x" } });
    expect(again.isError).toBeFalsy();
    fs.rmSync(path.join(root, "approved-again.txt"));
  });

  it("does not expose a test runner", async () => {
    const { tools } = await writer.listTools();
    expect(tools.map((tool) => tool.name)).not.toContain("run_tests");
  });
});

describe("write tools in hub mode", () => {
  let stateDir: string;
  let open: string;
  let locked: string;
  let unapproved: string;
  let bridge: Bridge;
  let client: Client;

  const text = (result: { content?: unknown }): string => (result.content as { text: string }[])?.[0]?.text ?? "";

  beforeAll(async () => {
    stateDir = isolateStateDir();
    open = makeTmpDir("hub-open");
    locked = makeTmpDir("hub-locked");
    write(open, "f.txt", "open\n");
    write(locked, "f.txt", "locked\n");
    write(locked, ".c2c.json", JSON.stringify({ allowWrite: false }));
    unapproved = makeTmpDir("hub-unapproved");
    write(unapproved, "f.txt", "unapproved\n");
    const openId = addWorkspace(open, { name: "open" }).workspace.id;
    const lockedId = addWorkspace(locked, { name: "locked" }).workspace.id;
    addWorkspace(unapproved, { name: "unapproved" });
    setWriteConsent(openId, true);
    setWriteConsent(lockedId, true); // approved, but the project's own veto still applies
    const { hubRoot } = await import("../src/hub/registry.js");
    bridge = await startBridge({
      workspaceRoot: hubRoot(),
      port: 0,
      persistRuntime: false,
      authStoreFile: path.join(makeTmpDir("hub-auth"), "store.json"),
    });
    const token = bridge.authStore.issueTokens({
      clientId: "hub-writer",
      scopes: ["workspace.read", "workspace.write"],
    }).accessToken;
    client = new Client({ name: "hub-write", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${bridge.localBaseUrl()}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      })
    );
  });

  afterAll(async () => {
    await client.close();
    await bridge.close();
    for (const dir of [open, locked, unapproved, stateDir]) cleanup(dir);
    delete process.env.C2C_STATE_DIR;
  });

  it("writes only in workspaces the user approved, and a revoke applies at once", async () => {
    const refused = await client.callTool({
      name: "create_file",
      arguments: { workspace: "unapproved", path: "new.txt", content: "x" },
    });
    expect(JSON.parse(text(refused)).error).toBe("WRITE_NOT_ENABLED");
    expect(fs.existsSync(path.join(unapproved, "new.txt"))).toBe(false);

    const { workspace } = addWorkspace(unapproved, { name: "unapproved" });
    setWriteConsent(workspace.id, true);
    const allowed = await client.callTool({
      name: "create_file",
      arguments: { workspace: "unapproved", path: "new.txt", content: "x" },
    });
    expect(allowed.isError).toBeFalsy();

    setWriteConsent(workspace.id, false); // no restart, no new connection
    const revoked = await client.callTool({
      name: "append_file",
      arguments: { workspace: "unapproved", path: "new.txt", content: "y", expected_sha256: sha("x") },
    });
    expect(JSON.parse(text(revoked)).error).toBe("WRITE_NOT_ENABLED");
    expect(fs.readFileSync(path.join(unapproved, "new.txt"), "utf8")).toBe("x");
  });

  it("checks writes per workspace, not per token", async () => {
    const denied = await client.callTool({
      name: "write_file",
      arguments: { workspace: "locked", path: "f.txt", content: "x", expected_sha256: sha("locked\n") },
    });
    expect(JSON.parse(text(denied)).error).toBe("WRITE_DISABLED");
    expect(fs.readFileSync(path.join(locked, "f.txt"), "utf8")).toBe("locked\n");

    const allowed = await client.callTool({
      name: "write_file",
      arguments: { workspace: "open", path: "f.txt", content: "changed\n", expected_sha256: sha("open\n") },
    });
    expect(allowed.isError).toBeFalsy();
    expect(fs.readFileSync(path.join(open, "f.txt"), "utf8")).toBe("changed\n");
  });
});
