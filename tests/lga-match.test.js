import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { matchLgas } from "../lib/lga-match.js";
import { lgaNameFor, lgasForState, nameUnits, placeOf } from "../lib/lga-names.js";
import { STATES } from "../lib/units.js";
import { apportion, withSilent, liveNodeAt } from "../lib/drill.js";
import { placesOf, findLga, findWard } from "../lib/register.js";

const read = (...parts) => JSON.parse(readFileSync(join(process.cwd(), ...parts), "utf8"));

test("every one of the 774 local governments pairs with exactly one map shape", () => {
  let total = 0;
  for (const state of STATES) {
    const register = read("public/geo/units", `${state.number}.json`).lgas;
    const boundary = read("public/geo/lga", `${state.code}.json`).lgas.map((row) => row.name);
    const paired = matchLgas(register, boundary);
    assert.equal(paired.size, register.length, state.code);
    assert.equal(new Set(paired.values()).size, register.length, `${state.code} reuses a shape`);
    total += paired.size;
  }
  assert.equal(total, 774);
});

test("names a local government by INEC's number, not by alphabetical order", () => {
  /* Ayamelum is 04/02 and sorts after Anambra East and West. */
  assert.equal(lgaNameFor("04/02/01/001"), "Ayamelum");
  assert.equal(lgaNameFor("04/03/01/001"), "Anambra East");
  /* Different spellings in the two files. */
  const ogun = Object.fromEntries(lgasForState("27").map((row) => [row.code, row.name]));
  assert.equal(ogun["27/04"], "Yewa North");
  assert.equal(ogun["27/05"], "Yewa South");
  const fct = lgasForState("37").map((row) => row.name);
  assert.ok(fct.includes("Municipal Area Council"));
});

test("a booth carries its real ward and polling unit names", () => {
  const [row] = nameUnits([{ code: "04/01/01/002" }]);
  assert.equal(row.lgaName, "Aguata");
  assert.equal(row.wardName, "Achina I");
  assert.equal(row.name, "Eziama Square");
  assert.equal(placeOf("04/01/01/002").wardName, "Achina I");
});

test("the browser's register gives every ward and unit with real counts", () => {
  const book = { ...read("public/geo/units", "04.json"), number: "04" };
  const boundary = read("public/geo/lga", "ANA.json").lgas.map((row) => row.name);
  const places = placesOf(book, boundary);
  const ayamelum = findLga(places, { code: "04/02" });
  assert.equal(ayamelum.name, "Ayamelum");
  assert.equal(findLga(places, { name: "Ayamelum" }).code, "04/02");
  const achina = findWard(findLga(places, { name: "Aguata" }), { name: "Achina I" });
  assert.equal(achina.code, "04/01/01");
  assert.equal(achina.size, achina.units.length);
  assert.equal(achina.units[1].code, "04/01/01/002");
});

test("an estimate split by real size still adds back and keeps exact booth counts", () => {
  const rows = apportion({
    names: ["Big", "Small"],
    votes: [1000, 500, 0],
    booths: 50,
    registered: 9000,
    parentKey: "test",
    sizes: [40, 10],
  });
  assert.deepEqual(rows.map((row) => row.booths), [40, 10]);
  assert.equal(rows[0].votes[0] + rows[1].votes[0], 1000);
  assert.equal(rows[0].registered + rows[1].registered, 9000);
  assert.ok(rows[0].total > rows[1].total);
});

test("a live level lists silent places too, so any of them can be opened", () => {
  const filed = [{ key: "04/01/01", name: "Achina I", reported: true, votes: [5, 3, 1], total: 9, booths: 1 }];
  const rows = withSilent(filed, [
    { key: "04/01/01", name: "Achina I", size: 12 },
    { key: "04/01/02", name: "Achina II", size: 9 },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].fullBooths, 12);
  assert.equal(rows[1].reported, false);
  assert.deepEqual(rows[1].votes, [0, 0, 0]);
  assert.equal(rows[1].fullBooths, 9);
});

test("a live node is found by code before name", () => {
  const node = { children: [{ key: "04/02", name: "Anambra East" }, { key: "04/03", name: "Anambra East" }] };
  assert.equal(liveNodeAt(node, { key: "04/03", name: "Anambra East" }).key, "04/03");
  assert.equal(liveNodeAt(node, { name: "anambra east" }).key, "04/02");
});
