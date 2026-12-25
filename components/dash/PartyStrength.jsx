"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Loader2, MapPin, Target, TrendingDown, TrendingUp } from "lucide-react";

import AddToPlan from "./AddToPlan";
import { PARTY_FILL } from "./Charts";
import PartyBreakdown from "./PartyBreakdown";
import { boundsOf } from "@/lib/bbox";
import UnitMap from "./UnitMap";
import { apportion } from "@/lib/drill";
import { loadBook, placesOf, findLga, findWard } from "@/lib/register";
import { CLASS_OF, CLASSES, classOf } from "@/lib/executive";
import { allParties, states2023 } from "@/lib/election2023";
import { ZONES } from "@/lib/zones";
import { cn, formatNumber, formatShare } from "@/lib/utils";

/**
 * How strong a party is, everywhere, at every level.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  WHY THIS IS NOT THE RESULTS MAP WITH A FILTER ON IT
 *
 *  The results map answers "who won here", and it answers it by colouring
 *  each place with its leader. That is the right question on election night
 *  and the wrong one for a party planning a campaign, because it renders
 *  every place a party did not win in exactly the same colour — the colour of
 *  somebody else. A state lost by four points and a state lost by sixty look
 *  identical, and those are the two most different states on the map to
 *  anybody deciding where to spend a week.
 *
 *  So this map has one party on it at a time, and colours by how much of the
 *  vote that party actually took. Losing well and losing badly stop looking
 *  the same, which is the entire point.
 *
 * ── AND WHY IT DRILLS ─────────────────────────────────────────────────────
 *  "Where is the party strong" has a different answer at every level. A state
 *  that looks uniformly hostile is usually two or three local governments
 *  that are not, and a ward inside those is usually where the vote actually
 *  is. Strength that cannot be drilled is a headline, not a plan.
 * ══════════════════════════════════════════════════════════════════════════
 */

/* A single hue, stepped, so more is unmistakably more. The party's own colour
   supplies the hue; only the lightness moves. */
const RAMP = [0.14, 0.3, 0.5, 0.72, 1];

/* The same parties in their board hues rather than their white-sheet ones.
   PARTY_FILL is stepped for a white panel and goes muddy on near-black; these
   are the tokens the dark board already uses everywhere else. */
const PARTY_TOKEN = Object.fromEntries(allParties.map((item) => [item.id, item.token]));

