import { Suspense, useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { BottomNav } from "./BottomNav";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { MiniPlayer } from "./MiniPlayer";
import { ConnectionBanner, UpdateBanner } from "./Banners";
import { RecordingEngine } from "@/components/audio/RecordingEngine";
import { LiveEngine } from "@/components/audio/LiveEngine";
import { useRealtime } from "@/hooks/useRealtime";
import { useAppUpdate } from "@/pwa/useAppUpdate";
import { usePlayerStore } from "@/stores/player";
import { PageSkeleton } from "./PageSkeleton";
import { cn } from "@/lib/cn";

export function AppShell() {
  const { t } = useTranslation();
  useRealtime();
  const update = useAppUpdate();
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const hasPlayer = usePlayerStore((s) => s.track !== null);

  // Move focus to the page on navigation for screen-reader users, and scroll to top.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo({ top: 0 });
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);

  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-xl focus:bg-surface focus:px-4 focus:py-3 focus:shadow-card"
      >
        {t("skipToContent")}
      </a>
      <Sidebar />
      <div className="min-w-0 flex-1">
        <main
          id="main"
          ref={mainRef}
          tabIndex={-1}
          className={cn(
            "mx-auto w-full max-w-5xl px-page outline-none lg:pt-8",
            hasPlayer ? "pb-60 lg:pb-44" : "pb-28 lg:pb-12",
          )}
        >
          <TopBar />
          {update.show && <UpdateBanner onUpdate={update.apply} onDismiss={update.dismiss} />}
          <ConnectionBanner />
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <MiniPlayer />
      <BottomNav />
      <RecordingEngine />
      <LiveEngine />
    </div>
  );
}
