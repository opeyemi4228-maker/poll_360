"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Africa/Lagos" });

/**
 * Keeps a wall current and shows the time. A wall has no keyboard, so it
 * asks for itself every few seconds, and says so plainly when it cannot.
 */
export default function WallRefresh({ seconds = 4, clock = true }) {
  const router = useRouter();
  const [now, setNow] = useState(null);
  const [online, setOnline] = useState(true);
  /* Counts the checks, so the ring beside "Live" starts again with each one. */
  const [pulls, setPulls] = useState(0);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const pull = setInterval(() => {
      setOnline(navigator.onLine);
      if (navigator.onLine && document.visibilityState === "visible") {
        router.refresh();
        setPulls((n) => n + 1);
      }
    }, seconds * 1000);
    return () => {
      clearInterval(tick);
      clearInterval(pull);
    };
  }, [router, seconds]);

  return (
    <div>
      {clock && (
        <time className="figure block text-[3rem] leading-none font-semibold tabular-nums" suppressHydrationWarning>
          {now ? CLOCK.format(now) : "--:--:--"} <span className="text-[1.25rem] font-medium text-dash-muted">WAT</span>
        </time>
      )}
      {/* Said in words, because a screen that has stopped updating looks
          exactly like one that has not had anything new to show. */}
      {online ? (
        <p className="mt-[0.6rem] flex items-center gap-[0.5rem] text-[1.05rem] text-dash-muted">
          {/* The dot is live; the ring around it fills until the next check. */}
          <span aria-hidden="true" className="relative inline-flex size-[1.1rem] items-center justify-center">
            <svg viewBox="0 0 20 20" className="absolute inset-0 size-full -rotate-90">
              <circle cx="10" cy="10" r="8.5" fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="2" />
              <circle key={pulls} cx="10" cy="10" r="8.5" fill="none" strokeWidth="2" strokeLinecap="round" pathLength="100" className="refresh-sweep stroke-light-green" style={{ animationDuration: `${seconds}s` }} />
            </svg>
            <span className="room-pulse size-[0.5rem] rounded-full bg-light-green" />
          </span>
          Live · checks every {seconds} seconds
        </p>
      ) : (
        <p role="alert" className="mt-[0.6rem] inline-flex rounded-full bg-light-red px-[0.9rem] py-[0.3rem] text-[1.05rem] font-semibold text-white">
          Offline · figures frozen
        </p>
      )}
    </div>
  );
}
