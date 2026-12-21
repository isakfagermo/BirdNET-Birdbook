import { useConnectionStore } from "@/stores/connection";

export type ApiErrorKind = "network" | "upstream" | "notFound" | "rateLimited" | "disabled" | "bad" | "unknown";

export class ApiError extends Error {
  constructor(
    public kind: ApiErrorKind,
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const DEFAULT_TIMEOUT_MS = 15_000;
/** Responses whose server Date is older than this are considered served from offline cache. */
const STALE_AFTER_MS = 2 * 60_000;

function kindFor(status: number, code?: string): ApiErrorKind {
  if (status === 404) return "notFound";
  if (status === 429) return "rateLimited";
  if (status === 403 && code === "feature_disabled") return "disabled";
  if (status === 502 || status === 503 || status === 504) return "upstream";
  if (status >= 400 && status < 500) return "bad";
  return "unknown";
}

export async function apiGet<T>(path: string, init?: { signal?: AbortSignal; timeoutMs?: number }): Promise<T> {
  return apiRequest<T>("GET", path, undefined, init);
}

export async function apiRequest<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
  init?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException("timeout", "TimeoutError")), init?.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onAbort = () => controller.abort(init?.signal?.reason);
  init?.signal?.addEventListener("abort", onAbort, { once: true });

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      signal: controller.signal,
      credentials: "same-origin",
      headers: body !== undefined ? { "content-type": "application/json", accept: "application/json" } : { accept: "application/json" },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (init?.signal?.aborted) throw err;
    useConnectionStore.getState().reportNetworkFailure();
    throw new ApiError("network", 0, "network");
  } finally {
    clearTimeout(timeout);
    init?.signal?.removeEventListener("abort", onAbort);
  }

  const dateHeader = res.headers.get("date");
  if (dateHeader) {
    const served = Date.parse(dateHeader);
    if (Number.isFinite(served)) {
      useConnectionStore.getState().reportResponse(served, Date.now() - served > STALE_AFTER_MS);
    }
  }

  if (!res.ok) {
    let code: string | undefined;
    try {
      const j = (await res.json()) as { error?: { code?: string } };
      code = j.error?.code;
    } catch {
      /* non-JSON error */
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      useConnectionStore.getState().reportUpstreamFailure();
    }
    throw new ApiError(kindFor(res.status, code), res.status, code ?? `http_${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Build a query string from defined, non-empty values. */
export function qs(params: Record<string, string | number | boolean | string[] | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) {
      if (v.length) sp.set(k, v.join(","));
    } else sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}
