/**
 * INEC's register of places, as a browser reads it while drilling.
 *
 * ── WHY THE BROWSER FETCHES IT ─────────────────────────────────────────────
 * The full list (774 local governments, 8,809 wards, 176,623 polling units)
 * is far too much to send with a page. It already sits in public/geo/units as
 * one file per state, so a drill fetches only the state being opened, once,
 * the same way it already fetches that state's boundaries.
 *
 * ── WHAT IT REPLACES ───────────────────────────────────────────────────────
 * Below a local government the room used to make places up: "Ward 01" to
 * "Ward 15" and "PU 001" onwards, in numbers drawn from the place's name.
 * With the register to hand there is no reason for that. Every ward and every
 * polling unit on screen is now a real one, with its real name, its real code
 * and its real number of polling units.
 *
 * Local governments are spelled as the boundary file spells them, through the
 * same pairing the server uses (lib/lga-match.js), so a shape on the map and a
 * row in the table are still the same place.
 */

import { matchLgas, plainName } from "./lga-match.js";
import { STATES } from "./units.js";

const books = new Map();

/** The state's register file, fetched once per page. Null when there is none. */
export function loadBook(stateCode) {
  const state = STATES.find((row) => row.code === stateCode || row.number === stateCode);
  if (!state) return Promise.resolve(null);
  if (!books.has(state.number)) {
    books.set(
      state.number,
      fetch(`/geo/units/${state.number}.json`)
        .then((response) => (response.ok ? response.json() : null))
        .then((book) => (book ? { ...book, number: state.number } : null))
        .catch(() => {
          books.delete(state.number);
          return null;
        })
    );
  }
  return books.get(state.number);
}

/**
 * The state's local governments, wards and polling units with codes and counts.
 *
 * `boundaryNames` are the names in that state's boundary file. Each local
 * government comes out with `name` in that spelling and `registerName` as
 * INEC writes it.
 */
export function placesOf(book, boundaryNames = []) {
  if (!book?.lgas?.length) return [];
  const paired = matchLgas(book.lgas, boundaryNames);

  return book.lgas.map((lga) => {
    const code = `${book.number}/${lga.n}`;
    const wards = (lga.wards ?? []).map((ward) => {
      const wardCode = `${code}/${ward.n}`;
      const units = (ward.units ?? []).map((unit) => ({
        code: `${wardCode}/${unit.n}`,
        number: unit.n,
        name: plainName(unit.name) || `Polling unit ${unit.n}`,
      }));
      return { code: wardCode, name: plainName(ward.name), units, size: units.length };
    });
    return {
      code,
      name: paired.get(lga.n) ?? plainName(lga.name),
      registerName: plainName(lga.name),
      wards,
      size: wards.reduce((sum, ward) => sum + ward.size, 0),
    };
  });
}

const squash = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** One local government, by code or by either spelling of its name. */
export function findLga(places, { code = null, name = null } = {}) {
  if (!places?.length) return null;
  if (code) {
    const hit = places.find((lga) => lga.code === code);
    if (hit) return hit;
  }
  const wanted = squash(name);
  if (!wanted) return null;
  return places.find((lga) => squash(lga.name) === wanted || squash(lga.registerName) === wanted) ?? null;
}

/** One ward inside a local government, by code or by name. */
export function findWard(lga, { code = null, name = null } = {}) {
  if (!lga?.wards?.length) return null;
  if (code) {
    const hit = lga.wards.find((ward) => ward.code === code);
    if (hit) return hit;
  }
  const wanted = squash(name);
  return wanted ? (lga.wards.find((ward) => squash(ward.name) === wanted) ?? null) : null;
}
