"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { formatNumber } from "@/lib/utils";

/**
 * The motion on a display, and only motion that says something.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  EVERY MOVEMENT IS A FACT ARRIVING
 *
 *  A wall is read in glances from across a room. Motion is how it tells a
 *  glance that something changed since the last one — and so nothing here
 *  moves for decoration, and nothing moves forever except what is live:
 *
 *  A FIGURE CHANGES      it rolls from the old value to the new and glows
 *                        once in the accent (Ticker).
 *  A STATE CHANGES       its colour slides to the new one, it flashes, and a
 *                        ring spreads out from it (MapStage).
 *  SOMETHING ARRIVES     a ring spreads from the state it came from; states
 *                        that sent something in the last half-hour carry a
 *                        beacon; the new row lights up in its list (Live).
 *  A ROW IS NEW          it slides in and its background glows, then settles.
 *  THE VIEW TURNS        a bar in its chip shows how long it has left, and
 *                        the next view is asked for on the second it is due.
 *
 *  The board itself stays a server component that refreshes every few
 *  seconds; these pieces sit on top of what it draws and compare each refresh
 *  with the last. A screen set to reduce motion gets the figures without the
 *  movement (and globals.css switches the CSS half off the same way).
 * ══════════════════════════════════════════════════════════════════════════
 */

const calm = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const ACCENT = { light: "#1d6fd1", dark: "#9cc8ff" };

const FORMAT = {
  int: (value) => formatNumber(value),
  pct0: (value) => `${value.toFixed(0)}%`,
  pct1: (value) => `${value.toFixed(1)}%`,
};

/**
 * A figure that rolls to its new value. Drawn at its true value on the
 * server, so a screen without scripts, and the first paint, are never wrong;
 * on arrival it rises from zero once, and after that rolls between values.
 */
export function Ticker({ value, format = "int", rise = true, ms = 1200, className }) {
  const target = Number(value) || 0;
  const [shown, setShown] = useState(target);
  const live = useRef(null);
  const node = useRef(null);

  useEffect(() => {
    const first = live.current == null;
    const start = first ? (rise ? 0 : target) : live.current;
    if (start === target || calm()) {
      live.current = target;
      setShown(target);
      return undefined;
    }
    /* A change after the first paint glows once, so a glance catches it. */
    if (!first && node.current?.animate) {
      const dark = Boolean(node.current.closest(".on-board"));
      node.current.animate([{ color: dark ? ACCENT.dark : ACCENT.light }, { color: getComputedStyle(node.current).color }], { duration: 1800, easing: "ease-out" });
    }
    const begin = performance.now();
    let frame = 0;
    /* Marked while it rolls, so a panel that fits its contents (FitBox)
       measures the figure once it lands rather than on every frame. */
    const el = node.current;
    el?.setAttribute("data-rolling", "");
    const step = (now) => {
      const t = Math.min(1, (now - begin) / ms);
      const at = start + (target - start) * easeOut(t);
      live.current = t === 1 ? target : at;
      if (t === 1) el?.removeAttribute("data-rolling");
      setShown(live.current);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      el?.removeAttribute("data-rolling");
    };
  }, [target, rise, ms]);

  return (
    <span ref={node} className={className}>
      {(FORMAT[format] ?? FORMAT.int)(shown)}
    </span>
  );
}

/**
 * Watches a list the server draws and marks what changed between refreshes.
 * Each item carries `data-key`, and `data-value` when it has a reading:
 *   a key not seen before glows in (a new arrival, a new alert);
 *   a value that changed flashes (a state whose leader or light changed).
 * The first drawing marks nothing: the entrance animation covers it.
 */
export function Live({ children }) {
  const box = useRef(null);
  const seen = useRef(null);

  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const now = new Map([...root.querySelectorAll("[data-key]")].map((el) => [el.dataset.key, el]));
    const before = seen.current;
    seen.current = new Map([...now].map(([key, el]) => [key, el.dataset.value ?? ""]));
    if (!before || calm()) return;
    for (const [key, el] of now) {
      if (!el.animate) continue;
      if (!before.has(key)) {
        el.animate(
          [
            { backgroundColor: "rgb(37 125 224 / 0.16)", boxShadow: "inset 0.25rem 0 0 rgb(37 125 224 / 0.9)" },
            { backgroundColor: "rgb(37 125 224 / 0)", boxShadow: "inset 0.25rem 0 0 rgb(37 125 224 / 0)" },
          ],
          { duration: 3200, easing: "cubic-bezier(.3,0,.2,1)" }
        );
      } else if (before.get(key) !== (el.dataset.value ?? "")) {
        el.animate([{ backgroundColor: "rgb(37 125 224 / 0.22)", transform: "scale(1.03)" }, { backgroundColor: "rgb(37 125 224 / 0)", transform: "none" }], {
          duration: 1600,
          easing: "ease-out",
        });
      }
    }
  });

  return (
    <div ref={box} className="contents">
      {children}
    </div>
  );
}

