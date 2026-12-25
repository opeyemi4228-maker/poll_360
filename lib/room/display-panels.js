/**
 * What a display can show. Kept apart from the loader so the screen launcher,
 * which runs in the browser, can list them without the database module.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  VIEWS, NOT A GRID OF PANELS
 *
 *  A display used to be a grid of whichever panels were ticked, all the same
 *  size. A room reads a wall the way it reads the Command screen: one large
 *  map that is the point of the screen, the readings that explain it in a
 *  column beside it, and what is arriving in a band underneath. So a display
 *  is now one of a few views, each composed that way, rather than a set of
 *  equal boxes somebody has to arrange.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const DISPLAY_VIEWS = {
  command: {
    name: "Command",
    map: true,
    says: "The big map coloured by the party leading each state, the running count beside it, and the newest arrivals underneath.",
  },
  results: {
    name: "Results",
    map: true,
    says: "The big map of who is ahead, every state's leader and margin beside it, and the newest results underneath.",
  },
  lights: {
    name: "Traffic lights",
    map: true,
    says: "The big map in traffic lights, every state's light beside it, and the open red items underneath.",
  },
  turnout: {
    name: "Turnout",
    map: true,
    says: "The big map shaded by turnout on BVAS, the accreditation figures and each state's turnout beside it.",
  },
  booth: {
    name: "Booth",
    map: true,
    says: "The big map shaded by how much of each state has reported, the places furthest behind beside it, and our agents underneath.",
  },
  situations: {
    name: "Situation",
    says: "What needs attention now, the reports from the field beside it, and what reached Data Bank directly underneath.",
  },
  timeline: {
    name: "Timeline",
    says: "The day so far, phase by phase, with its latest moments, the newest arrivals beside it, and the open red items underneath.",
  },
  activity: {
    name: "Coming in",
    says: "Everything arriving from WhatsApp and the app, the timeline of the day beside it, and the open red items underneath.",
  },
  records: {
    name: "IReV and our results",
    says: "Our agents' figures, INEC's sheets on IReV and the announcement side by side, place by place, with how many agree.",
  },
  verification: {
    name: "Verification",
    says: "The returns held back or waiting for a check, what the screening found, and the open red items underneath.",
  },
};

/* The views in the groups the room's own tabs use, so a desk finds a screen
   where it would find the tab. */
export const DISPLAY_GROUPS = [
  { id: "count", name: "The count", views: ["command", "results", "lights", "turnout"] },
  { id: "situation", name: "Situation", views: ["situations", "timeline", "activity"] },
  { id: "checks", name: "Booth and checks", views: ["booth", "verification", "records"] },
];

/** Suggested screens for a room with several projectors, in the order a room usually hangs them. */
export const DISPLAY_PRESETS = [
  { id: "command", name: "Command", view: "command" },
  { id: "situations", name: "Situation", view: "situations" },
  { id: "timeline", name: "Timeline", view: "timeline" },
  { id: "records", name: "IReV and our results", view: "records" },
];

/** A view named in an address, or Command when it names none we know. */
export function viewFrom(value) {
  const asked = String(Array.isArray(value) ? value[0] : (value ?? "")).trim().toLowerCase();
  return Object.hasOwn(DISPLAY_VIEWS, asked) ? asked : "command";
}

/**
 * The view closest to a screen set up before views existed, from the panels
 * it was given: walls made by the Super Admin and launcher layouts kept in a
 * browser both stored a list of panels.
 */
export function viewFromPanels(panels = []) {
  const has = new Set(Array.isArray(panels) ? panels : String(panels ?? "").split(","));
  if (has.has("count")) return "command";
  if ((has.has("timeline") || has.has("arrivals")) && !has.has("map") && !has.has("lights")) return "activity";
  return "lights";
}

/* ── TAKING TURNS ─────────────────────────────────────────────────────────
   A room with fewer projectors than screens it wants lets one display take
   turns: the address names the views in order and how long each stays up.
   Which one is up is worked out from the clock, not kept anywhere, so every
   refresh agrees with the last and a display opened late joins in step. */

/** How long a view stays up, in seconds, kept between a glance and a lecture. */
export const TURN_SECONDS = [20, 30, 60];

/** The views to take turns between, and for how long: null when there is nothing to alternate. */
export function turnsFrom(cycle, every) {
  const asked = String(Array.isArray(cycle) ? cycle[0] : (cycle ?? ""))
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => Object.hasOwn(DISPLAY_VIEWS, value));
  const views = [...new Set(asked)];
  if (views.length < 2) return null;
  const seconds = Math.round(Number(Array.isArray(every) ? every[0] : every));
  return { views, every: Number.isFinite(seconds) ? Math.min(300, Math.max(15, seconds)) : 30 };
}

/** Which of the turns is up at `now` (milliseconds), as an index into `turns.views`. */
export function turnAt(turns, now) {
  return Math.floor(now / 1000 / turns.every) % turns.views.length;
}

/** The view up right now. Kept out of the page so the page itself reads no clock while it draws. */
export const turnNow = (turns) => turnAt(turns, Date.now());
