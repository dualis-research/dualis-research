"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** After its first play, the figure plays again every this many milliseconds (Thierry 2026-11-30). */
const REPLAY_MS = 10_000;

/**
 * Plays an edge figure's animation the first time it scrolls into view, then again every 10 seconds (Thierry
 * 2026-11-30). Each replay remounts the figure, so its CSS animations start over. The figure's resting state is its
 * final shape: the start state and the motion live in CSS under `prefers-reduced-motion: no-preference`, and no replay
 * runs for a visitor who asks for reduced motion, who sees the final shape at once.
 */
export function EdgeReveal({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"idle" | "in">("idle");
  const [play, setPlay] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setState("in");
          io.disconnect();
        }
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (state !== "in" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setPlay((n) => n + 1), REPLAY_MS);
    return () => window.clearInterval(timer);
  }, [state]);
  return (
    <div ref={ref} className="edge-reveal" data-reveal={state}>
      <div key={play}>{children}</div>
    </div>
  );
}
