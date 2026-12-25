import { declared, incidents, results, sheetReads, unitUpdates } from "../db.js";
import { nightTimeline } from "../timeline.js";
import { nightPulse } from "../pulse.js";
import { integrityOf, ACTIONS, SEVERITY } from "../anomalies.js";
import { pipeline } from "../operations.js";
import { raiseAlerts } from "../alerts.js";
import { boothBoard } from "../reporting.js";
import { situationsFor } from "../intake.js";
import { inecAgainstOurs } from "../irev/verify.js";
import { watch } from "../watch.js";
import { items, lights } from "./store.js";
import { runningCount } from "./desk.js";
import { pathName } from "./places.js";
import { arrivals, channelMix, gapRows, leadersByState } from "./wall-feed.js";

export { DISPLAY_VIEWS, DISPLAY_GROUPS, DISPLAY_PRESETS, viewFrom, viewFromPanels } from "./display-panels.js";
export { leadersByState };

/**
 * What a display on a projector shows, and the one place that reads it.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ONE LOADER FOR EVERY SCREEN ON A WALL
 *
 *  The room's own displays (/room/display, opened by a signed-in desk) and the
 *  keyed wall screens (/wall/…, which have no account) show the same views.
 *  They read them here, so the count on the projector by the door and the
 *  count on the one above the Director can never be two answers.
 *
 *  Each view is built from the same functions the room's tab of that name is
 *  built from: the timeline from lib/timeline.js, the alerts from
 *  lib/alerts.js, the verification queue from lib/anomalies.js, the record
 *  comparison from lib/irev/verify.js. A display and the tab beside it cannot
 *  tell two stories, and only what the view draws is asked for.
 *
 *  What differs is the ground. A wall screen reads the whole project. A room
 *  display reads exactly what the account that opened it may read, by the
 *  same narrowing every Command uses.
 * ══════════════════════════════════════════════════════════════════════════
 */

const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Lagos" });
export const hhmm = (value) => (value ? CLOCK.format(new Date(value)) : null);

/** "Kano · Open Space I": the state and the booth, which is what a room reads from across it. */
function shortPlace(code) {
  const parts = pathName(code).split(" › ");
  return parts.length > 1 ? `${parts[0]} · ${parts[parts.length - 1]}` : parts[0];
}

/* Which reads each view needs. A view not named under a read never pays for it. */
const NEEDS = {
  count: ["command", "results"],
  red: ["lights", "activity", "timeline", "records", "verification", "turnout"],
  rows: ["command", "results", "activity", "timeline", "situations", "booth", "verification", "records"],
  reports: ["command", "results", "activity", "timeline", "situations"],
  updates: ["command", "results", "activity", "timeline", "situations"],
  arrivals: ["command", "results", "activity", "timeline"],
  people: ["situations", "booth"],
  /* The day half-hour by half-hour, for the views that chart it. */
  pace: ["command", "timeline", "activity", "situations"],
};

/* How many half-hours a pace chart shows: the last fourteen hours, which is
   the whole of a polling day from the agents' arrival to the night's count. */
const PACE_SLOTS = 28;

/**
 * @param view      one of DISPLAY_VIEWS
 * @param project   the election
 * @param race      the contest
 * @param ground    the room's ground for lights and items (null: the whole project)
 * @param territory the same ground as the returns tables take it (null: everything)
 * @param covers    code → may this reader see it (a wall passes nothing and sees all)
 */
