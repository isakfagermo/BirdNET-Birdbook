import { describe, expect, it } from "vitest";
import { NameService } from "../../src/services/names.js";
import type { BirdnetClient } from "../../src/upstream/client.js";

const log = { debug() {}, info() {}, warn() {}, error() {} } as never;

// Shaped like BirdNET-Go's dictionaries: untranslated Bokmål entries carry the English name.
const dictionaries: Record<string, Record<string, string>> = {
  "/api/v2/species/dictionary/en": {
    "Acanthis cabaret": "Lesser Redpoll",
    "Acanthis flammea": "Common Redpoll",
    "Pica pica": "Eurasian Magpie",
    "Ara macao": "Scarlet Macaw",
  },
  "/api/v2/species/dictionary/nb": {
    "Acanthis cabaret": "Lesser Redpoll",
    "Acanthis flammea": "gråsisik",
    "Pica pica": "skjære",
    "Ara macao": "Scarlet Macaw",
  },
};

async function service() {
  const client = { getJson: async (path: string) => dictionaries[path] } as unknown as BirdnetClient;
  const names = new NameService(client, log);
  await names.refresh();
  return names;
}

describe("NameService Norwegian names", () => {
  it("uses BirdNET-Go's Bokmål name when it has one", async () => {
    const names = await service();
    expect(names.names("Pica pica")).toEqual({ en: "Eurasian Magpie", nb: "Skjære" });
    expect(names.names("Acanthis flammea")).toEqual({ en: "Common Redpoll", nb: "Gråsisik" });
  });

  it("fills an untranslated entry (English name in the Bokmål list) from the fallback list", async () => {
    const names = await service();
    expect(names.names("Acanthis cabaret")).toEqual({ en: "Lesser Redpoll", nb: "Brunsisik" });
  });

  it("leaves Bokmål out when neither BirdNET-Go nor the fallback list has it (English is shown)", async () => {
    const names = await service();
    expect(names.names("Ara macao")).toEqual({ en: "Scarlet Macaw" });
  });

  it("uses the fallback list when the Bokmål dictionary lacks the species entirely", async () => {
    const names = await service();
    expect(names.names("Acanthis hornemanni", "Arctic Redpoll")).toEqual({ en: "Arctic Redpoll", nb: "Polarsisik" });
  });
});
