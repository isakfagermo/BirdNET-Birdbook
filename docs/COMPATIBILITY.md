# BirdNET-Go compatibility

The companion targets the **latest BirdNET-Go release** and its API v2. Older versions are not supported.
Upstream behaviour it relies on (verified against BirdNET-Go source, commit `7581959`):

- Guest read access to detections, analytics, media and species endpoints (unless BirdNET-Go private mode
  is enabled — then configure `BIRDNET_USERNAME`/`BIRDNET_PASSWORD`).
- `GET /api/v2/species/dictionary/{en,nb}` for localised names; English is the fallback.
- `GET /api/v2/media/image/:scientificName` and `/media/species-image/info` for photos and attribution, using the same image providers as BirdNET-Go.
- `GET /api/v2/detections/stream` (SSE) for realtime updates.
- `GET /api/v2/settings/audio`, read only for clip retention (`export.retention`: policy, max age). All other
  fields are discarded. Clips that may have passed the age limit are checked with a one-byte request to
  `/api/v2/audio/:id`; deleted ones are shown as "not saved" (BirdNET-Go keeps the detection but removes the file).
  If the settings cannot be read, a failed play still marks the clip as deleted.
- HLS live streaming: `POST /api/v2/streams/hls/:source/start`, heartbeat, token-addressed playlist and
  fMP4 segments. Public start/heartbeat require `security.publicaccess.liveaudio: true` or credentials.
- Statistics exclude detections marked as false positives, matching BirdNET-Go.
- Station time zone is BirdNET-Go's container `TZ`; set `APP_TIMEZONE` to the same value.

When BirdNET-Go adds fields, the lenient schemas drop them; upstream data is never passed through unvalidated.

## Browsers

| Platform | Notes |
| --- | --- |
| iPhone/iPad Safari 17+ | Installable via *Share → Add to Home Screen*. Live audio uses MSE/ManagedMediaSource. If WebKit returns silent analyser data, the spectrogram shows a notice instead of fake data. |
| Android Chrome | Installable via the install prompt. |
| Desktop Chrome, Edge, Firefox, Safari | Fully supported. |

Playback stops when the screen locks, the app is backgrounded or closed — by design.
