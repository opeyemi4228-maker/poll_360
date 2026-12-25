"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * What makes a page behave like a display rather than a web page.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  A PROJECTOR HAS NOBODY STANDING AT IT
 *
 *  So the screen does for itself what a person would otherwise do every hour:
 *
 *  FILLS THE SCREEN    One click anywhere, or F, and the browser's bars go.
 *                      A browser only allows that after a press, so until
 *                      then a small line says so, and goes away by itself.
 *  STAYS AWAKE         The laptop driving a projector would otherwise dim and
 *                      sleep after ten minutes of nobody touching it.
 *  HIDES THE POINTER   An arrow parked in the middle of the count, on a
 *                      screen eight metres wide, is the first thing anyone
 *                      photographs.
 * ══════════════════════════════════════════════════════════════════════════
 */
export default function WallScreen({ children }) {
  const [full, setFull] = useState(true);
  const [hint, setHint] = useState(false);
  const [still, setStill] = useState(false);

  useEffect(() => {
    const sync = () => setFull(Boolean(document.fullscreenElement));
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  /* The hint shows for a few seconds after the page opens and after the
     pointer moves, and only while the screen is not already filled. */
  useEffect(() => {
    let hide = null;
    let rest = null;
    const wake = () => {
      setHint(true);
      setStill(false);
      clearTimeout(hide);
      clearTimeout(rest);
      hide = setTimeout(() => setHint(false), 6000);
      rest = setTimeout(() => setStill(true), 3000);
    };
    wake();
    window.addEventListener("pointermove", wake);
    return () => {
      window.removeEventListener("pointermove", wake);
      clearTimeout(hide);
      clearTimeout(rest);
    };
  }, []);

  /* Kept awake while it is on show. A browser drops the lock whenever the
     tab is hidden, so it is asked for again each time it comes back. */
  useEffect(() => {
    let lock = null;
    const ask = async () => {
      try {
        if (document.visibilityState === "visible" && "wakeLock" in navigator) lock = await navigator.wakeLock.request("screen");
      } catch {
        /* Refused (battery saver, an older browser). The display still works;
           the machine's own sleep setting is then what keeps it on. */
      }
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      document.removeEventListener("visibilitychange", ask);
      lock?.release?.().catch(() => {});
    };
  }, []);

  useEffect(() => {
    const fill = () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    };
    const key = (event) => {
      if (event.key === "f" || event.key === "F") {
        if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
        else fill();
      }
    };
    window.addEventListener("click", fill);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("click", fill);
      window.removeEventListener("keydown", key);
    };
  }, []);

  return (
    <div className={still ? "cursor-none" : undefined}>
      {children}
      {!full && hint && (
        <p className="pointer-events-none fixed bottom-[1.5rem] left-1/2 z-50 -translate-x-1/2 rounded-full bg-dash-ink px-[1.5rem] py-[0.65rem] text-[1.125rem] font-semibold text-white shadow-e3">
          Click anywhere, or press F, to fill this screen
        </p>
      )}
    </div>
  );
}

/**
 * A panel whose contents are shrunk, never cut, to the space it was given.
 *
 * ── WHY A DISPLAY NEEDS THIS AND A DESK DOES NOT ──────────────────────────
 * A desk scrolls. A projector cannot: whatever is below the bottom edge does
 * not exist for the room. And the same wall address is opened on a 1080p
 * projector in one room and a 4:3 television in another, so no fixed size is
 * right for both. This measures what the contents need at the panel's width
 * and zooms them down until they fit — the figures get smaller, and nothing
 * the room should read goes missing. Where there is room to spare it may also
 * grow them, up to `grow` times, so a short list does not sit in the top
 * third of a projector with the rest of the wall empty.
 */
export function FitBox({ children, className, grow = 1.35 }) {
  const outer = useRef(null);
  const inner = useRef(null);
  const [zoom, setZoom] = useState(1);
  const current = useRef(1);

  useLayoutEffect(() => {
    const box = outer.current;
    const content = inner.current;
    if (!box || !content) return undefined;
    let frame = null;

    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const room = box.clientHeight;
        if (!room) return;
        /* Zoom reflows the contents — a line that fits at one size wraps at
           a larger one — so height does not scale in a straight line with
           zoom. The largest zoom that fits is found by halving the gap
           between one that fits and one that does not. */
        const fits = (value) => {
          content.style.zoom = String(value);
          return content.getBoundingClientRect().height <= room + 1;
        };
        let z;
        if (fits(grow)) {
          z = grow;
        } else {
          let low = 0.35;
          let high = grow;
          for (let pass = 0; pass < 9; pass += 1) {
            const mid = (low + high) / 2;
            if (fits(mid)) low = mid;
            else high = mid;
          }
          z = low;
        }
        if (Math.abs(z - current.current) > 0.005) {
          current.current = z;
          setZoom(z);
        } else {
          content.style.zoom = String(current.current);
        }
      });
    };

    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    /* The contents change on every refresh of the figures. */
    /* A rolling figure (Ticker in DisplayMotion.jsx) changes its text every
       frame; measuring for each would re-fit sixty times a second. It is
       marked data-rolling while it rolls and its last value is measured. */
    const changes = new MutationObserver((records) => {
      const rolling = (node) => (node.nodeType === 1 ? node : node.parentElement)?.closest?.("[data-rolling]");
      if (records.every((record) => rolling(record.target))) return;
      fit();
    });
    changes.observe(content, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      changes.disconnect();
    };
  }, [grow]);

  return (
    <div ref={outer} className={className ?? "min-h-0 flex-1 overflow-hidden"}>
      <div ref={inner} style={{ zoom }}>
        {children}
      </div>
    </div>
  );
}
