import { Bird, ChartColumnBig, Headphones, House, Radio } from "lucide-react";

export const NAV_ITEMS = [
  { to: "/", key: "home", icon: House, end: true },
  { to: "/birds", key: "birds", icon: Bird, end: false },
  { to: "/recordings", key: "recordings", icon: Headphones, end: false },
  { to: "/statistics", key: "statistics", icon: ChartColumnBig, end: false },
  { to: "/live", key: "live", icon: Radio, end: false },
] as const;
