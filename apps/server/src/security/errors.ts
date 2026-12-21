import type { FastifyReply } from "fastify";
import { ZodError } from "zod";
import { UpstreamError } from "../upstream/client.js";
import { QueueFullError } from "../utils/semaphore.js";
import { NotFoundError } from "../services/data.js";
import { RangeError400 } from "../services/statistics.js";
import { LiveNotFoundError, LiveUnavailableError } from "../services/live.js";
import { RecordingDeletedError } from "../services/clips.js";

/** Public error codes; messages are generic and never include upstream details. */
export class FeatureDisabledError extends Error {}
export class BadRequestError extends Error {}

export function sendError(reply: FastifyReply, err: unknown) {
  const send = (status: number, code: string, message: string, retryAfter?: number) => {
    if (retryAfter) reply.header("retry-after", String(Math.ceil(retryAfter)));
    reply.header("cache-control", "no-store");
    return reply.code(status).type("application/json").send({ error: { code, message } });
  };
  if (err instanceof ZodError || err instanceof BadRequestError || err instanceof RangeError400) {
    return send(400, "bad_request", "Invalid request parameters");
  }
  if (err instanceof NotFoundError || err instanceof LiveNotFoundError) return send(404, "not_found", "Not found");
  if (err instanceof RecordingDeletedError) return send(410, "recording_deleted", "This recording has been deleted");
  if (err instanceof FeatureDisabledError) return send(403, "feature_disabled", "This feature is not enabled");
  if (err instanceof LiveUnavailableError) {
    if (err.reason === "capacity") return send(503, "live_capacity", "Too many listeners", 30);
    if (err.reason === "disabled") return send(403, "feature_disabled", "Live audio is not enabled");
    if (err.reason === "quiet-hours") return send(403, "live_quiet_hours", "Live audio is paused during quiet hours");
    return send(503, "live_unavailable", "Live audio is unavailable", 10);
  }
  if (err instanceof QueueFullError) return send(503, "busy", "Service is busy", 5);
  if (err instanceof UpstreamError) {
    if (err.status === 404) return send(404, "not_found", "Not found");
    if (err.status === 408 || err.status === 504) return send(504, "upstream_timeout", "The bird station took too long to respond");
    if (err.status === 503 || err.status === 429) return send(503, "upstream_busy", "The bird station is busy", err.retryAfterSeconds ?? 5);
    if (err.status === 400) return send(400, "bad_request", "Invalid request parameters");
    return send(502, "upstream_unavailable", "The bird station is not responding");
  }
  return send(500, "internal", "Internal error");
}
