import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, loadConfig } from "./config/env.js";
import { buildApp } from "./app.js";

async function main() {
  let cfg;
  try {
    cfg = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(2);
    }
    throw err;
  }

  const here = dirname(fileURLToPath(import.meta.url));
  const webDist = process.env.WEB_DIST_DIR ?? resolve(here, "../../web/dist");
  const { app } = await buildApp(cfg, { webDist });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "shutting down");
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    await app.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ host: cfg.host, port: cfg.port });
  app.log.info(
    {
      upstream: new URL(cfg.upstream.baseUrl).host,
      features: cfg.features,
      timezone: cfg.timezone,
      upstreamAuth: !!cfg.upstream.password,
    },
    `${cfg.branding.appName} gateway ready`,
  );
}

void main();
