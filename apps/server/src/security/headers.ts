import type { FastifyReply } from "fastify";

/**
 * Strict browser security headers for every response.
 * - Same-origin only: no external scripts, styles, fonts, media or connections.
 * - HLS (hls.js) needs blob: for media and workers; no unsafe-eval.
 */
export function securityHeaders(opts: { production: boolean; hsts: boolean }) {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    ...(opts.production ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  return (reply: FastifyReply) => {
    reply.header("content-security-policy", csp);
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("x-frame-options", "DENY");
    reply.header("cross-origin-opener-policy", "same-origin");
    reply.header("cross-origin-resource-policy", "same-origin");
    reply.header(
      "permissions-policy",
      "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), interest-cohort=(), browsing-topics=()",
    );
    reply.header("x-robots-tag", "noindex, nofollow");
    if (opts.hsts) reply.header("strict-transport-security", "max-age=31536000; includeSubDomains");
  };
}
