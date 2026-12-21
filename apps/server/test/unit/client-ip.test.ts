import type { FastifyRequest } from "fastify";
import { describe, expect, it } from "vitest";
import { buildTrustList, clientIp } from "../../src/security/client-ip.js";

const req = (remoteAddress: string | undefined, headers: Record<string, string> = {}) =>
  ({ socket: { remoteAddress }, headers }) as unknown as FastifyRequest;

describe("security/client-ip", () => {
  const trust = buildTrustList(["127.0.0.1/32", "::1/128", "10.0.0.0/8", "172.16.0.0/12", "fc00::/7"]);

  it("uses the socket address for untrusted peers and ignores forwarded headers", () => {
    expect(clientIp(req("203.0.113.9", { "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" }), trust)).toBe("203.0.113.9");
    expect(clientIp(req("::ffff:203.0.113.9", { "cf-connecting-ip": "1.1.1.1" }), trust)).toBe("203.0.113.9");
  });

  it("prefers CF-Connecting-IP from a trusted proxy", () => {
    expect(clientIp(req("172.18.0.5", { "cf-connecting-ip": "198.51.100.4", "x-forwarded-for": "9.9.9.9" }), trust)).toBe("198.51.100.4");
    expect(clientIp(req("::ffff:10.0.0.2", { "cf-connecting-ip": "2001:db8::1" }), trust)).toBe("2001:db8::1");
  });

  it("ignores an invalid CF-Connecting-IP and walks X-Forwarded-For from the right", () => {
    expect(clientIp(req("10.0.0.2", { "cf-connecting-ip": "not-an-ip", "x-forwarded-for": "6.6.6.6, 198.51.100.7, 10.0.0.9" }), trust)).toBe("198.51.100.7");
    // Spoofed left-most entries are not believed.
    expect(clientIp(req("10.0.0.2", { "x-forwarded-for": "1.2.3.4, 198.51.100.8" }), trust)).toBe("198.51.100.8");
    // Garbage entries are skipped.
    expect(clientIp(req("10.0.0.2", { "x-forwarded-for": "evil, <script>, 198.51.100.9" }), trust)).toBe("198.51.100.9");
  });

  it("falls back to the peer when a trusted proxy sends nothing usable", () => {
    expect(clientIp(req("10.0.0.2", {}), trust)).toBe("10.0.0.2");
    expect(clientIp(req("10.0.0.2", { "x-forwarded-for": "garbage" }), trust)).toBe("10.0.0.2");
    expect(clientIp(req(undefined, {}), trust)).toBe("unknown");
  });

  it("all-trusted X-Forwarded-For chain returns the left-most hop", () => {
    expect(clientIp(req("10.0.0.2", { "x-forwarded-for": "10.1.1.1, 10.2.2.2" }), trust)).toBe("10.1.1.1");
  });

  it("rejects invalid TRUSTED_PROXIES entries", () => {
    expect(() => buildTrustList(["nope"])).toThrow(/invalid TRUSTED_PROXIES/);
    expect(() => buildTrustList(["10.0.0.0/8", "300.1.1.1/32"])).toThrow();
  });

  it("an empty trust list believes no headers", () => {
    const none = buildTrustList([]);
    expect(clientIp(req("127.0.0.1", { "cf-connecting-ip": "1.1.1.1" }), none)).toBe("127.0.0.1");
  });
});
