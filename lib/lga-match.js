/**
 * Pairing INEC's numbered local governments with the map's named shapes.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  THE BUG THIS REPLACES, WHICH FILED VOTES UNDER THE WRONG TOWN
 *
 *  A polling unit code says "04/02/…", and the map's boundary files carry a
 *  name and no number. The join used to assume INEC numbers local governments
 *  alphabetically, so "04/02" was the second boundary name in sorted order.
 *
 *  Checked against INEC's own register (public/geo/units), that assumption is
 *  wrong for 107 of the 774. In Anambra, 04/02 is Ayamelum, which sorts after
 *  Anambra East and Anambra West, so a return from Ayamelum was filed under
 *  Anambra East and every local government after it was moved along by one.
 *  Abia, Imo, Kano, Ogun and others had the same problem.
 *
 * ── WHAT THIS DOES INSTEAD ─────────────────────────────────────────────────
 *  The register already pairs each number with a name. The only work left is
 *  spelling: the register says "Obingwa", "Egbado North", "Municipal", and the
 *  boundary file says "Obi Nwga", "Yewa North", "Municipal Area Council". So
 *  each register name is matched to the boundary name that is the same after
 *  tidying, and whatever is left is paired by closest spelling, best pair
 *  first, each boundary name used once. Every state has the same number of
 *  local governments in both files, so nothing is left unpaired; a test pins
 *  the awkward pairs (tests/lga-match.test.js).
 *
 *  The boundary spelling is what comes out, because the maps, the 2023 figures
 *  and every name-keyed table in this product already use it.
 *
 *  Pure, with no disk reads, so the browser and the server share one rule.
 * ══════════════════════════════════════════════════════════════════════════
 */

/** Lower case, brackets and "municipal" removed, letters and digits only. */
function tidy(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/\bm\.?\s*c\.?$/, " ")
    .replace(/municipal(ity)?( area)?( council)?/g, " ")
    .replace(/[^a-z0-9]/g, "");
}

function pairsOf(text) {
  const pairs = new Set();
  for (let index = 0; index < text.length - 1; index += 1) pairs.add(text.slice(index, index + 2));
  return pairs;
}

/** How alike two spellings are, 0 to 1, on shared letter pairs. */
function likeness(a, b) {
  const left = pairsOf(a);
  const right = pairsOf(b);
  let shared = 0;
  for (const pair of left) if (right.has(pair)) shared += 1;
  return (2 * shared) / (left.size + right.size || 1);
}

/**
 * Register local governments (`[{ n: "02", name: "Ayamelum" }, …]`) paired with
 * boundary names. Returns a Map from the two-digit number to the boundary
 * spelling. A number with nothing left to pair with is absent rather than
 * guessed.
 */
export function matchLgas(registerLgas = [], boundaryNames = []) {
  const result = new Map();
  const left = new Set(boundaryNames.filter(Boolean));

  for (const lga of registerLgas) {
    const wanted = tidy(lga.name);
    const hit = [...left].find((name) => tidy(name) === wanted);
    if (hit) {
      result.set(lga.n, hit);
      left.delete(hit);
    }
  }

  const candidates = [];
  for (const lga of registerLgas) {
    if (result.has(lga.n)) continue;
    for (const name of left) candidates.push([likeness(tidy(lga.name), tidy(name)), lga.n, name]);
  }
  candidates.sort((a, b) => b[0] - a[0] || a[1].localeCompare(b[1]));
  for (const [, number, name] of candidates) {
    if (result.has(number) || !left.has(name)) continue;
    result.set(number, name);
    left.delete(name);
  }

  return result;
}

/** A register name tidied for display: runs of spaces closed, ends trimmed. */
export const plainName = (name) => String(name ?? "").replace(/\s+/g, " ").trim();
