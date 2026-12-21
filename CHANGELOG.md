# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- First version: installable PWA with Home, Birds, Recordings, Statistics and Live.
- Security gateway in front of BirdNET-Go with a strict endpoint allow-list, response sanitising,
  caching, rate limits, security headers, audio kill switch and live quiet hours.
- English and Norwegian (bokmål) interface with localised species names from BirdNET-Go.
- Live listening over HLS with a real-time spectrogram drawn from the audio itself.
- Docker image (non-root, read-only) and Compose file with a Cloudflare Tunnel.
- Recordings removed by BirdNET-Go's clip retention are detected and shown as not saved instead of
  offering a play button that fails.
- Species photos cached on the server (memory and disk) and pre-fetched, so they load instantly.
- "Hearing right now" card on Home while BirdNET-Go is hearing a bird, sliding in and out smoothly.
- `docker-compose.example.yml` for hosts with an existing Cloudflare Tunnel; `TRUSTED_PROXIES` accepts
  container names (re-resolved every minute). The bundled-tunnel setup is now `docker-compose.with-tunnel.yml`.
