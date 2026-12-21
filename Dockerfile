# syntax=docker/dockerfile:1.7
#
# BirdNET-Go Companion: multi-stage build producing a small, non-root runtime image.
# The image contains the gateway (Fastify) and the pre-built PWA; no build tools,
# no dev dependencies and no installation-specific configuration.

ARG NODE_IMAGE=node:22-alpine

# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN corepack enable && corepack prepare pnpm@10.34.10 --activate
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

# ---------------------------------------------------------------------------
FROM base AS build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile
COPY . .
ARG APP_VERSION=0.1.0
RUN pnpm --filter @companion/web build \
 && pnpm --filter @companion/server build

# ---------------------------------------------------------------------------
FROM base AS prod-deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@companion/server..."

# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ARG APP_VERSION=0.1.0
LABEL org.opencontainers.image.title="BirdNET-Go Companion" \
      org.opencontainers.image.description="Friendly, installable birdwatching dashboard for BirdNET-Go" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${APP_VERSION}"

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    WEB_DIST_DIR=/app/web \
    IMAGE_CACHE_DIR=/cache/images \
    APP_VERSION=${APP_VERSION}

WORKDIR /app/apps/server
# Files are owned by root and only readable by the runtime user: the app cannot modify itself.
COPY --from=prod-deps /app/node_modules /app/node_modules
COPY --from=prod-deps /app/packages/shared /app/packages/shared
COPY --from=prod-deps /app/apps/server/node_modules /app/apps/server/node_modules
COPY --from=build /app/apps/server/package.json /app/apps/server/package.json
COPY --from=build /app/apps/server/dist /app/apps/server/dist
COPY --from=build /app/apps/web/dist /app/web
# The only writable path: cached species photos (mounted as a volume in Compose).
RUN mkdir -p /cache && chown node:node /cache

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/healthz || exit 1
STOPSIGNAL SIGTERM
CMD ["node", "--enable-source-maps", "dist/index.js"]
