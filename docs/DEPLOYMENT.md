# Deployment with Docker

The companion runs as one small, hardened container next to BirdNET-Go. Visitors reach it through a
Cloudflare Tunnel; nothing is published on the host and BirdNET-Go is never exposed.

| Your situation | Use |
| --- | --- |
| BirdNET-Go in Docker **and** a Cloudflare Tunnel (cloudflared) already running | **A**: `docker-compose.example.yml` |
| No tunnel yet | **B**: `docker-compose.with-tunnel.yml` (bundles cloudflared) |

Both build the image on the host from this source; no registry is needed.

## 1. Prerequisites

- Docker Engine with Compose v2 (`docker compose version`), x86-64 or ARM64.
- BirdNET-Go (latest version) running in Docker on the same host.
- This project on the host, e.g. `git clone <your repo> birdnet-companion` (or copy the folder).

## 2. Setup A: existing Cloudflare Tunnel

### 2.1 Find the names you need

```bash
docker ps --format '{{.Names}}'                       # container names: BirdNET-Go and cloudflared
docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' birdnet-go
docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' cloudflared
```

Replace `birdnet-go` and `cloudflared` with your container names. You now have:

| What | Example | Goes into |
| --- | --- | --- |
| BirdNET-Go container name | `birdnet-go` | `BIRDNET_BASE_URL: "http://birdnet-go:8080"` |
| BirdNET-Go's network | `birdnet-go_default` | `networks.birdnet.name` |
| cloudflared container name | `cloudflared` | `TRUSTED_PROXIES` |
| cloudflared's network | `cloudflared_default` | `networks.tunnel.name` |

If both containers share one network, use it for `birdnet` and remove the `tunnel` network (the file explains how).

If cloudflared runs **on the host** (not in Docker): remove the `tunnel` network, uncomment
`ports: - "127.0.0.1:3000:3000"`, point the tunnel at `http://localhost:3000`, and set `TRUSTED_PROXIES` to
the Docker bridge gateway as seen from the container (`docker network inspect birdnet-go_default` → `Gateway`).

### 2.2 Configure

```bash
cd birdnet-companion
cp docker-compose.example.yml docker-compose.yml
nano docker-compose.yml        # edit every line marked  <-- CHANGE
```

Your `docker-compose.yml` is git-ignored, so updates never overwrite it.

### 2.3 Start

```bash
docker compose up -d --build
docker compose logs -f companion
```

Look for `gateway ready` and, a moment later, `trusted proxy resolved` with your cloudflared's address.
Invalid settings stop the container with a clear message. Check health with `docker compose ps`
(status `healthy`).

### 2.4 Publish through the tunnel

Cloudflare dashboard → **Zero Trust → Networks → Tunnels →** your tunnel → **Public hostname → Add**:

- Subdomain/domain: the address in `PUBLIC_BASE_URL`, e.g. `birds.example.com`
- Service: `HTTP` → `birdnet-companion:3000`

Open the address on your phone. On iPhone use *Share → Add to Home Screen*; on Android, *Install app*.

### 2.5 Checklist

- [ ] The public address shows today's birds with photos and Norwegian/English names.
- [ ] `http://<host-ip>:8080` (BirdNET-Go) is **not** reachable from the internet: only the companion's hostname is in the tunnel.
- [ ] `docker compose logs companion` shows no repeated warnings.
- [ ] Playing a recording and (if enabled) live listening work on your phone.

## 3. Setup B: bundled tunnel

1. Cloudflare dashboard → **Zero Trust → Networks → Tunnels → Create a tunnel** (type *Cloudflared*).
   Copy the token; add a public hostname with service `HTTP` → `companion:3000`.
2. `cp .env.example .env` and set at least `BIRDNET_BASE_URL`, `BIRDNET_DOCKER_NETWORK`, `APP_TIMEZONE`,
   `PUBLIC_BASE_URL` and `CLOUDFLARE_TUNNEL_TOKEN` (a secret: never commit `.env`).
3. `docker compose -f docker-compose.with-tunnel.yml up -d --build`

cloudflared gets a fixed address on a private network and is the only trusted proxy.

## 4. Recommended Cloudflare settings

- **SSL/TLS**: Full; enable *Always Use HTTPS* and HSTS at the edge.
- **Caching**: add a Cache Rule *Bypass cache* for `/api/v1/events*` and `/api/v1/live/*`. Other
  responses carry their own `Cache-Control` headers.
- **Compression**: avoid transforming `/api/v1/events` (server-sent events) and `/api/v1/live/*`.
- **Script injection off**: Rocket Loader, automatic Web Analytics injection and Email Obfuscation must be
  disabled for the hostname, otherwise the CSP blocks them (and they are not needed).
- **WAF rate limiting** (optional, defence in depth): e.g. 600 requests / minute / IP on `/api/`.
- Do **not** put Cloudflare Access in front if the app should be public.

## 5. Audio

1. Check what the microphone picks up (voices, neighbours). Consider `LIVE_QUIET_HOURS`.
2. Set `ENABLE_RECORDINGS` and/or `ENABLE_LIVE_AUDIO` to `"true"` in your compose file (or `.env` for setup B).
3. Live audio needs one of:
   - BirdNET-Go setting `security.publicaccess.liveaudio: true`, or
   - `BIRDNET_USERNAME` + `BIRDNET_PASSWORD_FILE` so the gateway can start and stop streams.
   With credentials the gateway stops idle streams promptly; without them BirdNET-Go ends them after ~5 minutes.
4. `docker compose up -d` to apply. BirdNET-Go with security switched off lets the gateway start streams
   without either; keep such a BirdNET-Go strictly private.

**Emergency stop:** `touch control/disable-audio` — all public audio stops within seconds. Remove the file to
re-enable.

## 6. Updating

```bash
git pull
docker compose up -d --build          # setup B: add -f docker-compose.with-tunnel.yml
docker image prune -f                 # optional: remove the old image
```

Installed apps pick up the new version automatically and offer *Update now* (never in the middle of playback).
The photo cache (volume `image-cache`) is kept.

## 7. Troubleshooting

| Symptom | Check |
| --- | --- |
| Container restarts at once | `docker compose logs companion`: the first lines name the invalid setting. |
| "The bird station is not responding" | `BIRDNET_BASE_URL` uses BirdNET-Go's container name and the companion is on its network: `docker compose exec companion wget -qO- http://birdnet-go:8080/api/v2/health` |
| `trusted proxy name does not resolve` | The companion is not on cloudflared's network, or `TRUSTED_PROXIES` has the wrong name. Visitors still work, but share one rate limit. |
| Cloudflare shows *Bad gateway* (502) | The public hostname's service must be `http://birdnet-companion:3000`, and cloudflared must share the `tunnel` network. |
| A few species without photos | BirdNET-Go has none either. In BirdNET-Go → Settings → Interface → Visual Content, set *Fallback Policy* to *Try all providers in sequence*. |
