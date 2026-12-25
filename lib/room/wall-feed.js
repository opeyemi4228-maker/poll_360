import { SHORT } from "../whatsapp-message.js";
import { parseUnitCode } from "../units.js";

/**
 * "Coming in now": what the wall shows arriving, from every way it arrives.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  FOUR TABLES, ONE LIST, AND EACH ROW SAYS HOW IT GOT HERE
 *
 *  A return, a step of the day, a report from the field and a photographed
 *  sheet are kept in four places, because they are four different things.
 *  A room watching a wall does not care which table: it wants to see that
 *  Kano is sending, and that it is sending over WhatsApp rather than the app,
 *  because "the app is down in Kano" and "Kano has gone quiet" look the same
 *  on a count and are not the same problem.
 *
 *  Pure, so it can be tested without a database: the page reads the four
 *  lists and hands them here.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const CHANNEL = {
  WHATSAPP: "WhatsApp",
  APP: "App",
  AGENT: "App",
  AGENT_SITE: "App",
  UPLOAD: "Desk",
  WEB: "Desk",
  IMPORT: "Import",
  API: "Import",
};

const KIND = {
  result: "Result",
  update: "Update",
  report: "Report",
  sheet: "Sheet photo",
};

/** The state number a polling unit code sits in ("07"), or null when it names no state. */
export const stateOf = (code) => {
  const at = parseUnitCode(code);
  return at?.stateName ? at.stateNumber : null;
};

const time = (value) => {
  const at = value instanceof Date ? value : new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
};

/**
 * @param results   results.recent rows: unitCode, source, votes, submittedAt
 * @param updates   unitUpdates.recent rows: unitCode, step, reporter, at
 * @param incidents incidents.recent rows: unitCode, kind, severity, reporter, createdAt
 * @param sheets    sheetReads.recent rows: unitCode, source, parsed, at
 * @param placeOf   code → a readable place
 * @param take      how many rows
 */
export function arrivals({ results = [], updates = [], incidents = [], sheets = [], placeOf = (code) => code, take = 14 }) {
  const rows = [];

  for (const row of results) {
    const total = Object.values(row.votes ?? {}).reduce((sum, n) => sum + (Number(n) || 0), 0);
    rows.push({
      id: `r-${row.id}`,
      kind: "result",
      at: time(row.submittedAt),
      channel: CHANNEL[row.source] ?? "App",
      state: stateOf(row.unitCode),
      place: placeOf(row.unitCode),
      detail: total ? `${total.toLocaleString("en-GB")} votes` : "Figures filed",
    });
  }

  for (const row of updates) {
    rows.push({
      id: `u-${row.unitCode}-${row.step}-${time(row.at)?.getTime()}`,
      kind: "update",
      at: time(row.at),
      /* A step of the day is not stored with the way it came; the agent's
         name is what the room recognises instead. */
      channel: null,
      state: stateOf(row.unitCode),
      place: placeOf(row.unitCode),
      detail: [SHORT[row.step] ?? row.step, row.reporter].filter(Boolean).join(" · "),
    });
  }

  for (const row of incidents) {
    rows.push({
      id: `i-${row.id}`,
      kind: "report",
      at: time(row.createdAt),
      channel: null,
      state: stateOf(row.unitCode),
      place: placeOf(row.unitCode),
      detail: [row.kind, row.reporter].filter(Boolean).join(" · "),
      critical: row.severity === "CRITICAL",
    });
  }

  for (const row of sheets) {
    if (!row.unitCode) continue;
    rows.push({
      id: `s-${row.id}`,
      kind: "sheet",
      at: time(row.at),
      channel: CHANNEL[row.source] ?? "WhatsApp",
      state: stateOf(row.unitCode),
      place: placeOf(row.unitCode),
      detail: row.parsed?.usable ? "Read in full" : "Partly read, a person will check",
    });
  }

  return rows
    .filter((row) => row.at)
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, take)
    .map((row) => ({ ...row, label: KIND[row.kind] }));
}

/** How many of each channel in the last hour, for the line above the list. */
export function channelMix(rows, now) {
  const hour = now - 60 * 60 * 1000;
  const mix = {};
  for (const row of rows) {
    if (!row.channel || row.at.getTime() < hour) continue;
    mix[row.channel] = (mix[row.channel] ?? 0) + 1;
  }
  return mix;
}

/**
 * The party ahead in each state, from the returns counted so far: what the
 * Command map is coloured by. Keyed by the state's number, the first part of
 * every polling unit code, which is how the lights are keyed too.
 */
export function leadersByState(rows, mayRead = () => true) {
  const states = new Map();
  for (const row of rows) {
    if (!row.unitCode || !mayRead(row.unitCode)) continue;
    /* Read through the unit-code parser, not split on "/": a return filed as
       07-05-11-009 is still Benue, and splitting it whole made "07-05-11-009"
       a thirty-eighth state, so the map said 39 of 37 in and its legend
       counted −2 states with nothing in. A code naming no state is skipped. */
    const code = stateOf(row.unitCode);
    if (!code) continue;
    const place = states.get(code) ?? { units: 0, votes: {} };
    place.units += 1;
    for (const [party, value] of Object.entries(row.votes ?? {})) place.votes[party] = (place.votes[party] ?? 0) + (Number(value) || 0);
    states.set(code, place);
  }
  const out = {};
  for (const [code, place] of states) {
    const ranked = Object.entries(place.votes).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const total = ranked.reduce((sum, [, n]) => sum + n, 0);
    if (!total) continue;
    out[code] = {
      party: ranked[0][0],
      share: (ranked[0][1] / total) * 100,
      lead: ranked[1] ? ((ranked[0][1] - ranked[1][1]) / total) * 100 : 100,
      units: place.units,
    };
  }
  return out;
}

const sumOf = (votes) => Object.values(votes ?? {}).reduce((total, value) => total + (Number(value) || 0), 0);
const leadOf = (votes) => {
  const ranked = Object.entries(votes ?? {}).sort((a, b) => b[1] - a[1]);
  return ranked[0] && ranked[0][1] > 0 ? ranked[0][0] : null;
};

/** Rows for the three-record table, from lib/irev/verify.js `inecAgainstOurs`. */
export function gapRows(account, take = 20) {
  if (!account || account.none || !Array.isArray(account.children)) return [];
  return account.children
    .map((place) => {
      const ours = place.shared?.ours ?? {};
      const inec = place.shared?.inec ?? {};
      const gap = Object.keys({ ...ours, ...inec }).reduce((total, party) => total + Math.abs((ours[party] ?? 0) - (inec[party] ?? 0)), 0);
      return {
        key: place.key,
        name: place.name,
        compared: place.shared?.units ?? 0,
        differ: place.shared?.differ ?? 0,
        ours: sumOf(ours),
        inec: sumOf(inec),
        oursLead: leadOf(ours),
        inecLead: leadOf(inec),
        announced: place.announced ? sumOf(place.announced.votes) : null,
        announcedLead: place.announced ? leadOf(place.announced.votes) : null,
        gap,
      };
    })
    .filter((row) => row.compared > 0 || row.announced != null)
    .sort((a, b) => b.gap - a.gap)
    .slice(0, take);
}

