import { test } from "node:test";
import assert from "node:assert/strict";

import { arrivals, channelMix, gapRows, leadersByState } from "../lib/room/wall-feed.js";
import { DISPLAY_GROUPS, DISPLAY_PRESETS, DISPLAY_VIEWS, turnAt, turnsFrom, viewFrom, viewFromPanels } from "../lib/room/display-panels.js";

const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000);

test("every way in lands in one list, newest first, saying how it came", () => {
  const rows = arrivals({
    results: [{ id: 1, unitCode: "KN/01", source: "WHATSAPP", votes: { APC: 100, PDP: 50 }, submittedAt: at(5) }],
    updates: [{ unitCode: "KN/02", step: "polls_open", reporter: "Ada", at: at(1) }],
    incidents: [{ id: 9, unitCode: "KN/03", kind: "Violence", severity: "CRITICAL", createdAt: at(3) }],
    sheets: [{ id: 4, unitCode: "KN/04", source: "WHATSAPP", parsed: { usable: true }, at: at(2) }],
  });
  assert.deepEqual(rows.map((row) => row.kind), ["update", "sheet", "report", "result"]);
  assert.equal(rows[0].detail, "Voting started · Ada");
  assert.equal(rows[1].channel, "WhatsApp");
  assert.equal(rows[2].critical, true);
  assert.equal(rows[3].detail, "150 votes");
});

test("a sheet with no booth is left out, and the list is capped", () => {
  const sheets = Array.from({ length: 30 }, (_, i) => ({ id: i, unitCode: i === 0 ? null : `X/${i}`, source: "APP", at: at(i) }));
  const rows = arrivals({ sheets, take: 10 });
  assert.equal(rows.length, 10);
  assert.ok(rows.every((row) => row.place));
  assert.equal(rows[0].channel, "App");
});

test("the channel mix counts only the last hour", () => {
  const rows = arrivals({ results: [
    { id: 1, unitCode: "A", source: "WHATSAPP", submittedAt: at(10) },
    { id: 2, unitCode: "B", source: "WHATSAPP", submittedAt: at(90) },
    { id: 3, unitCode: "C", source: "APP", submittedAt: at(20) },
  ] });
  assert.deepEqual(channelMix(rows, Date.now()), { WhatsApp: 1, App: 1 });
});

test("an address opens a view we know, and Command otherwise", () => {
  assert.equal(viewFrom("lights"), "lights");
  assert.equal(viewFrom("ACTIVITY"), "activity");
  assert.equal(viewFrom("nonsense"), "command");
  assert.equal(viewFrom(undefined), "command");
});

test("a screen set up with panels opens the nearest view", () => {
  assert.equal(viewFromPanels(["count", "bvas"]), "command");
  assert.equal(viewFromPanels("timeline,arrivals"), "activity");
  assert.equal(viewFromPanels(["map", "lights", "clock"]), "lights");
});

test("each state is coloured by the party ahead there, and only where the reader may look", () => {
  const rows = [
    { unitCode: "20/01/01/001", votes: { APC: 60, PDP: 40 } },
    { unitCode: "20/02/01/001", votes: { APC: 10, PDP: 50 } },
    { unitCode: "25/01/01/001", votes: { LP: 90, APC: 10 } },
    { unitCode: "30/01/01/001", votes: {} },
  ];
  const all = leadersByState(rows);
  assert.equal(all["20"].party, "PDP");
  assert.equal(all["20"].units, 2);
  assert.equal(Math.round(all["25"].share), 90);
  assert.equal(all["30"], undefined);
  const narrowed = leadersByState(rows, (code) => code.startsWith("25/"));
  assert.deepEqual(Object.keys(narrowed), ["25"]);
});

test("every room tab has a display, and every display is in exactly one group", () => {
  for (const view of ["command", "results", "lights", "turnout", "booth", "situations", "timeline", "activity", "records", "verification"]) {
    assert.equal(viewFrom(view), view);
  }
  const grouped = DISPLAY_GROUPS.flatMap((group) => group.views);
  assert.deepEqual([...grouped].sort(), Object.keys(DISPLAY_VIEWS).sort());
  assert.equal(new Set(grouped).size, grouped.length);
  for (const preset of DISPLAY_PRESETS) assert.ok(DISPLAY_VIEWS[preset.view], preset.view);
});

test("the record comparison sets the two counts side by side, biggest gap first", () => {
  const account = {
    children: [
      { key: "20", name: "Kano", shared: { units: 10, differ: 0, ours: { APC: 100, PDP: 50 }, inec: { APC: 100, PDP: 50 } } },
      { key: "25", name: "Lagos", shared: { units: 8, differ: 2, ours: { APC: 90, LP: 100 }, inec: { APC: 120, LP: 95 } }, announced: { votes: { APC: 121, LP: 95 } } },
      { key: "30", name: "Oyo", shared: { units: 0, ours: {}, inec: {} } },
    ],
  };
  const rows = gapRows(account);
  assert.deepEqual(rows.map((row) => row.name), ["Lagos", "Kano"]);
  assert.equal(rows[0].gap, 35);
  assert.equal(rows[0].oursLead, "LP");
  assert.equal(rows[0].inecLead, "APC");
  assert.equal(rows[0].announced, 216);
  assert.equal(rows[1].gap, 0);
  assert.deepEqual(gapRows({ none: true }), []);
});

test("a display takes turns only between views we know, on the clock", () => {
  assert.equal(turnsFrom("command"), null);
  assert.equal(turnsFrom("command,nonsense"), null);
  assert.equal(turnsFrom(undefined), null);
  const turns = turnsFrom("command, TIMELINE,records,command", "20");
  assert.deepEqual(turns, { views: ["command", "timeline", "records"], every: 20 });
  assert.equal(turnsFrom("command,timeline", "5").every, 15);
  assert.equal(turnsFrom("command,timeline", "9999").every, 300);
  assert.equal(turnsFrom("command,timeline", "soon").every, 30);
  assert.equal(turnAt(turns, 0), 0);
  assert.equal(turnAt(turns, 19_999), 0);
  assert.equal(turnAt(turns, 20_000), 1);
  assert.equal(turnAt(turns, 40_000), 2);
  assert.equal(turnAt(turns, 60_000), 0);
});

test("a return filed with dashes counts in its own state, never as a state of its own", () => {
  const rows = [
    { unitCode: "07/05/11/001", votes: { APC: 10, PDP: 4 } },
    { unitCode: "07-05-11-009", votes: { APC: 5, PDP: 1 } },
    { unitCode: "99/01/01/001", votes: { APC: 3 } },
  ];
  const leaders = leadersByState(rows);
  assert.deepEqual(Object.keys(leaders), ["07"]);
  assert.equal(leaders["07"].units, 2);
});