/**
 * The map's moving half, over the server-drawn map.
 *
 * Each state's path carries data-state (its number), data-fill, data-name and
 * data-tip ("line|line"). From those this:
 *   flashes a state and spreads a ring from it when its colour changes;
 *   spreads a ring from the state of every arrival not seen before;
 *   keeps a beacon on each state that sent something in the last 30 minutes;
 *   on hover — of the state, or of its tile in the column beside the map —
 *   lifts that state, dims the rest, and shows a card with its reading.
 *
 * `points`: state number → [x, y] in the map's own units (its label point).
 * `pings`:  the arrivals, newest first: { id, state, ago, critical }.
 */
export function MapStage({ viewBox, label, points, pings = [], children }) {
  const wrap = useRef(null);
  const base = useRef(null);
  const fills = useRef(null);
  const heard = useRef(null);
  const [rings, setRings] = useState([]);
  const [hot, setHot] = useState(null);
  const [tip, setTip] = useState(null);
  const [width, height] = viewBox.split(" ").slice(2).map(Number);

  const ring = (state, tone = "white", delay = 0) => {
    const at = points[state];
    if (!at) return;
    const id = `${state}-${Math.random().toString(36).slice(2)}`;
    setRings((list) => [...list.slice(-11), { id, x: at[0], y: at[1], tone, delay }]);
  };

  /* After every refresh: which states changed colour, which arrivals are new. */
  useEffect(() => {
    const svg = base.current;
    if (!svg) return;
    const paths = [...svg.querySelectorAll("[data-state]")];
    const now = new Map(paths.map((el) => [el.dataset.state, el.dataset.fill]));
    const before = fills.current;
    fills.current = now;

    const ids = new Set(pings.map((row) => row.id));
    const was = heard.current;
    heard.current = ids;
    if (calm()) return;

    if (before) {
      for (const el of paths) {
        const state = el.dataset.state;
        if (before.has(state) && before.get(state) !== el.dataset.fill) {
          el.animate?.([{ filter: "brightness(2.2) saturate(1.4)" }, { filter: "none" }], { duration: 1600, easing: "ease-out" });
          ring(state, "white");
        }
      }
    }
    if (was) {
      pings.filter((row) => !was.has(row.id) && row.state).forEach((row, index) => ring(row.state, row.critical ? "red" : "blue", index * 0.25));
    } else if (pings[0]?.state && pings[0].ago <= 60) {
      /* On arrival, once, the newest place: after the states have drawn in. */
      ring(pings[0].state, pings[0].critical ? "red" : "blue", 1.1);
    }
  });

  /* Hovering a state's tile anywhere on the screen lights the state here. */
  useEffect(() => {
    const over = (event) => {
      const tile = event.target.closest?.("[data-tile]");
      if (tile) setHot(tile.dataset.tile);
      else if (!event.target.closest?.("[data-state]")) setHot(null);
    };
    document.addEventListener("pointerover", over);
    return () => document.removeEventListener("pointerover", over);
  }, []);

  /* Mark the hot state on the map and on its tile; place the card by it. */
  useEffect(() => {
    const svg = base.current;
    const box = wrap.current;
    document.querySelectorAll("[data-hot]").forEach((el) => el.removeAttribute("data-hot"));
    if (!svg || !box || !hot) {
      box?.removeAttribute("data-hot");
      setTip(null);
      return;
    }
    box.setAttribute("data-hot", hot);
    const path = svg.querySelector(`[data-state="${hot}"]`);
    path?.setAttribute("data-hot", "");
    document.querySelectorAll(`[data-tile="${hot}"]`).forEach((el) => el.setAttribute("data-hot", ""));
    const at = points[hot];
    if (!path || !at) return setTip(null);
    const rect = svg.getBoundingClientRect();
    const outer = box.getBoundingClientRect();
    const scale = Math.min(rect.width / width, rect.height / height);
    const x = rect.left - outer.left + (rect.width - width * scale) / 2 + at[0] * scale;
    const y = rect.top - outer.top + (rect.height - height * scale) / 2 + at[1] * scale;
    setTip({ x, y, right: x > outer.width * 0.62, name: path.dataset.name, lines: (path.dataset.tip ?? "").split("|").filter(Boolean) });
  }, [hot, points, width, height]);

  /* Beacons: each state heard from in the last half-hour, once, newest first. */
  const beacons = [];
  const lit = new Set();
  for (const row of pings) {
    if (!row.state || lit.has(row.state) || row.ago > 30 || !points[row.state]) continue;
    lit.add(row.state);
    beacons.push({ state: row.state, at: points[row.state], fresh: row.ago <= 5, critical: row.critical });
  }

  return (
    <div
      ref={wrap}
      className="map-stage relative h-full w-full"
      onPointerOver={(event) => {
        const path = event.target.closest?.("[data-state]");
        if (path) setHot(path.dataset.state);
      }}
      onPointerLeave={() => setHot(null)}
    >
      <svg ref={base} viewBox={viewBox} className="h-full w-full" role="img" aria-label={label}>
        {children}
      </svg>
      <svg viewBox={viewBox} className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
        {beacons.map((beacon) => (
          <g key={beacon.state} transform={`translate(${beacon.at[0]} ${beacon.at[1] - 26})`} className={beacon.critical ? "map-beacon is-red" : "map-beacon"}>
            <circle r="9" className="map-beacon-ring" />
            {beacon.fresh && <circle r="9" className="map-beacon-ring is-late" />}
            <circle r="4.5" className="map-beacon-dot" />
          </g>
        ))}
        {rings.map((item) => (
          <circle
            key={item.id}
            cx={item.x}
            cy={item.y}
            r="16"
            className={`map-ripple is-${item.tone}`}
            style={{ animationDelay: `${item.delay}s` }}
            onAnimationEnd={() => setRings((list) => list.filter((row) => row.id !== item.id))}
          />
        ))}
      </svg>
      {tip && (
        <div
          className="map-tip pointer-events-none absolute z-10 min-w-[13rem] rounded-[0.8rem] border border-white/15 bg-[oklch(20%_0.03_268/0.94)] px-[1rem] py-[0.7rem] text-white shadow-e3 backdrop-blur-sm"
          style={{ left: tip.x, top: tip.y, transform: `translate(${tip.right ? "calc(-100% - 1.5rem)" : "1.5rem"}, -50%)` }}
        >
          <p className="text-[1.15rem] font-bold">{tip.name}</p>
          {tip.lines.map((line) => (
            <p key={line} className="mt-[0.15rem] text-[1rem] text-white/75 tabular-nums">
              {line}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The chips of a display taking turns. The one up fills as its time runs
 * out, and when it is due the next view is asked for on that second rather
 * than at the next routine refresh.
 */
export function TurnChips({ names, at, every }) {
  const router = useRouter();

  useEffect(() => {
    const gone = (Date.now() / 1000) % every;
    const next = setTimeout(() => router.refresh(), (every - gone) * 1000 + 300);
    return () => clearTimeout(next);
  }, [at, every, router]);

  /* The fill starts as far along as the turn already is: set when the chip
     reaches the page, since the server cannot know when it will be shown. */
  const along = (el) => {
    if (el) el.style.animationDelay = `-${((Date.now() / 1000) % every).toFixed(2)}s`;
  };

  return (
    <ol className="flex shrink-0 items-center gap-[0.4rem]" aria-label={`Taking turns every ${every} seconds`}>
      {names.map((label, index) => (
        <li
          key={label}
          aria-current={index === at ? "true" : undefined}
          className={
            index === at
              ? "relative overflow-hidden rounded-full border border-dash-ink bg-dash-ink px-[0.8rem] py-[0.3rem] text-[0.95rem] font-semibold text-white"
              : "rounded-full border border-dash-line bg-dash-card px-[0.8rem] py-[0.3rem] text-[0.95rem] font-semibold text-dash-muted"
          }
        >
          {index === at && <span key={at} ref={along} aria-hidden="true" className="turn-fill" style={{ animationDuration: `${every}s` }} />}
          <span className="relative">{label}</span>
        </li>
      ))}
      <li className="pl-[0.3rem] text-[0.95rem] text-dash-muted">every {every}s</li>
    </ol>
  );
}
