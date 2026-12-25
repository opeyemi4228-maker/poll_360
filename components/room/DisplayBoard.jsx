import { Activity, AlertTriangle, BarChart3, ChevronRight, Clock, Database, Radio, TrendingUp, FileCheck2, Inbox, ListChecks, MapPinned, Megaphone, Scale, ShieldCheck, Siren, Users } from "lucide-react";

import nationMap from "@/public/geo/map/nation.json";
import BrandMark from "@/components/ui/BrandMark";
import Count from "./Count";
import WallRefresh from "./WallRefresh";
import WallScreen, { FitBox } from "./WallScreen";
import { LightIcon, TONE } from "./Light";
import { LIGHTS } from "@/lib/lights";
import { PARTY_FILL } from "@/lib/party-fill";
import { STATES } from "@/lib/units";
import { DISPLAY_VIEWS } from "@/lib/room/display-panels";
import { PaceChart, SegmentBar, StageBars } from "./DisplayCharts";
import { Live, MapStage, Ticker, TurnChips } from "./DisplayMotion";
import { cn, formatNumber } from "@/lib/utils";

/**
 * One screen on the room's wall, arranged the way the Command screen is.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  THE MAP IS THE SCREEN
 *
 *  The Command view puts one large map in a dark instrument frame, the
 *  readings that explain it in a column beside it, and what is arriving in a
 *  band underneath — so the map stays the largest object on the screen and
 *  everything else is read in relation to it. A display is the same
 *  arrangement, built from the same pieces (the board frame, its telemetry
 *  strip, white dashboard cards with tinted icon tiles), sized for a wall.
 *
 *    ┌───────────────────────────────┬──────────────┐
 *    │                               │  Overall     │
 *    │          the big map          ├──────────────┤
 *    │                               │  standings / │
 *    │                               │  lights /    │
 *    ├───────────────────────────────┤  timeline    │
 *    │  arriving / red items         │              │
 *    └───────────────────────────────┴──────────────┘
 *
 *  ── NOTHING BELOW THE EDGE ──────────────────────────────────────────────
 *  The page is the height of the screen and never scrolls, because a
 *  projector cannot. Every measure is in rem and a rem is sized from the
 *  screen (see `.display` in globals.css), so 720p and 4K show the same
 *  picture. A card whose contents would run past its edge is shrunk to fit
 *  (FitBox), never cut: on a wall, what is cut off does not exist.
 * ══════════════════════════════════════════════════════════════════════════
 */

const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Lagos" });
const NUMBER_BY_CODE = new Map(STATES.map((state) => [state.code, state.number]));
/* State labels a third larger than the desks draw them: read from across a room. */
const LABEL = Math.round(nationMap.labelSize * 1.35);
/* Where each state's ring and card sit: its label point, by state number. */
const POINTS = Object.fromEntries(nationMap.states.map((shape) => [NUMBER_BY_CODE.get(shape.code), shape.at]));
/* The order the states draw in when a screen opens: a sweep from the
   north-west corner to the south-east, so the country fills like a wave. */
const SWEEP = new Map(
  [...nationMap.states].sort((a, b) => a.at[0] + a.at[1] - (b.at[0] + b.at[1])).map((shape, index) => [shape.code, index])
);
/* The Federal Capital Territory's full name does not fit a tile. */
const tileName = (name) => (name === "Federal Capital Territory" ? "FCT Abuja" : name);

/* Turnout is shaded against 60%: Nigerian turnout has not passed it in a
   general election, so the darkest shade means "as high as it gets". */
const TURNOUT_TOP = 60;
/** One blue, light for little and deep for much: the shading for turnout and for how much has reported. */
const shade = (t) => {
  const k = Math.max(0, Math.min(1, t));
  return `oklch(${(86 - k * 44).toFixed(1)}% ${(0.05 + k * 0.13).toFixed(3)} 262)`;
};
/* The bins the legend names, as a share of the top of each scale. */
const BINS = {
  turnout: { top: TURNOUT_TOP, steps: [[0, "Under 20%"], [20, "20 to 35%"], [35, "35 to 50%"], [50, "50% and over"]], of: (row) => row.bvas?.turnout ?? null },
  coverage: { top: 100, steps: [[0, "Under 25% in"], [25, "25 to 50% in"], [50, "50 to 75% in"], [75, "75% and over"]], of: (row) => (row.reported ? row.coveragePct : null) },
};
const binOf = (scale, value) => {
  let at = 0;
  scale.steps.forEach(([from], index) => { if (value >= from) at = index; });
  return at;
};
const MAP_SAYS = {
  party: ["Party ahead in each state", "Our count so far", "each state in the colour of the party ahead there"],
  lights: ["Traffic lights by state", "Green means cleared so far, never complete", "each state in its traffic light"],
  turnout: ["Turnout on BVAS by state", "Accredited of registered, where BVAS figures are in", "each state shaded by its turnout"],
  coverage: ["How much of each state has reported", "Polling units in, of INEC's list", "each state shaded by how much of it has reported"],
};

export default function DisplayBoard({ title, context, name, view = "command", data, clock = true, refreshSeconds = 5, turns = null }) {
  const today = new Date();
  const { hero, side, band } = compose(view, data, context || "Nigeria");

  return (
    <WallScreen>
      <main className="display dash flex h-dvh flex-col overflow-hidden bg-dash-sheet px-[1.75rem] pt-[1.25rem] pb-[1.5rem] text-dash-ink">
        {/* The top bar every dashboard has: the mark, the screen's name and
            what it is a picture of, and the clock where the controls would be. */}
        <header className="flex shrink-0 items-center gap-[1.25rem] pb-[1.25rem]">
          <span className="flex shrink-0 items-center gap-[0.6rem]">
            <BrandMark coverage={Math.max(0.04, (data.nation.coveragePct ?? 0) / 100)} className="size-[2.75rem] text-dash-ink" />
            <span className="font-display text-[1.6rem] leading-none font-extrabold tracking-[-0.045em] text-dash-ink">
              Poll<span className="font-mono font-bold text-red-500">360</span>
            </span>
          </span>
          <span aria-hidden="true" className="h-[2.5rem] w-px shrink-0 bg-dash-line" />
          <div className="min-w-0 flex-1">
            {/* Taking turns, the heading is the view that is up and the display's
                own name moves to the line underneath. */}
            <h1 className="truncate font-display text-[2rem] leading-tight font-bold tracking-[-0.02em] text-dash-ink">{(turns ? null : name) || DISPLAY_VIEWS[view]?.name || title}</h1>
            <p className="mt-[0.15rem] truncate text-[1.05rem] text-dash-muted">
              {turns && name ? `${name} · ` : ""}{title} · {context ? `${context} · ` : ""}<time suppressHydrationWarning>{DAY.format(today)}</time>
            </p>
          </div>
          {turns && <TurnChips names={turns.names} at={turns.at} every={turns.every} />}
          <div className="shrink-0 text-right">
            <WallRefresh clock={clock} seconds={refreshSeconds} />
          </div>
        </header>

        {/* Keyed by the view, so a display taking turns plays its entrance each turn. */}
        <div
          key={view}
          className={cn(
            "display-stage grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_28rem] gap-[1.25rem]",
            band ? "grid-rows-[minmax(0,1fr)_13.5rem]" : "grid-rows-[minmax(0,1fr)]"
          )}
        >
          <div className="min-h-0 min-w-0">{hero}</div>
          <div className={cn("flex min-h-0 min-w-0 flex-col gap-[1.25rem]", band && "row-span-2")}>{side}</div>
          {band && <div className="min-h-0 min-w-0">{band}</div>}
        </div>
      </main>
    </WallScreen>
  );
}

