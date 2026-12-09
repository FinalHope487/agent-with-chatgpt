import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startBridge } from "../src/bridge/server.js";
import { Workspace, WorkspaceError } from "../src/workspace/manager.js";
import { defaultPolicy, readExecPolicy, writeExecPolicy, type ExecPolicy } from "../src/execution/policy.js";
import { checkRuns, resetCheckRuns, runCheck, validatePathArgs } from "../src/execution/run.js";
import {
  listRequests,
  resolveRequest,
  submitRequest,
  takeAgentInbox,
  RequestError,
} from "../src/execution/requests.js";
import { readExecutionOutput } from "../src/execution/output.js";
import { cleanup, isolateStateDir, makeGitRepo, makeTmpDir, write } from "./helpers.js";

let stateDir: string;
let root: string;
let ws: Workspace;

const node = process.execPath;

function policyWith(checks: ExecPolicy["checks"], extra: Partial<ExecPolicy> = {}): ExecPolicy {
  return writeExecPolicy(ws.id, { ...defaultPolicy(), enabled: true, checks, ...extra });
}

async function codeOf(fn: () => unknown): Promise<string | undefined> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof WorkspaceError || error instanceof RequestError) return error.code;
    return `other:${String(error)}`;
  }
  return undefined;
}

beforeAll(() => {
  stateDir = isolateStateDir();
  root = makeTmpDir("exec-ws");
  write(root, "scripts/echo.js", "console.log('args:' + process.argv.slice(2).join(','));\nconsole.log('secret-env:' + (process.env.C2C_EXEC_TEST_SECRET ?? 'absent'));\nconsole.log('ci:' + process.env.CI);\nprocess.exit(3);\n");
  write(root, "scripts/long.js", "for (let i = 0; i < 500; i++) console.log('line ' + i);\n");
  write(root, "scripts/slow.js", "setTimeout(() => console.log('slow done'), 1500);\n");
  write(root, "scripts/hang.js", "setTimeout(() => {}, 60000);\n");
  write(root, "tests/a.test.js", "// a\n");
  write(root, ".env", "X=1\n");
  ws = new Workspace(root);
});

afterAll(() => {
  delete process.env.C2C_STATE_DIR;
  cleanup(root);
  cleanup(stateDir);
});

afterEach(() => {
  resetCheckRuns();
  delete process.env.C2C_EXEC_TEST_SECRET;
});

describe("exec policy", () => {
  it("is disabled until written, and a corrupt file reads as disabled", () => {
    const other = new Workspace(makeTmpDir("exec-other"));
    expect(readExecPolicy(other.id)).toEqual(defaultPolicy());
    const file = path.join(stateDir, "exec-policy", `${other.id}.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{not json");
    expect(readExecPolicy(other.id).enabled).toBe(false);
    cleanup(other.root);
  });

  it("drops malformed checks and clamps timeouts", () => {
    const file = path.join(stateDir, "exec-policy", `${ws.id}.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        enabled: true,
        unlisted: "weird",
        checks: { good: { argv: ["x"], timeoutSec: 99999 }, "Bad Name": { argv: ["x"] }, empty: { argv: [] } },
      })
    );
    const policy = readExecPolicy(ws.id);
    expect(Object.keys(policy.checks)).toEqual(["good"]);
    expect(policy.checks.good.timeoutSec).toBe(1800);
    expect(policy.unlisted).toBe("deny");
  });
});

describe("run_check path arguments", () => {
  it("accepts existing workspace paths and refuses everything else", async () => {
    expect(validatePathArgs(ws, ["tests/a.test.js"])).toEqual(["tests/a.test.js"]);
    expect(await codeOf(() => validatePathArgs(ws, [".env"]))).toBe("ACCESS_DENIED_SENSITIVE_FILE");
    expect(await codeOf(() => validatePathArgs(ws, ["../outside.js"]))).toBe("PATH_OUTSIDE_WORKSPACE");
    expect(await codeOf(() => validatePathArgs(ws, ["missing.js"]))).toBe("FILE_NOT_FOUND");
    expect(await codeOf(() => validatePathArgs(ws, ["."]))).toBe("INVALID_ARGUMENT");
    write(root, "odd name&x.js", "");
    expect(await codeOf(() => validatePathArgs(ws, ["odd name&x.js"]))).toBe("INVALID_ARGUMENT");
    expect(await codeOf(() => validatePathArgs(ws, Array(21).fill("tests/a.test.js")))).toBe("INVALID_ARGUMENT");
  });
});

