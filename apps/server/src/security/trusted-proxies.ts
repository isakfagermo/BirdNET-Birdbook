import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { FastifyBaseLogger } from "fastify";
import { buildTrustList } from "./client-ip.js";

/**
 * TRUSTED_PROXIES entries may be IP addresses / CIDR ranges or host names.
 *
 * Host names are meant for a proxy container on a shared Docker network (an
 * existing `cloudflared`, say): its address can change whenever it restarts,
 * so the name is resolved through Docker's DNS now and every minute. If a name
 * stops resolving, its last known addresses are kept; if it never resolved,
 * nothing extra is trusted (visitors then share one rate-limit bucket, which
 * is safe, just stricter).
 */

const HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const REFRESH_MS = 60_000;

type Lookup = (host: string) => Promise<string[]>;

const defaultLookup: Lookup = async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

export function splitTrustEntries(entries: string[]): { cidrs: string[]; hosts: string[] } {
  const cidrs: string[] = [];
  const hosts: string[] = [];
  for (const e of entries) {
    if (isIP(e.split("/")[0] ?? "")) cidrs.push(e);
    else if (HOSTNAME.test(e) && !e.includes("/")) hosts.push(e.toLowerCase());
    else throw new Error(`invalid TRUSTED_PROXIES entry: ${e}`);
  }
  return { cidrs, hosts };
}

export class TrustedProxies {
  private readonly cidrs: string[];
  private readonly hosts: string[];
  private readonly resolved = new Map<string, string[]>();
  private readonly warned = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  /** The list to check against; replaced (never mutated) on each refresh. */
  current: BlockList;

  constructor(
    entries: string[],
    private readonly log: FastifyBaseLogger,
    private readonly lookup: Lookup = defaultLookup,
  ) {
    ({ cidrs: this.cidrs, hosts: this.hosts } = splitTrustEntries(entries));
    this.current = buildTrustList(this.cidrs);
  }

  get hasHostnames(): boolean {
    return this.hosts.length > 0;
  }

  async refresh(): Promise<void> {
    for (const host of this.hosts) {
      try {
        const addrs = (await this.lookup(host)).filter((a) => isIP(a)).slice(0, 16);
        if (addrs.length === 0) throw new Error("no addresses");
        const before = (this.resolved.get(host) ?? []).join(",");
        this.resolved.set(host, addrs);
        this.warned.delete(host);
        if (before !== addrs.join(",")) this.log.info({ host, addresses: addrs }, "trusted proxy resolved");
      } catch (err) {
        if (!this.warned.has(host)) {
          this.warned.add(host);
          this.log.warn(
            { host, err: (err as Error).message },
            "trusted proxy name does not resolve; is the companion on the same Docker network as it?",
          );
        }
      }
    }
    const extra = [...this.resolved.values()].flat().map((a) => (isIP(a) === 4 ? `${a}/32` : `${a}/128`));
    this.current = buildTrustList([...this.cidrs, ...extra]);
  }

  start(): void {
    if (!this.hasHostnames) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
