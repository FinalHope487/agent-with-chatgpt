import { describe, expect, it, vi } from "vitest";
import { checkPublicHealth } from "../src/tunnel/public-health.js";
import { SERVICE_NAME } from "../src/version.js";

const PUBLIC_URL = "https://example.test/mcp";
const WORKSPACE_ID = "abc123abc123";

function healthyResponse(workspaceId = WORKSPACE_ID): Response {
  return new Response(
    JSON.stringify({ service: SERVICE_NAME, status: "ok", workspaceId }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

describe("checkPublicHealth", () => {
  it("accepts the expected bridge identity and status", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(healthyResponse());
    const result = await checkPublicHealth(PUBLIC_URL, {
      expectedWorkspaceId: WORKSPACE_ID,
      fetchImpl,
      attempts: 1,
    });
    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL("/health", PUBLIC_URL),
      expect.objectContaining({ method: "GET", redirect: "error" })
    );
  });

  it("reports HTTP 503 and cancels the response body", async () => {
    const response = new Response("Unavailable", { status: 503 });
    const cancel = vi.spyOn(response.body!, "cancel");
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(response);
    const result = await checkPublicHealth(PUBLIC_URL, { fetchImpl, attempts: 1 });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("HTTP 503");
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("rejects a mismatched workspace ID", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(healthyResponse("different-workspace"));
    const result = await checkPublicHealth(PUBLIC_URL, {
      expectedWorkspaceId: WORKSPACE_ID,
      fetchImpl,
      attempts: 1,
    });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("workspaceId");
  });

  it("retries a network failure and HTTP 503 before succeeding on the third attempt", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("Network unavailable"))
      .mockResolvedValueOnce(new Response("Unavailable", { status: 503 }))
      .mockResolvedValueOnce(healthyResponse());
    const result = await checkPublicHealth(PUBLIC_URL, {
      expectedWorkspaceId: WORKSPACE_ID,
      fetchImpl,
      retryDelayMs: 0,
    });
    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});
