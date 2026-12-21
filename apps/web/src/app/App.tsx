import { lazy } from "react";
import { createBrowserRouter, RouterProvider } from "react-router";
import { AppShell } from "@/components/layout/AppShell";
import { HomePage } from "@/features/dashboard/HomePage";
import { NotFoundPage } from "@/app/NotFoundPage";

// Route-based code splitting: charts and HLS are only loaded when needed.
const BirdsPage = lazy(() => import("@/features/encyclopedia/BirdsPage"));
const SpeciesPage = lazy(() => import("@/features/encyclopedia/SpeciesPage"));
const RecordingsPage = lazy(() => import("@/features/recordings/RecordingsPage"));
const DetectionPage = lazy(() => import("@/features/recordings/DetectionPage"));
const StatisticsPage = lazy(() => import("@/features/statistics/StatisticsPage"));
const LivePage = lazy(() => import("@/features/live/LivePage"));

const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      { index: true, element: <HomePage /> },
      { path: "birds", element: <BirdsPage /> },
      { path: "birds/:id", element: <SpeciesPage /> },
      { path: "recordings", element: <RecordingsPage /> },
      { path: "recordings/:id", element: <DetectionPage /> },
      { path: "statistics", element: <StatisticsPage /> },
      { path: "live", element: <LivePage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
