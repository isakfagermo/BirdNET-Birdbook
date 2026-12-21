# Companion API (`/api/v1`)

The PWA's only backend. Responses are JSON validated against `packages/shared/src/schemas.ts`.
Errors have the shape `{ "error": { "code": "...", "message": "..." } }` with generic messages.
Unknown query parameters are rejected (`400`).

| Method | Path | Description |
| --- | --- | --- |
| GET | `/config` | Public station configuration (name, locales, features, limits) |
| GET | `/status` | Upstream/realtime health and last successful contact |
| GET | `/dashboard/today` | Today's species, counts, latest and recent detections |
| GET | `/detections` | Paged list. `date` or `from`/`to` (YYYY-MM-DD), `species` (comma-separated ids, ≤10), `minConfidence` (0–1), `sort` (`newest`/`oldest`/`confidence`), `page`, `pageSize` |
| GET | `/detections/latest` | `{ detection }` or `{ detection: null }` |
| GET | `/detections/:id` | One detection |
| GET | `/detections/:id/audio` | Audio clip (Range supported). `?download=1` when downloads enabled |
| GET | `/detections/:id/spectrogram` | PNG, `?size=md|lg` |
| GET | `/species` | Species summaries; `category=bird|other|all` |
| GET | `/species/:id` | Species detail incl. activity and description |
| GET | `/species/:id/image` | Species photo (detected species only) |
| GET | `/statistics/{summary,daily,hourly,monthly,species,heatmap,discoveries}` | `period` (`today`, `yesterday`, `7d`, `30d`, `month`, `year`, `all`, `custom`) with `from`/`to` for custom |
| GET | `/events` | Server-sent events: `detection`, `pending`, `status`, `ping` |
| GET | `/live/sources` | Live availability and sources |
| POST | `/live/sessions` | `{ sourceId }` → session with playlist URL (same-origin, JSON only) |
| DELETE | `/live/sessions/:id` | End a session |
| GET | `/live/:id/playlist.m3u8`, `/live/:id/segments/:file` | Rewritten HLS playlist and segments |
| GET | `/live/:id/level` | SSE audio level for the session's source |

Ids: detections are numeric strings; species ids are slugs of the scientific name; live session ids are
random 24-character tokens and are never logged.
