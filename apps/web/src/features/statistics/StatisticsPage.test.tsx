import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ConfigProvider, FALLBACK_CONFIG } from "@/app/config";
import { initI18n } from "@/lib/i18n";
import StatisticsPage from "./StatisticsPage";

const days = [
  { date: "2026-12-15", count: null },
  { date: "2026-12-16", count: 0 },
  { date: "2026-12-17", count: 12 },
  { date: "2026-12-18", count: 40 },
  { date: "2026-12-19", count: 7 },
  { date: "2026-12-20", count: 3 },
  { date: "2026-12-21", count: 9 },
];

function payload(path: string): unknown {
  const base = { from: "2026-12-15", to: "2026-12-21" };
  if (path.startsWith("/api/v1/statistics/summary"))
    return { ...base, totalDetections: 71, uniqueSpecies: 4, lifetimeSpecies: 30, previous: { from: "2026-12-08", to: "2026-12-14", totalDetections: 50, uniqueSpecies: 6 } };
  if (path.startsWith("/api/v1/statistics/daily")) return { ...base, days };
  if (path.startsWith("/api/v1/statistics/hourly")) return { ...base, hours: Array.from({ length: 24 }, (_, h) => (h === 6 ? 20 : 2)) };
  if (path.startsWith("/api/v1/statistics/heatmap"))
    return { ...base, rows: Array.from({ length: 7 }, (_, r) => Array.from({ length: 24 }, (_, h) => (r === 1 && h === 6 ? 9 : 1))) };
  if (path.startsWith("/api/v1/statistics/species"))
    return {
      ...base,
      species: [
        { id: "parmaj", scientificName: "Parus major", names: { en: "Great Tit", nb: "Kjøttmeis" }, category: "bird", imageUrl: "/x.jpg", count: 50 },
        { id: "dog", scientificName: "Dog", names: { en: "Dog" }, category: "other", imageUrl: "/y.jpg", count: 21 },
      ],
    };
  if (path.startsWith("/api/v1/statistics/discoveries")) return { ...base, species: [] };
  return {};
}

beforeAll(() => {
  initI18n("en");
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", RO);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => new Response(JSON.stringify(payload(path)), { status: 200, headers: { "content-type": "application/json" } })),
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderPage(url = "/statistics") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: "/statistics", element: <StatisticsPage /> }], { initialEntries: [url] });
  return render(
    <QueryClientProvider client={client}>
      <ConfigProvider value={FALLBACK_CONFIG}>
        <RouterProvider router={router} />
      </ConfigProvider>
    </QueryClientProvider>,
  );
}

describe("StatisticsPage", () => {
  it("renders KPIs with comparison, charts and the species ranking", async () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Statistics" })).toBeInTheDocument();
    expect(await screen.findByText("71")).toBeInTheDocument();
    expect(screen.getByText("↑ 42% from the previous period")).toBeInTheDocument();
    expect(screen.getByText("2 species fewer than the previous period")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Detections per day" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Activity by weekday and hour" })).toBeInTheDocument();
    expect(await screen.findByText("Great Tit")).toBeInTheDocument();
    expect(screen.getByText("Other sound")).toBeInTheDocument();
    expect(await screen.findByText("No new species in this period.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /Download data/ })).toBeEnabled());
  });

  it("shows days without data as 'No data' in the table, never as 0", async () => {
    renderPage();
    const card = (await screen.findByRole("heading", { name: "Detections per day" })).closest("section")!;
    const toggle = await within(card).findByRole("button", { name: "Show as table" });
    toggle.click();
    const table = await within(card).findByRole("table");
    const firstDay = within(table).getByRole("rowheader", { name: /15 Dec 2026/ }).closest("tr")!;
    expect(within(firstDay).getByText("No data")).toBeInTheDocument();
  });
});
