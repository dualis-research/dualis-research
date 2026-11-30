"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Plays an edge figure's animation once, the first time it scrolls into view (Thierry 2026-11-30). The figure's
 * resting state is its final shape: the start state and the motion live in CSS under
 * `prefers-reduced-motion: no-preference`, so a visitor who asks for reduced motion sees the final shape at once.
 */
export function EdgeReveal({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"idle" | "in">("idle");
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
  return (
    <div ref={ref} className="edge-reveal" data-reveal={state}>
      {children}
    </div>
  );
}
