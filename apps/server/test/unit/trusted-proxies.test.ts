import type { FastifyRequest } from "fastify";
import { describe, expect, it } from "vitest";
import { clientIp } from "../../src/security/client-ip.js";
import { splitTrustEntries, TrustedProxies } from "../../src/security/trusted-proxies.js";

const log = { debug() {}, info() {}, warn() {}, error() {} } as never;
const req = (remoteAddress: string, headers: Record<string, string> = {}) =>
  ({ socket: { remoteAddress }, headers }) as unknown as FastifyRequest;
const visitor = { "cf-connecting-ip": "198.51.100.4" };

describe("security/trusted-proxies", () => {
  it("accepts IPs, CIDRs and host names, and rejects anything else", () => {
    expect(splitTrustEntries(["127.0.0.1/32", "::1/128", "10.0.0.5", "cloudflared", "tunnel.internal"])).toEqual({
      cidrs: ["127.0.0.1/32", "::1/128", "10.0.0.5"],
      hosts: ["cloudflared", "tunnel.internal"],
    });
    for (const bad of ["cloud flared", "-bad", "host/24", "http://x", "a..b", "*"]) {
      expect(() => splitTrustEntries([bad]), bad).toThrow(/invalid TRUSTED_PROXIES/);
    }
  });

  it("trusts a proxy container by name, following its address when it changes", async () => {
    let addr = "172.20.0.7";
    const trust = new TrustedProxies(["127.0.0.1/32", "cloudflared"], log, async () => [addr]);
    // Before the first lookup only the static entries count.
    expect(clientIp(req("172.20.0.7", visitor), trust.current)).toBe("172.20.0.7");
    await trust.refresh();
    expect(clientIp(req("172.20.0.7", visitor), trust.current)).toBe("198.51.100.4");

    addr = "172.20.0.9"; // container restarted with a new address
    await trust.refresh();
    expect(clientIp(req("172.20.0.9", visitor), trust.current)).toBe("198.51.100.4");
    // The old address is no longer trusted, so another container there cannot spoof visitors.
    expect(clientIp(req("172.20.0.7", visitor), trust.current)).toBe("172.20.0.7");
  });

  it("keeps the last known address if a lookup fails, and trusts nothing extra if it never resolved", async () => {
    let fail = false;
    const trust = new TrustedProxies(["cloudflared"], log, async () => {
      if (fail) throw new Error("ENOTFOUND");
      return ["172.20.0.7"];
    });
    await trust.refresh();
    fail = true;
    await trust.refresh();
    expect(clientIp(req("172.20.0.7", visitor), trust.current)).toBe("198.51.100.4");

    const never = new TrustedProxies(["cloudflared"], log, async () => {
      throw new Error("ENOTFOUND");
    });
    await never.refresh();
    expect(clientIp(req("172.20.0.7", visitor), never.current)).toBe("172.20.0.7");
  });
});
