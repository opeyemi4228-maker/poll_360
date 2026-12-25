import { UPDATE_STEPS, situationKind } from "./agent-day.js";

/* ══════════════════════════════════════════════════════════════════════════
   THE BUTTONS

   The first thing anybody sees is three buttons, because a menu of commands
   to type is a menu most people at a polling unit will never read. Each
   button carries an id the bot acts on; the same words typed by hand, from a
   phone that cannot show buttons, are read as the same choice.
   ══════════════════════════════════════════════════════════════════════════ */
export const MAIN_MENU = [
  { id: "MENU_RESULT", title: "Upload results" },
  { id: "MENU_REPORT", title: "Situation report" },
  { id: "MENU_UPDATE", title: "Updates" },
];

/** The three ballots a result may be filed for over WhatsApp, each kept apart. */
export const RESULT_RACES = [
  { id: "RACE_PRESIDENTIAL", race: "PRESIDENTIAL", title: "Presidential" },
  { id: "RACE_SENATE", race: "SENATE", title: "Senate" },
  { id: "RACE_REPRESENTATIVES", race: "REPRESENTATIVES", title: "House of Reps" },
];

/* WhatsApp lists hold ten rows, so the ten situations a room most needs to
   hear about by phone. Everything else is "Something else", with the account
   saying what. */
const REPORT_IDS = ["violence", "armed", "ballot_box", "vote_buying", "card_reader", "overvoting", "turned_away", "materials_missing", "result_disputed", "other"];
export const SHORT = {
  violence: "Violence or intimidation",
  armed: "Thugs or armed people",
  ballot_box: "Ballot box snatched",
  vote_buying: "Vote buying",
  card_reader: "Card reader failure",
  overvoting: "Overvoting suspected",
  turned_away: "Voters turned away",
  materials_missing: "Materials missing",
  result_disputed: "Result sheet disputed",
  other: "Something else",
  arrival: "Arrived at the unit",
  materials_arrived: "Materials have arrived",
  accreditation_open: "Accreditation started",
  polls_open: "Voting started",
  polls_close: "Voting closed",
  counting_start: "Counting started",
  result_posted: "Result posted at unit",
  departure: "Leaving the unit",
};
export const REPORT_LIST = {
  title: "What is happening",
  button: "Choose",
  rows: REPORT_IDS.map((id) => {
    const kind = situationKind(id);
    return { id: `REPORT_${id}`, title: SHORT[id] ?? kind?.label ?? id, description: kind?.label !== SHORT[id] ? kind?.label : undefined };
  }),
};
export const UPDATE_LIST = {
  title: "Updates on the day",
  button: "Choose",
  rows: UPDATE_STEPS.map((step) => ({ id: `UPDATE_${step.type}`, title: SHORT[step.type] ?? step.label, description: step.label })),
};

/** Words typed by hand, read as the button they name. */
export function alias(text) {
  const said = String(text ?? "").trim().toUpperCase().replace(/\s+/g, " ");
  const all = [...MAIN_MENU, ...RESULT_RACES, ...REPORT_LIST.rows, ...UPDATE_LIST.rows];
  const found = all.find((option) => option.title.toUpperCase() === said);
  if (found) return found.id;
  const words = {
    "UPLOAD RESULT": "MENU_RESULT",
    RESULTS: "MENU_RESULT",
    REPORT: "MENU_REPORT",
    "SITUATION REPORTS": "MENU_REPORT",
    UPDATE: "MENU_UPDATE",
    PRESIDENT: "RACE_PRESIDENTIAL",
    SENATOR: "RACE_SENATE",
    REPS: "RACE_REPRESENTATIVES",
    "HOUSE OF REPRESENTATIVES": "RACE_REPRESENTATIVES",
    REPRESENTATIVES: "RACE_REPRESENTATIVES",
  };
  return words[said] ?? text;
}

/**
 * The message body Meta expects, for text, reply buttons or a list.
 *
 * Meta's limits, enforced here rather than discovered on the night: three
 * reply buttons of at most 20 characters, a list of at most ten rows with
 * titles of 24 and descriptions of 72, and a body of 1024 for anything
 * interactive.
 */
export function shapeMessage(body, { buttons = null, list = null } = {}) {
  const clip = (text, max) => String(text ?? "").slice(0, max);
  if (buttons?.length) {
    return {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: clip(body, 1024) },
        action: {
          buttons: buttons.slice(0, 3).map((button) => ({ type: "reply", reply: { id: clip(button.id, 256), title: clip(button.title, 20) } })),
        },
      },
    };
  }
  if (list?.rows?.length) {
    return {
      type: "interactive",
      interactive: {
        type: "list",
        body: { text: clip(body, 1024) },
        action: {
          button: clip(list.button ?? "Choose", 20),
          sections: [
            {
              title: clip(list.title ?? "Options", 24),
              rows: list.rows.slice(0, 10).map((row) => ({
                id: clip(row.id, 200),
                title: clip(row.title, 24),
                ...(row.description ? { description: clip(row.description, 72) } : {}),
              })),
            },
          ],
        },
      },
    };
  }
  return { type: "text", text: { preview_url: false, body: clip(body, 4096) } };
}

/** The same choices written out, for a phone or an account that refuses buttons. */
export function plainFallback(body, { buttons, list }) {
  const options = buttons ?? list?.rows ?? [];
  return `${body}\n\n${options.map((option) => `• ${option.title}`).join("\n")}\n\nReply with the words of your choice.`;
}
