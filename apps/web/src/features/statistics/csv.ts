import type { DailyStats, SpeciesRanking } from "@companion/shared";

export type CsvCell = string | number | null | undefined;

/** Characters that make spreadsheet apps treat a cell as a formula (OWASP CSV injection). */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Serialise one cell. Strings that could be interpreted as a formula are
 * prefixed with a single quote; fields containing the delimiter, quotes,
 * line breaks or edge whitespace are quoted with doubled inner quotes.
 * Finite numbers are written as-is (they cannot carry a formula).
 */
export function escapeCsvCell(value: CsvCell, delimiter = ","): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let s = value;
  if (FORMULA_START.test(s)) s = `'${s}`;
  const needsQuotes = s.includes(delimiter) || /["\r\n]/.test(s) || s !== s.trim();
  return needsQuotes ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: CsvCell[][], delimiter = ","): string {
  return rows.map((row) => row.map((c) => escapeCsvCell(c, delimiter)).join(delimiter)).join("\r\n");
}

export interface StatisticsCsvLabels {
  period: string;
  date: string;
  detections: string;
  noData: string;
  rank: string;
  species: string;
  scientificName: string;
  category: string;
  /** Localised category names. */
  categories: Record<string, string>;
}

export interface StatisticsCsvInput {
  from: string;
  to: string;
  daily: DailyStats["days"];
  species: Array<Pick<SpeciesRanking["species"][number], "scientificName" | "category" | "count"> & { name: string }>;
  labels: StatisticsCsvLabels;
}

/**
 * Build the export file: the period, one row per day (empty count + "no data"
 * marker for days without data, never 0), then the species ranking.
 */
export function buildStatisticsCsv({ from, to, daily, species, labels }: StatisticsCsvInput, delimiter = ","): string {
  // A third "note" column is only added when at least one day lacks data.
  const anyNoData = daily.some((d) => d.count === null);
  const dayRows: CsvCell[][] = daily.map((d) =>
    anyNoData ? [d.date, d.count, d.count === null ? labels.noData : ""] : [d.date, d.count],
  );
  const rows: CsvCell[][] = [
    [labels.period, from, to],
    [],
    [labels.date, labels.detections],
    ...dayRows,
    [],
    [labels.rank, labels.species, labels.scientificName, labels.category, labels.detections],
    ...species.map((s, i) => [i + 1, s.name, s.scientificName, labels.categories[s.category] ?? s.category, s.count]),
  ];
  return toCsv(rows, delimiter);
}

/** Only digits and dashes survive into the file name. */
export function csvFileName(from: string, to: string): string {
  const clean = (s: string) => s.replace(/[^0-9-]/g, "").slice(0, 10) || "unknown";
  return `birds-${clean(from)}_${clean(to)}.csv`;
}

/**
 * Spreadsheet apps in locales that use a decimal comma (such as Norwegian)
 * expect semicolon-separated files.
 */
export function csvDelimiterFor(locale: string): "," | ";" {
  return locale === "en" ? "," : ";";
}

/** Trigger a client-side download with a UTF-8 BOM so Excel shows æ, ø and å correctly. */
export function downloadCsv(content: string, fileName: string): void {
  const blob = new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
