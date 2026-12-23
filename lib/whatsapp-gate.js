import { normalisePhone } from "./phone.js";

/**
 * Who is this WhatsApp number, if anybody?
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  THE FIRST QUESTION ASKED OF EVERY MESSAGE
 *
 *  Anybody can send a WhatsApp message to a published number. Before this
 *  gate existed, a stranger could talk to the bot, leave drafts, photographs
 *  and positions for the desk, and have every one of them forwarded to Data
 *  Bank. None of it could reach the count, but all of it cost something: a
 *  photograph downloaded and read, a row in a sealed chain that can never be
 *  removed, a desk wading through noise on the busiest night of the year.
 *
 *  So the sender's number is looked up before anything else is done with the
 *  message, and only a number already held against a person goes any
 *  further. Meta's signature, checked at the door before this runs, is what
 *  makes the number trustworthy: it cannot be forged into the webhook.
 *
 *  ── WHAT COUNTS AS REGISTERED ───────────────────────────────────────────
 *  · An agent (`coordinators`) who is approved and not switched off. The
 *    party's roster upload and the Data Bank code sign-in both put them here
 *    with their number.
 *  · A staff account (`users`) that is active and not switched off.
 *
 *  An agent still waiting for approval is told so and nothing else happens.
 *  Anybody turned down, suspended or switched off is treated exactly like a
 *  stranger: a reply would tell them the number still listens.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const SENDER = {
  /** Approved: everything they send is handled and forwarded. */
  APPROVED: "APPROVED",
  /** On the register, not yet approved: one reply, nothing kept. */
  WAITING: "WAITING",
  /** Not on the register, or switched off: ignored entirely. */
  UNKNOWN: "UNKNOWN",
};

/**
 * Every way the same Nigerian mobile is commonly written, so a number stored
 * as somebody typed it is still found. Agents' numbers are already stored in
 * one shape; staff numbers are stored as typed on the admin screen.
 */
export function spellings(phone) {
  const canonical = normalisePhone(phone);
  if (!canonical) return [];
  const out = new Set([canonical, `+${canonical}`]);
  if (/^234\d{10}$/.test(canonical)) {
    const local = `0${canonical.slice(3)}`;
    out.add(local);
    out.add(canonical.slice(3));
    /* The spaced forms people type into a form. */
    out.add(`+234 ${canonical.slice(3, 6)} ${canonical.slice(6, 9)} ${canonical.slice(9)}`);
    out.add(`${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`);
  }
  return [...out];
}

/**
 * Decide what a sender is, from the rows found for their number. Pure, so
 * the rule is tested without a database.
 */
export function judge({ agent = null, staff = null } = {}) {
  if (agent && !agent.disabled_at && agent.status === "ACTIVE") {
    return {
      state: SENDER.APPROVED,
      person: {
        kind: "AGENT",
        id: agent.id,
        name: agent.name,
        unitCode: agent.unit_code ?? null,
        stateCode: agent.state_code ?? null,
      },
    };
  }
  if (staff && !staff.disabled_at && (staff.status ?? "ACTIVE") === "ACTIVE") {
    return {
      state: SENDER.APPROVED,
      person: { kind: "STAFF", id: staff.id, name: staff.name, unitCode: null, stateCode: null },
    };
  }
  if (agent && !agent.disabled_at && agent.status === "PENDING") {
    return { state: SENDER.WAITING, person: { kind: "AGENT", id: agent.id, name: agent.name } };
  }
  return { state: SENDER.UNKNOWN, person: null };
}

/**
 * Look the number up. On a database failure the answer is UNKNOWN: a gate
 * that opened when it could not check would be no gate at all, and Meta is
 * told 200 regardless, so nothing is retried into a loop.
 */
export async function whoIsSending(phone) {
  const forms = spellings(phone);
  if (forms.length === 0) return judge();

  try {
    const { db } = await import("./db.js");
    const marks = forms.map(() => "?").join(", ");
    const [agent, staff] = await Promise.all([
      db
        .prepare(
          `SELECT id, name, unit_code, state_code, status, disabled_at FROM coordinators
            WHERE phone IN (${marks})
            ORDER BY (status = 'ACTIVE') DESC LIMIT 1`
        )
        .get(...forms),
      db
        .prepare(
          `SELECT id, name, status, disabled_at FROM users
            WHERE phone IN (${marks})
            ORDER BY (status = 'ACTIVE') DESC LIMIT 1`
        )
        .get(...forms),
    ]);
    return judge({ agent: agent ?? null, staff: staff ?? null });
  } catch (error) {
    console.error("whatsapp gate: the number could not be checked", error?.message ?? error);
    return judge();
  }
}

/** Shown once to an agent who is registered but not yet approved. */
export const WAITING_REPLY =
  "Your Poll360 account is waiting to be approved, so nothing sent from this number can be accepted yet. Your coordinator will tell you when it is ready.";