/**
 * What goes where on each view: the hero (the big map, or the list that is
 * the point of the screen), the column beside it, and the band underneath.
 */
function compose(view, data, place) {
  const red = (
    <Card icon={AlertTriangle} tile="alert" title="Open red items" note={data.red.length ? `${data.red.length} open` : null} className="h-full">
      {/* Four, at a size a room can read; the note says how many in all. */}
      <RedList items={data.red.slice(0, 4)} />
    </Card>
  );
  const coming = (take, columns = 2) => (
    <Card icon={Inbox} title="Coming in now" note={columns === 2 ? mixNote(data.arrivals) : null} className="h-full min-h-0 flex-1">
      {columns === 2 ? <ArrivalList rows={(data.arrivals?.rows ?? []).slice(0, take)} columns={2} /> : <ArrivalColumn rows={(data.arrivals?.rows ?? []).slice(0, take)} />}
    </Card>
  );
  const pace = (series, title = "The day so far", className = "h-full") => (
    <Card icon={TrendingUp} title={title} note="Each half-hour" className={className}>
      <PaceChart slots={data.pace ?? []} series={series} />
    </Card>
  );
  const map = (mode) => <BoardMap mode={mode} states={data.states} leaders={data.leaders ?? {}} nation={data.nation} place={place} pings={data.arrivals?.rows ?? []} />;
  const overall = <Overall nation={data.nation} />;

  switch (view) {
    case "results":
      return {
        hero: map("party"),
        side: (
          <>
          <Card icon={BarChart3} title="Share of the vote" note={data.count?.units ? `${formatNumber(data.count.units)} units` : null}>
            <VoteShare count={data.count} />
          </Card>
          <Card icon={MapPinned} title="Who leads each state" note={`${Object.keys(data.leaders ?? {}).length} of ${data.states.length} in`} className="min-h-0 flex-1">
            <StateTiles
              states={data.states}
              cols={2}
              edge={(row) => (data.leaders?.[row.code] ? (PARTY_FILL[data.leaders[row.code].party] ?? PARTY_FILL.OTH) : EDGE.GREY)}
              reading={(row) => {
                const lead = data.leaders?.[row.code];
                return lead ? <span className="font-semibold text-dash-ink">{lead.party} {lead.share.toFixed(0)}%</span> : <span className="text-dash-muted">–</span>;
              }}
            />
          </Card>
          </>
        ),
        band: coming(4),
      };
    case "lights":
      return {
        hero: map("lights"),
        side: (
          <>
            {overall}
            <Card icon={ListChecks} title="State lights" note={`${data.states.length} states`} className="min-h-0 flex-1">
              <StateTiles states={data.states} cols={2} />
            </Card>
          </>
        ),
        band: red,
      };
    case "turnout":
      return {
        hero: map("turnout"),
        side: (
          <>
            <TurnoutCard bvas={data.nation.bvas} total={data.nation.total} />
            <Card icon={Users} title="Turnout by state" note="On BVAS" className="min-h-0 flex-1">
              <StateTiles
                states={[...data.states].sort((a, b) => (b.bvas?.turnout ?? -1) - (a.bvas?.turnout ?? -1))}
                cols={2}
                edge={(row) => (row.bvas?.turnout != null ? shade(row.bvas.turnout / TURNOUT_TOP) : EDGE.GREY)}
                reading={(row) => (row.bvas?.turnout != null ? <span className="font-semibold text-dash-ink tabular-nums">{row.bvas.turnout.toFixed(1)}%</span> : <span className="text-dash-muted">–</span>)}
              />
            </Card>
          </>
        ),
        band: red,
      };
    case "booth":
      return {
        hero: map("coverage"),
        side: (
          <>
            {overall}
            <Card icon={MapPinned} title="Furthest behind" note="Polling units not in" className="min-h-0 flex-1">
              <Behind states={data.states} />
            </Card>
          </>
        ),
        band: (
          <Card icon={Users} title="Our agents at the booths" className="h-full">
            <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_15rem] gap-[2rem]">
              <StageBars
                rows={[
                  { label: "Booths assigned", value: data.booth?.assigned, color: "var(--color-dash-ink)", of: false },
                  { label: "Sent a result", value: data.booth?.filed, color: SERIES[0] },
                  { label: "Checked", value: data.booth?.verified, color: "var(--color-light-green)" },
                  { label: "Not heard from", value: data.booth?.silent, color: "var(--color-light-yellow)" },
                ]}
              />
              <ul className="flex flex-col justify-center gap-[0.8rem] border-l border-dash-line pl-[1.5rem]">
                {[["Waiting at a desk", data.booth?.stuck], ["Turned down", data.booth?.rejected]].map(([label, n]) => (
                  <li key={label}>
                    <p className="text-[1rem] font-semibold text-dash-muted">{label}</p>
                    <Ticker value={n ?? 0} className="figure block text-[2rem] leading-none font-semibold text-dash-ink" />
                  </li>
                ))}
              </ul>
            </div>
          </Card>
        ),
      };
    case "situations":
      return {
        hero: (
          <div className="flex h-full flex-col gap-[1.25rem]">
            {pace(
              [
                { key: "incidents", label: "Reports from the field", color: SERIES[1] },
                { key: "loud", label: "Serious or critical", color: "var(--color-light-red)" },
              ],
              "Reports through the day",
              "h-[17rem] shrink-0"
            )}
            <Card icon={Siren} tile={data.situations?.level === "CRITICAL" ? "alert" : "default"} title="Needs attention now" note={levelWord(data.situations?.level)} className="min-h-0 flex-1">
              <AlertList alerts={data.situations?.alerts ?? []} />
            </Card>
          </div>
        ),
        side: (
          <Card icon={Megaphone} title="Reports from the field" note={data.situations?.reports.length ? `${data.situations.reports.length} latest` : null} className="min-h-0 flex-1">
            <ReportList reports={data.situations?.reports ?? []} />
          </Card>
        ),
        band: (
          <Card icon={Database} title="Sent straight to Data Bank" note={data.situations?.hub.available ? null : "Not connected"} className="h-full">
            <HubList hub={data.situations?.hub} />
          </Card>
        ),
      };
    case "timeline":
      return {
        hero: (
          <div className="flex h-full flex-col gap-[1.25rem]">
            {pace(
              [
                { key: "filed", label: "Results sent", color: SERIES[0] },
                { key: "updates", label: "Updates from the booths", color: SERIES[2] },
              ],
              "The day so far",
              "h-[19rem] shrink-0"
            )}
            <Card icon={Clock} title="Timeline of the day" className="min-h-0 flex-1">
              <Timeline timeline={data.timeline} wide />
            </Card>
          </div>
        ),
        side: (
          <>
            {overall}
            {coming(6, 1)}
          </>
        ),
        band: red,
      };
    case "activity":
      return {
        hero: (
          <Card icon={Inbox} title="Coming in now" note={mixNote(data.arrivals)} className="h-full">
            <ArrivalList rows={data.arrivals?.rows ?? []} columns={2} />
          </Card>
        ),
        side: (
          <>
            <Card icon={Radio} title="How it came in" note="Last hour">
              <SegmentBar
                label="What arrived in the last hour, by channel"
                parts={Object.entries(data.arrivals?.mix ?? {}).map(([channel, n]) => ({ key: channel, label: channel, value: n, color: CHANNEL_COLOR[channel] ?? "var(--color-dash-muted)" }))}
              />
            </Card>
            <Card icon={TrendingUp} title="The day so far" note="Each half-hour" className="h-[15rem] shrink-0">
              <PaceChart slots={data.pace ?? []} series={[{ key: "filed", label: "Results sent", color: SERIES[0] }]} />
            </Card>
            {/* The phases only: the moments are the list beside it already. */}
            <Card icon={Clock} title="Timeline of the day" className="min-h-0 flex-1">
              <Timeline timeline={data.timeline ? { ...data.timeline, moments: [] } : null} />
            </Card>
          </>
        ),
        band: red,
      };
    case "records":
      return {
        hero: (
          <Card icon={Scale} title="Our agents, INEC's sheets and the announcement" note="Compared on the same polling units" className="h-full">
            <RecordTable records={data.records} />
          </Card>
        ),
        side: (
          <>
            {overall}
            <Card icon={FileCheck2} title="Do the records agree" className="min-h-0 flex-1">
              <Agreement records={data.records} />
            </Card>
          </>
        ),
        band: red,
      };
    case "verification":
      return {
        hero: (
          <Card icon={ShieldCheck} title="Returns waiting for a check" note={data.verification?.flagged ? `${formatNumber(data.verification.flagged)} questioned` : null} className="h-full">
            <QueueList work={data.verification?.work ?? []} />
          </Card>
        ),
        side: (
          <Card icon={ListChecks} title="What the screening found" className="min-h-0 flex-1">
            <Screening verification={data.verification} />
          </Card>
        ),
        band: red,
      };
    default:
      return {
        hero: map("party"),
        side: (
          <>
            {overall}
            <Card icon={BarChart3} title="Running count" note={data.count?.units ? `${formatNumber(data.count.units)} units` : null} className="min-h-0 flex-1">
              <FitBox grow={1.15}>{data.count ? <Count count={data.count} light={data.nation} wall /> : null}</FitBox>
            </Card>
          </>
        ),
        band: (
          <div className="grid h-full grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-[1.25rem]">
            <Card icon={Inbox} title="Coming in now" className="h-full">
              <ArrivalList rows={(data.arrivals?.rows ?? []).slice(0, 2)} columns={1} />
            </Card>
            {pace([{ key: "filed", label: "Results sent", color: SERIES[0] }])}
          </div>
        ),
      };
  }
}

