import { readFileSync } from "node:fs";
import { z } from "zod";

/**
 * All installation-specific configuration comes from environment variables
 * (or *_FILE variants for Docker secrets). Nothing installation-specific is
 * baked into the build.
 */

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === "") return def;
      const s = v.trim().toLowerCase();
      if (["1", "true", "yes", "on"].includes(s)) return true;
      if (["0", "false", "no", "off"].includes(s)) return false;
      ctx.addIssue({ code: "custom", message: `expected a boolean, got "${v}"` });
      return z.NEVER;
    });

const int = (def: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === "") return def;
      const n = Number(v);
      if (!Number.isInteger(n) || n < min || n > max) {
        ctx.addIssue({ code: "custom", message: `expected an integer between ${min} and ${max}, got "${v}"` });
        return z.NEVER;
      }
      return n;
    });

const optionalString = (max = 200) =>
  z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined))
    .pipe(z.string().max(max).optional());

function isValidTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "sourceId" or "sourceId=Display name", comma separated. */
const liveSourcesSchema = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (!v || !v.trim()) return [] as { id: string; name?: string }[];
    const out: { id: string; name?: string }[] = [];
    for (const part of v.split(",")) {
      const [rawId, ...rest] = part.split("=");
      const id = (rawId ?? "").trim();
      const name = rest.join("=").trim() || undefined;
      if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(id)) {
        ctx.addIssue({ code: "custom", message: `invalid live source id "${id}"` });
        return z.NEVER;
      }
      if (name && name.length > 60) {
        ctx.addIssue({ code: "custom", message: `live source name too long for "${id}"` });
        return z.NEVER;
      }
      out.push({ id, name });
    }
    return out;
  });

/** "HH:MM-HH:MM" in station time; may wrap past midnight. */
const quietHoursSchema = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (!v || !v.trim()) return undefined;
    const m = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(v.trim());
    if (!m) {
      ctx.addIssue({ code: "custom", message: `LIVE_QUIET_HOURS must look like 22:00-06:00` });
      return z.NEVER;
    }
    return {
      startMinute: Number(m[1]) * 60 + Number(m[2]),
      endMinute: Number(m[3]) * 60 + Number(m[4]),
    };
  });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("production"),
  HOST: z.string().default("0.0.0.0"),
  PORT: int(3000, 1, 65535),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  // Branding
  APP_NAME: z.string().trim().min(1).max(60).default("BirdNET Companion"),
  APP_SHORT_NAME: optionalString(30),
  APP_DESCRIPTION: optionalString(200),
  APP_DEFAULT_LOCALE: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim().toLowerCase() : undefined))
    .pipe(z.enum(["en", "nb"]).optional()),
  APP_THEME_COLOR: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#254D38"),
  APP_ICON_DIR: optionalString(500),

  // Station
  APP_TIMEZONE: z
    .string()
    .optional()
    .transform((v) => v?.trim() || process.env.TZ || "UTC")
    .refine(isValidTimeZone, "APP_TIMEZONE must be a valid IANA timezone, e.g. Europe/Oslo"),
  PUBLIC_BASE_URL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim().replace(/\/+$/, "") : undefined))
    .pipe(z.url({ protocol: /^https?$/ }).optional()),

  // Private upstream
  BIRDNET_BASE_URL: z
    .string()
    .default("http://birdnet-go:8080")
    .transform((v) => v.trim().replace(/\/+$/, ""))
    .pipe(z.url({ protocol: /^https?$/ })),
  BIRDNET_USERNAME: optionalString(200),
  BIRDNET_PASSWORD: optionalString(500),
  BIRDNET_TIMEOUT_MS: int(15000, 1000, 120000),

  // Public features
  ENABLE_RECORDINGS: bool(false),
  ENABLE_LIVE_AUDIO: bool(false),
  ENABLE_SPECTROGRAMS: bool(true),
  ENABLE_STATISTICS: bool(true),
  ENABLE_DOWNLOADS: bool(false),
  ENABLE_DESCRIPTIONS: bool(true),
  LIVE_SOURCES: liveSourcesSchema,
  LIVE_QUIET_HOURS: quietHoursSchema,
  /** Folder for cached species photos (survives restarts). Memory only when unset. */
  IMAGE_CACHE_DIR: optionalString(500),
  /** If this file exists, public audio (live + recordings) is disabled immediately. */
  AUDIO_KILL_SWITCH_FILE: optionalString(500),

  // Performance and limits
  CACHE_TTL_SECONDS: int(30, 5, 3600),
  MAX_PAGE_SIZE: int(100, 10, 500),
  MAX_LIVE_LISTENERS: int(10, 1, 500),
  MAX_LIVE_SESSION_MINUTES: int(60, 1, 24 * 60),
  MAX_EVENT_CLIENTS: int(200, 1, 10000),
  MAX_UPSTREAM_CONCURRENCY: int(10, 1, 64),

  // Rate limits (requests per minute per client IP)
  RATE_LIMIT_GENERAL: int(300, 10, 100000),
  RATE_LIMIT_STATISTICS: int(90, 5, 100000),
  RATE_LIMIT_MEDIA: int(600, 10, 100000),
  RATE_LIMIT_LIVE_CREATE: int(5, 1, 1000),
  RATE_LIMIT_LIVE_SEGMENTS: int(900, 30, 100000),

  // Proxy trust: client IP is taken from CF-Connecting-IP / X-Forwarded-For only
  // when the TCP peer is inside one of these CIDRs.
  TRUSTED_PROXIES: z
    .string()
    .default("127.0.0.1/32,::1/128")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ENABLE_HSTS: bool(false),
});

