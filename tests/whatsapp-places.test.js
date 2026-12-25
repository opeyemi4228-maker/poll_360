import { test } from "node:test";
import assert from "node:assert/strict";

import { groundOfScope, isRealUnit, listAt, readPick, startOf, unitLabel } from "../lib/whatsapp-places.js";
import { checkRows, coordinatorTitle, readRole } from "../lib/assignments.js";

const ward = { units: [], areas: [{ type: "WARD", code: "04/01/01" }] };
const lga = { units: [], areas: [{ type: "LGA", code: "04/01" }] };
const state = { units: [], areas: [{ type: "STATE", code: "04" }] };
const nation = { units: [], areas: [{ type: "NATION", code: "NG" }] };

test("each coordinator's list starts at their own level", () => {
  assert.equal(startOf(groundOfScope(ward)), "04/01/01");
  assert.equal(startOf(groundOfScope(lga)), "04/01");
  assert.equal(startOf(groundOfScope(state)), "04");
  assert.equal(startOf(groundOfScope(nation)), "");
  /* Staff, on no roster: the whole country too. */
  assert.equal(startOf(groundOfScope(null)), "");
  /* An agent with one unit goes straight to it. */
  assert.equal(startOf(groundOfScope({ units: [{ code: "04/01/01/002" }], areas: [] })), "04/01/01/002");
  /* Holding nothing is nothing. */
  assert.equal(startOf(groundOfScope({ units: [], areas: [] })), null);
});

test("a ward coordinator sees their real units, unfiled first, within Meta's limits", () => {
  const filed = new Set(["04/01/01/001"]);
  const shown = listAt("04/01/01", groundOfScope(ward), { filed, start: "04/01/01", counting: true });
  assert.ok(shown.list.rows.length <= 10);
  assert.equal(shown.list.rows[0].title, "002 Eziama Square");
  assert.ok(!shown.list.rows.some((row) => row.id === "PU:04/01/01/001"), "the filed unit is not on page one");
  assert.match(shown.body, /still to file/);
  for (const row of shown.list.rows) assert.ok(row.id.length <= 200);
});

test("pages run through every unit of a large ward and come back", () => {
  const ground = groundOfScope(nation);
  const seen = new Set();
  let page = 0;
  for (;;) {
    const shown = listAt("04/01/01", ground, { page });
    for (const row of shown.list.rows) if (/^PU:\d+\/\d+\/\d+\/\d+$/.test(row.id)) seen.add(row.id);
    const more = shown.list.rows.find((row) => row.title === "More");
    if (!more) break;
    page = readPick(more.id).page;
  }
  const all = listAt("04/01/01", ground, {}).body.match(/(\d+) polling units/);
  assert.equal(seen.size, Number(all[1]));
});

test("a state coordinator is offered only their state's local governments, and can go back up", () => {
  const shown = listAt("04", groundOfScope(state), { start: "04" });
  assert.ok(shown.list.rows.filter((row) => !row.id.includes("@")).every((row) => row.id.startsWith("PU:04/")));
  const inside = listAt("04/02", groundOfScope(state), { start: "04" });
  assert.ok(inside.list.rows.some((row) => row.title === "Back up" && row.id === "PU:04"));
  /* Never above where their list starts. */
  assert.ok(!shown.list.rows.some((row) => row.title === "Back up"));
});

test("a list choice and a real unit are told apart from anything else", () => {
  assert.deepEqual(readPick("PU:04/01@2"), { code: "04/01", page: 2 });
  assert.equal(readPick("08/03/07/012"), null);
  assert.ok(isRealUnit("04/01/01/002"));
  assert.ok(isRealUnit("04-01-01-002"));
  assert.ok(!isRealUnit("04/01/01/999"));
  assert.ok(!isRealUnit("04/01/01"));
  assert.match(unitLabel("04/01/01/002"), /^04\/01\/01\/002 · Eziama Square, Achina I, Aguata, Anambra/);
});

test("a national coordinator can be put on the roster", () => {
  assert.equal(readRole("National coordinator"), "NATIONAL_COORDINATOR");
  const { clean, errors } = checkRows(
    [{ line: 2, role: "NATIONAL_COORDINATOR", full_name: "Ada", phone: "08030000099" }],
    { exists: () => true }
  );
  assert.equal(errors.length, 0);
  assert.deepEqual(clean[0].targets, [{ type: "NATION", code: "NG", role: "COORDINATOR" }]);
  assert.equal(coordinatorTitle("NG"), "National coordinator");
});
