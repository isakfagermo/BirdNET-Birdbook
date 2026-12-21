import { describe, expect, it } from "vitest";
import { normaliseLocale } from "./i18n";

const en = import.meta.glob("../locales/en/*.json", { eager: true, import: "default" }) as Record<string, object>;
const nb = import.meta.glob("../locales/nb/*.json", { eager: true, import: "default" }) as Record<string, object>;

function keys(obj: object, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === "object" && !Array.isArray(v) ? keys(v as object, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe("translations", () => {
  it("have the same namespaces", () => {
    const names = (r: Record<string, object>) => Object.keys(r).map((p) => p.split("/").pop()).sort();
    expect(names(nb)).toEqual(names(en));
  });

  for (const path of Object.keys(en)) {
    const ns = path.split("/").pop()!;
    it(`${ns}: every key exists in both languages and is non-empty`, () => {
      const nbPath = path.replace("/en/", "/nb/");
      const a = keys(en[path]!).sort();
      const b = keys(nb[nbPath]!).sort();
      expect(b).toEqual(a);
      const empty = (o: object) => keys(o).filter((k) => k.split(".").reduce<unknown>((x, p) => (x as Record<string, unknown>)[p], o) === "");
      expect(empty(en[path]!)).toEqual([]);
      expect(empty(nb[nbPath]!)).toEqual([]);
    });
  }

  it("maps Norwegian variants to nb", () => {
    expect(normaliseLocale("no")).toBe("nb");
    expect(normaliseLocale("nn-NO")).toBe("nb");
    expect(normaliseLocale("en-US")).toBe("en");
  });
});
