# Security model

The companion is designed to be exposed to the internet while BirdNET-Go stays private.

## Threats considered

| Threat | Mitigation |
| --- | --- |
| Access to BirdNET-Go admin/settings | BirdNET-Go is never routed publicly; gateway calls a fixed set of read endpoints plus the HLS start/heartbeat/stop calls. The only settings route it reads is `GET /api/v2/settings/audio`, keeping just the clip-retention fields. No generic proxy. |
| Leaking location or device data | Allow-list schemas drop latitude/longitude, source names, comments, file paths. Live sources get neutral names unless configured. |
| Server-side request forgery | Upstream base URL is fixed by configuration; redirects are refused; species images only for species already detected; Wikipedia requests only to `en/no.wikipedia.org` for known species. |
| Abuse / resource exhaustion | Per-IP rate limits by route class, bounded caches, upstream concurrency limits, SSE client caps, live listener caps and session length limits, request body limit 4 KB. |
| Spoofed client IPs | `CF-Connecting-IP`/`X-Forwarded-For` honoured only from `TRUSTED_PROXIES`. |
| XSS / clickjacking | Strict CSP (`script-src 'self'`, `style-src 'self'`, `frame-ancestors 'none'`), React escaping, external links limited to http(s), `X-Content-Type-Options`, COOP/CORP. |
| CSRF on the few POST/DELETE routes | Same-origin check, JSON content type required, no cookies used for visitor state. |
| Credential exposure | BirdNET-Go credentials are optional, read from env or Docker secrets, never logged or sent to the browser. Logs redact query strings and session ids. |
| Container escape / tampering | Non-root user, read-only root filesystem, all capabilities dropped, `no-new-privileges`, resource limits, no published ports. |
| Unwanted audio exposure | Recordings and live audio disabled by default; kill switch file stops all public audio immediately; quiet hours for live audio. |

## Operator checklist

- Keep BirdNET-Go on a private network; do not publish its port.
- Leave recordings/live audio off until you have listened to what is public (voices may be audible).
- Prefer `BIRDNET_PASSWORD_FILE` (Docker secret) over a plain environment variable.
- Keep `TRUSTED_PROXIES` limited to cloudflared (by container name or address, the Compose default). Never publish the gateway port
  while trusting a wider range, or clients could spoof their IP to dodge rate limits.
- In Cloudflare, disable features that inject scripts (Rocket Loader, automatic Web Analytics injection,
  email obfuscation) — they conflict with the CSP.
- Pin the `cloudflared` image version and update both images regularly (Dependabot is configured).

## Reporting a vulnerability

Please report privately via the repository's security advisory feature rather than a public issue.