describe("runCheck", () => {
  it("refuses when disabled, unknown, or given paths it does not take", async () => {
    writeExecPolicy(ws.id, { ...defaultPolicy(), checks: { echo: { argv: [node, "scripts/echo.js"], args: "none", timeoutSec: 30 } } });
    expect(await codeOf(() => runCheck(ws, "echo"))).toBe("EXEC_NOT_ENABLED");
    policyWith({ echo: { argv: [node, "scripts/echo.js"], args: "none", timeoutSec: 30 } });
    expect(await codeOf(() => runCheck(ws, "nope"))).toBe("CHECK_NOT_FOUND");
    expect(await codeOf(() => runCheck(ws, "echo", ["tests/a.test.js"]))).toBe("INVALID_ARGUMENT");
  });

  it("runs the registered argv plus validated paths, records the output, and strips C2C_ variables", async () => {
    process.env.C2C_EXEC_TEST_SECRET = "should-not-leak";
    policyWith({ echo: { argv: [node, "scripts/echo.js"], args: "paths", timeoutSec: 30 } });
    const run = await runCheck(ws, "echo", ["tests/a.test.js"]);
    expect(run.status).toBe("finished");
    expect(run.exitCode).toBe(3);
    expect(run.timedOut).toBe(false);
    const output = readExecutionOutput(ws.id, run.outputId!);
    expect(output.ok).toBe(true);
    if (!output.ok) return;
    expect(output.text).toContain("args:tests/a.test.js");
    expect(output.text).toContain("secret-env:absent");
    expect(output.text).toContain("ci:1");
    expect(output.meta.command).toBe("check:echo tests/a.test.js");
  });

  it("keeps the end of long logs", async () => {
    policyWith({ long: { argv: [node, "scripts/long.js"], args: "none", timeoutSec: 30 } });
    const run = await runCheck(ws, "long");
    const output = readExecutionOutput(ws.id, run.outputId!);
    if (!output.ok) throw new Error("output not readable");
    expect(output.text).toContain("line 499");
    expect(output.text).not.toContain("line 0\n");
    expect(output.text).toContain("earlier lines omitted");
  });

  it("returns running when the wait ends first, refuses a second run, then finishes in the background", async () => {
    policyWith({ slow: { argv: [node, "scripts/slow.js"], args: "none", timeoutSec: 30 } });
    const first = await runCheck(ws, "slow", [], { waitMs: 100 });
    expect(first.status).toBe("running");
    expect(await codeOf(() => runCheck(ws, "slow"))).toBe("CHECK_BUSY");
    expect(checkRuns(ws.id).running?.runId).toBe(first.runId);
    await new Promise((r) => setTimeout(r, 4000));
    const { running, recent } = checkRuns(ws.id);
    expect(running).toBeNull();
    expect(recent[0].runId).toBe(first.runId);
    expect(recent[0].status).toBe("finished");
    expect(recent[0].exitCode).toBe(0);
  }, 15000);

  it("kills a check that exceeds its timeout", async () => {
    policyWith({ hang: { argv: [node, "scripts/hang.js"], args: "none", timeoutSec: 1 } });
    const run = await runCheck(ws, "hang");
    expect(run.status).toBe("finished");
    expect(run.timedOut).toBe(true);
    const output = readExecutionOutput(ws.id, run.outputId!);
    if (!output.ok) throw new Error("output not readable");
    expect(output.text).toContain("timeout");
  }, 15000);
});