/* The dashboards' validated chart colours, in their fixed order, for things
   that have no colour of their own (a channel, a measure). Parties keep their
   own colours and the lights keep theirs. */
const SERIES = ["#257de0", "#f47230", "#00b894"];
const CHANNEL_COLOR = { WhatsApp: SERIES[0], App: SERIES[1], Desk: SERIES[2] };

/* ------------------------------------------------------------- the pieces */

/** A dashboard card at wall size: the tinted icon tile, the title, a short reading beside it. */
function Card({ icon: Icon, tile = "default", title, note, className, children }) {
  return (
    <section aria-label={title} className={cn("flex min-h-0 min-w-0 flex-col rounded-[1.125rem] border border-dash-line bg-dash-card px-[1.4rem] pt-[1.15rem] pb-[1.25rem] shadow-e2", className)}>
      <header className="mb-[0.9rem] flex shrink-0 items-center gap-[0.8rem]">
        <span aria-hidden="true" className={cn("flex size-[2.4rem] shrink-0 items-center justify-center rounded-[0.7rem]", tile === "alert" ? "bg-red-50 text-red-600" : "bg-blue-50 text-blue-600", tile === "alert" && note && "motion-alarm")}>
          <Icon size="1.15rem" strokeWidth={2} />
        </span>
        <h2 className="truncate font-display text-[1.35rem] leading-tight font-bold tracking-[-0.01em] text-dash-ink">{title}</h2>
        {note && <span className="ml-auto shrink-0 rounded-full border border-dash-line bg-dash-bg px-[0.75rem] py-[0.25rem] text-[0.9rem] font-semibold text-dash-muted">{note}</span>}
      </header>
      {children}
    </section>
  );
}

const mixNote = (arrivals) => {
  const mix = Object.entries(arrivals?.mix ?? {});
  return mix.length ? `Last hour: ${mix.map(([channel, n]) => `${channel} ${n}`).join(" · ")}` : null;
};

/* The dashboard empty state, at wall size. */
function Quiet({ children }) {
  return <p className="rounded-[0.75rem] bg-dash-bg px-[1.25rem] py-[1.25rem] text-center text-[1.2rem] text-dash-muted">{children}</p>;
}

/**
 * The big map in the Command screen's dark instrument frame: a strip of
 * where-and-what along the top, the country filling the frame, a legend in
 * its corner, and the telemetry strip along its foot.
 *
 * `party` colours each state by the party ahead there on our count so far;
 * `lights` by its traffic light. A state with nothing in is drawn as an
 * outline, never in a party's colour or as cleared.
 */
