import { childrenOn, place, pathName } from "./room/places.js";
import { levelOf } from "./ground.js";
import { parseUnitCode } from "./units.js";

/**
 * Choosing a polling unit on WhatsApp, from a list, down the real hierarchy.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  WHY A LIST AND NOT A TYPED CODE
 *
 *  A coordinator over a ward, a local government, a state or the country used
 *  to be told "send the code, like 08/03/07/012" and left to type four groups
 *  of digits off a sheet, on a phone, at night. One wrong digit inside their
 *  own area files a result against the wrong polling unit and nothing objects,
 *  because the wrong unit is still theirs.
 *
 *  So they are shown the places they hold, by name, from INEC's register:
 *  the states, then that state's local governments, then the wards, then the
 *  polling units, each with its number and name. A level holding only one
 *  place is passed through without asking, so a ward coordinator goes straight
 *  to their ward's units and an agent with one unit is never asked at all.
 *  Units that already have a return for this ballot are marked, so what is
 *  still outstanding is obvious.
 *
 *  Typing a code still works at every step, for anyone who prefers it, and is
 *  checked against the register and against what they hold.
 *
 * ── META'S LIMITS ──────────────────────────────────────────────────────────
 *  A list holds ten rows at most, titles of 24 characters and descriptions of
 *  72. A level with more than that is paged: eight places, then "More" and
 *  "Back" (lib/whatsapp-message.js clips anything longer).
 * ══════════════════════════════════════════════════════════════════════════
 */

/**
 * INEC's names as a person writes them: "ST. PETER'S COLLEGE" and "St. Peter'S
 * College" both read "St. Peter's College", and ward numbers stay Roman,
 * "Achina Ii" reads "Achina II". Only for what a phone shows; codes and the
 * stored names are untouched.
 */
export function tidyName(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|[\s(/-])([a-z])/g, (_, before, letter) => before + letter.toUpperCase())
    .replace(/\b(i{1,3}|iv|vi{0,3}|ix|xi{0,3})\b/gi, (numeral) => numeral.toUpperCase());
}

/** Row ids. A place is `PU:<code>`, a page is `PU:<code>@<page>`. */
export const PICK = "PU:";
const PER_PAGE = 8;

/** The ground a person holds, in the shape lib/room/places.js reads. */
export function groundOfScope(scope) {
  /* Staff accounts are not on the roster and may file anywhere. */
  if (!scope) return null;
  if (scope.areas?.some((area) => area.type === "NATION")) return null;
  const codes = [...(scope.areas ?? []).map((area) => area.code), ...(scope.units ?? []).map((unit) => unit.code)];
  return { zones: [], codes };
}

/**
 * Where the list starts: the country, then down through every level that
 * holds only one place. Null when the ground holds nothing.
 */
export function startOf(ground) {
  let code = "";
  for (;;) {
    const children = childrenOn(code, ground);
    if (children.length === 0) return code ? code : null;
    if (children.length > 1) return code;
    code = children[0].code;
    if (levelOf(code) === "pu") return code;
  }
}

/** Read a row id back: `{ code, page }`, or null if it is not one of ours. */
export function readPick(said) {
  const text = String(said ?? "").trim();
  if (!text.toUpperCase().startsWith(PICK)) return null;
  const [code, page] = text.slice(PICK.length).split("@");
  return { code, page: Number(page) || 0 };
}

const WORD = { national: "state", state: "local government", lga: "ward", ward: "polling unit" };
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * The list for one place: its children on this person's ground, one page.
 *
 * `filed` is a Set of unit codes that already have a return for the ballot.
 * `start` is where this person's list begins, so "Back" never climbs above it.
 */
/* `counting` is true when choosing a unit for a result: only then is "still to file" a fact. */
export function listAt(code, ground, { page = 0, filed = new Set(), start = "", counting = false } = {}) {
  const here = place(code);
  const children = childrenOn(code, ground);
  const level = levelOf(code);
  const word = WORD[level] ?? "place";

  const done = (child) =>
    levelOf(child.code) === "pu"
      ? (filed.has(child.code) ? 1 : 0)
      : [...filed].filter((unit) => unit.startsWith(`${child.code}/`)).length;

  /* Units still to file come first at the bottom level: that is the work. */
  const ordered = level === "ward" ? [...children].sort((a, b) => done(a) - done(b) || a.code.localeCompare(b.code)) : children;

  const pages = Math.max(1, Math.ceil(ordered.length / PER_PAGE));
  const at = Math.min(Math.max(0, page), pages - 1);
  const shown = ordered.slice(at * PER_PAGE, at * PER_PAGE + PER_PAGE);

  const rows = shown.map((child) => {
    if (levelOf(child.code) === "pu") {
      const number = child.code.split("/")[3];
      const filedHere = filed.has(child.code);
      return {
        id: `${PICK}${child.code}`,
        title: `${number} ${tidyName(child.name)}`,
        description: `${filedHere ? "Already filed · " : ""}${child.code} · ${tidyName(child.name)}`,
      };
    }
    const count = done(child);
    return {
      id: `${PICK}${child.code}`,
      title: tidyName(child.name),
      description: `${plural(child.units, "polling unit")}${count ? ` · ${count} filed` : ""}`,
    };
  });

  if (at + 1 < pages) rows.push({ id: `${PICK}${code}@${at + 1}`, title: "More", description: `Page ${at + 2} of ${pages}` });
  if (at > 0) rows.push({ id: `${PICK}${code}@${at - 1}`, title: "Back a page", description: `Page ${at} of ${pages}` });
  else if (code && code !== start) {
    const up = code.split("/").slice(0, -1).join("/");
    rows.push({ id: `${PICK}${up}`, title: "Back up", description: up ? tidyName(place(up)?.name ?? up) : "All states" });
  }

  const where = code ? tidyName(here?.name ?? code) : "Nigeria";
  const outstanding = level === "ward" && counting ? children.filter((child) => !filed.has(child.code)).length : null;
  const body =
    level === "ward"
      ? `${where}: ${plural(children.length, "polling unit")}${outstanding != null ? `, ${outstanding} still to file` : ""}. Choose the unit, or send its code.`
      : `Choose the ${word} in ${where}, or send the polling unit code.`;

  return { body, list: { title: `${word[0].toUpperCase()}${word.slice(1)}s`.slice(0, 24), button: "Choose", rows } };
}

/** "04/01/01/002 · Eziama Square, Achina I, Aguata, Anambra", for a reply. */
export function unitLabel(code) {
  const unit = place(code);
  if (!unit) return code;
  const parts = pathName(code).split(" › ").reverse().map(tidyName);
  return `${code} · ${parts.join(", ")}`;
}

/** Is this a real polling unit in INEC's register? */
export function isRealUnit(code) {
  const at = parseUnitCode(code);
  return Boolean(at && levelOf(at.code) === "pu" && place(at.code));
}

/**
 * A code read off a photograph, kept only if INEC lists it, in its standard
 * form; otherwise null. A misread digit must not invent a polling unit.
 */
export function realOrNull(code) {
  return code && isRealUnit(code) ? parseUnitCode(code).code : null;
}
