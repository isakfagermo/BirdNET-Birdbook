import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { initI18n } from "@/lib/i18n";
import { useRealtimeStore, type PendingEntry } from "@/stores/realtime";
import { HearingNow } from "./HearingNow";

const entry = (speciesId: string, status: PendingEntry["status"], en: string, nb?: string): PendingEntry => ({
  speciesId,
  scientificName: speciesId,
  names: nb ? { en, nb } : { en },
  status,
});

const renderBox = () =>
  render(
    <MemoryRouter>
      <HearingNow />
    </MemoryRouter>,
  );

beforeAll(() => {
  initI18n("en");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  act(() => useRealtimeStore.setState({ pending: [], pendingAt: 0 }));
});

describe("HearingNow", () => {
  it("renders nothing when no bird is being heard", () => {
    const { container } = renderBox();
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when every candidate was rejected", () => {
    act(() => useRealtimeStore.getState().setPending([entry("corvus-frugilegus", "rejected", "Rook")]));
    const { container } = renderBox();
    expect(container).toBeEmptyDOMElement();
  });

  it("shows birds being heard and confirmed, once per species", async () => {
    act(() =>
      useRealtimeStore
        .getState()
        .setPending([
          entry("corvus-frugilegus", "active", "Rook"),
          entry("corvus-frugilegus", "approved", "Rook"),
          entry("pica-pica", "active", "Eurasian Magpie"),
          entry("passer-domesticus", "rejected", "House Sparrow"),
        ]),
    );
    renderBox();
    expect(await screen.findByRole("heading", { name: "Hearing right now" })).toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.getByText("Rook")).toBeInTheDocument();
    expect(screen.getByText("Detected")).toBeInTheDocument();
    expect(screen.getByText("Listening… not confirmed yet")).toBeInTheDocument();
    expect(screen.queryByText("House Sparrow")).not.toBeInTheDocument();
  });

  it("closes with an animation when BirdNET-Go stops hearing the bird, then leaves the page", async () => {
    act(() => useRealtimeStore.getState().setPending([entry("pica-pica", "active", "Eurasian Magpie")]));
    const { container } = renderBox();
    expect(await screen.findByRole("link", { name: /Eurasian Magpie/ })).toBeInTheDocument();
    const box = container.firstElementChild as HTMLElement;
    expect(box.dataset.state).toBe("open");

    act(() => useRealtimeStore.getState().setPending([]));
    // Closing: still drawn (for the animation) but hidden from assistive technology and not focusable.
    expect(box.dataset.state).toBe("closed");
    expect(screen.queryByRole("link", { name: /Eurasian Magpie/ })).not.toBeInTheDocument();
    expect(box).toHaveAttribute("aria-hidden", "true");

    fireEvent.transitionEnd(box);
    expect(container).toBeEmptyDOMElement();
  });

  it("opens from a collapsed state so the page can slide down", async () => {
    act(() => useRealtimeStore.getState().setPending([entry("pica-pica", "active", "Eurasian Magpie")]));
    const { container } = renderBox();
    const box = container.firstElementChild as HTMLElement;
    expect(box.dataset.state).toBe("closed");
    await screen.findByRole("link", { name: /Eurasian Magpie/ });
    expect(box.dataset.state).toBe("open");
  });

  it("hides a snapshot that stopped updating", () => {
    vi.useFakeTimers();
    act(() => useRealtimeStore.getState().setPending([entry("pica-pica", "active", "Eurasian Magpie")]));
    const { container } = renderBox();
    act(() => vi.advanceTimersByTime(100));
    expect(screen.getByRole("link", { name: /Eurasian Magpie/ })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(65_000));
    expect(screen.queryByRole("link", { name: /Eurasian Magpie/ })).not.toBeInTheDocument();
    expect((container.firstElementChild as HTMLElement).dataset.state).toBe("closed");
  });
});