describe("command requests", () => {
  it("denies and records when execution is off or the mode is deny", () => {
    const off = submitRequest(ws.id, defaultPolicy(), ["npm", "ls"], "check deps");
    expect(off.status).toBe("denied");
    expect(off.note).toContain("not enabled");
    const deny = submitRequest(ws.id, { ...defaultPolicy(), enabled: true }, ["npm", "ls"], "check deps");
    expect(deny.status).toBe("denied");
    expect(deny.note).toContain("refused");
  });

  it("reports newly denied requests to the agent once", () => {
    const first = takeAgentInbox(ws.id);
    expect(first.denied.length).toBeGreaterThanOrEqual(2);
    expect(takeAgentInbox(ws.id).denied).toEqual([]);
  });

  it("leaves requests pending in ask-agent mode until the agent resolves them", () => {
    const policy: ExecPolicy = { ...defaultPolicy(), enabled: true, unlisted: "ask-agent" };
    const pending = submitRequest(ws.id, policy, ["git", "log", "--stat"], "see file churn");
    expect(pending.status).toBe("pending");
    expect(takeAgentInbox(ws.id).pending.map((r) => r.id)).toContain(pending.id);
    const done = resolveRequest(ws.id, pending.id, { status: "done", outputId: 7, note: "ran it" });
    expect(done.status).toBe("done");
    expect(done.outputId).toBe(7);
    expect(() => resolveRequest(ws.id, pending.id, { status: "declined" })).toThrow(RequestError);
    expect(() => resolveRequest(ws.id, 99999, { status: "declined" })).toThrow(RequestError);
    expect(listRequests(ws.id, { status: "done" }).map((r) => r.id)).toContain(pending.id);
  });

  it("redacts tokens in stored argv", () => {
    const request = submitRequest(ws.id, defaultPolicy(), ["curl", "-H", "authorization: Bearer abcdefghijklmnop1234"], "x");
    expect(request.argv.join(" ")).not.toContain("abcdefghijklmnop1234");
  });
});

describe("execution tools over MCP", () => {
  it("need the execution.run scope, then run a check end to end", async () => {
    const mcpRoot = makeTmpDir("exec-mcp");
    makeGitRepo(mcpRoot);
    write(mcpRoot, "check.js", "console.log('mcp-check-ran');\n");
    const bridge = await startBridge({
      workspaceRoot: mcpRoot,
      port: 0,
      persistRuntime: false,
      authStoreFile: path.join(makeTmpDir("exec-auth"), "store.json"),
    });
    const connect = async (scopes: string[]): Promise<Client> => {
      const { accessToken } = bridge.authStore.issueTokens({ clientId: `c-${scopes.length}`, scopes });
      const client = new Client({ name: "exec-test", version: "1.0.0" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${bridge.localBaseUrl()}/mcp`), {
          requestInit: { headers: { authorization: `Bearer ${accessToken}` } },
        })
      );
      return client;
    };
    const readOnly = await connect(["workspace.read", "execution.read"]);
    const runner = await connect(["workspace.read", "execution.read", "execution.run"]);
    try {
      const refused = await readOnly.callTool({ name: "run_check", arguments: { action: "list" } });
      expect(refused.isError).toBe(true);
      expect(JSON.stringify(refused.content)).toContain("INSUFFICIENT_SCOPE");

      const mcpWs = new Workspace(mcpRoot);
      writeExecPolicy(mcpWs.id, {
        ...defaultPolicy(),
        enabled: true,
        checks: { smoke: { argv: [node, "check.js"], args: "none", timeoutSec: 30 } },
      });
      const list = await runner.callTool({ name: "run_check", arguments: { action: "list" } });
      expect((list.structuredContent as { checks: { name: string }[] }).checks.map((c) => c.name)).toEqual(["smoke"]);

      const ran = await runner.callTool({ name: "run_check", arguments: { action: "run", name: "smoke" } });
      expect(ran.isError).toBeFalsy();
      const run = (ran.structuredContent as { run: { outputId: number; exitCode: number } }).run;
      expect(run.exitCode).toBe(0);
      const output = await runner.callTool({ name: "execution_output", arguments: { action: "read", id: run.outputId } });
      expect((output.structuredContent as { text: string }).text).toContain("mcp-check-ran");

      const request = await runner.callTool({
        name: "request_command",
        arguments: { action: "submit", argv: ["npm", "ls"], reason: "dependency tree" },
      });
      expect((request.structuredContent as { request: { status: string } }).request.status).toBe("denied");
    } finally {
      await readOnly.close();
      await runner.close();
      await bridge.close();
      cleanup(mcpRoot);
    }
  }, 30000);
});
