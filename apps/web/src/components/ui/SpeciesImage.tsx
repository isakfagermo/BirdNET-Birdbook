import { Bird } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { cn } from "@/lib/cn";

type LoadState = { src: string; attempt: number; state: "loading" | "loaded" | "failed" };

/**
 * Species photograph with a fixed aspect ratio (no layout shift), lazy loading
 * and a calm placeholder. BirdNET-Go fetches uncached photos in the background,
 * so a failed load is retried once after a short delay.
 *
 * The load state is tied to the src it belongs to rather than reset in an
 * effect: a photo already in the browser's memory cache can fire `load` before
 * effects run, and a reset afterwards would hide a photo that has loaded.
 */
export function SpeciesImage({
  src,
  alt,
  className,
  imgClassName,
  eager,
  sizes,
}: {
  src: string;
  alt: string;
  className?: string;
  imgClassName?: string;
  eager?: boolean;
  sizes?: string;
}) {
  const [load, setLoad] = useState<LoadState>({ src, attempt: 0, state: "loading" });
  const current: LoadState = load.src === src ? load : { src, attempt: 0, state: "loading" };
  const { attempt, state } = current;

  const markLoaded = useCallback(() => setLoad((l) => ({ ...(l.src === src ? l : { src, attempt: 0 }), state: "loaded" })), [src]);
  const markFailed = useCallback(() => setLoad((l) => ({ ...(l.src === src ? l : { src, attempt: 0 }), state: "failed" })), [src]);

  // An image that finished before React attached its handlers still counts as loaded.
  const imgRef = useCallback(
    (img: HTMLImageElement | null) => {
      if (img?.complete && img.naturalWidth > 0) markLoaded();
    },
    [markLoaded],
  );

  useEffect(() => {
    if (state !== "failed" || attempt >= 1) return;
    const t = setTimeout(() => setLoad({ src, attempt: attempt + 1, state: "loading" }), 5000);
    return () => clearTimeout(t);
  }, [src, state, attempt]);

  return (
    <div className={cn("relative overflow-hidden bg-surface-2", className)}>
      {state !== "loaded" && (
        <div className="absolute inset-0 flex items-center justify-center text-sage" aria-hidden>
          <Bird className="size-1/4 min-h-6 min-w-6 opacity-60" strokeWidth={1.5} />
        </div>
      )}
      {!(state === "failed" && attempt >= 1) && (
        // Failed loads are not cached, so a new element (new key) re-requests the image.
        <img
          key={`${src}#${attempt}`}
          ref={imgRef}
          src={src}
          alt={alt}
          sizes={sizes}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          onLoad={markLoaded}
          onError={markFailed}
          className={cn(
            "absolute inset-0 size-full object-cover transition-opacity duration-300",
            state === "loaded" ? "opacity-100" : "opacity-0",
            imgClassName,
          )}
        />
      )}
    </div>
  );
}
