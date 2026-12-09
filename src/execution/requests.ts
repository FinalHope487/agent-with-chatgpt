import fs from "node:fs";
import path from "node:path";
import { getStateDir, stateSubdir, writeSecureJson } from "../config/paths.js";
import { redact } from "../logger/index.js";
import type { ExecPolicy } from "./policy.js";

/**
 * Commands ChatGPT asked for that are not registered checks. Nothing here runs a
 * command: a request is either refused by policy ("denied") or left for the
 * agent ("pending"), which decides with its own permission system, runs it if it
 * agrees, and records the outcome with `c2c exec resolve`. Denied requests are
 * kept too, so the agent can mention them in its next report.
 */

export type RequestStatus = "denied" | "pending" | "declined" | "done";

export interface CommandRequest {
  id: number;
  argv: string[];
  reason: string;
  status: RequestStatus;
  createdAt: string;
  resolvedAt?: string;
  note?: string;
  outputId?: number;
  /** Set when the agent has seen a denied request, so it is reported once. */
  reported?: boolean;
}

interface RequestFile {
  nextId: number;
  items: CommandRequest[];
}

export const MAX_REQUESTS = 100;
export const MAX_ARGV = 50;
export const MAX_ARG_LENGTH = 1000;
const ID_PATTERN = /^[0-9a-f]{12}$/;

function requestsFile(workspaceId: string): string {
  if (!ID_PATTERN.test(workspaceId)) throw new Error("Invalid workspace id.");
  return path.join(getStateDir(), "command-requests", `${workspaceId}.json`);
}

function readFile(workspaceId: string): RequestFile {
  try {
    const data = JSON.parse(fs.readFileSync(requestsFile(workspaceId), "utf8")) as RequestFile;
    if (typeof data?.nextId === "number" && Array.isArray(data.items)) return data;
  } catch {
    // missing or corrupt: start over
  }
  return { nextId: 1, items: [] };
}

function writeFile(workspaceId: string, data: RequestFile): void {
  const file = requestsFile(workspaceId);
  stateSubdir("command-requests");
  const tmp = `${file}.${process.pid}.tmp`;
  writeSecureJson(tmp, data);
  fs.renameSync(tmp, file);
}

export function submitRequest(
  workspaceId: string,
  policy: ExecPolicy,
  argv: string[],
  reason: string
): CommandRequest {
  const data = readFile(workspaceId);
  const askAgent = policy.enabled && policy.unlisted === "ask-agent";
  const request: CommandRequest = {
    id: data.nextId,
    // Secrets pasted into a command line must not be stored or echoed back.
    argv: argv.slice(0, MAX_ARGV).map((part) => redact(part).slice(0, MAX_ARG_LENGTH)),
    reason: redact(reason).slice(0, 500),
    status: askAgent ? "pending" : "denied",
    createdAt: new Date().toISOString(),
    note: askAgent
      ? undefined
      : policy.enabled
        ? "Commands outside the registered checks are refused for this workspace."
        : "Running commands is not enabled for this workspace.",
  };
  data.nextId += 1;
  data.items.push(request);
  while (data.items.length > MAX_REQUESTS) data.items.shift();
  writeFile(workspaceId, data);
  return request;
}

export function listRequests(
  workspaceId: string,
  opts: { status?: RequestStatus; limit?: number } = {}
): CommandRequest[] {
  const limit = Math.min(MAX_REQUESTS, Math.max(1, Math.floor(opts.limit ?? 20)));
  const items = readFile(workspaceId).items.filter((item) => !opts.status || item.status === opts.status);
  return items.slice(-limit).reverse();
}

/** Requests the agent still has to act on or mention: pending ones and denied ones not yet reported. */
export function takeAgentInbox(workspaceId: string): { pending: CommandRequest[]; denied: CommandRequest[] } {
  const data = readFile(workspaceId);
  const pending = data.items.filter((item) => item.status === "pending");
  const denied = data.items.filter((item) => item.status === "denied" && !item.reported);
  if (denied.length > 0) {
    for (const item of denied) item.reported = true;
    writeFile(workspaceId, data);
  }
  return { pending, denied };
}

export class RequestError extends Error {
  constructor(
    public code: "REQUEST_NOT_FOUND" | "REQUEST_NOT_PENDING",
    message: string
  ) {
    super(message);
  }
}

export function resolveRequest(
  workspaceId: string,
  id: number,
  outcome: { status: "declined" | "done"; note?: string; outputId?: number }
): CommandRequest {
  const data = readFile(workspaceId);
  const request = data.items.find((item) => item.id === id);
  if (!request) throw new RequestError("REQUEST_NOT_FOUND", `No command request with id ${id}.`);
  if (request.status !== "pending") {
    throw new RequestError("REQUEST_NOT_PENDING", `Request ${id} is ${request.status}, not pending.`);
  }
  request.status = outcome.status;
  request.resolvedAt = new Date().toISOString();
  if (outcome.note) request.note = redact(outcome.note).slice(0, 500);
  if (outcome.outputId !== undefined) request.outputId = outcome.outputId;
  writeFile(workspaceId, data);
  return request;
}
