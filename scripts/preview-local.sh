#!/bin/sh
# Local end-to-end preview: production build of the gateway + PWA against the mock BirdNET-Go.
# Usage: scripts/preview-local.sh   (expects `pnpm build` to have run and the mock on :8081)
cd "$(dirname "$0")/.." || exit 1
export NODE_ENV=development \
  PORT=${PORT:-3000} \
  BIRDNET_BASE_URL=${BIRDNET_BASE_URL:-http://127.0.0.1:8081} \
  APP_TIMEZONE=Europe/Oslo \
  APP_NAME="Hagefugler" APP_SHORT_NAME="Fugler" \
  ENABLE_RECORDINGS=true ENABLE_LIVE_AUDIO=true ENABLE_DOWNLOADS=true \
  WEB_DIST_DIR="$PWD/apps/web/dist" \
  IMAGE_CACHE_DIR="${IMAGE_CACHE_DIR:-$PWD/.cache/images}"
exec node --enable-source-maps apps/server/dist/index.js