export async function loadDisplay({ view = "command", project, race, ground = null, territory = null, covers = null }) {
  const args = { electionId: project.id, race, code: "", ground };
  const ctx = { project, race, covers };
  const mayRead = (code) => !covers || covers(code);
  const needs = (what) => NEEDS[what].includes(view);
  const is = (...names) => names.includes(view);

  const [nation, states, count, red, counted, reports, updates, latest, sheets, people, statuses, announced] = await Promise.all([
    lights.at(args),
    lights.under(args),
    needs("count") ? runningCount(ctx, "") : null,
    needs("red") ? items.list({ electionId: project.id, race, ground, light: "RED", take: 12 }) : [],
    needs("rows") ? results.counted(project.id, race, territory) : [],
    needs("reports") ? incidents.recent(is("situations", "timeline") ? 400 : 40, project.id, territory) : [],
    needs("updates") ? unitUpdates.recent(project.id, territory, is("activity", "timeline") ? 4000 : 40) : [],
    needs("arrivals") ? results.recent(20, project.id, race, territory) : [],
    needs("arrivals") ? sheetReads.recent(project.id, 20) : [],
    needs("people") ? watch.coordinators(project.id, race, territory) : [],
    is("situations") ? results.statusCounts(project.id, race, territory) : {},
    is("records") ? declared.all(project.id, race, territory) : [],
  ]);

  const out = {
    view,
    nation,
    states,
    count,
    leaders: is("command", "results") ? leadersByState(counted, mayRead) : null,
    red: red.map((item) => ({ id: item.id, title: item.title, place: item.place })),
  };

  const night = needs("pace") ? nightTimeline({ rows: counted, incidents: reports, coordinators: [], updates }) : null;
  if (night) {
    out.pace = night.slots.slice(-PACE_SLOTS).map((slot) => ({
      at: slot.at instanceof Date ? slot.at.toISOString() : slot.at,
      filed: slot.filed,
      verified: slot.verified,
      incidents: slot.incidents,
      loud: slot.loud,
      updates: slot.updates,
      booths: slot.booths,
    }));
  }

  if (is("activity", "timeline")) {
    out.timeline = {
      quietFor: night.quietFor,
      phases: night.phases.map((phase) => ({ id: phase.id, label: phase.label, at: hhmm(phase.at), figure: phase.figure ?? null })),
      moments: night.moments
        .slice(0, view === "timeline" ? 12 : 5)
        .map((moment) => ({ id: moment.id, at: hhmm(moment.at), kind: moment.kind, headline: moment.headline, detail: moment.detail ?? null })),
    };
  }

  if (needs("arrivals")) {
    const list = arrivals({
      results: latest,
      updates: updates.slice(0, 40),
      incidents: reports,
      sheets: sheets.filter((row) => row.unitCode && mayRead(row.unitCode)),
      placeOf: shortPlace,
      take: 14,
    });
    const now = Date.now();
    /* `ago`, in minutes, is how the map knows which states are sending now. */
    out.arrivals = { rows: list.map((row) => ({ ...row, at: hhmm(row.at), ago: Math.max(0, Math.round((now - row.at.getTime()) / 60000)) })), mix: channelMix(list, now) };
  }

  if (is("situations")) {
    const pulse = nightPulse({ rows: counted, watchList: people, incidents: reports });
    const integrity = integrityOf(counted);
    const operations = pipeline({ rows: counted, disputed: statuses.DISPUTED ?? 0, assigned: people.length });
    const raised = raiseAlerts({ pulse, integrity, operations, incidents: reports });
    /* Data Bank's own reports, for the booths this display may already read.
       An empty scope reads nothing, never everything: see lib/intake.js. */
    const watched = [
      ...new Set(
        [...people.map((row) => row.unitCode), ...counted.map((row) => row.unitCode), ...updates.map((row) => row.unitCode)].filter(
          (code) => code && mayRead(code)
        )
      ),
    ];
    const hub = await situationsFor(watched, { limit: 12 });
    out.situations = {
      level: raised.level,
      alerts: raised.alerts.slice(0, 10).map((alert) => ({
        id: alert.id,
        level: alert.level,
        headline: alert.headline,
        detail: typeof alert.detail === "string" ? alert.detail : null,
      })),
      reports: reports.slice(0, 12).map((row) => ({
        id: row.id,
        at: hhmm(row.createdAt),
        severity: row.severity,
        kind: row.kind,
        place: row.unitCode ? shortPlace(row.unitCode) : "No polling unit given",
        reporter: row.reporter ?? null,
      })),
      hub: {
        available: Boolean(hub.available),
        rows: (hub.rows ?? []).map((row, index) => ({
          id: `${row.polling_unit_code}-${index}`,
          at: hhmm(row.received_at),
          category: row.category,
          severity: row.severity,
          channel: row.channel,
          place: shortPlace(row.polling_unit_code),
        })),
      },
    };
  }

  if (is("booth")) {
    const { assigned, filed, verified, stuck, rejected, silent, reporting } = boothBoard({ roster: people, rows: counted }).total;
    out.booth = { assigned, filed, verified, stuck, rejected, silent, reporting };
  }

  if (is("verification")) {
    const integrity = integrityOf(counted);
    out.verification = {
      screened: integrity.screened,
      clean: integrity.clean,
      flagged: integrity.flagged,
      impossible: integrity.impossible,
      counts: integrity.counts,
      work: integrity.work.slice(0, 10).map((unit) => ({
        unitCode: unit.unitCode,
        place: shortPlace(unit.unitCode),
        action: ACTIONS[unit.action]?.label ?? unit.action,
        actionId: unit.action,
        worst: SEVERITY[unit.worst]?.label ?? unit.worst,
        says: unit.findings[0]?.says ?? "",
        more: Math.max(0, unit.findings.length - 1),
      })),
    };
  }

  if (is("records")) {
    let account;
    try {
      account = (await inecAgainstOurs(project, counted.filter((row) => mayRead(row.unitCode)), "", announced)) ?? { none: true };
    } catch (error) {
      console.error("display records:", error?.message ?? error);
      account = { none: true };
    }
    const whole = account.whole;
    out.records = account.none
      ? { none: true, why: account.why ?? null }
      : {
          none: false,
          whole: whole
            ? {
                sheets: whole.sheets ?? 0,
                read: whole.read ?? 0,
                compared: whole.shared?.units ?? 0,
                agree: whole.shared?.agree ?? 0,
                differ: whole.shared?.differ ?? 0,
                unsure: whole.shared?.unsure ?? 0,
                noSheet: whole.shared?.noSheet ?? 0,
                ours: whole.ours?.returns ?? 0,
              }
            : null,
          rows: gapRows(account, 40).filter((row) => mayRead(row.key)).slice(0, 14),
        };
  }

  return out;
}
