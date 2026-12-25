import { cn, formatNumber } from "@/lib/utils";
import { Ticker } from "./DisplayMotion";

/**
 * The charts on a display.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  DRAWN FOR A WALL, NOT A DESK
 *
 *  A display is read from across a room and nobody touches it, so there is no
 *  hover here: every chart carries its own words. A segmented bar prints each
 *  part's share inside it where it fits and names every part, with its
 *  figure, in the legend underneath. A column chart labels its peak and its
 *  latest column, and the hours along its foot. Each chart also has a plain
 *  description for a screen reader.
 *
 *  Built in HTML rather than a scaled SVG, so the words stay crisp at any
 *  size: every measure is in rem, and a rem on a display is sized from the
 *  screen (see `.display` in globals.css).
 *
 *  The marks follow the dashboards' chart rules: bars at most a slot wide with
 *  air either side, a rounded data end and a square base, a 2px surface gap
 *  between touching parts, hairline guides, and text always in the text
 *  colours, never in a bar's colour.
 * ══════════════════════════════════════════════════════════════════════════
 */

const share = (value, total) => (total > 0 ? (value / total) * 100 : 0);
/* Never "100%" for a part that is not the whole, nor "0%" for one that is there. */
const pct = (value) => {
  if (value > 99.5 && value < 100) return `${Math.min(99.9, value).toFixed(1)}%`;
  if (value > 0 && value < 0.5) return "under 1%";
  return `${value >= 10 || value === 0 ? value.toFixed(0) : value.toFixed(1)}%`;
};

/**
 * One whole split into its parts: the traffic lights of every polling unit,
 * the national vote, how many records agree. Widths are the shares; a part at
 * zero draws nothing; the legend names every part in order with its figure.
 *
 * `parts`: { key, label, value, color, ink? } — `ink: "dark"` for a light fill.
 */
