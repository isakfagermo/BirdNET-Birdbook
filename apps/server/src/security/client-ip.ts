import { BlockList, isIP } from "node:net";
import type { FastifyRequest } from "fastify";

/**
 * Determine the visitor's IP for rate limiting. Forwarded headers are only
 * believed when the TCP peer is a trusted proxy (e.g. the cloudflared
 * container). Otherwise the socket address is used, so visitors cannot spoof
 * their identity with arbitrary headers.
 */
export function buildTrustList(cidrs: string[]): BlockList {
  const list = new BlockList();
  for (const c of cidrs) {
    const [addr, bitsStr] = c.split("/");
    const type = isIP(addr ?? "");
    if (!type) throw new Error(`invalid TRUSTED_PROXIES entry: ${c}`);
    const bits = bitsStr === undefined ? (type === 4 ? 32 : 128) : Number(bitsStr);
    list.addSubnet(addr!, bits, type === 4 ? "ipv4" : "ipv6");
  }
  return list;
}

function normalise(ip: string): string {
  // IPv4-mapped IPv6 (::ffff:1.2.3.4) -> 1.2.3.4
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return m ? m[1]! : ip;
}

function isTrusted(list: BlockList, ip: string): boolean {
  const t = isIP(ip);
  if (!t) return false;
  return list.check(ip, t === 4 ? "ipv4" : "ipv6");
}

export function clientIp(req: FastifyRequest, trust: BlockList): string {
  const peer = normalise(req.socket.remoteAddress ?? "");
  if (!isTrusted(trust, peer)) return peer || "unknown";
  const cf = req.headers["cf-connecting-ip"];
  if (typeof cf === "string" && isIP(cf.trim())) return normalise(cf.trim());
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string") {
    // Walk from the right, skipping trusted proxies.
    const hops = xff.split(",").map((s) => normalise(s.trim())).filter((s) => isIP(s));
    for (let i = hops.length - 1; i >= 0; i--) {
      if (!isTrusted(trust, hops[i]!)) return hops[i]!;
    }
    if (hops[0]) return hops[0];
  }
  return peer || "unknown";
}
