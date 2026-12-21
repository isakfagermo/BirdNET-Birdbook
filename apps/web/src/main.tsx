import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PublicStationConfig } from "@companion/shared";
import "@/styles/index.css";
import { fetchConfig, queryKeys } from "@/api/queries";
import { ApiError } from "@/api/client";
import { ConfigProvider, FALLBACK_CONFIG } from "@/app/config";
import { detectInitialLocale, initI18n } from "@/lib/i18n";
import { setStationTimeZone } from "@/lib/format";
import { App } from "@/app/App";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) => {
        if (err instanceof ApiError && ["notFound", "bad", "disabled", "rateLimited"].includes(err.kind)) return false;
        return count < 2;
      },
      retryDelay: (n) => Math.min(1000 * 2 ** n, 8000),
      refetchOnWindowFocus: true,
      networkMode: "offlineFirst",
    },
  },
});

async function bootstrap() {
  let config: PublicStationConfig = FALLBACK_CONFIG;
  try {
    config = await fetchConfig();
  } catch {
    /* offline on first load: fall back to defaults; the service worker usually has a cached copy */
  }
  queryClient.setQueryData(queryKeys.config, config);
  setStationTimeZone(config.timezone);
  initI18n(detectInitialLocale(config.defaultLocale, config.detectBrowserLocale));
  document.title = config.appName;

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ConfigProvider value={config}>
          <App />
        </ConfigProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

void bootstrap();
