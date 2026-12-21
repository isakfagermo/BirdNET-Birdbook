import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import fastifyStatic from "@fastify/static";
import type { AppConfig } from "../config/env.js";

/**
 * Serves the built PWA, the dynamically generated web app manifest and the
 * installation's icons. index.html is templated with HTML-escaped branding.
 */

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const ICON_FILES = new Set([
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-192.png",
  "icon-maskable-512.png",
  "apple-touch-icon.png",
  "favicon-32.png",
  "favicon.svg",
]);

export function buildManifest(cfg: AppConfig) {
  const b = cfg.branding;
  return {
    id: "/",
    name: b.appName,
    short_name: b.shortName,
    description: b.description ?? b.appName,
    lang: b.defaultLocale === "nb" ? "nb" : "en",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#F7F6F0",
    theme_color: b.themeColor,
    categories: ["lifestyle", "education"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

export async function registerStatic(app: FastifyInstance, cfg: AppConfig, webDist: string) {
  const root = resolve(webDist);
  const indexPath = join(root, "index.html");
  const hasWeb = existsSync(indexPath);
  if (!hasWeb) app.log.warn({ root }, "web build not found; only the API will be served");

  let indexHtml = "";
  if (hasWeb) {
    const b = cfg.branding;
    indexHtml = readFileSync(indexPath, "utf8")
      .replaceAll("__APP_NAME__", escapeHtml(b.appName))
      .replaceAll("__APP_SHORT_NAME__", escapeHtml(b.shortName))
      .replaceAll("__APP_DESCRIPTION__", escapeHtml(b.description ?? b.appName))
      .replaceAll("__APP_LANG__", b.defaultLocale);
  }
  const sendIndex = (reply: FastifyReply) =>
    reply.header("cache-control", "no-cache").type("text/html; charset=utf-8").send(indexHtml);

  app.get("/manifest.webmanifest", async (_req, reply) => {
    reply.header("cache-control", "no-cache");
    reply.type("application/manifest+json");
    return JSON.stringify(buildManifest(cfg));
  });

  // Operator-supplied icons override the defaults (allow-listed file names only).
  const iconDir = cfg.branding.iconDir ? resolve(cfg.branding.iconDir) : undefined;
  app.get<{ Params: { file: string } }>("/icons/:file", async (req, reply) => {
    const file = req.params.file;
    if (!ICON_FILES.has(file)) return reply.code(404).send();
    const custom = iconDir ? join(iconDir, file) : undefined;
    const path = custom && existsSync(custom) && statSync(custom).isFile() ? custom : join(root, "icons", file);
    if (!existsSync(path)) return reply.code(404).send();
    reply.header("cache-control", "public, max-age=86400");
    if (file.endsWith(".svg")) {
      reply.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      reply.type("image/svg+xml");
    } else reply.type("image/png");
    return reply.send(readFileSync(path));
  });

  if (!hasWeb) return;

  await app.register(fastifyStatic, {
    root,
    prefix: "/",
    index: false,
    // Wildcard mode serves files on demand. index.html is a template and is only ever
    // served (filled in) by sendIndex below; misses fall through to the SPA fallback.
    wildcard: true,
    allowedPath: (pathName) => pathName !== "/index.html",
    dotfiles: "deny",
    etag: true,
    lastModified: true,
    setHeaders(res, filePath) {
      if (filePath.includes(`${root}/assets/`)) {
        res.header("cache-control", "public, max-age=31536000, immutable");
      } else if (/\/(sw\.js|registerSW\.js|workbox-[^/]+\.js)$/.test(filePath)) {
        res.header("cache-control", "no-cache");
        res.header("service-worker-allowed", "/");
      } else {
        res.header("cache-control", "public, max-age=3600");
      }
    },
  });

  app.get("/", async (_req, reply) => sendIndex(reply));
  app.get("/index.html", async (_req, reply) => sendIndex(reply));

  // SPA fallback for client-side routes (deep links), never for /api.
  app.setNotFoundHandler((req, reply) => {
    const url = req.url.split("?")[0] ?? "";
    let decoded = url;
    try {
      decoded = decodeURIComponent(url);
    } catch {
      decoded = "..";
    }
    const suspicious = decoded.includes("..") || decoded.includes("\\") || decoded.includes("\0");
    if (!suspicious && (req.method === "GET" || req.method === "HEAD") && !url.startsWith("/api/") && !/\.[a-z0-9]{1,8}$/i.test(url)) {
      return sendIndex(reply);
    }
    reply.code(404).type("application/json").send({ error: { code: "not_found", message: "Not found" } });
  });
}