export default function PartyStrength({ shapes, territory = null, ground = null }) {
  const [party, setParty] = useState("APC");
  /* A room that holds a ground opens inside it. There is no country above a
     senatorial district that this account may read, so there is nowhere to
     zoom out to and the trail starts at the state. */
  const [path, setPath] = useState(() =>
    territory?.stateCode
      ? [{ code: territory.stateCode, name: territory.stateName ?? territory.name }]
      : []
  );
  const [boundaries, setBoundaries] = useState(null);

  /* The one place inside the current level the reader has asked about. It
     carries every party's figure, not just the chosen one: "how strong are we
     in this polling unit" is nearly always followed by "and who took it", and
     a screen that can answer the first and not the second sends the reader to
     another tab and loses their place. */
  const [picked, setPicked] = useState(null);

  /* ── THE QUESTION A CAMPAIGN ACTUALLY ASKS THIS SCREEN ────────────────────
     Not "where are we strong" — that is a headline. It is "where did we lose
     by less than this much", because those are the places another week of
     work could have taken, and they are the only places on the map where the
     margin is a budget rather than a fact. */
  const [within, setWithin] = useState(5);

  /* ══════════════════════════════════════════════════════════════════════
     TWO QUESTIONS, ONE MAP, ONE PARTY PICKER

     This screen and the classification map used to be two tabs — "Parties"
     and "Geographic intelligence" — and they were the same map twice. Both
     draw one party over one country; they differ only in what the colour
     means. Share asks how much of the vote the party took here. Standing
     asks what that amount is worth: held comfortably, genuinely in play,
     behind but reachable, or gone.

     Split across two tabs the pair was worse than either alone, because the
     answer to "where are we strong" is never the plan — the plan is which of
     those strong places can be left alone and which weak ones are close. That
     is one press now, on the same map, at the same level, for the same party.

     ── AND WHY THE STANDING IS COMPUTED HERE ─────────────────────────────
     The classification could have been handed down from the strategic brief,
     which computes its own. It is not, deliberately: the brief is about
     whichever party the brief is set to, and this screen has its own picker.
     Two parties, one map, and nothing on screen saying which colour belonged
     to which — the exact class of quiet wrongness this room spends its
     comments avoiding. Computed from this screen's own party, off the same
     `classOf` the brief uses, the two can differ in subject and can never
     differ in method. */
  const [colour, setColour] = useState("share");

  /**
   * ── ALWAYS THE WHOLE FEDERATION, WHATEVER PROJECT IS OPEN ────────────────
   * This screen was built taking the project's scope, the way every other
   * screen in the room does, and that was wrong on the one screen where it
   * matters. Every other surface answers a question about the contest being
   * run: an Ekiti governorship draws Ekiti, correctly.
   *
   * "Where is this party strong" is not a question about the contest. It is
   * a question about the party, and a party's spread is the whole point of
   * the word — the reason the constitution has a spread test at all. Cropping
   * it to the states of whatever project happens to be open answers a
   * different and far less useful question, and it does it silently: the
   * screen would look complete while showing one state.
   *
   * So this one ignores the PROJECT's scope by design, and says so on the
   * trail.
   *
   * ── AND WHY AN ACCOUNT'S GROUND IS THE ONE EXCEPTION ─────────────────────
   * The reasoning above is about a project — a contest being run — and it does
   * not survive being applied to an account that may not read the rest of the
   * country. "Where is this party strong" is still the question, but for a
   * campaign holding seven local governments the useful answer is inside those
   * seven, and the federal map is a screen full of places they cannot file
   * from and will never be asked about. A ground is not a scope: it is the
   * limit of what this account is permitted to see, and no screen gets to
   * ignore it on the grounds of being more interesting.
   */
  const inScope = useMemo(
    () => (territory?.stateCode ? states2023.filter((row) => row.code === territory.stateCode) : states2023),
    [territory]
  );

  const [state, lga, ward] = path;
  const level = ["nation", "state", "lga", "ward"][path.length];
  const index = allParties.findIndex((item) => item.id === party);

  /* ------------------------------------------------------------ boundaries */
  const code = state?.code ?? null;
  useEffect(() => {
    if (!code) return undefined;
    let live = true;
    fetch(`/geo/lga/${code}.json`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => live && setBoundaries({ code, data }))
      .catch(() => live && setBoundaries({ code, data: null }));
    return () => {
      live = false;
    };
  }, [code]);

  const lgaShapes = boundaries?.code === code ? boundaries.data : null;
  const loading = Boolean(code) && boundaries?.code !== code;

  /* INEC's register for the same state: real wards and polling units, with
     their codes and sizes. See lib/register.js. */
  const [book, setBook] = useState(null);
  useEffect(() => {
    if (!code) return undefined;
    let live = true;
    loadBook(code).then((data) => live && setBook({ code, data }));
    return () => {
      live = false;
    };
  }, [code]);
  const places = useMemo(
    () => placesOf(book?.code === code ? book.data : null, (lgaShapes?.lgas ?? []).map((row) => row.name)),
    [book, code, lgaShapes]
  );
  const lgaPlace = useMemo(() => (lga ? findLga(places, lga) : null), [places, lga]);
  const wardPlace = useMemo(() => (ward ? findWard(lgaPlace, ward) : null), [lgaPlace, ward]);

  /* ------------------------------------------------------------- the rows
     Each level is divided out of the one above it, so every share on screen
     is a share of a real declared total however far down it is read. */
  const stateRow = useMemo(
    () => (state ? states2023.find((row) => row.code === state.code) : null),
    [state]
  );

  const lgaRows = useMemo(() => {
    if (!stateRow || !lgaShapes?.lgas) return [];

    /* ── DIVIDED ACROSS THE STATE, THEN NARROWED ─────────────────────────
       `apportion` splits the parent's total across whatever names it is given.
       Handing it only the ground's seven splits the whole state's votes across
       seven local governments, and the summary above the map then reads the
       state's 731,140 as the district's. Split over all 21, then keep the
       seven — see the same note in SituationRoom. */
    const names = lgaShapes.lgas.map((row) => row.name);
    const all = apportion({
      names,
      votes: stateRow.votes,
      booths: stateRow.booths,
      registered: stateRow.registered,
      parentKey: stateRow.code,
      /* Real polling unit counts, so booths are exact and shares follow size. */
      sizes: places.length ? names.map((name) => findLga(places, { name })?.size ?? 0) : null,
    });

    return territory?.lgaNames?.length
      ? all.filter((row) => territory.lgaNames.includes(row.name))
      : all;
  }, [stateRow, lgaShapes, territory, places]);

  /* Real wards and real polling units from INEC's register, each keyed by its
     code; the estimate above is divided across them by their real size. */
  const wardRows = useMemo(() => {
    if (!lga || !lgaPlace) return [];
    const parent = lgaRows.find((row) => row.name === lga.name);
    if (!parent) return [];
    return apportion({
      names: lgaPlace.wards.map((row) => row.name),
      votes: parent.votes,
      booths: parent.booths,
      registered: parent.registered,
      parentKey: `${state.code}:${lga.name}`,
      sizes: lgaPlace.wards.map((row) => row.size),
    }).map((row, index) => ({ ...row, key: lgaPlace.wards[index].code }));
  }, [lga, lgaRows, state, lgaPlace]);

  const unitRows = useMemo(() => {
    if (!ward || !wardPlace) return [];
    const parent = wardRows.find((row) => row.key === wardPlace.code) ?? wardRows.find((row) => row.name === ward.name);
    if (!parent) return [];
    const units = wardPlace.units;
    return apportion({
      names: units.map((unit) => `${unit.number} · ${unit.name}`),
      votes: parent.votes,
      booths: units.length,
      registered: parent.registered,
      parentKey: `${state.code}:${lga.name}:${ward.name}`,
      sizes: units.map(() => 1),
    }).map((row, index) => ({ ...row, key: units[index].code }));
  }, [ward, wardRows, wardPlace, state, lga]);

  const children = useMemo(() => {
    const source =
      level === "nation"
        ? inScope.map((row) => ({ key: row.code, name: row.name, votes: row.votes, total: row.total, registered: row.registered, booths: row.booths }))
        : level === "state"
          ? lgaRows
          : level === "lga"
            ? wardRows
            : unitRows;

    return source
      .map((row) => {
        const mine = row.votes?.[index] ?? 0;
        const total = row.total || row.votes?.reduce((sum, value) => sum + value, 0) || 0;
        const ranked = [...(row.votes ?? [])]
          .map((votes, at) => ({ id: allParties[at].id, votes }))
          .sort((a, b) => b.votes - a.votes);
        const best = ranked[0];
        return {
          key: row.key ?? row.name,
          name: row.name,
          votes: mine,
          /* Every party's figure for this place, so the panel beside the map
             can open the whole contest without re-deriving it. */
          all: row.votes ?? [],
          turnout: row.turnout ?? 0,
          total,
          share: total ? (mine / total) * 100 : 0,
          registered: row.registered ?? 0,
          booths: row.booths ?? 0,
          won: best?.id === party && best.votes > 0,
          /* How far off winning it, in points. Negative means holding it. */
          behind: best?.id === party ? 0 : total ? ((best.votes - mine) / total) * 100 : 0,
          /* The same distance signed the way a classification reads it:
             positive is a lead held, negative is a deficit. `behind` is
             kept as it was because half this screen is written around the
             word, and a margin that flips sign underneath it would be a
             silent change to every list that uses it. */
          margin: (() => {
            if (!total) return null;
            if (best?.id !== party) return -((best.votes - mine) / total) * 100;
            const second = ranked[1]?.votes ?? 0;
            return ((mine - second) / total) * 100;
          })(),
        };
      })
      .sort((a, b) => b.share - a.share);
  }, [level, inScope, lgaRows, wardRows, unitRows, index, party]);

  /* ---------------------------------------------------------- the summary */
  const scope = useMemo(() => {
    const mine = children.reduce((sum, row) => sum + row.votes, 0);
    const total = children.reduce((sum, row) => sum + row.total, 0);
    return {
      votes: mine,
      total,
      /* Every party across this level, so the panel can open the whole
         contest for the place being looked at and not only for a child of
         it. Summed from the children rather than read off the parent so it
         is the same arithmetic at every level, including the country. */
      all: children.reduce(
        (sum, row) => sum.map((value, at) => value + (row.all?.[at] ?? 0)),
        allParties.map(() => 0)
      ),
      registered: children.reduce((sum, row) => sum + (row.registered ?? 0), 0),
      booths: children.reduce((sum, row) => sum + (row.booths ?? 0), 0),
      turnout: (() => {
        const register = children.reduce((sum, row) => sum + (row.registered ?? 0), 0);
        return register ? (total / register) * 100 : 0;
      })(),
      share: total ? (mine / total) * 100 : 0,
      won: children.filter((row) => row.won).length,
      quarter: children.filter((row) => row.share >= 25).length,
      places: children.length,
    };
  }, [children]);

  const zones = useMemo(() => {
    if (level !== "nation") return [];
    const zoneOf = {};
    for (const [zone, codes] of Object.entries(ZONES)) for (const item of codes) zoneOf[item] = zone;

    return Object.keys(ZONES)
      .map((zone) => {
        const rows = inScope.filter((row) => zoneOf[row.code] === zone);
        if (!rows.length) return null;
        const mine = rows.reduce((sum, row) => sum + row.votes[index], 0);
        const total = rows.reduce((sum, row) => sum + row.total, 0);
        return { zone, share: total ? (mine / total) * 100 : 0, votes: mine, states: rows.length };
      })
      .filter(Boolean)
      .sort((a, b) => b.share - a.share);
  }, [level, inScope, index]);

  /* ------------------------------------------------------------- the trail
     A narrowed room's trail starts at its own ground, and its root goes back
     to the ground rather than to the country: "Nigeria" on a trail an account
     may not open is a control that looks like "start again" and lands on
     thirty-six states of nothing. */
  const home = territory?.stateCode
    ? { code: territory.stateCode, name: territory.stateName ?? territory.name }
    : null;

  const crumbs = [
    home
      ? { label: ground ?? territory.name, go: () => setPath([home]) }
      : { label: "Nigeria", go: () => setPath([]) },
    !home && state && { label: state.name, go: () => setPath([state]) },
    lga && { label: lga.name, go: () => setPath([state, lga]) },
    ward && { label: ward.name, go: () => setPath([state, lga, ward]) },
  ].filter(Boolean);

  const drill = useCallback(
    (row) => {
      /* A pick belongs to the level it was made in. Carrying it down would
         leave the panel describing a ward while the map draws its units. */
      setPicked(null);
      if (level === "nation") setPath([{ code: row.key, name: row.name }]);
      else if (level === "state") {
        const hit = findLga(places, { name: row.name });
        setPath([state, { name: row.name, code: hit?.code ?? null }]);
      } else if (level === "lga") {
        const hit = findWard(lgaPlace, { code: row.key, name: row.name });
        setPath([state, lga, { name: hit?.name ?? row.name, code: hit?.code ?? row.key ?? null }]);
      }
    },
    [level, state, lga, places, lgaPlace]
  );

  /* Tapping a place asks about it; tapping the same place again asks about the
     level as a whole, which is what the panel shows with nothing picked. */
  const pick = useCallback(
    (row) => setPicked((current) => (current?.key === row.key ? null : row)),
    []
  );

  const pickedRow = picked ? children.find((row) => row.key === picked.key) ?? null : null;

  /* ══════════════════════════════════════════════════════════════════════
     BELOW A STATE THERE ARE NO BOUNDARIES TO DRAW, AND THAT IS NOT THE SAME
     AS THERE BEING NOTHING TO DRAW

     Nigeria publishes state and local government outlines. It publishes no
     ward or polling unit geometry at all, so from a local government
     downwards there is no shape file to colour — and this screen answered
     that by rendering nothing, falling through to a grid of small cards at
     the top of a tall black panel.

     That is the exact bug components/dash/SituationRoom.jsx already fixed at
     these two levels, in the same words: at the levels where somebody is
     actually deciding where to send a person, the map stopped being a map.
     Its answer is the right one and it is reused here rather than reinvented
     — the local government's own real outline, with a tile inside it for
     every ward or booth. The boundary is real, the arrangement inside it is
     a lattice and is captioned as one, and neither is a black rectangle.
     ══════════════════════════════════════════════════════════════════════ */
  const unitOutline = useMemo(() => {
    if (level !== "lga" && level !== "ward") return null;
    const shape = lgaShapes?.lgas?.find((row) => row.name === lga?.name);
    return shape ? [shape.d] : null;
  }, [level, lgaShapes, lga]);

  /* The shapes follow the rows: a panel ranking three local governments beside
     a map drawing twenty-one is two answers to one question. */
  const mapShapes =
    level === "nation"
      ? /* The country, or the one state of it this account may read. Drawing
           all 37 outlines beside a panel listing one is two answers to one
           question, and the one that is drawn is the wrong one. */
        territory?.stateCode
        ? { ...shapes, states: shapes.states.filter((row) => row.code === territory.stateCode) }
        : shapes
      : level === "state" && lgaShapes
        ? {
            paths: territory?.lgaNames?.length
              ? lgaShapes.lgas.filter((row) => territory.lgaNames.includes(row.name))
              : lgaShapes.lgas,
          }
        : null;

  /* Places this party did not carry, that it lost by no more than the chosen
     margin. Sorted by how close, because that is the order they are worth
     working in. */
  const nearMisses = useMemo(
    () =>
      children
        .filter((row) => !row.won && row.behind > 0 && row.behind <= within)
        .sort((a, b) => a.behind - b.behind),
    [children, within]
  );

  const pathOf = useCallback(
    (row) =>
      level === "nation"
        ? [row.key]
        : level === "state"
          ? [state.code, row.name]
          : level === "lga"
            ? [state.code, lga.name, row.name]
            : [state.code, lga.name, ward.name, row.name],
    [level, state, lga, ward]
  );

  const strongest = children[0];
  const weakest = children[children.length - 1];

  /* What the darkest step on the ramp means here. The same figure both maps
     divide by — the choropleth above a state, the lattice below one — so the
     legend cannot drift from whichever shapes it is explaining. */
  const topShare = Math.max(...children.map((row) => row.share), 1);
  const apportioned = level !== "nation";

  return (
    <div className="space-y-3">
      {/* ── THE MAP IS THE FIRST THING ON THE PAGE ────────────────────────
          It used to be the third: a party picker, then four figure cards, then
          the map — about eleven rem of chrome above the only object on the
          screen anybody came here to look at, which on a 1080p wall display
          left the country in the bottom half of its own dashboard.

          Both of those things belong to the map rather than above it. The
          picker is the map's control *and* its legend, so it now lives in the
          map's own header, where a reader looking at a colour is already
          looking. The figures describe whatever the map is showing, so they
          moved beside it and scroll with the rest of the reading. */}
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_23rem] xl:items-start">
        {/* ───────────────────────────────────────────────────────── the map */}
        {/* Pinned under the bar, at the height of what is left of the screen,
            so the column beside it scrolls without ever taking the map with
            it. `--dash-top` is the bar's measured height. See TopShell. */}
        <div className="on-board flex min-h-[30rem] flex-col overflow-hidden rounded-dash border border-board-line bg-board xl:sticky xl:top-[calc(var(--dash-top,4.5rem)+0.75rem)] xl:h-[calc(100vh-var(--dash-top,4.5rem)-1.5rem)] xl:min-h-0">
          <nav
            aria-label="Where you are"
            className="flex flex-wrap items-center gap-1 border-b border-board-line px-4 py-2.5"
          >
            {crumbs.map((crumb, at) => (
              <span key={`${at}-${crumb.label}`} className="flex items-center gap-1">
                {at > 0 && <ChevronRight size={13} className="shrink-0 text-white/40" />}
                <button
                  type="button"
                  onClick={crumb.go}
                  className={cn(
                    "rounded-dash-sm px-2 py-1 text-[0.8125rem] font-semibold transition-colors",
                    at === crumbs.length - 1 ? "text-white" : "text-white/55 hover:bg-white/10 hover:text-white"
                  )}
                >
                  {crumb.label}
                </button>
              </span>
            ))}

            {/* ── WHAT THE COLOUR MEANS, BESIDE THE PLACE IT MEANS IT IN ───
                Two words, in the map's own header, because this is the control
                a reader reaches for while looking at a colour they are trying
                to read. It was a separate tab; a tab is a different screen,
                and a different screen loses the level, the party and the place
                you were standing in. */}
            <div
              role="group"
              aria-label="What the colour means"
              className="ml-auto flex shrink-0 items-center rounded-full bg-white/10 p-0.5"
            >
              {[
                ["share", "Share", `How much of the vote ${party} took here.`],
                ["standing", "Standing", `What that amount is worth to ${party} here.`],
              ].map(([id, label, why]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setColour(id)}
                  aria-pressed={colour === id}
                  title={why}
                  className={cn(
                    "rounded-full px-3 py-1 text-[0.75rem] font-bold transition-colors",
                    colour === id ? "bg-white text-board" : "text-white/60 hover:text-white"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* ── ONE PARTY AT A TIME, AND SAY WHICH ───────────────────────
                A picker that allowed several at once would put the screen
                straight back to colouring by whoever leads, which is the thing
                this screen exists not to do. Comparison is done by switching,
                which keeps the scale and the place fixed and moves only the
                party — the only way to see a difference honestly.

                It drives both colourings, which is the whole reason the
                classification was folded into this screen: two pickers on two
                tabs could name two different parties, and nothing on either
                map said which one its colours were about. */}
            <div className="flex flex-wrap items-center gap-1">
              {allParties.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setParty(item.id)}
                  aria-pressed={party === item.id}
                  title={item.name}
                  className={cn(
                    "figure flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.75rem] font-bold transition-colors",
                    party === item.id
                      ? "text-white"
                      : "text-white/50 hover:bg-white/10 hover:text-white"
                  )}
                  style={
                    party === item.id
                      ? { background: PARTY_TOKEN[item.id] ?? "var(--color-red-500)" }
                      : undefined
                  }
                >
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{
                      background:
                        party === item.id
                          ? "rgba(255,255,255,0.92)"
                          : PARTY_TOKEN[item.id] ?? "var(--color-silent)",
                    }}
                  />
                  {item.id}
                </button>
              ))}
            </div>
          </nav>

          <div className="relative min-h-0 flex-1 p-2">
            {loading && (
              <p className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-board/80 text-[0.875rem] text-white/60">
                <Loader2 size={16} className="animate-spin" />
                Loading boundaries…
              </p>
            )}

            {mapShapes ? (
              <ShareMap
                shapes={mapShapes}
                level={level}
                rows={children}
                party={party}
                colour={colour}
                onOpen={drill}
              />
            ) : unitOutline ? (
              /* ── WARDS AND BOOTHS, INSIDE THE PLACE THEY ARE IN ──────────
                  Painted by the caller rather than left to the component's own
                  single-hue ramp, and painted with exactly the steps the
                  choropleth above uses — see RAMP and PARTY_TOKEN. A ward and
                  the state it sits in must never be two different colour
                  languages for one fact, which is what happens the moment two
                  surfaces each decide their own shading. */
              <UnitMap
                outline={unitOutline}
                parentLabel={lga?.name}
                childWord={level === "lga" ? "ward" : "polling unit"}
                tint={PARTY_TOKEN[party] ?? "var(--color-red-500)"}
                rows={children.map((row) => {
                  const strength = topShare ? row.share / topShare : 0;
                  const step = RAMP.findIndex((edge) => strength <= edge);
                  const standing = classOf({ reported: row.total > 0, margin: row.margin });
                  return {
                    key: row.key,
                    name: row.name,
                    value: row.share,
                    note: `${party} ${row.share.toFixed(1)}%`,
                    paint:
                      colour === "standing" && standing
                        ? { fill: CLASS_OF[standing]?.fill ?? "var(--color-silent)", opacity: 1 }
                        : {
                            fill: PARTY_TOKEN[party] ?? "#ffffff",
                            /* The same floor the choropleth uses: below about a
                               tenth, a party colour on near-black is
                               indistinguishable from an empty cell. */
                            opacity: Math.max(0.12, RAMP[step === -1 ? RAMP.length - 1 : step]),
                          },
                  };
                })}
                picked={picked?.key ?? null}
                /* At the floor there is nowhere further to go, so a press opens
                   the unit's own ballot in the panel instead of doing nothing. */
                onOpen={(row) => (level === "lga" ? drill(row) : pick(row))}
              />
            ) : (
              <div className="grid h-full grid-cols-2 content-start gap-2 overflow-y-auto sm:grid-cols-3 lg:grid-cols-4">
                {children.map((row) => (
                  <button
                    key={row.key}
                    type="button"
                    /* Above the floor a tap goes down a level; at the floor
                       there is nowhere further to go, so it opens the unit's
                       own ballot in the panel instead of doing nothing. */
                    onClick={() => (level === "lga" ? drill(row) : pick(row))}
                    className={cn(
                      "cursor-pointer rounded-dash-sm border p-3 text-left transition-colors",
                      pickedRow?.key === row.key
                        ? "border-white bg-white/10"
                        : "border-board-line hover:border-white/60"
                    )}
                  >
                    <p className="truncate text-[0.8125rem] font-bold text-white">{row.name}</p>
                    <p className="figure mt-1.5 text-[1.125rem] leading-none font-bold text-white">
                      {formatShare(row.share)}
                    </p>
                    <p className="mt-1 truncate text-[0.6875rem] text-white/45">
                      {formatNumber(row.votes)} votes
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* ── THE LEGEND, ON THE INSTRUMENT ──────────────────────────────
              The ramp is relative: the darkest step is whatever the strongest
              place in view holds, because a national ramp fixed at 0–100%
              renders every local government inside a state the same shade.
              That is the right choice and it is unreadable unpublished — a
              reader cannot tell 4% from 40% without the breaks printed. So
              they are printed, and they move when the scope does. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-board-line px-4 py-2.5">
            <span className="shrink-0 text-[0.5625rem] font-semibold tracking-[0.14em] text-white/35 uppercase">
              {party} {colour === "standing" ? "standing" : "share"}
            </span>
            {/* ── A CLASS NEEDS ITS WORDS PRINTED; A RAMP DOES NOT ────────
                Four colours meaning "hold it", "fight here", "reachable" and
                "gone" cannot be worked out from the map, and a reader who
                guesses guesses wrong in the direction that costs a week of
                somebody's campaign. The count beside each word is how many
                places at this level are in it. */}
            {colour === "standing" ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                {CLASSES.map((item) => {
                  const count = children.filter(
                    (row) => classOf({ reported: row.total > 0, margin: row.margin }) === item.id
                  ).length;
                  if (!count) return null;
                  return (
                    <span key={item.id} className="flex items-center gap-1.5" title={item.why}>
                      <span
                        aria-hidden="true"
                        className="size-3 shrink-0 rounded-xs"
                        style={{ background: item.fill }}
                      />
                      <span className="text-[0.625rem] text-white/60">{item.label}</span>
                      <span className="figure text-[0.625rem] font-bold text-white tabular-nums">
                        {count}
                      </span>
                    </span>
                  );
                })}
              </div>
            ) : (
            <div className="flex items-center gap-2">
              {RAMP.map((step, at) => (
                <span key={step} className="flex items-center gap-1">
                  <span
                    aria-hidden="true"
                    className="size-3 rounded-[2px]"
                    style={{
                      background: PARTY_TOKEN[party] ?? "#ffffff",
                      opacity: Math.max(0.12, step),
                    }}
                  />
                  <span className="figure text-[0.625rem] text-white/45 tabular-nums">
                    {formatShare(step * topShare)}
                  </span>
                </span>
              ))}
            </div>
            )}
            <span className="figure ml-auto text-[0.625rem] text-white/35">
              {pickedRow
                ? `${pickedRow.name} · ${formatShare(pickedRow.share)}`
                : `Tap a ${childWord(level)}`}
            </span>
          </div>
        </div>

        {/* ────────────────────────────────────────────── the ranked column */}
        {/* Ordinary page flow: this is the column the scroll is for. */}
        <div className="flex flex-col gap-3">
          {/* ── THE FIGURES, BESIDE WHAT THEY DESCRIBE ────────────────────
              Two by two rather than a four-across band over the map. They
              answer "how is this party doing here", which is a question about
              the thing on the left, so they belong next to it. */}
          <div className="grid grid-cols-2 gap-2.5">
            <Metric
              icon={Target}
              label={`${party} share`}
              value={formatShare(scope.share)}
              foot={`${formatNumber(scope.votes)} of ${formatNumber(scope.total)}`}
              tint={PARTY_FILL[party]}
            />
            <Metric
              icon={TrendingUp}
              label={`${childWord(level)}s led`}
              value={`${scope.won}`}
              foot={`of ${scope.places}${scope.quarter ? ` · ${scope.quarter} above a quarter` : ""}`}
            />
            <Metric
              icon={MapPin}
              label="Strongest"
              value={strongest?.name ?? "n/a"}
              foot={strongest ? formatShare(strongest.share) : ""}
              small
            />
            <Metric
              icon={TrendingDown}
              label="Weakest"
              value={weakest?.name ?? "n/a"}
              foot={weakest ? formatShare(weakest.share) : ""}
              small
            />
          </div>

          {/* ── WHERE THE MARGIN IS A BUDGET ──────────────────────────────
              The places this party lost by little enough that another week of
              work was the difference. This is the one panel on this screen
              that is an instruction rather than a description, so it carries
              the control that puts them in the plan. */}
          <section className="rounded-dash border border-dash-line bg-dash-card">
            <header className="border-b border-dash-line px-4 py-3">
              <div className="flex items-baseline gap-2">
                <h3 className="font-display text-[0.875rem] font-extrabold text-dash-ink">
                  Lost by under
                </h3>
                <div className="ml-auto flex gap-1">
                  {[2, 5, 10, 20].map((points) => (
                    <button
                      key={points}
                      type="button"
                      onClick={() => setWithin(points)}
                      aria-pressed={within === points}
                      className={cn(
                        "figure rounded-full px-2 py-0.5 text-[0.6875rem] font-bold transition-colors",
                        within === points
                          ? "bg-dash-ink text-white"
                          : "border border-dash-line text-dash-muted hover:text-dash-ink"
                      )}
                    >
                      {points}%
                    </button>
                  ))}
                </div>
              </div>
              <p className="mt-0.5 text-[0.6875rem] leading-relaxed text-dash-muted">
                {nearMisses.length
                  ? `${nearMisses.length} ${childWord(level)}${nearMisses.length === 1 ? "" : "s"} where ${party} was behind by ${within} points or less.`
                  : `${party} was not within ${within} points anywhere at this level.`}
              </p>
            </header>

            {nearMisses.length > 0 && (
              <>
                <ul className="max-h-56 divide-y divide-dash-line overflow-y-auto">
                  {nearMisses.map((row) => (
                    <li key={row.key} className="flex items-baseline gap-2 px-4 py-1.5">
                      <span className="min-w-0 flex-1 truncate text-[0.75rem] text-dash-ink">
                        {row.name}
                      </span>
                      <span className="figure shrink-0 text-[0.75rem] font-bold text-dash-ink tabular-nums">
                        {formatShare(row.behind)}
                      </span>
                      <span className="figure w-20 shrink-0 text-right text-[0.6875rem] text-dash-muted tabular-nums">
                        {formatNumber(row.total)} cast
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="border-t border-dash-line p-3">
                  <AddToPlan
                    paths={nearMisses.map(pathOf)}
                    reason={`${party} lost here by ${within} points or less in 2023`}
                    from={`Parties · ${party}`}
                    label={`Add all ${nearMisses.length} to plan`}
                  />
                </div>
              </>
            )}
          </section>

          {/* ── THE WHOLE CONTEST, WHEREVER YOU ARE STANDING ──────────────
              One party at a time is the right way to read strength and the
              wrong way to read a place: "we took 31% of this polling unit" is
              only half a fact until you know whether that was first or fourth.
              So the full ballot for the place in front of the reader sits
              here — the picked one if there is one, the level itself if not —
              and it goes all the way down to a single polling unit. */}
          <PartyBreakdown
            /* The 2023 declared record, whose vote arrays are positional over
               exactly these five slots. Nothing wider exists to pass. */
            slots={allParties}
            place={pickedRow?.name ?? crumbs.at(-1).label}
            /* ── A GROUND IS NOT A STATE, EVEN WHEN IT SITS INSIDE ONE ────
               The word under the place name says what kind of thing it is, and
               "State" over "Adamawa Central" is wrong twice: the name is a
               senatorial district, and the figures beneath it are now the
               district's rather than the state's. The account's own ground
               names itself. */
            level={
              pickedRow
                ? childWord(level)
                : territory && level === "state"
                  ? GROUND_WORD[territory.level] ?? "Ground"
                  : levelWord(level)
            }
            row={{
              votes: pickedRow?.all ?? scope.all,
              registered: pickedRow?.registered ?? scope.registered,
              turnout: pickedRow?.turnout ?? scope.turnout,
              booths: pickedRow?.booths ?? scope.booths,
            }}
          />

          <Panel
            title={`${party} by ${childWord(level)}`}
            foot={`${children.length} ${childWord(level)}${children.length === 1 ? "" : "s"}`}
          >
            <ul className="space-y-2.5">
              {/* ── EVERY ROW, NOT THE FIRST FORTY ────────────────────────
                  This was capped at 40, which is invisible at national level,
                  where there are 37 states, and quietly wrong one level down:
                  Kano has 44 local governments and four of them were simply
                  not in the list. A ranking that silently ends early is worse
                  than a long list, because nothing on screen says it ended. */}
              {children.map((row) => (
                <li key={row.key}>
                  <button
                    type="button"
                    onClick={() => (level === "ward" ? pick(row) : drill(row))}
                    className={cn(
                      "w-full cursor-pointer rounded-dash-sm text-left transition-opacity hover:opacity-80",
                      pickedRow?.key === row.key && "ring-2 ring-dash-ink ring-offset-2"
                    )}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[0.8125rem] font-semibold text-dash-ink">
                        {row.name}
                        {row.won && (
                          <span className="ml-1.5 text-[0.625rem] font-bold text-ok-700 uppercase">
                            led
                          </span>
                        )}
                      </span>
                      <span className="figure shrink-0 text-[0.75rem] text-dash-muted tabular-nums">
                        {formatShare(row.share)}
                      </span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-dash-bg">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, row.share)}%`,
                          background: PARTY_FILL[party] ?? "var(--color-dash-ink)",
                        }}
                      />
                    </div>
                    {!row.won && row.behind > 0 && (
                      <p className="mt-0.5 text-[0.625rem] text-dash-muted">
                        {formatShare(row.behind)} behind the leader
                      </p>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </Panel>

          {zones.length > 0 && (
            <Panel title={`${party} by zone`} foot="Share of the vote cast">
              <ul className="space-y-2.5">
                {zones.map((zone) => (
                  <li key={zone.zone}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[0.8125rem] font-semibold text-dash-ink">
                        {zone.zone}
                      </span>
                      <span className="figure shrink-0 text-[0.75rem] text-dash-muted tabular-nums">
                        {formatShare(zone.share)}
                      </span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-dash-bg">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, zone.share)}%`,
                          background: PARTY_FILL[party] ?? "var(--color-dash-ink)",
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>

      {/* ── WHERE THE FIGURES BELOW A STATE COME FROM ──────────────────────
          Said on the screen, not only in a comment. A ward share that looks
          like a measurement and is not is the single most dangerous thing
          this product could draw. */}
      <p className="rounded-dash border border-dash-line bg-dash-card px-4 py-2.5 text-[0.6875rem] leading-relaxed text-dash-muted">
        {apportioned ? (
          <>
            <span className="font-bold text-dash-ink">
              Below state level these shares are apportioned, not measured.
            </span>{" "}
            Nigeria publishes results as scanned polling-unit sheets, not as a machine-readable
            breakdown, so each state&rsquo;s real declared figures are divided across its local
            governments deterministically. Every level still sums back exactly to the declared
            state total, and the same place is the same size every time — but a ward figure here is
            a modelled division of a real number, not a count of one. Once your own returns are
            filed they replace this.
          </>
        ) : (
          <>Every figure here is the declared 2023 presidential result, as published by INEC.</>
        )}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

const childWord = (level) =>
  level === "nation" ? "state" : level === "state" ? "local government" : level === "lga" ? "ward" : "polling unit";

/** What the reader is standing *in*, as opposed to what they can open. */
/* What an account's own ground is called, for the card above the map. */
const GROUND_WORD = {
  STATE: "State",
  SENATORIAL: "Senatorial district",
  FEDERAL: "Federal constituency",
  LGA: "Local government",
};

const levelWord = (level) =>
  level === "nation"
    ? "Federation"
    : level === "state"
      ? "State"
      : level === "lga"
        ? "Local government"
        : "Ward";

/**
 * One party's share, on a map.
 *
 * The ramp is built from the party's own colour with only the lightness
 * moving, so a strong place and a weak place are the same hue at different
 * strengths. Two hues would invite the reader to think they meant two things.
 */
function ShareMap({ shapes, level, rows, party, colour = "share", onOpen }) {
  const byName = useMemo(() => new Map(rows.map((row) => [row.key ?? row.name, row])), [rows]);
  /* Memoised because the frame below depends on it, and a fresh array identity
     every render would re-measure every path on every pointer move. */
  const list = useMemo(() => shapes.paths ?? shapes.states ?? [], [shapes]);

  /* Cropped to what is drawn at every level, not only below the country. A
     room narrowed to one state drew that state inside an outline of Nigeria,
     which is a map of the right place at a twentieth of the size the panel
     could give it. With all 37 on screen the box around them is the canvas,
     so a national reader sees no change. */
  const frame = useMemo(() => {
    if (!list.length) return `0 0 ${shapes.width} ${shapes.height}`;
    return boundsOf(list.map((shape) => shape.d)).viewBox;
  }, [shapes, list]);

  const top = Math.max(...rows.map((row) => row.share), 1);

  return (
    <svg viewBox={frame} className="h-full w-full" role="img" aria-label={`${party} share by place`}>
      {list.map((shape) => {
        const row = byName.get(shape.code ?? shape.name);
        const strength = row ? row.share / top : 0;
        const step = RAMP.findIndex((edge) => strength <= edge);
        const opacity = row ? RAMP[step === -1 ? RAMP.length - 1 : step] : 0;

        /* ── A QUANTITY AND A CLASS ARE PAINTED DIFFERENTLY ON PURPOSE ──
           Share is one hue getting stronger, because more really is more of
           the same thing. Standing is four separate colours, because
           "competitive" is not a larger amount of "stronghold" — it is a
           different instruction. A ramp would imply an order that is not
           there, and a reader would take the darkest end for the best. */
        const standing = row ? classOf({ reported: row.total > 0, margin: row.margin }) : null;
        const classed = colour === "standing" && standing;

        return (
          <path
            key={shape.code ?? shape.name}
            d={shape.d}
            /* The board hue, not the white-sheet one: PARTY_FILL is stepped
               dark for a white panel, and dark-on-near-black at 14% opacity is
               indistinguishable from empty. */
            fill={
              classed
                ? (CLASS_OF[standing]?.fill ?? "var(--color-silent)")
                : row
                  ? (PARTY_TOKEN[party] ?? "#ffffff")
                  : "var(--color-board-raised)"
            }
            fillOpacity={classed ? 1 : row ? Math.max(0.12, opacity) : 1}
            stroke="var(--color-board)"
            strokeWidth={0.9}
            strokeLinejoin="round"
            className="cursor-pointer transition-opacity hover:stroke-white"
            onClick={() => row && onOpen(row)}
          >
            <title>
              {row
                ? classed
                  ? `${shape.name}, ${CLASS_OF[standing]?.label} for ${party}`
                  : `${shape.name}, ${party} ${row.share.toFixed(1)}%`
                : `${shape.name}, not in this election`}
            </title>
          </path>
        );
      })}
    </svg>
  );
}

function Metric({ icon: Icon, label, value, foot, small, tint }) {
  return (
    <div className="rounded-dash border border-dash-line bg-dash-card px-4 py-3">
      <div className="flex items-center gap-2">
        <Icon size={14} strokeWidth={2.25} className="shrink-0 text-dash-muted" />
        <p className="text-[0.75rem] font-medium text-dash-muted">
          {label}
        </p>
      </div>
      <p
        className={cn(
          "figure mt-1.5 leading-none font-bold tracking-[-0.03em] tabular-nums",
          small ? "truncate text-[1.0625rem]" : "text-[1.5rem]"
        )}
        style={tint ? { color: tint } : undefined}
      >
        {value}
      </p>
      <p className="mt-1 truncate text-[0.6875rem] text-dash-muted">{foot}</p>
    </div>
  );
}

function Panel({ title, foot, children }) {
  return (
    <section className="rounded-dash border border-dash-line bg-dash-card">
      <header className="flex items-baseline justify-between gap-3 border-b border-dash-line px-4 py-3">
        <h3 className="font-display text-[0.875rem] font-extrabold text-dash-ink">{title}</h3>
        {foot && <span className="figure text-[0.6875rem] text-dash-muted">{foot}</span>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}
