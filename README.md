# BirdNET-Go Companion

A friendly, installable birdwatching app for a [BirdNET-Go](https://github.com/tphakala/birdnet-go) station.
BirdNET-Go is the detection system; this app is the birdwatching experience: which birds visited
today, what they sound like, how activity changes over the year, and live listening to the garden.

- **Installable** on iPhone and Android (PWA), and works on any desktop browser
- **Five simple sections**: Home, Birds, Recordings, Statistics, Live
- **English and Norwegian** UI with localised species names, taken from BirdNET-Go itself
- **Safe to publish**: visitors only ever talk to a small gateway, never to BirdNET-Go
- **Live audio** with a real-time spectrogram drawn from the actual audio

## Quick start (production)

On a host that already runs BirdNET-Go in Docker and has a Cloudflare Tunnel:

```bash
cp docker-compose.example.yml docker-compose.yml   # then edit the values marked <-- CHANGE
docker compose up -d --build
```

Then add a public hostname for your tunnel in Cloudflare pointing to `http://birdnet-companion:3000`.
No tunnel yet? `docker-compose.with-tunnel.yml` bundles one. Full guide: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
All settings: [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

Recordings and live audio are **off unless you enable them** (`ENABLE_RECORDINGS`, `ENABLE_LIVE_AUDIO`).
The example file turns both on; review what will be public before you open the app to everyone.

## Development

Requirements: Node 22+, pnpm 10.

```bash
pnpm install
pnpm dev:mock                                   # fake BirdNET-Go on :8081 with ~400 days of data and live audio
BIRDNET_BASE_URL=http://127.0.0.1:8081 pnpm dev # gateway on :3000 and Vite on :5173
```

To try the production build locally (all features on, against the mock):

```bash
pnpm build
pnpm dev:mock &
scripts/preview-local.sh                        # http://localhost:3000
```

| Command | What it does |
| --- | --- |
| `pnpm typecheck` | TypeScript in all packages |
| `pnpm test` | Unit and integration tests (Vitest) |
| `pnpm build` | Production build of the PWA and the gateway |
| `pnpm icons` | Regenerate PNG icons from the SVG sources |

## Project layout

```
apps/web         React PWA (Vite, Tailwind, TanStack Query, i18next)
apps/server      Fastify gateway: allow-listed BirdNET-Go access, caching, security
packages/shared  Zod schemas and types shared by both
docs/            Architecture, security, deployment, configuration, API
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Security model](docs/SECURITY.md)
- [Deployment with Cloudflare Tunnel](docs/DEPLOYMENT.md)
- [Configuration reference](docs/CONFIGURATION.md)
- [Companion API](docs/API.md)
- [BirdNET-Go compatibility](docs/COMPATIBILITY.md)
- [Contributing](docs/CONTRIBUTING.md)

## Licence

MIT. Species photos and descriptions belong to their authors and are shown with the attribution
and licence supplied by their source.
