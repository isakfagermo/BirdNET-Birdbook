# Architecture

```
 Visitor (PWA)  ──HTTPS──▶  Cloudflare edge  ──tunnel──▶  cloudflared  ──▶  Companion gateway  ──private──▶  BirdNET-Go
                                                                          (Fastify + static PWA)            (never public)
```

## Principles

1. **The browser never talks to BirdNET-Go.** Every request goes to `/api/v1/*` on the gateway, which
   calls a fixed list of upstream endpoints (`apps/server/src/upstream/client.ts`, `paths`). There is no
   generic proxy and no way for a visitor to choose an upstream URL.
2. **Allow-list, not block-list, for data.** Upstream JSON is parsed with lenient Zod schemas that keep only
   known fields (`apps/server/src/adapters/birdnet/schemas.ts`), then normalised into the companion's own
   model (`packages/shared/src/schemas.ts`). Coordinates, source/device names, comments, file paths and
   anything new that BirdNET-Go adds later are dropped by construction.
3. **Missing data is not zero.** Failed or unavailable data surfaces as an error or "no data" state, never as
   `0` detections. Daily statistics use `null` for days with no data available.
4. **Scientific names are identifiers.** Species are addressed by a slug of the scientific name
   (`turdus-merula`). Localised names are returned as `{ en, nb }` and chosen in the browser.

## Gateway (`apps/server`)

| Area | Files | Notes |
| --- | --- | --- |
| Configuration | `config/env.ts` | Zod-validated env, `*_FILE` secrets, empty = unset |
| Upstream | `upstream/client.ts` | Path allow-list, timeouts, size caps, concurrency limits, no redirects, optional login + CSRF |
| Data | `services/data.ts`, `statistics.ts` | Dashboard, detections, species, statistics with caching and single-flight |
| Names | `services/names.ts` | BirdNET-Go species dictionaries (`en`, `nb`), refreshed daily, English fallback |
| Species registry | `services/species-registry.ts` | Only species actually detected can be requested (protects image lookups) |
| Descriptions | `services/descriptions.ts` | Optional Wikipedia summaries, host-checked, cached 7 days |
| Realtime | `services/events.ts` | One upstream SSE connection fanned out to visitors |
| Live audio | `services/live.ts` | Companion-owned sessions mapped to one shared upstream HLS stream per source |
| Security | `security/*` | Client IP from trusted proxies only, headers/CSP, error mapping |

## PWA (`apps/web`)

- **Routing**: React Router with lazy-loaded pages; Home is eager for a fast first paint.
- **Data**: TanStack Query with sensible stale times; realtime events update the Home page optimistically.
- **State**: small Zustand stores for the player, live engine and realtime status.
- **Audio**: persistent engines (`components/audio`) mounted in the shell, so playback continues while
  navigating. Everything stops when the page is hidden or closed (no lock-screen playback, by design).
- **Live spectrogram**: Web Audio `AnalyserNode` on the actual HLS audio, drawn on a canvas with an inferno
  colour map. If the analyser returns only zeros (a known WebKit issue with some media pipelines), the UI says
  so instead of drawing fake data.
- **i18n**: i18next with complete `en` and `nb` resources. Language order: saved choice → operator default
  (`APP_DEFAULT_LOCALE`) → browser language (only when no operator default) → English.
- **PWA**: Workbox via `vite-plugin-pwa`; app shell precached, species images cache-first, metadata
  network-first. Audio, live streams and events are never cached.
