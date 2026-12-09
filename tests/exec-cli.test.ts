import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readExecPolicy } from "../src/execution/policy.js";
import { readExecutionOutput } from "../src/execution/output.js";
import { listRequests, submitRequest } from "../src/execution/requests.js";
import { Workspace } from "../src/workspace/manager.js";
import { cleanup, makeTmpDir, write } from "./helpers.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliEntry = path.join(projectRoot, "src/cli/index.ts");

function c2c(args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync(process.execPath, ["--import", "tsx", cliEntry, ...args], {
    cwd: projectRoot,
    encoding: "utf8",
    env,
  });
  const last = result.stdout.trim().split("\n").pop() ?? "{}";
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(last) as Record<string, unknown>;
  } catch {
    // not json
  }
  return { status: result.status, json, stdout: result.stdout, stderr: result.stderr };
}

describe("c2c exec", () => {
  it("registers checks only with --yes, switches mode, and resolves requests", () => {
    const root = makeTmpDir("exec-cli-ws");
    const stateDir = makeTmpDir("exec-cli-state");
    const previous = process.env.C2C_STATE_DIR;
    process.env.C2C_STATE_DIR = stateDir;
    const env = { ...process.env, C2C_STATE_DIR: stateDir };
    try {
      const workspace = new Workspace(root);
      expect(c2c(["workspace", "add", root, "--json"], env).status).toBe(0);

      const unconfirmed = c2c(["exec", "add-check", "test", "-w", root, "--json", "--", "pnpm", "vitest", "run"], env);
      expect(unconfirmed.status).toBe(1);
      expect(unconfirmed.json.code).toBe("CONFIRMATION_REQUIRED");
      expect(readExecPolicy(workspace.id).checks).toEqual({});

      const added = c2c(
        ["exec", "add-check", "test", "--paths", "--timeout", "120", "--yes", "-w", root, "--json", "--", "pnpm", "vitest", "run", "--reporter=dot"],
        env
      );
      expect(added.status).toBe(0);
      expect(readExecPolicy(workspace.id).checks.test).toEqual({
        argv: ["pnpm", "vitest", "run", "--reporter=dot"],
        args: "paths",
        timeoutSec: 120,
      });
      expect(readExecPolicy(workspace.id).enabled).toBe(false);

      expect(c2c(["exec", "enable", "-w", root, "--json"], env).json.code).toBe("CONFIRMATION_REQUIRED");
      expect(c2c(["exec", "enable", "--yes", "-w", root, "--json"], env).json.enabled).toBe(true);
      expect(c2c(["exec", "mode", "ask-agent", "-w", root, "--json"], env).json.unlisted).toBe("ask-agent");

      const request = submitRequest(workspace.id, readExecPolicy(workspace.id), ["npm", "ls"], "deps");
      expect(request.status).toBe("pending");
      const inbox = c2c(["exec", "inbox", "-w", root, "--json"], env).json as { pending: { id: number }[] };
      expect(inbox.pending.map((r) => r.id)).toEqual([request.id]);

      const outputFile = write(root, "out.txt", "dependency tree\n");
      const resolved = c2c(
        ["exec", "resolve", String(request.id), "--done", "--output-file", outputFile, "--exit-code", "0", "-w", root, "--json"],
        env
      );
      expect(resolved.status).toBe(0);
      const stored = listRequests(workspace.id).find((r) => r.id === request.id)!;
      expect(stored.status).toBe("done");
      const output = readExecutionOutput(workspace.id, stored.outputId!);
      expect(output.ok && output.text).toContain("dependency tree");

      const again = c2c(["exec", "resolve", String(request.id), "--declined", "-w", root, "--json"], env);
      expect(again.status).toBe(1);
      expect(again.json.code).toBe("REQUEST_NOT_PENDING");

      expect(c2c(["exec", "remove-check", "test", "-w", root, "--json"], env).json.checks).toEqual({});
      expect(c2c(["exec", "disable", "-w", root, "--json"], env).json.enabled).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.C2C_STATE_DIR;
      else process.env.C2C_STATE_DIR = previous;
      cleanup(root);
      cleanup(stateDir);
    }
  }, 120000);
});
