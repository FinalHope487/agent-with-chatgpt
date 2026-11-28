import { afterEach, describe, expect, it } from "vitest";
import {
  activeChat,
  forgetChat,
  listChats,
  registerChat,
  clearChatPointer,
  mergeSession,
  normalizeProjectUrl,
  projectIdFromUrl,
  readSession,
  resolveConversation,
  writeSession,
} from "../src/session/state.js";
import { cleanup, isolateStateDir, makeTmpDir } from "./helpers.js";

const PROJECT = "https://chatgpt.com/g/g-p-6a94399430e08191860ab5364b7748b8/project";

describe("agent session chats", () => {
  it("isolates chats by agent session and retains older chats for review", () => {
    const first = registerChat(null, "agent-a", "https://chatgpt.com/c/first");
    const second = registerChat(first, "agent-b", "https://chatgpt.com/c/second");
    expect(activeChat(second, "agent-a")?.url).toBe("https://chatgpt.com/c/first");
    expect(activeChat(second, "agent-b")?.url).toBe("https://chatgpt.com/c/second");
    expect(listChats(second)).toHaveLength(2);
    expect(() => registerChat(second, "agent-b", "https://chatgpt.com/c/first")).toThrow();
  });

  it("records temporary reviews and removes only local metadata", () => {
    const first = registerChat(null, "agent-a", "https://chatgpt.com/c/main");
    const review = registerChat(first, "agent-a", "https://chatgpt.com/c/review", undefined, true);
    expect(activeChat(review, "agent-a")?.temporary).toBe(true);
    const removed = forgetChat(review, "agent-a", "https://chatgpt.com/c/review");
    expect(listChats(removed, "agent-a")).toHaveLength(1);
    expect(activeChat(removed, "agent-a")).toBeNull();
  });
});

describe("normalizeProjectUrl", () => {
  it("accepts the collection URL and strips extras", () => {
    expect(normalizeProjectUrl(`${PROJECT}/`)).toBe(PROJECT);
    expect(normalizeProjectUrl("https://www.chatgpt.com/g/g-p-abc123/project?foo=1")).toBe(
      "https://chatgpt.com/g/g-p-abc123/project"
    );
    expect(projectIdFromUrl(PROJECT)).toBe("g-p-6a94399430e08191860ab5364b7748b8");
  });

  it("rejects a normal chat URL or a guessed name", () => {
    expect(normalizeProjectUrl("https://chatgpt.com/c/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")).toBeNull();
    expect(normalizeProjectUrl("https://chatgpt.com/")).toBeNull();
    expect(normalizeProjectUrl("https://example.com/g/g-p-abc/project")).toBeNull();
  });
});

