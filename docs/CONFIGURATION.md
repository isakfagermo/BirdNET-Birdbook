# Configuration reference

All configuration is through environment variables (see `.env.example`). Empty values count as unset.
Invalid values stop the gateway at start-up with a message naming the variable.

## Branding

| Variable | Default | Description |
| --- | --- | --- |
| `APP_NAME` | `BirdNET Companion` | Name shown in the app and when installed |
| `APP_SHORT_NAME` | first 30 chars of name | Name under the home-screen icon |
| `APP_DESCRIPTION` | – | Manifest/meta description |
| `APP_DEFAULT_LOCALE` | – (→ browser, then `en`) | `en` or `nb`. When set, first-time visitors get this language regardless of browser language. Visitors can always switch; their choice is remembered on the device. |
| `APP_THEME_COLOR` | `#254D38` | Browser/OS chrome colour |
| `APP_ICON_DIR` | – | Folder with replacement `icon-192.png`, `icon-512.png`, `maskable-192.png`, `maskable-512.png`, `apple-touch-icon.png`, `favicon-32.png`, `favicon.svg` |

## Station and upstream

| Variable | Default | Description |
| --- | --- | --- |
| `APP_TIMEZONE` | `TZ` or `UTC` | Station time zone; **must match BirdNET-Go's `TZ`** |
| `PUBLIC_BASE_URL` | – | Public origin, used for same-origin checks |
| `BIRDNET_BASE_URL` | `http://birdnet-go:8080` | Private address of BirdNET-Go |
| `BIRDNET_USERNAME` / `BIRDNET_PASSWORD` | – | Optional login (also `*_FILE` variants for Docker secrets) |
| `BIRDNET_TIMEOUT_MS` | `15000` | Upstream request timeout |

## Features

| Variable | Default | Description |
| --- | --- | --- |
| `ENABLE_RECORDINGS` | `false` | Public playback of recorded clips |
| `ENABLE_LIVE_AUDIO` | `false` | Public live listening |
| `ENABLE_SPECTROGRAMS` | `true` | Spectrogram images for recordings (requires recordings) |
| `ENABLE_STATISTICS` | `true` | Statistics section |
| `ENABLE_DOWNLOADS` | `false` | Download button for recordings (requires recordings) |
| `ENABLE_DESCRIPTIONS` | `true` | Short Wikipedia descriptions on species pages |
| `LIVE_SOURCES` | – (all, neutral names) | `id` or `id=Name`, comma separated |
| `LIVE_QUIET_HOURS` | – | e.g. `22:00-06:00` in station time |
| `AUDIO_KILL_SWITCH_FILE` | `/control/disable-audio` in Compose | If this file exists, all public audio is off |

## Limits

| Variable | Default | Description |
| --- | --- | --- |
| `CACHE_TTL_SECONDS` | `30` | Base cache time for changing data |
| `IMAGE_CACHE_DIR` | `/cache/images` in Docker | Where species photos are cached on disk (survives restarts). Unset = memory only |
| `MAX_PAGE_SIZE` | `100` | Max detections per page |
| `MAX_LIVE_LISTENERS` | `10` | Concurrent live sessions |
| `MAX_LIVE_SESSION_MINUTES` | `60` | Live session length before it must be restarted |
| `MAX_EVENT_CLIENTS` | `200` | Concurrent realtime (SSE) connections |
| `MAX_UPSTREAM_CONCURRENCY` | `10` | Parallel upstream requests |
| `RATE_LIMIT_GENERAL` / `_STATISTICS` / `_MEDIA` / `_LIVE_CREATE` / `_LIVE_SEGMENTS` | 300 / 90 / 600 / 5 / 900 | Requests per minute per IP |

## Network and runtime

| Variable | Default | Description |
| --- | --- | --- |
| `TRUSTED_PROXIES` | loopback only (Compose: your cloudflared) | Peers whose `CF-Connecting-IP` / `X-Forwarded-For` is trusted. Comma-separated IPs, CIDRs or host names; a name (e.g. a `cloudflared` container on a shared Docker network) is resolved at start and every minute, so a changed container address is followed |
| `TUNNEL_SUBNET` / `TUNNEL_CLOUDFLARED_IP` | `172.30.249.0/28` / `.10` | Compose only: private tunnel network and cloudflared's fixed address |
| `ENABLE_HSTS` | `false` | Send HSTS from the gateway (normally Cloudflare does this) |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Listen address |
| `LOG_LEVEL` | `info` | `fatal`…`trace`, `silent` |
