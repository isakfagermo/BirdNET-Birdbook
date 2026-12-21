import type { FastifyBaseLogger } from "fastify";
import type { AppConfig } from "../config/env.js";
import type { BirdnetClient } from "../upstream/client.js";
import type { TtlCache } from "../utils/cache.js";
import type { NameService } from "./names.js";
import type { SpeciesRegistry } from "./species-registry.js";
import type { DescriptionService } from "./descriptions.js";
import type { ClipAvailability } from "./clips.js";

/** Shared dependencies passed to every domain service. */
export interface ServiceContext {
  cfg: AppConfig;
  client: BirdnetClient;
  cache: TtlCache;
  names: NameService;
  registry: SpeciesRegistry;
  descriptions: DescriptionService;
  clips: ClipAvailability;
  log: FastifyBaseLogger;
}
