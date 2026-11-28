import { SERVICE_NAME } from "../version.js";

export interface PublicHealthOptions {
  expectedWorkspaceId?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  attempts?: number;
  retryDelayMs?: number;
}

export async function checkPublicHealth(
  publicUrl: string,
  opts: PublicHealthOptions = {}
): Promise<{ ok: boolean; detail: string }> {
  const {
    expectedWorkspaceId,
    fetchImpl = fetch,
    timeoutMs = 8000,
    attempts = 3,
    retryDelayMs = 500,
  } = opts;

  if (!Number.isSafeInteger(attempts) || attempts < 1) {
    return { ok: false, detail: "Invalid public health check attempts" };
  }
  let detail = "Public health check did not run";
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetchImpl(new URL("/health", publicUrl), {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        detail = `HTTP ${response.status}`;
        try {
          await response.body?.cancel();
        } catch (error) {
          detail += `; response body cancellation failed: ${error instanceof Error ? error.message : String(error)}`;
        }
      } else {
        const body: unknown = await response.json();
        if (
          typeof body !== "object" ||
          body === null ||
          !("service" in body) ||
          body.service !== SERVICE_NAME ||
          !("status" in body) ||
          body.status !== "ok"
        ) {
          detail = "Public health identity/status mismatch";
        } else if (
          expectedWorkspaceId !== undefined &&
          (!("workspaceId" in body) || body.workspaceId !== expectedWorkspaceId)
        ) {
          detail = "Public health workspaceId mismatch";
        } else {
          return { ok: true, detail: "Public health OK" };
        }
      }
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }

    if (attempt + 1 < attempts && retryDelayMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }

  return { ok: false, detail };
}