describe("resolveConversation", () => {
  it("treats a missing file as a new workspace (Project by default)", () => {
    // resolveConversation(null) reads machine-wide prefs, so never use the real state dir
    const stateDir = isolateStateDir();
    const view = resolveConversation(null);
    cleanup(stateDir);
    delete process.env.C2C_STATE_DIR;
    expect(view.mode).toBe("project");
    expect(view.reason).toBe("new-workspace");
    expect(view.reuseSavedChat).toBe(false);
    expect(view.projectReady).toBe(false);
  });

  it("keeps a legacy session file on long-chat and does not migrate", () => {
    const view = resolveConversation({
      url: "https://chatgpt.com/c/old-chat",
      savedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(view.mode).toBe("long-chat");
    expect(view.reason).toBe("existing-long-chat");
    expect(view.reuseSavedChat).toBe(true);
    expect(view.chatUrl).toBe("https://chatgpt.com/c/old-chat");
  });

  it("lets an explicit long-chat opt-out win over a leftover collection URL", () => {
    const view = resolveConversation({
      conversationMode: "long-chat",
      projectUrl: PROJECT,
      url: "https://chatgpt.com/c/keep",
      savedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(view.mode).toBe("long-chat");
    expect(view.reuseSavedChat).toBe(true);
  });

  it("uses Project when a collection URL is stored", () => {
    const view = resolveConversation({
      conversationMode: "project",
      projectUrl: PROJECT,
      url: "https://chatgpt.com/c/thread-1",
      connectorName: "Codex with ChatGPT · Demo",
      savedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(view.mode).toBe("project");
    expect(view.projectReady).toBe(true);
    expect(view.reuseSavedChat).toBe(false);
    expect(view.connectorName).toBe("Codex with ChatGPT · Demo");
  });
});

describe("mergeSession", () => {
  it("keeps Project fields when only the chat URL is updated", () => {
    const next = mergeSession(
      {
        conversationMode: "project",
        projectUrl: PROJECT,
        connectorName: "Codex with ChatGPT · Demo",
        url: "https://chatgpt.com/c/old",
        savedAt: "2026-01-01T00:00:00.000Z",
      },
      { url: "https://chatgpt.com/c/new", taskId: "c2c_ab12", iteration: 1 }
    );
    expect(next.projectUrl).toBe(PROJECT);
    expect(next.conversationMode).toBe("project");
    expect(next.url).toBe("https://chatgpt.com/c/new");
    expect(next.connectorName).toBe("Codex with ChatGPT · Demo");
    expect(next.taskId).toBe("c2c_ab12");
  });

  it("writes and clears a checkpoint without dropping the chat URL", () => {
    const withCheckpoint = mergeSession(
      {
        url: "https://chatgpt.com/c/keep",
        taskId: "c2c_ab12",
        iteration: 7,
        savedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        checkpoint: {
          protocolState: "EXECUTED_SENT",
          waitingFor: "GPT_REVIEW",
          originalGoal: "dark mode",
          nextExpectedStep: "wait for review",
        },
      }
    );
    expect(withCheckpoint.url).toBe("https://chatgpt.com/c/keep");
    expect(withCheckpoint.checkpoint?.protocolState).toBe("EXECUTED_SENT");
    expect(withCheckpoint.checkpoint?.waitingFor).toBe("GPT_REVIEW");
    expect(withCheckpoint.checkpoint?.taskId).toBe("c2c_ab12");
    const cleared = mergeSession(withCheckpoint, { clearCheckpoint: true });
    expect(cleared.checkpoint).toBeUndefined();
    expect(cleared.url).toBe("https://chatgpt.com/c/keep");
  });

  it("keeps an existing checkpoint when only the chat URL is updated", () => {
    const previous = mergeSession(
      {
        url: "https://chatgpt.com/c/keep",
        taskId: "c2c_ab12",
        iteration: 7,
        savedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        checkpoint: {
          protocolState: "EXECUTED_SENT",
          waitingFor: "GPT_REVIEW",
          originalGoal: "dark mode",
        },
      }
    );
    const next = mergeSession(previous, { url: "https://chatgpt.com/c/new" });
    expect(next.url).toBe("https://chatgpt.com/c/new");
    expect(next.checkpoint?.protocolState).toBe("EXECUTED_SENT");
    expect(next.checkpoint?.originalGoal).toBe("dark mode");
    expect(next.checkpoint?.chatUrl).toBe("https://chatgpt.com/c/new");
    expect(next.checkpoint?.taskId).toBe("c2c_ab12");
    expect(next.checkpoint?.iteration).toBe(7);
    expect(next.checkpoint?.waitingFor).toBe("GPT_REVIEW");
  });

  it("updates checkpoint chat URL when URL and checkpoint change together", () => {
    const previous = mergeSession(null, {
      url: "https://chatgpt.com/c/old",
      taskId: "c2c_ab12",
      iteration: 7,
      checkpoint: { protocolState: "EXECUTED_LOCAL" },
    });
    const next = mergeSession(previous, {
      url: "https://chatgpt.com/c/new",
      checkpoint: { protocolState: "EXECUTED_SENT", waitingFor: "GPT_REVIEW" },
    });
    expect(next.url).toBe("https://chatgpt.com/c/new");
    expect(next.checkpoint?.chatUrl).toBe("https://chatgpt.com/c/new");
    expect(next.checkpoint?.protocolState).toBe("EXECUTED_SENT");
  });

  it("preserves an explicit checkpoint chat URL", () => {
    const previous = mergeSession(null, {
      url: "https://chatgpt.com/c/old",
      taskId: "c2c_ab12",
      checkpoint: { protocolState: "EXECUTED_LOCAL" },
    });
    const next = mergeSession(previous, {
      url: "https://chatgpt.com/c/new",
      checkpoint: {
        protocolState: "EXECUTED_SENT",
        chatUrl: "https://chatgpt.com/c/explicit",
      },
    });
    expect(next.url).toBe("https://chatgpt.com/c/new");
    expect(next.checkpoint?.chatUrl).toBe("https://chatgpt.com/c/explicit");
  });

  it("clears checkpoint even when a new URL is supplied", () => {
    const previous = mergeSession(null, {
      url: "https://chatgpt.com/c/old",
      taskId: "c2c_ab12",
      checkpoint: { protocolState: "EXECUTED_SENT" },
    });
    const next = mergeSession(previous, {
      url: "https://chatgpt.com/c/new",
      clearCheckpoint: true,
      checkpoint: { protocolState: "DONE" },
    });
    expect(next.url).toBe("https://chatgpt.com/c/new");
    expect(next.checkpoint).toBeUndefined();
  });

  it("does not create a checkpoint when only a legacy chat URL changes", () => {
    const next = mergeSession(
      {
        url: "https://chatgpt.com/c/old",
        savedAt: "2026-01-01T00:00:00.000Z",
      },
      { url: "https://chatgpt.com/c/new" }
    );
    expect(next.url).toBe("https://chatgpt.com/c/new");
    expect(next.checkpoint).toBeUndefined();
  });

  it("caps checkpoint text so it cannot become a log dump", () => {
    const next = mergeSession(
      {
        url: "https://chatgpt.com/c/keep",
        taskId: "c2c_ab12",
        savedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        checkpoint: {
          protocolState: "PLAN_RECEIVED",
          originalGoal: "x".repeat(600),
        },
      }
    );
    expect(next.checkpoint?.originalGoal?.length).toBeLessThanOrEqual(501);
    expect(next.checkpoint?.originalGoal?.endsWith("…")).toBe(true);
  });

  it("leaves legacy sessions without a checkpoint unchanged", () => {
    const next = mergeSession(
      {
        url: "https://chatgpt.com/c/old",
        taskId: "c2c_aa01",
        iteration: 2,
        lastState: "EXECUTED",
        savedAt: "2026-01-01T00:00:00.000Z",
      },
      { iteration: 3, lastState: "EXECUTED" }
    );
    expect(next.checkpoint).toBeUndefined();
    expect(next.taskId).toBe("c2c_aa01");
  });

  it("rejects a non-collection project URL", () => {
    expect(() =>
      mergeSession(null, {
        conversationMode: "project",
        projectUrl: "https://chatgpt.com/c/nope",
      })
    ).toThrow(/project URL/);
  });
});

describe("clearChatPointer", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) cleanup(dir);
    dirs.length = 0;
    delete process.env.C2C_STATE_DIR;
  });

  it("keeps the collection binding in Project mode", () => {
    const dir = makeTmpDir("session-clear");
    dirs.push(dir);
    process.env.C2C_STATE_DIR = dir;
    writeSession("abc123abc123", {
      conversationMode: "project",
      projectUrl: PROJECT,
      url: "https://chatgpt.com/c/gone",
      connectorName: "Codex with ChatGPT · Demo",
      checkpoint: {
        taskId: "c2c_ab12",
        iteration: 4,
        protocolState: "EXECUTED_SENT",
        waitingFor: "GPT_REVIEW",
        originalGoal: "dark mode",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      savedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(clearChatPointer("abc123abc123")).toEqual({ cleared: true, keptProject: true });
    const saved = readSession("abc123abc123");
    expect(saved?.projectUrl).toBe(PROJECT);
    expect(saved?.url).toBeUndefined();
    expect(saved?.checkpoint?.protocolState).toBe("EXECUTED_SENT");
  });

  it("deletes a legacy long-chat file", () => {
    const dir = makeTmpDir("session-clear-legacy");
    dirs.push(dir);
    process.env.C2C_STATE_DIR = dir;
    writeSession("def456def456", {
      url: "https://chatgpt.com/c/legacy",
      savedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(clearChatPointer("def456def456")).toEqual({ cleared: true, keptProject: false });
    expect(readSession("def456def456")).toBeNull();
  });
});