export type Env = z.infer<typeof envSchema>;

export interface AppConfig {
  env: Env["NODE_ENV"];
  host: string;
  port: number;
  logLevel: Env["LOG_LEVEL"];
  branding: {
    appName: string;
    shortName: string;
    description?: string;
    defaultLocale: "en" | "nb";
    detectBrowserLocale: boolean;
    themeColor: string;
    iconDir?: string;
  };
  timezone: string;
  publicBaseUrl?: string;
  upstream: {
    baseUrl: string;
    username?: string;
    password?: string;
    timeoutMs: number;
    maxConcurrency: number;
  };
  features: {
    recordings: boolean;
    liveAudio: boolean;
    spectrograms: boolean;
    statistics: boolean;
    downloads: boolean;
    descriptions: boolean;
  };
  live: {
    sources: { id: string; name?: string }[];
    quietHours?: { startMinute: number; endMinute: number };
    maxListeners: number;
    maxSessionMinutes: number;
  };
  killSwitchFile?: string;
  imageCacheDir?: string;
  cacheTtlSeconds: number;
  maxPageSize: number;
  maxEventClients: number;
  rateLimits: {
    general: number;
    statistics: number;
    media: number;
    liveCreate: number;
    liveSegments: number;
  };
  trustedProxies: string[];
  hsts: boolean;
  version: string;
}

/**
 * Normalises the raw environment: empty values count as unset (Docker Compose passes
 * `${VAR:-}` as an empty string), and VAR_FILE (Docker secrets) is read into VAR.
 */
function withFileSecrets(raw: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v !== undefined && v.trim() !== "") out[k] = v;
  }
  for (const key of ["BIRDNET_PASSWORD", "BIRDNET_USERNAME"]) {
    const fileVar = out[`${key}_FILE`];
    if (!out[key] && fileVar) {
      try {
        out[key] = readFileSync(fileVar, "utf8").trim();
      } catch {
        throw new ConfigError(`Invalid configuration:\n  - ${key}_FILE: cannot read the file`);
      }
    }
  }
  return out;
}

export class ConfigError extends Error {}

export function loadConfig(raw: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(withFileSecrets(raw));
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new ConfigError(`Invalid configuration:\n${lines.join("\n")}`);
  }
  const e = parsed.data;
  if ((e.BIRDNET_USERNAME || e.BIRDNET_PASSWORD) && !e.BIRDNET_PASSWORD) {
    throw new ConfigError("BIRDNET_USERNAME is set but BIRDNET_PASSWORD is missing");
  }
  return {
    env: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    branding: {
      appName: e.APP_NAME,
      shortName: e.APP_SHORT_NAME ?? e.APP_NAME.slice(0, 30),
      description: e.APP_DESCRIPTION,
      defaultLocale: e.APP_DEFAULT_LOCALE ?? "en",
      detectBrowserLocale: e.APP_DEFAULT_LOCALE === undefined,
      themeColor: e.APP_THEME_COLOR,
      iconDir: e.APP_ICON_DIR,
    },
    timezone: e.APP_TIMEZONE,
    publicBaseUrl: e.PUBLIC_BASE_URL,
    upstream: {
      baseUrl: e.BIRDNET_BASE_URL,
      username: e.BIRDNET_USERNAME,
      password: e.BIRDNET_PASSWORD,
      timeoutMs: e.BIRDNET_TIMEOUT_MS,
      maxConcurrency: e.MAX_UPSTREAM_CONCURRENCY,
    },
    features: {
      recordings: e.ENABLE_RECORDINGS,
      liveAudio: e.ENABLE_LIVE_AUDIO,
      spectrograms: e.ENABLE_SPECTROGRAMS,
      statistics: e.ENABLE_STATISTICS,
      downloads: e.ENABLE_DOWNLOADS && e.ENABLE_RECORDINGS,
      descriptions: e.ENABLE_DESCRIPTIONS,
    },
    live: {
      sources: e.LIVE_SOURCES,
      quietHours: e.LIVE_QUIET_HOURS,
      maxListeners: e.MAX_LIVE_LISTENERS,
      maxSessionMinutes: e.MAX_LIVE_SESSION_MINUTES,
    },
    killSwitchFile: e.AUDIO_KILL_SWITCH_FILE,
    imageCacheDir: e.IMAGE_CACHE_DIR,
    cacheTtlSeconds: e.CACHE_TTL_SECONDS,
    maxPageSize: e.MAX_PAGE_SIZE,
    maxEventClients: e.MAX_EVENT_CLIENTS,
    rateLimits: {
      general: e.RATE_LIMIT_GENERAL,
      statistics: e.RATE_LIMIT_STATISTICS,
      media: e.RATE_LIMIT_MEDIA,
      liveCreate: e.RATE_LIMIT_LIVE_CREATE,
      liveSegments: e.RATE_LIMIT_LIVE_SEGMENTS,
    },
    trustedProxies: e.TRUSTED_PROXIES,
    hsts: e.ENABLE_HSTS,
    version: process.env.APP_VERSION ?? "0.1.0",
  };
}
