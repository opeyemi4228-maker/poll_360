/**
 * The greeting a registered sender gets when they say hi.
 *
 * Pure apart from reading INEC's place list from disk, so it can be tested
 * without a database: the bot looks up the person and their places, and this
 * turns them into words an agent recognises. Their name, then where they file
 * for, in names first and the code after it, because a code alone is a number
 * nobody at a booth can check.
 */
import { lgaNameForCode, placeOf } from "./lga-names.js";
import { STATES } from "./units.js";

const stateNameOf = (code) => STATES.find((state) => state.number === String(code ?? "").padStart(2, "0"))?.name ?? null;

/** "Good morning", "Good afternoon" or "Good evening", by the clock in Nigeria. */
export function partOfDay(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Africa/Lagos" }).format(now));
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** "Akure South, Ondo State" for a unit code, from whatever names the list holds. */
function unitLine(code) {
  const place = placeOf(code);
  if (!place) return `polling unit ${code}`;
  const where = [place.wardName && `${title(place.wardName)} ward`, place.lgaName, place.stateName && `${title(place.stateName)} State`].filter(Boolean).join(", ");
  const unit = place.unitName ? `${title(place.unitName)} (${code})` : `polling unit ${code}`;
  return where ? `${unit}, ${where}` : unit;
}

function areaLine({ type, code }) {
  if (type === "NATION") return "every polling unit in the country";
  if (type === "STATE") {
    const name = stateNameOf(code);
    return name ? `all of ${title(name)} State` : `state ${code}`;
  }
  if (type === "LGA") {
    /* INEC's own spelling first, the same list the unit lines use; the
       boundary file's spelling only where INEC's list has no entry. */
    const name = placeOf(`${code}/01/001`)?.lgaName ?? lgaNameForCode(code);
    const state = stateNameOf(code.split("/")[0]);
    return name ? `${name} local government${state ? `, ${title(state)} State` : ""}` : `local government ${code}`;
  }
  /* A ward is named through a unit in it: the list is kept unit by unit. */
  const place = placeOf(`${code}/001`);
  if (!place?.wardName) return `ward ${code}`;
  return [`${title(place.wardName)} ward`, place.lgaName, place.stateName && `${title(place.stateName)} State`].filter(Boolean).join(", ");
}

/**
 * Several wards in one local government are named once together, "Awkuzu I,
 * Awkuzu II and Awkuzu III wards in Oyi, Anambra State", not with the local
 * government repeated after each.
 */
function placesLine(areas) {
  const wards = areas.filter((area) => area.type === "WARD");
  const groups = new Map();
  for (const ward of wards) {
    const place = placeOf(`${ward.code}/001`);
    if (!place?.wardName) continue;
    const where = [place.lgaName, place.stateName && `${title(place.stateName)} State`].filter(Boolean).join(", ");
    groups.set(where, [...(groups.get(where) ?? []), title(place.wardName)]);
  }
  const named = new Set(
    wards.filter((ward) => placeOf(`${ward.code}/001`)?.wardName).map((ward) => ward.code)
  );
  const together = [...groups].map(([where, names]) =>
    names.length === 1 ? `${names[0]} ward, ${where}` : `${names.slice(0, -1).join(", ")} and ${names.at(-1)} wards in ${where}`
  );
  const rest = areas.filter((area) => !named.has(area.code)).map(areaLine);
  return [...rest, ...together].join("; ");
}

const ROLE_OF = { STATE: "State coordinator", LGA: "LGA coordinator", WARD: "Ward coordinator" };

/** Names in the list are often in capitals; a greeting reads better in title case. */
function title(text) {
  return String(text)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|[\s(/'-])([a-z])/g, (_, before, letter) => before + letter.toUpperCase())
    /* Ward numbers are Roman: "Awkuzu Ii" reads "Awkuzu II". */
    .replace(/\b(i{1,3}|iv|vi{0,3}|ix|xi{0,3})\b/gi, (numeral) => numeral.toUpperCase());
}

/**
 * The full greeting.
 *
 * `name` is the person's name as registered. `units` and `areas` are what
 * lib/assignments.js holds for them now. `staff` is a Poll360 office user, who
 * files from the desk rather than for a place. Where nothing is assigned yet the
 * greeting says so plainly rather than offering a menu that will refuse them.
 */
export function greetingFor({ name, units = [], areas = [], staff = false, now = new Date() }) {
  const first = String(name ?? "").trim();
  const hello = first ? `${partOfDay(now)}, ${first}! 👋` : `${partOfDay(now)}! 👋`;

  const lines = [hello, ""];

  if (areas.length) {
    const top = areas[0];
    lines.push(`You are signed in as ${ROLE_OF[top.type] ?? "Coordinator"} for ${placesLine(areas)}.`);
    lines.push("You can send results and reports for any polling unit there.");
  }
  if (units.length === 1) {
    lines.push(`${areas.length ? "Your own polling unit" : "Your polling unit"}: ${unitLine(units[0].code)}.`);
  } else if (units.length > 1) {
    lines.push(`Your polling units: ${units.slice(0, 3).map((unit) => unitLine(unit.code)).join("; ")}${units.length > 3 ? ` and ${units.length - 3} more` : ""}.`);
  }
  if (staff) {
    lines.push("You are signed in as Poll360 staff.");
  } else if (!areas.length && !units.length) {
    lines.push("You are registered, but no polling unit has been assigned to you yet. Ask your coordinator to assign one.");
  }

  lines.push("", "What would you like to send?");
  return lines.join("\n");
}
