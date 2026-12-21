/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath, URL } from "node:url";

// The gateway serves the built app and the API from the same origin.
// In development, Vite proxies /api and the dynamic manifest to the gateway.
const GATEWAY = process.env.GATEWAY_URL ?? "http://127.0.0.1:3000";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      // The manifest is generated dynamically by the gateway from installation config.
      manifest: false,
      includeAssets: ["icons/*.png", "icons/*.svg", "robots.txt"],
      workbox: {
        // index.html is a template the gateway fills in (name, language), so it is never
        // precached: navigations are network-first and fall back to the last rendered page.
        navigateFallback: null,
        globPatterns: ["**/*.{js,css,svg,png,woff2}"],
        // Only the Latin font subsets are needed offline; others load on demand.
        globIgnores: ["**/index.html", "**/inter-{cyrillic,cyrillic-ext,greek,greek-ext,vietnamese}-*.woff2"],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: ({ request, url }) => request.mode === "navigate" && !url.pathname.startsWith("/api/"),
            handler: "NetworkFirst",
            options: {
              cacheName: "app-shell",
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 20 },
              cacheableResponse: { statuses: [200] },
              plugins: [
                {
                  // Every route renders the same shell: store it under one key so any
                  // page works offline after the first visit.
                  cacheKeyWillBeUsed: async () => "/__app-shell",
                },
              ],
            },
          },
          {
            // Species photographs: long-lived, bounded.
            urlPattern: ({ url }) =>
              url.origin === self.location.origin && /^\/api\/v1\/species\/[^/]+\/image$/.test(url.pathname),
            handler: "CacheFirst",
            options: {
              cacheName: "species-images",
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Permitted metadata for offline viewing. Never audio, live or events.
            urlPattern: ({ url }) =>
              url.origin === self.location.origin &&
              /^\/api\/v1\/(config|dashboard\/today|species(\/[^/]+)?|statistics\/[a-z]+|detections\/latest)$/.test(
                url.pathname,
              ),
            handler: "NetworkFirst",
            options: {
              cacheName: "metadata",
              networkTimeoutSeconds: 6,
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 7 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: GATEWAY, changeOrigin: false },
      "/manifest.webmanifest": { target: GATEWAY },
    },
  },
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 600,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
});