export function SegmentBar({ parts, total = null, tall = true, legend = true, className, label }) {
  const whole = total ?? parts.reduce((sum, part) => sum + (part.value || 0), 0);
  const shown = parts.filter((part) => part.value > 0);
  const said = parts.map((part) => `${part.label} ${formatNumber(part.value)} (${pct(share(part.value, whole))})`).join(", ");
  return (
    <figure className={cn("min-w-0", className)} aria-label={label ? `${label}: ${said}` : said}>
      <div className={cn("motion-sweep flex w-full gap-[2px] overflow-hidden", tall ? "h-[1.75rem] rounded-[0.3rem]" : "h-[0.55rem] rounded-full")} aria-hidden="true">
        {whole > 0 ? (
          shown.map((part) => {
            const s = share(part.value, whole);
            return (
              <span
                key={part.key}
                className={cn("motion-part flex min-w-[3px] items-center overflow-hidden", tall && "rounded-[0.25rem] px-[0.45rem]")}
                style={{ width: `${s}%`, background: part.color }}
              >
                {/* The share inside the block only where it fits with room either side. */}
                {tall && s >= 9 && (
                  <span className={cn("text-[0.95rem] leading-none font-semibold tabular-nums", part.ink === "dark" ? "text-dash-ink" : "text-white")}>{pct(s)}</span>
                )}
              </span>
            );
          })
        ) : (
          <span className="h-full w-full bg-dash-bg" />
        )}
      </div>
      {legend && (
        <figcaption className="mt-[0.55rem] flex flex-wrap gap-x-[1.1rem] gap-y-[0.3rem]">
          {parts.map((part) => (
            <span key={part.key} className="flex items-center gap-[0.4rem] text-[0.95rem] text-dash-muted">
              <span aria-hidden="true" className="size-[0.7rem] shrink-0 rounded-[0.15rem]" style={{ background: part.color }} />
              <span className="font-semibold text-dash-ink">{part.label}</span>
              <Ticker value={part.value} className="tabular-nums" />
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  );
}

const SLOT_TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Lagos" });

/**
 * Half-hour by half-hour, how much arrived: the shape of the day.
 *
 * Each series is its own row on the same clock — never two scales on one
 * chart. The first row is the one the chart is about and takes most of the
 * height; the others sit underneath it, thinner, so a rise in reports can be
 * read against a rise in results without pretending they are one measure.
 *
 * `slots`: [{ at, [key]: number }], oldest first.
 * `series`: [{ key, label, color }], the first is the main one.
 */
export function PaceChart({ slots, series, className, empty = "Nothing has arrived yet today." }) {
  if (!slots?.length || slots.every((slot) => series.every((row) => !slot[row.key]))) {
    return <p className="rounded-[0.75rem] bg-dash-bg px-[1.25rem] py-[1.25rem] text-center text-[1.15rem] text-dash-muted">{empty}</p>;
  }
  const n = slots.length;
  /* Hours along the foot: about six of them, on the hour. */
  const every = Math.max(2, Math.ceil(n / 6 / 2) * 2);
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
      <div className="flex min-h-0 flex-1 flex-col gap-[0.6rem]">
        {series.map((row, index) => {
          const values = slots.map((slot) => slot[row.key] ?? 0);
          const top = Math.max(...values, 1);
          const peakAt = values.indexOf(Math.max(...values));
          const total = values.reduce((sum, value) => sum + value, 0);
          return (
            <figure
              key={row.key}
              className={cn("flex min-h-0 flex-col", index === 0 ? "flex-[3]" : "flex-[2]")}
              aria-label={`${row.label} in each half-hour: ${formatNumber(total)} in all, at most ${formatNumber(top)} in the half-hour from ${SLOT_TIME.format(new Date(slots[peakAt].at))}.`}
            >
              <figcaption className="mb-[0.3rem] flex shrink-0 items-center gap-[0.45rem] text-[0.95rem]">
                <span aria-hidden="true" className="size-[0.7rem] rounded-[0.15rem]" style={{ background: row.color }} />
                <span className="font-semibold text-dash-ink">{row.label}</span>
                <span className="text-dash-muted tabular-nums"><Ticker value={total} /> today</span>
              </figcaption>
              {/* The plot: a hairline at the top for the peak, the base at the foot. */}
              <div className="relative min-h-0 flex-1 border-b border-dash-line" aria-hidden="true">
                {/* The main row keeps a strip above its tallest bar for that bar's number. */}
                <span className={cn("absolute inset-x-0 border-t border-dash-line/70", index === 0 ? "top-[1.4rem]" : "top-0")} />
                <div className={cn("absolute inset-x-0 bottom-0 flex items-end", index === 0 ? "top-[1.4rem]" : "top-0")}>
                  {values.map((value, at) => {
                    const h = share(value, top);
                    const labelled = value > 0 && (at === peakAt || at === n - 1);
                    return (
                      <div key={at} className="relative flex h-full min-w-0 flex-1 items-end justify-center px-[0.15rem]">
                        {value > 0 && (
                          <span
                            className={cn("pace-col block w-full max-w-[1.5rem] rounded-t-[0.25rem]", at === n - 1 && "pace-now")}
                            style={{ height: `${Math.max(h, 2)}%`, background: row.color, opacity: at === n - 1 ? 1 : 0.85, "--i": at }}
                          />
                        )}
                        {/* The peak and the latest column carry their number; the rest are read against them. */}
                        {labelled && index === 0 && (
                          <span className="pace-tag absolute left-1/2 -translate-x-1/2 text-[0.9rem] font-semibold whitespace-nowrap text-dash-ink tabular-nums" style={{ bottom: `calc(${Math.max(h, 2)}% + 0.2rem)` }}>
                            {formatNumber(value)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </figure>
          );
        })}
      </div>
      {/* The clock, shared by every row. */}
      <div className="relative mt-[0.35rem] h-[1.2rem] shrink-0" aria-hidden="true">
        {slots.map((slot, at) =>
          at % every === 0 || at === n - 1 ? (
            <span
              key={at}
              className={cn("absolute text-[0.85rem] text-dash-muted tabular-nums", at === n - 1 ? "-translate-x-full" : at === 0 ? "" : "-translate-x-1/2")}
              style={{ left: at === n - 1 ? "100%" : `${((at + 0.5) / n) * 100}%` }}
            >
              {at === n - 1 ? "Now" : SLOT_TIME.format(new Date(slot.at))}
            </span>
          ) : null
        )}
      </div>
    </div>
  );
}

/**
 * How far each stage has come, as bars against the first: booths assigned,
 * booths that sent a result, results checked. The value sits at each bar's tip.
 */
export function StageBars({ rows, className }) {
  const base = Math.max(rows[0]?.value ?? 0, 1);
  return (
    <ul className={cn("flex min-h-0 flex-1 flex-col justify-around gap-[0.45rem]", className)}>
      {rows.map((row) => {
        const s = share(row.value ?? 0, base);
        return (
          <li key={row.label} className="grid grid-cols-[11rem_minmax(0,1fr)] items-center gap-[1rem]">
            <span className="truncate text-[1.05rem] font-semibold text-dash-ink">{row.label}</span>
            <span className="flex min-w-0 items-center gap-[0.7rem]">
              <span className="relative h-[1.1rem] min-w-0 flex-1 overflow-hidden rounded-r-[0.25rem] bg-dash-bg" aria-hidden="true">
                <span className="motion-bar absolute inset-y-0 left-0 rounded-r-[0.25rem]" style={{ width: `${Math.max(s, row.value ? 0.6 : 0)}%`, background: row.color ?? "var(--color-blue-600)" }} />
              </span>
              <span className="figure w-[9rem] shrink-0 text-[1.3rem] leading-none font-semibold text-dash-ink tabular-nums">
                <Ticker value={row.value ?? 0} />
                {row.of !== false && <span className="ml-[0.35rem] text-[0.95rem] font-normal text-dash-muted">{pct(s)}</span>}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