function BoardMap({ mode, states, leaders, nation, place, pings = [] }) {
  const byNumber = new Map(states.map((row) => [row.code, row]));
  const silent = states.filter((row) => !row.reported).length;
  const empty = "oklch(27% 0.02 268)";

  const scale = BINS[mode];
  const valueOf = (number) => {
    const row = byNumber.get(number);
    return scale && row ? scale.of(row) : null;
  };

  const fillOf = (number) => {
    if (scale) {
      const value = valueOf(number);
      /* Shaded by the middle of its bin, so the map and the legend agree. */
      return value == null ? empty : shade((scale.steps[binOf(scale, value)][0] + 10) / scale.top);
    }
    if (mode === "party") {
      const lead = leaders[number];
      return lead ? (PARTY_FILL[lead.party] ?? PARTY_FILL.OTH) : empty;
    }
    const row = byNumber.get(number);
    if (!row || row.light === "GREY") return empty;
    return `var(--color-light-${row.light.toLowerCase()})`;
  };

  /* The legend says what is actually on the map: each party ahead somewhere,
     with how many states, then the states with nothing in. */
  const legend =
    mode === "party"
      ? [
          ...Object.entries(
            Object.values(leaders).reduce((tally, lead) => ({ ...tally, [lead.party]: (tally[lead.party] ?? 0) + 1 }), {})
          )
            .sort((a, b) => b[1] - a[1])
            .map(([party, n]) => ({ key: party, swatch: PARTY_FILL[party] ?? PARTY_FILL.OTH, label: party, n })),
          { key: "none", swatch: empty, label: "No returns yet", n: STATES.filter((state) => !leaders[state.number]).length, outline: true },
        ]
      : scale
        ? [
            ...scale.steps.map(([from, label], index) => ({
              key: label,
              swatch: shade((from + 10) / scale.top),
              label,
              n: states.filter((row) => scale.of(row) != null && binOf(scale, scale.of(row)) === index).length,
            })),
            { key: "none", swatch: empty, label: mode === "turnout" ? "No BVAS figure yet" : "Nothing in yet", n: STATES.length - states.filter((row) => scale.of(row) != null).length, outline: true },
          ]
        : ["RED", "YELLOW", "GREEN", "GREY"].map((light) => ({
          key: light,
          swatch: light === "GREY" ? empty : `var(--color-light-${light.toLowerCase()})`,
          label: light === "GREEN" ? "Cleared" : light === "GREY" ? "No returns yet" : LIGHTS[light].short,
          n: nation.counts?.[{ RED: "red", YELLOW: "yellow", GREEN: "green", GREY: "grey" }[light]] ?? 0,
          outline: light === "GREY",
        }));

  return (
    <div className="on-board wall flex h-full flex-col overflow-hidden rounded-[1.125rem] border border-board-line bg-board">
      <div className="flex shrink-0 items-center gap-[0.5rem] border-b border-board-line px-[1.25rem] py-[0.8rem] text-[1.05rem]">
        <span className="font-semibold text-white">{place}</span>
        <ChevronRight size="1rem" className="shrink-0 text-white/40" aria-hidden="true" />
        <span className="text-white/70">{MAP_SAYS[mode][0]}</span>
        <span className="ml-auto rounded-full border border-board-line px-[0.8rem] py-[0.2rem] text-[0.9rem] font-semibold text-white/70">{MAP_SAYS[mode][1]}</span>
      </div>

      <div className="relative min-h-0 flex-1 px-[0.5rem] py-[0.4rem]">
        <MapStage
          viewBox={`0 0 ${nationMap.width} ${nationMap.height}`}
          label={`Map of Nigeria, ${MAP_SAYS[mode][2]}`}
          points={POINTS}
          pings={pings.map((row) => ({ id: row.id, state: row.state, ago: row.ago ?? 999, critical: Boolean(row.critical) }))}
        >
          {nationMap.states.map((shape) => {
            const number = NUMBER_BY_CODE.get(shape.code);
            const row = byNumber.get(number);
            const lead = leaders[number];
            const fill = fillOf(number);
            const quiet = fill === empty;
            const value = valueOf(number);
            const second = scale
              ? value == null ? "" : `${value.toFixed(0)}%`
              : mode === "party" ? (lead ? lead.party : "") : row ? { RED: "✖", YELLOW: "▲", GREEN: "✔", GREY: "" }[row.light] : "";
            /* Dark words on the lightest shades, white on the rest. */
            const dark = (mode === "lights" && row?.light === "YELLOW") || (scale && value != null && binOf(scale, value) === 0);
            const said = scale
              ? value == null ? "Nothing in yet" : `${value.toFixed(1)}%`
              : mode === "party" ? (lead ? `${lead.party} ahead with ${lead.share.toFixed(1)}%` : "No returns yet") : row ? LIGHTS[row.light].label : "No returns yet";
            /* The card on hover: the reading, then how much of the state is in. */
            const tip = [
              said,
              mode === "party" && lead ? `Lead of ${lead.lead.toFixed(1)} points · ${formatNumber(lead.units)} units` : null,
              row?.reported ? `${formatNumber(row.reported)} of ${formatNumber(row.total)} polling units in` : null,
            ].filter(Boolean).join("|");
            const order = { "--i": SWEEP.get(shape.code) ?? 0 };
            return (
              <g key={shape.code}>
                <path
                  d={shape.d}
                  fill={fill}
                  stroke={quiet ? "oklch(42% 0.02 268)" : "var(--color-board)"}
                  strokeWidth={quiet ? 1 : 1.4}
                  strokeDasharray={quiet ? "4 3" : undefined}
                  className="map-state"
                  style={order}
                  data-state={number}
                  data-fill={fill}
                  data-name={shape.name}
                  data-tip={tip}
                />
                <text
                  x={shape.at[0]}
                  y={shape.at[1]}
                  textAnchor="middle"
                  fontSize={LABEL}
                  fontWeight="700"
                  fill={quiet ? "oklch(70% 0.02 268)" : dark ? "#1b2140" : "#fff"}
                  pointerEvents="none"
                  className="map-label"
                  style={order}
                >
                  <tspan>{shape.code}</tspan>
                  {second && <tspan x={shape.at[0]} dy={LABEL + 1} fontSize={LABEL - 3} fontWeight="600">{second}</tspan>}
                </text>
                <title>{`${shape.name}: ${said}`}</title>
              </g>
            );
          })}
        </MapStage>

        <ul className="map-legend pointer-events-none absolute bottom-[1.25rem] left-[1.25rem] space-y-[0.4rem] rounded-[0.75rem] bg-board/85 px-[1rem] py-[0.85rem] backdrop-blur-sm">
          {legend.map((item) => (
            <li key={item.key} className="flex items-center gap-[0.6rem] text-[1.1rem]">
              <span aria-hidden="true" className={cn("block h-[0.85rem] w-[1.2rem] rounded-[0.15rem]", item.outline && "border border-dashed border-white/40")} style={{ background: item.swatch }} />
              <span className="font-semibold text-white">{item.label}</span>
              <Ticker value={item.n} className="figure ml-auto pl-[1rem] text-white/60 tabular-nums" />
            </li>
          ))}
        </ul>
      </div>

      {/* The telemetry strip, as along the foot of the Command map. */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-[2rem] gap-y-[0.4rem] border-t border-board-line px-[1.25rem] py-[0.75rem]">
        <Readout label="Counted" value={<Ticker value={nation.coveragePct ?? 0} format="pct1" />} />
        <Readout label="Units in" value={<Ticker value={nation.reported ?? 0} />} />
        <Readout label="Of" value={formatNumber(nation.total ?? 0)} />
        <Readout label="Silent states" value={<Ticker value={silent} />} tone={silent ? "warn" : "ok"} />
        {nation.bvas?.accredited != null && <Readout label="Accredited" value={<Ticker value={nation.bvas.accredited} />} />}
      </div>
    </div>
  );
}

function Readout({ label, value, tone = "ink" }) {
  return (
    <span className="flex items-baseline gap-[0.5rem]">
      <span className="text-[0.95rem] text-white/50">{label}</span>
      <span className={cn("figure text-[1.1rem] font-bold tabular-nums", tone === "warn" ? "text-flag-400" : tone === "ok" ? "text-ok-400" : "text-white")}>{value}</span>
    </span>
  );
}

/** The state of the whole count, as the first card in the column. */
function Overall({ nation }) {
  const share = Math.max(0, Math.min(100, nation.coveragePct ?? 0));
  const counts = nation.counts ?? {};
  return (
    <Card icon={Activity} title="Overall">
      <Live>
      <div className="flex items-end justify-between gap-[1rem]">
        <p data-key="overall-light" data-value={nation.light} className={cn("flex items-center gap-[0.5rem] rounded-[0.5rem] font-display text-[2.1rem] leading-none font-extrabold tracking-[-0.02em]", TONE[nation.light].text)}>
          <LightIcon light={nation.light} size="0.9em" /> {LIGHTS[nation.light].short}
        </p>
        <p className="figure text-[2.1rem] leading-none font-semibold text-dash-ink tabular-nums"><Ticker value={nation.reported ? share : 0} format="pct1" /></p>
      </div>
      </Live>
      {/* Every polling unit, in its light: the coloured part is how much has
          reported, and its colours are how it is going. Its legend is the row of
          counts underneath. */}
      <SegmentBar
        className="mt-[0.75rem]"
        tall={false}
        legend={false}
        label="Every polling unit by its light"
        total={nation.total ?? 0}
        parts={[
          { key: "red", label: "Red", value: counts.red ?? 0, color: "var(--color-light-red)" },
          { key: "yellow", label: "Yellow", value: counts.yellow ?? 0, color: "var(--color-light-yellow)" },
          { key: "green", label: "Cleared", value: counts.green ?? 0, color: "var(--color-light-green)" },
        ]}
      />
      <p className="mt-[0.5rem] text-[1rem] text-dash-muted tabular-nums">
        <Ticker value={nation.reported ?? 0} /> of {formatNumber(nation.total ?? 0)} polling units reported
      </p>
      <ul className="mt-[0.85rem] grid grid-cols-4 gap-[0.5rem] border-t border-dash-line pt-[0.85rem]">
        {[["RED", counts.red, "Red"], ["YELLOW", counts.yellow, "Yellow"], ["GREEN", counts.green, "Cleared"], ["GREY", counts.grey, "None in"]].map(([light, n, word]) => (
          <li key={light} className="min-w-0">
            <p className={cn("flex items-center gap-[0.3rem] text-[0.9rem] font-semibold", TONE[light].text)}>
              <LightIcon light={light} size="0.95em" /> <span className="truncate">{word}</span>
            </p>
            <Ticker value={n ?? 0} className="figure mt-[0.15rem] block text-[1.4rem] leading-none font-semibold text-dash-ink tabular-nums" />
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* The light on a tile's left edge only, as on the desks' own state lists. */
const EDGE = { RED: "var(--color-light-red)", YELLOW: "var(--color-light-yellow)", GREEN: "var(--color-light-green)", GREY: "var(--color-light-grey)" };

/**
 * Every state as a one-line tile, filling the card exactly: the rows share
 * the height and the words are sized from the tile. None is ever hidden — a
 * state left off a wall reads as a state not in the election.
 */
function StateTiles({ states, cols, edge = (row) => EDGE[row.light], reading = null }) {
  if (!states.length) return <Quiet>No states on this ground yet.</Quiet>;
  const rows = Math.ceil(states.length / cols);
  return (
    <Live>
    <ul className="grid min-h-0 flex-1 gap-[0.4rem]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
      {states.map((row) => (
        <li
          key={row.code}
          data-key={row.code}
          data-value={edge(row)}
          data-tile={row.code}
          className="state-tile flex min-h-0 min-w-0 items-center overflow-hidden rounded-[0.5rem] border border-l-[0.3rem] border-dash-line bg-dash-card px-[0.6rem]"
          style={{ containerType: "size", borderLeftColor: edge(row) }}
        >
          <p className="flex w-full items-center gap-[0.4em] leading-none text-dash-ink" style={{ fontSize: "min(1.15rem, 55cqh, 8.5cqw)" }}>
            <span className="min-w-0 flex-1 truncate font-semibold">{tileName(row.name)}</span>
            {reading ? (
              <span className="shrink-0 tabular-nums">{reading(row)}</span>
            ) : (
              <>
                <span className={cn("shrink-0 tabular-nums", TONE[row.light].text)}>{row.reported ? `${row.coveragePct.toFixed(0)}%` : "–"}</span>
                <LightIcon light={row.light} size="1em" className="shrink-0" />
              </>
            )}
          </p>
        </li>
      ))}
    </ul>
    </Live>
  );
}

/* What each arrival is, in the dashboard's own badge tones. */
const KIND_TONE = {
  result: "border-blue-100 bg-blue-50 text-blue-700",
  update: "border-dash-line bg-dash-bg text-dash-ink",
  report: "tone-warn",
  sheet: "tone-ok",
};

/** Everything arriving, newest first, each saying what it is and how it came. */
function ArrivalList({ rows, columns = 1 }) {
  if (!rows.length) return <Quiet>Nothing has arrived yet.</Quiet>;
  return (
    <FitBox grow={1.1}>
      <Live>
      <ul className={cn("grid gap-x-[2rem]", columns === 2 ? "grid-cols-2" : "grid-cols-1")}>
        {rows.map((row, index) => (
          <li key={row.id} data-key={row.id} data-tile={row.state ?? undefined} className="arrive flex items-start gap-[0.75rem] rounded-[0.4rem] border-b border-dash-line py-[0.5rem] last:border-b-0" style={{ "--i": index }}>
            <span className="figure w-[3.5rem] shrink-0 pt-[0.1rem] text-[1.15rem] text-dash-muted tabular-nums">{row.at}</span>
            <span className={cn("mt-[0.1rem] w-[7rem] shrink-0 rounded-full border px-[0.4rem] py-[0.12rem] text-center text-[0.9rem] font-semibold", row.critical ? "motion-alarm border-red-200 bg-red-50 text-red-700" : KIND_TONE[row.kind])}>
              {row.critical ? "Critical" : row.label}
            </span>
            {/* Where on one line and what on the next, so neither is cut
                short to make room for the other. */}
            <span className="min-w-0 flex-1 leading-snug">
              <span className="block truncate text-[1.15rem] font-semibold text-dash-ink">{row.place}</span>
              <span className="block truncate text-[1rem] text-dash-muted">{row.detail}</span>
            </span>
            {row.channel && (
              <span className={cn("mt-[0.1rem] shrink-0 rounded-full border px-[0.6rem] py-[0.1rem] text-[0.85rem] font-semibold", row.channel === "WhatsApp" ? "border-dash-ink bg-dash-ink text-white" : "border-dash-line bg-dash-bg text-dash-muted")}>
                {row.channel}
              </span>
            )}
          </li>
        ))}
      </ul>
      </Live>
    </FitBox>
  );
}

function RedList({ items }) {
  if (!items.length) return <Quiet>None open.</Quiet>;
  return (
    <FitBox grow={1.1}>
      <Live>
      <ul className="grid grid-cols-2 gap-x-[2rem]">
        {items.map((item, index) => (
          <li key={item.id} data-key={item.id} className="arrive flex items-start gap-[0.75rem] rounded-[0.4rem] border-b border-dash-line py-[0.55rem]" style={{ "--i": index }}>
            <span aria-hidden="true" className="motion-alarm mt-[0.1rem] flex size-[2rem] shrink-0 items-center justify-center rounded-[0.55rem] bg-red-50">
              <LightIcon light="RED" size="1.05rem" className="text-red-600" />
            </span>
            <span className="min-w-0 leading-snug">
              <span className="block truncate text-[1.15rem] font-semibold text-dash-ink">{item.title}</span>
              <span className="block truncate text-[1rem] text-dash-muted">{item.place}</span>
            </span>
          </li>
        ))}
      </ul>
      </Live>
    </FitBox>
  );
}

/**
 * The day as a spine of phases: when each was first seen, or that it has not
 * been. A phase with no time is the finding, so it is drawn, never left out.
 */
function Timeline({ timeline, wide = false, grow = 1.25 }) {
  if (!timeline) return null;
  if (wide) {
    /* The whole hero: the spine of phases on the left, what happened on the right. */
    return (
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-[2.5rem]">
        <div className="flex min-h-0 flex-col">
          <Timeline timeline={{ ...timeline, moments: [] }} grow={1.7} />
        </div>
        <div className="flex min-h-0 flex-col border-l border-dash-line pl-[2.5rem]">
          <h3 className="mb-[0.6rem] shrink-0 text-[1.15rem] font-semibold text-dash-muted">Latest moments</h3>
          {timeline.moments.length ? (
            <FitBox grow={1.6}>
              <Live>
              <ul className="divide-y divide-dash-line">
                {timeline.moments.slice(0, 8).map((moment, index) => (
                  <li key={moment.id} data-key={moment.id} className="arrive flex gap-[1rem] rounded-[0.4rem] py-[0.55rem]" style={{ "--i": index }}>
                    <span className="figure w-[3.8rem] shrink-0 text-[1.15rem] text-dash-muted tabular-nums">{moment.at}</span>
                    <span className="min-w-0 leading-snug">
                      <span className={cn("block text-[1.2rem] font-semibold", moment.kind === "critical" ? "text-red-600" : "text-dash-ink")}>{moment.headline}</span>
                      {moment.detail && <span className="block truncate text-[1rem] text-dash-muted">{moment.detail}</span>}
                    </span>
                  </li>
                ))}
              </ul>
              </Live>
            </FitBox>
          ) : (
            <Quiet>Nothing has happened yet today.</Quiet>
          )}
        </div>
      </div>
    );
  }
  const quiet = timeline.quietFor != null && timeline.quietFor >= 20 ? Math.round(timeline.quietFor) : null;
  return (
    <FitBox grow={grow}>
      {quiet != null && (
        <p className="tone-warn mb-[0.85rem] rounded-[0.7rem] border px-[0.85rem] py-[0.45rem] text-[1.1rem] font-semibold">
          Nothing has arrived for {quiet >= 120 ? `${Math.floor(quiet / 60)} hours` : `${quiet} minutes`}
        </p>
      )}
      <ol className="relative ml-[0.4rem] space-y-[0.6rem] border-l-[0.15rem] border-dash-line pl-[1.3rem]">
        {timeline.phases.map((phase, index) => (
          <li key={phase.id} className="arrive relative" style={{ "--i": index }}>
            <span className={cn("phase-dot absolute top-[0.45rem] -left-[1.8rem] size-[0.8rem] rounded-full ring-[0.22rem] ring-white", phase.at ? "bg-blue-600" : "border-[0.15rem] border-dash-muted/50 bg-white")} style={{ "--i": index }} />
            <p className="flex items-baseline gap-[0.7rem] text-[1.15rem] leading-snug">
              <span className={cn("figure w-[3.6rem] shrink-0 font-semibold tabular-nums", phase.at ? "text-dash-ink" : "text-dash-muted/60")}>{phase.at ?? "--:--"}</span>
              <span className="min-w-0">
                <span className={cn("font-semibold", phase.at ? "text-dash-ink" : "text-dash-muted")}>{phase.label}</span>
                {phase.figure && <span className="block text-[0.95rem] text-dash-muted">{phase.figure}</span>}
              </span>
            </p>
          </li>
        ))}
      </ol>
      {timeline.moments.length > 0 && (
        <div className="mt-[1rem] border-t border-dash-line pt-[0.85rem]">
          <h3 className="mb-[0.45rem] text-[1rem] font-semibold text-dash-muted">Latest moments</h3>
          <ul className="space-y-[0.4rem] text-[1.05rem]">
            {timeline.moments.map((moment) => (
              <li key={moment.id} className="flex gap-[0.7rem]">
                <span className="figure w-[3.6rem] shrink-0 text-dash-muted tabular-nums">{moment.at}</span>
                <span className={cn("min-w-0", moment.kind === "critical" ? "font-semibold text-red-600" : "text-dash-ink")}>{moment.headline}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </FitBox>
  );
}

/* ------------------------------------------------------- the newer views */

/** Accreditation on BVAS for the whole ground: the figure, and what it is built from. */
function TurnoutCard({ bvas, total }) {
  const has = bvas?.accredited != null;
  return (
    <Card icon={Activity} title="Accredited on BVAS">
      <div className="flex items-end justify-between gap-[1rem]">
        <p className="figure text-[2.6rem] leading-none font-semibold text-dash-ink tabular-nums">{has ? <Ticker value={bvas.accredited} /> : "No figure yet"}</p>
        {bvas?.turnout != null && <p className="figure text-[2.1rem] leading-none font-semibold text-blue-700 tabular-nums"><Ticker value={bvas.turnout} format="pct1" /></p>}
      </div>
      {has && <p className="mt-[0.4rem] text-[1rem] text-dash-muted tabular-nums">of {formatNumber(bvas.registered)} registered, where BVAS figures are in</p>}
      <div className="mt-[0.75rem] h-[0.45rem] overflow-hidden rounded-full bg-dash-bg" aria-hidden="true">
        <div className="motion-bar h-full rounded-full bg-blue-500" style={{ width: `${Math.min(100, bvas?.coveragePct ?? 0)}%` }} />
      </div>
      <p className="mt-[0.5rem] text-[1rem] text-dash-muted tabular-nums">
        Built from {(bvas?.coveragePct ?? 0).toFixed(1)}% of polling units ({formatNumber(bvas?.units ?? 0)} of {formatNumber(total ?? 0)})
      </p>
      {has && (
        <ul className="mt-[0.85rem] grid grid-cols-3 gap-[0.5rem] border-t border-dash-line pt-[0.85rem]">
          {[["Votes cast", bvas.cast], ["Over-voted", bvas.overvoted, bvas.overvoted ? "alert" : null], ["No BVAS figure", bvas.missing, bvas.missing ? "warn" : null]].map(([label, n, tone]) => (
            <li key={label} className="min-w-0">
              <p className="truncate text-[0.9rem] font-semibold text-dash-muted">{label}</p>
              <p className={cn("figure mt-[0.15rem] text-[1.4rem] leading-none font-semibold tabular-nums", tone === "alert" ? "text-red-600" : tone === "warn" ? "text-light-yellow-ink" : "text-dash-ink")}>{formatNumber(n ?? 0)}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The states with the most polling units still to report, with how far each has come. */
function Behind({ states }) {
  const rows = states
    .map((row) => ({ ...row, missing: Math.max(0, (row.total ?? 0) - (row.reported ?? 0)) }))
    .filter((row) => row.missing > 0)
    .sort((a, b) => b.missing - a.missing)
    .slice(0, 9);
  if (!rows.length) return <Quiet>Every polling unit on this ground has reported.</Quiet>;
  return (
    <FitBox grow={1.2}>
      <ul className="space-y-[0.75rem]">
        {rows.map((row, index) => (
          <li key={row.code} data-tile={row.code} className="arrive rounded-[0.4rem]" style={{ "--i": index }}>
            <p className="flex items-baseline gap-[0.6rem] text-[1.15rem]">
              <span className="min-w-0 flex-1 truncate font-semibold text-dash-ink">{row.name}</span>
              <Ticker value={row.missing} className="figure shrink-0 text-dash-ink tabular-nums" />
              <span className="shrink-0 text-[0.95rem] text-dash-muted">not in</span>
            </p>
            <div className="mt-[0.3rem] h-[0.4rem] overflow-hidden rounded-full bg-dash-bg" aria-hidden="true">
              <div className="motion-bar h-full rounded-full bg-blue-500" style={{ width: `${Math.min(100, row.coveragePct ?? 0)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </FitBox>
  );
}

const LEVEL = {
  CRITICAL: ["Critical", "border-red-200 bg-red-50 text-red-700"],
  SERIOUS: ["Serious", "tone-warn"],
  WARNING: ["Watch", "tone-warn"],
  INFO: ["For note", "border-dash-line bg-dash-bg text-dash-muted"],
  NORMAL: ["Normal", "tone-ok"],
};
const levelWord = (level) => (level ? `The room is at ${LEVEL[level]?.[0].toLowerCase() ?? "normal"}` : null);

/** What the room has noticed, worst first: the Situation tab's alerts. */
function AlertList({ alerts }) {
  if (!alerts.length) return <Quiet>Nothing needs attention right now.</Quiet>;
  return (
    <FitBox grow={1.25}>
      <Live>
      <ul className="divide-y divide-dash-line">
        {alerts.map((alert, index) => (
          <li key={alert.id} data-key={alert.id} data-value={alert.level} className="arrive flex items-start gap-[1rem] rounded-[0.4rem] py-[0.7rem]" style={{ "--i": index }}>
            <span className={cn("mt-[0.15rem] w-[6.5rem] shrink-0 rounded-full border px-[0.4rem] py-[0.15rem] text-center text-[0.95rem] font-semibold", LEVEL[alert.level]?.[1], alert.level === "CRITICAL" && "motion-alarm")}>{LEVEL[alert.level]?.[0] ?? alert.level}</span>
            <span className="min-w-0 leading-snug">
              <span className="block text-[1.3rem] font-semibold text-dash-ink">{alert.headline}</span>
              {alert.detail && <span className="block truncate text-[1.05rem] text-dash-muted">{alert.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
      </Live>
    </FitBox>
  );
}

const SEVERITY_TONE = { CRITICAL: "border-red-200 bg-red-50 text-red-700", SERIOUS: "tone-warn" };
const words = (value) => {
  const text = String(value ?? "").replace(/_/g, " ").toLowerCase();
  return text ? text[0].toUpperCase() + text.slice(1) : "";
};

/** The field's own reports, newest first. */
function ReportList({ reports }) {
  if (!reports.length) return <Quiet>No reports from the field yet.</Quiet>;
  return (
    <FitBox grow={1.2}>
      <Live>
      <ul className="divide-y divide-dash-line">
        {reports.map((row, index) => (
          <li key={row.id} data-key={row.id} className="arrive rounded-[0.4rem] py-[0.55rem]" style={{ "--i": index }}>
            <p className="flex items-center gap-[0.6rem]">
              <span className="figure shrink-0 text-[1rem] text-dash-muted tabular-nums">{row.at}</span>
              <span className={cn("rounded-full border px-[0.5rem] py-[0.05rem] text-[0.85rem] font-semibold", SEVERITY_TONE[row.severity] ?? "border-dash-line bg-dash-bg text-dash-muted", row.severity === "CRITICAL" && "motion-alarm")}>{words(row.severity)}</span>
              <span className="min-w-0 truncate text-[1.1rem] font-semibold text-dash-ink">{words(row.kind)}</span>
            </p>
            <p className="mt-[0.15rem] truncate text-[0.98rem] text-dash-muted">{row.place}{row.reporter ? ` · ${row.reporter}` : ""}</p>
          </li>
        ))}
      </ul>
      </Live>
    </FitBox>
  );
}

/** What reached Data Bank another way: by category and channel, never the words. */
function HubList({ hub }) {
  if (!hub?.available) return <Quiet>Data Bank is not connected here, so reports sent straight to it cannot be shown yet.</Quiet>;
  if (!hub.rows.length) return <Quiet>Nothing has reached Data Bank directly from these polling units.</Quiet>;
  return (
    <FitBox grow={1.1}>
      <Live>
      <ul className="grid grid-cols-2 gap-x-[2rem]">
        {hub.rows.slice(0, 4).map((row, index) => (
          <li key={row.id} data-key={row.id} className="arrive flex items-start gap-[0.75rem] rounded-[0.4rem] border-b border-dash-line py-[0.5rem]" style={{ "--i": index }}>
            <span className="figure w-[3.5rem] shrink-0 text-[1.1rem] text-dash-muted tabular-nums">{row.at}</span>
            <span className="min-w-0 flex-1 leading-snug">
              <span className="block truncate text-[1.15rem] font-semibold text-dash-ink">{words(row.category)}</span>
              <span className="block truncate text-[1rem] text-dash-muted">{row.place}</span>
            </span>
            {row.channel && <span className="mt-[0.1rem] shrink-0 rounded-full border border-dash-line bg-dash-bg px-[0.6rem] py-[0.1rem] text-[0.85rem] font-semibold text-dash-muted">{words(row.channel)}</span>}
          </li>
        ))}
      </ul>
      </Live>
    </FitBox>
  );
}

const WHY_NO_RECORDS = {
  "no-bank": "Data Bank is not connected, so INEC's sheets cannot be read here yet.",
  "not-opened": "INEC's result portal has not been gathered yet.",
  "no-election": "This election has not been linked to an election on INEC's portal yet.",
  "not-listed": "INEC's result portal has not been gathered yet.",
  "not-gathered": "INEC's sheets for this election have not been gathered yet.",
};

/** Our agents, INEC's sheets and the announcement, place by place, biggest gap first. */
function RecordTable({ records }) {
  if (!records || records.none) return <Quiet>{WHY_NO_RECORDS[records?.why] ?? "There is nothing to compare yet. This fills as our agents send results and INEC publishes its sheets."}</Quiet>;
  if (!records.rows.length) return <Quiet>No polling unit is held by both our agents and INEC&apos;s sheets yet, so there is nothing to set side by side.</Quiet>;
  const widest = Math.max(...records.rows.map((row) => row.gap), 0);
  return (
    <FitBox grow={1.25}>
      <Live>
      <table className="w-full text-left text-[1.1rem] tabular-nums">
        <thead className="text-dash-muted">
          <tr className="border-b border-dash-line text-[0.95rem]">
            {["Place", "Our agents", "INEC's sheets", "Announced", "Gap", "Units compared"].map((head) => (
              <th key={head} scope="col" className="px-[0.6rem] py-[0.5rem] font-semibold">{head}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {records.rows.map((row) => {
            const mismatch = row.oursLead && row.inecLead && row.oursLead !== row.inecLead;
            return (
              <tr key={row.key} data-key={row.key} data-value={row.gap} className="arrive border-b border-dash-line last:border-0" style={{ "--i": records.rows.indexOf(row) }}>
                <th scope="row" className="px-[0.6rem] py-[0.5rem] font-semibold text-dash-ink">{row.name}</th>
                <td className="px-[0.6rem] py-[0.5rem]">{formatNumber(row.ours)}{row.oursLead ? ` · ${row.oursLead}` : ""}</td>
                <td className="px-[0.6rem] py-[0.5rem]">{formatNumber(row.inec)}{row.inecLead ? ` · ${row.inecLead}` : ""}</td>
                <td className="px-[0.6rem] py-[0.5rem]">{row.announced == null ? <span className="text-dash-muted">Not held</span> : `${formatNumber(row.announced)}${row.announcedLead ? ` · ${row.announcedLead}` : ""}`}</td>
                <td className="px-[0.6rem] py-[0.5rem]">
                  {/* The gap as a bar against the largest on the screen, with the verdict in words beside it. */}
                  <span className="flex items-center gap-[0.6rem]">
                    <span className="relative h-[0.6rem] w-[5rem] shrink-0 overflow-hidden rounded-r-[0.2rem] bg-dash-bg" aria-hidden="true">
                      <span className="motion-bar absolute inset-y-0 left-0 rounded-r-[0.2rem]" style={{ width: `${widest ? (row.gap / widest) * 100 : 0}%`, background: mismatch ? "var(--color-light-red)" : "var(--color-light-yellow)" }} />
                    </span>
                    <span className={cn("font-bold whitespace-nowrap", mismatch ? "text-light-red" : row.gap ? "text-light-yellow-ink" : "text-light-green")}>
                      {mismatch ? "✖ Different winner" : row.gap ? `▲ ${formatNumber(row.gap)}` : "✔ Agree"}
                    </span>
                  </span>
                </td>
                <td className="px-[0.6rem] py-[0.5rem]">{formatNumber(row.compared)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </Live>
    </FitBox>
  );
}

/** How many polling units the two records agree on, and how much of INEC's side is in. */
function Agreement({ records }) {
  if (!records || records.none || !records.whole) return <Quiet>Nothing to compare yet.</Quiet>;
  const w = records.whole;
  const share = w.compared ? (w.agree / w.compared) * 100 : null;
  return (
    <FitBox grow={1.2}>
      <p className="figure text-[3rem] leading-none font-semibold text-dash-ink">{share == null ? "–" : <Ticker value={share} format="pct0" />}</p>
      <p className="mt-[0.4rem] mb-[0.8rem] text-[1.05rem] text-dash-muted">of the polling units both records hold agree</p>
      {/* The same whole as the figure above: the units both records hold. */}
      <SegmentBar
        label="Polling units both records hold"
        total={w.compared}
        parts={[
          { key: "agree", label: "Agree", value: w.agree, color: "var(--color-light-green)" },
          { key: "differ", label: "Differ", value: w.differ, color: "var(--color-light-red)" },
          { key: "unsure", label: "Sheet unclear", value: w.unsure ?? 0, color: "var(--color-light-yellow)", ink: "dark" },
        ]}
      />
      <ul className="mt-[1rem] grid grid-cols-2 gap-[0.75rem] border-t border-dash-line pt-[1rem]">
        {[["Compared", w.compared], ["Agree", w.agree, "ok"], ["Differ", w.differ, w.differ ? "alert" : null], ["We hold, INEC has no sheet", w.noSheet, w.noSheet ? "warn" : null], ["INEC sheets published", w.sheets], ["Our results", w.ours]].map(([label, n, tone]) => (
          <li key={label} className="min-w-0">
            <p className="text-[0.95rem] leading-tight font-semibold text-dash-muted">{label}</p>
            <p className={cn("figure mt-[0.2rem] text-[1.6rem] leading-none font-semibold tabular-nums", tone === "alert" ? "text-red-600" : tone === "warn" ? "text-light-yellow-ink" : tone === "ok" ? "text-light-green" : "text-dash-ink")}><Ticker value={n ?? 0} /></p>
          </li>
        ))}
      </ul>
    </FitBox>
  );
}

const ACTION_TONE = { HOLD: "border-red-200 bg-red-50 text-red-700", CHECK: "tone-warn", CHASE: "border-dash-line bg-dash-bg text-dash-ink" };

/** The verification queue: each questioned polling unit once, with what to do about it. */
function QueueList({ work }) {
  if (!work.length) return <Quiet>Every return screened so far passed.</Quiet>;
  return (
    <FitBox grow={1.2}>
      <Live>
      <ul className="divide-y divide-dash-line">
        {work.map((unit, index) => (
          <li key={unit.unitCode} data-key={unit.unitCode} data-value={unit.actionId} className="arrive flex items-start gap-[1rem] rounded-[0.4rem] py-[0.65rem]" style={{ "--i": index }}>
            <span className={cn("mt-[0.15rem] w-[9rem] shrink-0 rounded-full border px-[0.4rem] py-[0.15rem] text-center text-[0.95rem] font-semibold", ACTION_TONE[unit.actionId])}>{unit.action}</span>
            <span className="min-w-0 flex-1 leading-snug">
              <span className="block truncate text-[1.25rem] font-semibold text-dash-ink">{unit.place}</span>
              <span className="block truncate text-[1.05rem] text-dash-muted">{unit.worst}: {unit.says}{unit.more ? ` · ${unit.more} more` : ""}</span>
            </span>
          </li>
        ))}
      </ul>
      </Live>
    </FitBox>
  );
}

/** The screening in figures: what was looked at, what passed, and what is waiting on whom. */
function Screening({ verification }) {
  if (!verification) return null;
  const counts = verification.counts ?? {};
  const rows = [
    ["Returns screened", verification.screened],
    ["Passed", verification.clean, "ok"],
    ["Questioned", verification.flagged, verification.flagged ? "warn" : null],
    ["Cannot be true", verification.impossible, verification.impossible ? "alert" : null],
  ];
  return (
    <FitBox grow={1.35}>
      {/* Only the questioned returns, split by what has to happen to them:
          against everything screened they would be a sliver nobody can read. */}
      <p className="mb-[0.5rem] text-[1rem] font-semibold text-dash-muted">What happens to the questioned returns</p>
      <SegmentBar
        className="mb-[0.9rem]"
        label="The questioned returns, by what has to happen to them"
        parts={[
          { key: "hold", label: "Hold back", value: counts.HOLD ?? 0, color: "var(--color-light-red)" },
          { key: "check", label: "Check the sheet", value: counts.CHECK ?? 0, color: "var(--color-light-yellow)", ink: "dark" },
          { key: "chase", label: "Chase the sheet", value: counts.CHASE ?? 0, color: "var(--color-dash-muted)" },
        ]}
      />
      <ul className="divide-y divide-dash-line">
        {rows.map(([label, n, tone]) => (
          <li key={label} className="flex items-baseline justify-between gap-[1rem] py-[0.6rem]">
            <span className="text-[1.15rem] font-semibold text-dash-muted">{label}</span>
            <Ticker value={n ?? 0} className={cn("figure text-[1.8rem] leading-none font-semibold tabular-nums", tone === "alert" ? "text-red-600" : tone === "warn" ? "text-light-yellow-ink" : tone === "ok" ? "text-light-green" : "text-dash-ink")} />
          </li>
        ))}
      </ul>
    </FitBox>
  );
}

/**
 * Arrivals for a narrow column: what it is as a coloured mark, the place, and
 * the detail with how it came, so nothing has to be cut to fit beside a badge.
 */
const KIND_DOT = { result: "bg-blue-600", update: "bg-dash-muted", report: "bg-amber-500", sheet: "bg-emerald-600" };
function ArrivalColumn({ rows }) {
  if (!rows.length) return <Quiet>Nothing has arrived yet.</Quiet>;
  return (
    <FitBox grow={1.25}>
      <Live>
      <ul className="divide-y divide-dash-line">
        {rows.map((row, index) => (
          <li key={row.id} data-key={row.id} data-tile={row.state ?? undefined} className="arrive flex items-start gap-[0.7rem] rounded-[0.4rem] py-[0.5rem]" style={{ "--i": index }}>
            <span className="figure w-[3.4rem] shrink-0 text-[1.05rem] text-dash-muted tabular-nums">{row.at}</span>
            <span aria-hidden="true" className={cn("mt-[0.45rem] size-[0.6rem] shrink-0 rounded-full", row.critical ? "motion-alarm bg-red-600" : KIND_DOT[row.kind])} />
            <span className="min-w-0 flex-1 leading-snug">
              <span className="block truncate text-[1.1rem] font-semibold text-dash-ink">{row.place}</span>
              <span className="block truncate text-[0.95rem] text-dash-muted">
                {row.critical ? "Critical · " : `${row.label} · `}{row.detail}{row.channel ? ` · ${row.channel}` : ""}
              </span>
            </span>
          </li>
        ))}
      </ul>
      </Live>
    </FitBox>
  );
}

/** The national vote as one bar, each party in its own colour, the smaller ones together. */
function VoteShare({ count }) {
  if (!count?.units) return <Quiet>No results yet.</Quiet>;
  const ranked = [...count.parties].sort((a, b) => b.votes - a.votes);
  const named = ranked.slice(0, 4).filter((row) => row.votes > 0);
  const rest = ranked.slice(named.length).reduce((sum, row) => sum + row.votes, 0);
  return (
    <SegmentBar
      label="Share of the vote counted so far"
      parts={[
        ...named.map((row) => ({ key: row.party, label: row.party, value: row.votes, color: PARTY_FILL[row.party] ?? PARTY_FILL.OTH })),
        ...(rest > 0 ? [{ key: "rest", label: "Others", value: rest, color: "var(--color-dash-muted)" }] : []),
      ]}
    />
  );
}
