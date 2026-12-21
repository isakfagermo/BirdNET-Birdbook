import { describe, expect, it } from "vitest";
import { buildStatisticsCsv, csvDelimiterFor, csvFileName, escapeCsvCell, toCsv, type StatisticsCsvLabels } from "./csv";

const labels: StatisticsCsvLabels = {
  period: "Period",
  date: "Date",
  detections: "Detections",
  noData: "No data",
  rank: "Rank",
  species: "Species",
  scientificName: "Scientific name",
  category: "Category",
  categories: { bird: "Bird", other: "Other sound" },
};

describe("escapeCsvCell", () => {
  it("writes plain values unchanged", () => {
    expect(escapeCsvCell("Kjøttmeis")).toBe("Kjøttmeis");
    expect(escapeCsvCell(42)).toBe("42");
    expect(escapeCsvCell(0)).toBe("0");
  });

  it("writes null, undefined and non-finite numbers as empty cells", () => {
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
    expect(escapeCsvCell(Number.NaN)).toBe("");
    expect(escapeCsvCell(Number.POSITIVE_INFINITY)).toBe("");
  });

  it("quotes fields with delimiters, quotes, line breaks or edge spaces", () => {
    expect(escapeCsvCell("a,b")).toBe('"a,b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(escapeCsvCell("cr\rhere")).toBe('"cr\rhere"');
    expect(escapeCsvCell(" padded ")).toBe('" padded "');
  });

  it("respects the chosen delimiter", () => {
    expect(escapeCsvCell("a;b", ";")).toBe('"a;b"');
    expect(escapeCsvCell("a,b", ";")).toBe("a,b");
  });

  it("neutralises spreadsheet formula injection", () => {
    expect(escapeCsvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(escapeCsvCell("+1")).toBe("'+1");
    expect(escapeCsvCell("-2+3")).toBe("'-2+3");
    expect(escapeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(escapeCsvCell("\tcmd")).toBe("'\tcmd");
    expect(escapeCsvCell("=1,2")).toBe("\"'=1,2\"");
  });

  it("does not alter numbers, which cannot be formulas", () => {
    expect(escapeCsvCell(-5)).toBe("-5");
  });
});

describe("toCsv", () => {
  it("joins rows with CRLF and cells with the delimiter", () => {
    expect(toCsv([["a", 1], [], ["b", null]])).toBe("a,1\r\n\r\nb,");
    expect(toCsv([["a", 1]], ";")).toBe("a;1");
  });
});

describe("buildStatisticsCsv", () => {
  const species = [
    { name: "Kjøttmeis", scientificName: "Parus major", category: "bird" as const, count: 120 },
    { name: "=evil()", scientificName: "Evil, the", category: "other" as const, count: 3 },
  ];

  it("contains the period, daily counts and the species ranking", () => {
    const csv = buildStatisticsCsv({
      from: "2026-12-01",
      to: "2026-12-03",
      daily: [
        { date: "2026-12-01", count: 5 },
        { date: "2026-12-02", count: 0 },
        { date: "2026-12-03", count: 7 },
      ],
      species,
      labels,
    });
    expect(csv.split("\r\n")).toEqual([
      "Period,2026-12-01,2026-12-03",
      "",
      "Date,Detections",
      "2026-12-01,5",
      "2026-12-02,0",
      "2026-12-03,7",
      "",
      "Rank,Species,Scientific name,Category,Detections",
      "1,Kjøttmeis,Parus major,Bird,120",
      "2,'=evil(),\"Evil, the\",Other sound,3",
    ]);
  });

  it("marks days without data as empty, never as zero", () => {
    const csv = buildStatisticsCsv(
      {
        from: "2026-12-01",
        to: "2026-12-02",
        daily: [
          { date: "2026-12-01", count: null },
          { date: "2026-12-02", count: 4 },
        ],
        species: [],
        labels,
      },
      ";",
    );
    const lines = csv.split("\r\n");
    expect(lines).toContain("2026-12-01;;No data");
    expect(lines).toContain("2026-12-02;4;");
    expect(lines).not.toContain("2026-12-01;0;No data");
  });
});

describe("helpers", () => {
  it("builds a safe file name", () => {
    expect(csvFileName("2026-12-01", "2026-12-21")).toBe("birds-2026-12-01_2026-12-21.csv");
    expect(csvFileName("../../etc", "2026-12-21<script>")).toBe("birds-unknown_2026-12-21.csv");
  });

  it("uses semicolons for decimal-comma locales", () => {
    expect(csvDelimiterFor("en")).toBe(",");
    expect(csvDelimiterFor("nb")).toBe(";");
  });
});
