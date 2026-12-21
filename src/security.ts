import type { IncomingMessage } from "node:http";

const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?$/i;
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SENSITIVE_GET_PATHS = new Set([
  "/api/clipboard",
  "/api/settings",
  "/api/backup/export",
  "/api/alerts/export",
]);

export type RequestValidationResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * Validate that a request targets localhost directly and is not a cross-origin CSRF attempt.
 */
export function validateLocalRequest(
  req: IncomingMessage,
  port: number,
  pathname = "/"
): RequestValidationResult {
  const hostHeader = String(req.headers.host ?? "").trim();
  const hostMatch = hostHeader.match(LOCAL_HOST_RE);
  if (!hostMatch) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: invalid Host header.",
    };
  }
  const hostPort = hostMatch[2];
  if (hostPort && Number(hostPort) !== port) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: Host port mismatch.",
    };
  }

  const method = (req.method ?? "GET").toUpperCase();
  const isMutating = MUTATING_METHODS.has(method);
  const isSensitiveGet = method === "GET" && SENSITIVE_GET_PATHS.has(pathname);

  if (!isMutating && !isSensitiveGet) {
    return { ok: true };
  }

  const secFetchSite = String(req.headers["sec-fetch-site"] ?? "")
    .trim()
    .toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: cross-site request blocked.",
    };
  }

  const origin = String(req.headers.origin ?? "").trim();
  if (origin) {
    const allowedOriginRe = new RegExp(
      `^http://(localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}$`,
      "i"
    );
    if (!allowedOriginRe.test(origin)) {
      return {
        ok: false,
        status: 403,
        error: "Forbidden: cross-origin request blocked.",
      };
    }
  }

  if (method === "POST" || method === "PUT" || method === "PATCH") {
    const contentType = String(req.headers["content-type"] ?? "")
      .trim()
      .toLowerCase();
    const clientHeader = String(req.headers["x-stonks-client"] ?? "").trim();
    const hasJsonContentType = contentType.startsWith("application/json");
    if (!hasJsonContentType && clientHeader !== "1") {
      return {
        ok: false,
        status: 403,
        error: "Forbidden: expected application/json or X-Stonks-Client header.",
      };
    }
  }

  return { ok: true };
}
