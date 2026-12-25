import { agentMayFile, roomHeard, roomNoted, roomSaw } from "./room/hooks.js";
import { whatsapp, results, units, positions, sheetReads, incidents, media, unitUpdates } from "./db.js";
import { situationKind, updateStep } from "./agent-day.js";
import { seal } from "./crypto.js";
import { sniffImage } from "./image-bytes.js";
/* An agent identifying themselves by their code. Data Bank confirms it — the
   same answer the web form gets, see lib/databank-agents.js. */
import { looksLikeAgentCode } from "./agent-code.js";
import { confirmAgentCode } from "./databank-agents.js";
import { coordinators } from "./coordinators.js";
import { greetingFor } from "./whatsapp-greeting.js";
import { elections } from "./elections.js";
import { defaultRace, raceLabel } from "./races.js";
import { parties } from "./election2023.js";
import { screenReturn } from "./anomalies.js";
import { parseUnitCode } from "./units.js";
import { groundOfScope, isRealUnit, listAt, readPick, startOf, unitLabel } from "./whatsapp-places.js";
import { levelOf } from "./ground.js";
import { readSheet, visionAvailable } from "./sheet-vision.js";
import { matchSheet, matchRecord, mismatchMessage } from "./sheet-match.js";
import { STEPS } from "./whatsapp-steps.js";
import { MAIN_MENU, REPORT_LIST, RESULT_RACES, UPDATE_LIST, alias } from "./whatsapp-message.js";
export { MAIN_MENU, REPORT_LIST, RESULT_RACES, UPDATE_LIST };
/* The hub every input is also delivered to. Fire-and-forget by construction
   — see lib/databank.js. */
import { KIND, forwardToDataBank, sendToDataBank } from "./databank.js";
import { after } from "next/server";

export { STEPS, STEP_LABEL } from "./whatsapp-steps.js";

/**
 * The Poll360 WhatsApp bot.
 *
 * ── WHY WHATSAPP AT ALL ────────────────────────────────────────────────────
 * An agent at a polling unit in Zamfara has a phone, a WhatsApp account and
 * about two bars of signal. Asking them to install an app, create an account
 * and keep a browser session alive for eleven hours is asking most of them to
 * fail. They already know how to send a message and a photograph. So the
 * product meets them there, and the dashboard is where the room reads it.
 *
 * ── IT IS A FORM, NOT A CHATBOT ────────────────────────────────────────────
 * This asks one question at a time and refuses to move on until the answer is
 * valid. That is deliberately unglamorous. A free-text assistant that guesses
 * what somebody meant by "about 200 I think" is a system that files a number
 * nobody said, and the whole product exists to make figures checkable.
 *
 * ── AN UNVERIFIED NUMBER CANNOT FILE ───────────────────────────────────────
 * Anybody can send a WhatsApp message to a published number. So the webhook
 * asks lib/whatsapp-gate.js about the sender before this file ever sees the
 * message: a number not held against an approved agent or active staff
 * account is dropped there, unstored and unanswered. Everybody who reaches
 * this bot is somebody, and is tied to their account on arrival.
 * ───────────────────────────────────────────────────────────────────────────
 */


const HELP = [
  "Poll360.",
  "",
  "Send RESULT to file the figures from your polling unit.",
  "Send PHOTO to add a picture of the result sheet.",
  "Send STATUS to see what has been filed from your unit.",
  "Send CANCEL at any point to stop and start again.",
  "",
  "Somebody on the desk reads everything sent here.",
].join("\n");

function withChoices({ reply, buttons, list }) {
  const options = buttons ?? list?.rows ?? null;
  return options?.length ? `${reply}\n[${options.map((option) => option.title).join(" | ")}]` : reply;
}

const menu = (step, lead = "What would you like to send?") => ({ step, reply: lead, buttons: MAIN_MENU });


const digits = (text) => {
  const cleaned = String(text ?? "").replace(/[, ]/g, "").trim();
  return /^\d+$/.test(cleaned) ? Number(cleaned) : null;
};

const command = (text) => String(text ?? "").trim().toUpperCase();

/**
 * One inbound message in, one reply out.
 *
 * Everything is written down before a reply is composed, so a crash between
 * the two loses the reply and never the message. A missing reply is a person
 * repeating themselves; a missing message is a lost result.
 */
export async function handleInbound({
  phone,
  name = null,
  waId = null,
  text = "",
  kind = "text",
  mediaId = null,
  imageBytes = null,
  location = null,
  /* Who the gate found this number belongs to (lib/whatsapp-gate.js). The
     webhook never calls in without one; a caller that does gets the old,
     unlinked behaviour, where nothing can reach the count. */
  sender = null,
}) {
  let contact = await whatsapp.contactFor(phone, name);

  /* ── THE NUMBER IS THE IDENTITY ─────────────────────────────────────────
     The gate already matched this number to an approved person, so the
     contact is tied to them here, on every message where the link is missing
     or out of date. No code to send and no officer to wait for: the agent on
     the party's list just starts filing. A unit reassigned on the roster is
     picked up on the next message for the same reason. */
  if (sender && contact.status !== "BLOCKED") {
    const linked =
      sender.kind === "AGENT"
        ? contact.coordinatorId === sender.id && contact.unitCode === (sender.unitCode ?? null)
        : contact.userId === sender.id;
    if (!linked || contact.status !== "VERIFIED") {
      const link = {
        userId: sender.kind === "STAFF" ? sender.id : null,
        coordinatorId: sender.kind === "AGENT" ? sender.id : null,
        unitCode: sender.kind === "AGENT" ? sender.unitCode ?? null : contact.unitCode,
        stateCode: sender.kind === "AGENT" ? sender.stateCode ?? null : contact.stateCode,
      };
      await whatsapp.claim(contact.id, link);
      contact = { ...contact, ...link, status: "VERIFIED" };
    }
  }

  if (contact.status === "BLOCKED") {
    /* Recorded, never answered. A blocked number that gets a reply learns it
       is blocked, and then simply uses another number. */
    await whatsapp.record({ waId, contactId: contact.id, direction: "IN", kind, body: text, mediaId, step: "BLOCKED" });
    return { contact, reply: null, step: "BLOCKED" };
  }

  const session = await whatsapp.session(contact.id);
  const step = session?.step ?? STEPS.IDLE;

  const heard = await whatsapp.record({
    waId,
    contactId: contact.id,
    direction: "IN",
    kind,
    body: location ? describePlace(location) : text,
    mediaId,
    step,
  });

  /* ── A MESSAGE META HAS DELIVERED BEFORE IS ANSWERED ONCE ───────────────
     Meta redelivers whenever our acknowledgement is slow, which on a cold
     start it often is. The message was already kept once, and the record
     says so by returning nothing. Running the conversation on it again would
     move the agent a step on that they never took, file a figure twice, and
     send them the same reply twice. So it stops here, answered already. */
  if (waId && !heard) return { contact, reply: null, step, duplicate: true };

  /* A position is not a step in the conversation. It arrives whenever the
     coordinator sends it, including in the middle of filing, and it must not
     disturb where they had got to. So it is banked and answered on its own,
     and the return carries on exactly where it was. */
  if (location) {
    const outcome = await recordPlace(contact, location);
    const replyId = await whatsapp.record({ contactId: contact.id, direction: "OUT", body: outcome.reply, step, status: "QUEUED" });
    return { contact, ...outcome, step, replyId };
  }

  const outcome = await advance({ contact, session, step, text, kind, mediaId, imageBytes });

  let replyId = null;
  if (outcome.reply) {
    replyId = await whatsapp.record({
      contactId: contact.id,
      direction: "OUT",
      /* The buttons offered are written beside the words, so the desk reads
         the conversation the agent actually saw. */
      body: withChoices(outcome),
      step: outcome.step,
      status: "QUEUED",
    });
  }

  /* The reply's own id goes back with it, so the webhook can say SENT or
     FAILED against it once Meta has answered. */
  return { contact, ...outcome, replyId };
}

async function advance({ contact, session, step, text, kind, mediaId, imageBytes }) {
  const draft = session?.draft ?? {};
  const said = command(alias(text));

  /* Commands that work from anywhere, checked before the step machine, so
     CANCEL always cancels even halfway through a list of party figures. */
  if (said === "CANCEL" || said === "STOP") {
    await whatsapp.endSession(contact.id);
    return { ...menu(STEPS.IDLE, "Stopped. Nothing was filed. What would you like to send?") };
  }

  if (said === "HELP" || said === "MENU" || said === "HI" || said === "HELLO" || said === "START") {
    await whatsapp.endSession(contact.id);
    return menu(STEPS.IDLE, await greet(contact));
  }

  /* ── UPLOAD RESULTS: FIRST, WHICH BALLOT ─────────────────────────────────
     Presidential, senate and House results are kept apart from the moment
     they are filed, so the agent says which one this is before anything
     else. A photograph sent first waits here for the answer. */
  if (said === "MENU_RESULT" || said === "RESULT") {
    await whatsapp.saveSession(contact.id, STEPS.RACE, {});
    return { step: STEPS.RACE, reply: "Which election is this result for?", buttons: RESULT_RACES };
  }

  const chosenRace = RESULT_RACES.find((option) => option.id === said);
  if (chosenRace) {
    if (draft.pendingMedia) {
      return takeSheet({ contact, draft: { race: chosenRace.race }, mediaId: draft.pendingMedia, imageBytes: null });
    }
    return startResult(contact, chosenRace.race);
  }

  /* ── SITUATION REPORTS AND UPDATES ───────────────────────────────────── */
  if (said === "MENU_REPORT" || said === "SOS") {
    await whatsapp.saveSession(contact.id, STEPS.REPORT_KIND, {});
    return { step: STEPS.REPORT_KIND, reply: "What is happening? Choose the closest one.", list: REPORT_LIST };
  }

  if (said.startsWith("REPORT_")) {
    const reported = situationKind(said.slice(7).toLowerCase());
    if (reported) return askWhere(contact, { report: { id: reported.id, label: reported.label, urgency: reported.urgency } }, STEPS.REPORT_UNIT, STEPS.REPORT_DETAIL);
  }

  if (said === "MENU_UPDATE") {
    await whatsapp.saveSession(contact.id, STEPS.UPDATE_KIND, {});
    return { step: STEPS.UPDATE_KIND, reply: "Which update are you sending?", list: UPDATE_LIST };
  }

  if (said.startsWith("UPDATE_")) {
    const moment = updateStep(said.slice(7).toLowerCase());
    if (moment) return askWhere(contact, { update: moment.type }, STEPS.UPDATE_UNIT, null);
  }

  if (said === "STATUS") {
    return { step, reply: await statusFor(contact) };
  }

  /* ══════════════════════════════════════════════════════════════════════
     THE CODE, AS A WAY IN

     ── WHY THIS IS CHECKED BEFORE THE STEP MACHINE ─────────────────────────
     An agent sends their code when they are lost. They have been asked for a
     number and cannot remember which, or the desk has told them to link their
     phone, or they are simply starting. Whatever step the conversation had
     reached, a code means "this is who I am", and it should not be read as an
     answer to "how many were accredited".

     ── AND WHY THE NUMBER IS THE SECOND FACTOR ─────────────────────────────
     Over WhatsApp the sender's number is authenticated by Meta and cannot be
     forged into this webhook — the signature check at the door sees to that.
     So a code arriving from a number is code-plus-number, and once the two are
     bound the agent never sends the code again: the number alone identifies
     them from then on, which is the only thing that works for somebody filing
     figures one line at a time on a handset.
     ══════════════════════════════════════════════════════════════════════ */
  if (looksLikeAgentCode(text)) {
    const confirmed = await confirmAgentCode(text);

    if (confirmed.state === "unavailable") {
      return {
        step,
        reply: "Codes cannot be checked right now. Nothing is wrong with yours — send it again in a few minutes.",
      };
    }

    /* A confirmed agent is kept as the row their filed results hang off. */
    const person = confirmed.state === "matched" ? await coordinators.mirrorAgent(confirmed.agent) : null;

    if (!person) {
      /* Deliberately vague, and deliberately not "no such code". A reply that
         distinguished a malformed code from an unknown one would let somebody
         with a stolen handset work out which booths have agents. */
      return {
        step,
        reply:
          "That code did not match an account. Check it against the card you were given, or ask your coordinator to issue a new one.",
      };
    }

    await whatsapp.claim(contact.id, {
      userId: null,
      coordinatorId: person.id,
      unitCode: person.unitCode,
      stateCode: person.stateCode,
    });

    return {
      step: STEPS.IDLE,
      reply: person.canFile
        ? `Thank you, ${person.name.split(" ")[0]}. This number is now linked to polling unit ${person.unitCode}. You will not need the code again — send RESULT when you are ready to file.`
        : `Thank you, ${person.name.split(" ")[0]}. This number is now linked to polling unit ${person.unitCode}. Your account is still waiting to be approved, so nothing can be filed yet. Your coordinator will tell you when it is.`,
    };
  }


  if (said === "PHOTO") {
    await whatsapp.saveSession(contact.id, STEPS.PHOTO, draft);
    return { step: STEPS.PHOTO, reply: "Send the photograph of the result sheet now." };
  }

  /**
   * A photograph sent out of the blue.
   *
   * ── THE FASTEST PATH THROUGH THE WHOLE PRODUCT ─────────────────────────
   * An agent who simply photographs the sheet has done the entire return in
   * one action. The reader proposes every figure, the agent says yes, and
   * eleven numbers typed in the dark become one confirmation. When the
   * reading does not hold together the bot falls back to asking, so this is
   * a shortcut that can never become a wrong answer.
   */
  /* Also once a unit has been tapped: "send the sheet or type the figures"
     means the sheet is welcome at that step too. */
  if (kind === "image" && mediaId && (step === STEPS.IDLE || step === STEPS.UNIT || step === STEPS.RACE || step === STEPS.ACCREDITED)) {
    /* A sheet says which ballot it is only in small print, and filing a
       senate sheet as presidential is the one mistake this channel must not
       make, so the agent is asked before the reader runs. */
    if (!draft.race) {
      await whatsapp.saveSession(contact.id, STEPS.RACE, { pendingMedia: mediaId });
      return { step: STEPS.RACE, reply: "Thank you for the sheet. Which election is it for?", buttons: RESULT_RACES };
    }
    return takeSheet({ contact, draft, mediaId, imageBytes });
  }

  switch (step) {
    case STEPS.UNIT: {
      const picked = await pickUnit(contact, draft, step, text);
      if (!picked.code) return picked.answer;
      const { pickAt, ...rest } = draft;
      void pickAt;
      await whatsapp.saveSession(contact.id, STEPS.ACCREDITED, { ...rest, unitCode: picked.code });
      return {
        step: STEPS.ACCREDITED,
        reply: `Polling unit ${unitLabel(picked.code)}.\n\n${FIGURES_PROMPT}`,
      };
    }

    case STEPS.ACCREDITED: {
      const value = digits(text);
      if (value === null) return { step, reply: "Send the number of accredited voters, digits only. For example 412." };
      if (value > 3000) {
        return { step, reply: "That is higher than any polling unit register. Check the figure and send it again." };
      }
      await whatsapp.saveSession(contact.id, STEPS.REJECTED, { ...draft, accredited: value });
      return { step: STEPS.REJECTED, reply: `${value} accredited.\n\nHow many ballots were rejected? Send 0 if none.` };
    }

    case STEPS.REJECTED: {
      const value = digits(text);
      if (value === null) return { step, reply: "Send the number of rejected ballots, digits only. Send 0 if there were none." };
      if (value > draft.accredited) {
        return { step, reply: `You cannot reject more ballots than the ${draft.accredited} voters accredited. Check and send it again.` };
      }
      await whatsapp.saveSession(contact.id, STEPS.VOTES, { ...draft, rejected: value, votes: [] });
      return { step: STEPS.VOTES, reply: `${value} rejected.\n\nNow the votes. How many for ${parties[0].id}?` };
    }

    case STEPS.VOTES: {
      const value = digits(text);
      const votes = draft.votes ?? [];
      const index = votes.length;

      if (value === null) return { step, reply: `Send the number of votes for ${parties[index].id}, digits only.` };

      const next = [...votes, value];
      const valid = draft.accredited - draft.rejected;
      const running = next.reduce((sum, item) => sum + item, 0);

      if (running > valid) {
        /* Caught here rather than at the end, so the agent fixes the figure
           they are looking at instead of being told at the end that one of
           five numbers was wrong. */
        return {
          step,
          reply: `That brings the total to ${running}, but only ${valid} ballots can be counted at this unit, ${draft.accredited} accredited less ${draft.rejected} rejected. Check ${parties[index].id} and send it again.`,
        };
      }

      if (next.length < parties.length) {
        await whatsapp.saveSession(contact.id, STEPS.VOTES, { ...draft, votes: next });
        return { step: STEPS.VOTES, reply: `How many for ${parties[next.length].id}?` };
      }

      /* Whatever is left over is everybody else, which is how the rest of the
         product carries it, so the two can never disagree. */
      const withOthers = [...next, Math.max(0, valid - running)];
      const filled = { ...draft, votes: withOthers };

      /* ── THE PICTURE IS ALREADY HERE ON THE SECOND PASS ──────────────────
         An agent sent back to retype their figures has already photographed
         the sheet, and the reading of it is on the draft. Asking for the
         photograph again would be asking somebody in a dark schoolyard to
         repeat work we have already done, and would make the block feel like
         a fault in the app rather than a check. So the figures go straight
         back to the reading we hold. */
      if (filled.sheetParsed) return await reconcile(contact, filled);

      await whatsapp.saveSession(contact.id, STEPS.PHOTO, filled);
      return {
        step: STEPS.PHOTO,
        reply: `${summarise(filled)}\n\nNow send a photograph of the result sheet. If you cannot, send SKIP.`,
      };
    }

    case STEPS.PHOTO: {
      if (kind === "image" && mediaId) {
        const read = await readSheetIfPossible({ contact, draft, mediaId, imageBytes });
        return await reconcile(contact, {
          ...draft,
          mediaId,
          readId: read?.id ?? null,
          sheetParsed: read?.parsed ?? null,
          /* Why no comparison was possible, if it was not, so the reply can
             say so in the agent's own terms rather than going quiet. */
          sheetNote: read?.note ?? "",
        });
      }
      if (said === "SKIP") {
        /* ── SKIPPING IS ALLOWED, AND IT IS NOT THE SAME AS PASSING ──────────
           A booth with no working camera must still be able to report; losing
           the return would cost more than the corroboration is worth. But the
           return is filed with no sheet match at all rather than with one that
           looks like agreement, so the desk can tell the two apart at a
           glance and on the record. */
        await whatsapp.saveSession(contact.id, STEPS.CONFIRM, { ...draft, sheetMatch: null });
        return { step: STEPS.CONFIRM, reply: `Filing without a sheet.\n\n${summarise(draft)}\n\nIs that correct?`, buttons: CONFIRM_TWO };
      }
      return { step, reply: "Send the photograph of the result sheet, or send SKIP if you cannot." };
    }

    case STEPS.CONFIRM: {
      if (said === "NO" || said === "N") {
        /* Rejecting a reading is not cancelling. The polling unit is still
           right, so only the figures are asked again.

           The reading of the sheet is kept too. Dropping it here would have
           let an agent walk out of a mismatch simply by answering NO: the
           retyped figures would meet no photograph on the way back through,
           and the check would be one keystroke wide. */
        await whatsapp.saveSession(contact.id, STEPS.ACCREDITED, {
          /* The ballot goes on with them: dropping it here sent retyped
             figures towards a filing that no longer knew its election. */
          race: draft.race,
          unitCode: draft.unitCode,
          mediaId: draft.mediaId,
          readId: draft.readId,
          sheetParsed: draft.sheetParsed ?? null,
          sheetAttempts: draft.sheetAttempts ?? 0,
        });
        return {
          step: STEPS.ACCREDITED,
          reply: "No problem, we will do it by hand. How many voters were accredited?",
        };
      }
      if (said !== "YES" && said !== "Y" && said !== "CONFIRM") {
        return { step, reply: "File these figures, type them yourself, or cancel?", buttons: CONFIRM_THREE };
      }
      return await commit(contact, draft);
    }

    case STEPS.RACE:
      /* Anything but a race button: ask again, keeping a waiting photograph. */
      return { step, reply: "Choose the election this result is for.", buttons: RESULT_RACES };

    case STEPS.REPORT_KIND:
      return { step, reply: "Choose what is happening from the list, or send CANCEL.", list: REPORT_LIST };

    case STEPS.UPDATE_KIND:
      return { step, reply: "Choose the update from the list, or send CANCEL.", list: UPDATE_LIST };

    case STEPS.REPORT_UNIT:
    case STEPS.UPDATE_UNIT: {
      const picked = await pickUnit(contact, draft, step, text);
      if (!picked.code) return picked.answer;
      const { pickAt, ...rest } = draft;
      void pickAt;
      const placed = { ...rest, unitCode: picked.code };
      if (step === STEPS.UPDATE_UNIT) return fileUpdate(contact, placed);
      await whatsapp.saveSession(contact.id, STEPS.REPORT_DETAIL, placed);
      return { step: STEPS.REPORT_DETAIL, reply: DETAIL_PROMPT, buttons: FILE_NOW };
    }

    case STEPS.REPORT_DETAIL:
      return fileReport(contact, draft, { text: said === "SKIP" ? "" : text, mediaId: kind === "image" ? mediaId : null, imageBytes: kind === "image" ? imageBytes : null });

    default:
      /* Anything the bot cannot place is answered with the buttons, never a
         wall of instructions. */
      return menu(STEPS.IDLE, "Poll360. What would you like to send?");
  }
}


/* ── the picture against the figures ──────────────────────────────────────── */

/**
 * Hold the typed figures against the photographed sheet, and refuse to move on
 * if they disagree.
 *
 * ── THE HOLE THIS CLOSES ───────────────────────────────────────────────────
 * Until now these two halves never met. The reader checked the photograph
 * against itself — do these figures add up — and the conversation filed
 * whatever the agent had typed, having replied "Sheet received" without ever
 * asking whether they were the same figures. An agent could photograph a sheet
 * showing 90 for a party and type 190, and every check in the system passed:
 * the typed figures were arithmetically sound, the sheet was arithmetically
 * sound, and nothing anywhere compared them.
 *
 * ── AND WHY THE BLOCK IS HARD ──────────────────────────────────────────────
 * There is no override. An agent whose figures contradict their own
 * photograph retypes them until they do not, and no number of attempts unlocks
 * a filing the picture disagrees with. That is only defensible because of what
 * counts as a disagreement, and lib/sheet-match.js is strict about it: the
 * reading has to be self-consistent before it may contradict anybody, and a
 * figure the reader could not make out is compared to nothing rather than to
 * zero. A reader that cannot read the sheet does not block the return — it
 * files with no corroboration recorded, which is a different thing and is
 * stored as a different thing.
 *
 * ── WHY IT ASKS FOR EVERY FIGURE AGAIN ─────────────────────────────────────
 * The message names precisely which figures disagreed and what the sheet says,
 * so nobody is hunting. But the conversation restarts at the first figure
 * rather than at the offending one, which is the same path the existing NO
 * branch takes, for the same reason: a step machine that can re-enter itself
 * at any of eleven points is a step machine with eleven ways to end up holding
 * half of one return and half of another.
 */
async function reconcile(contact, draft) {
  const match = matchSheet(draft.sheetParsed ?? null, {
    registered: draft.registered,
    accredited: draft.accredited,
    rejected: draft.rejected,
    votes: draft.votes,
  });

  if (match.comparable && !match.agrees) {
    const attempts = (draft.sheetAttempts ?? 0) + 1;

    /* The unit and the reading survive; the figures do not. Keeping the
       reading is what lets the retyped figures be checked against the same
       photograph rather than against a fresh one the agent has to take. */
    await whatsapp.saveSession(
      contact.id,
      STEPS.ACCREDITED,
      {
        unitCode: draft.unitCode,
        mediaId: draft.mediaId,
        readId: draft.readId,
        sheetParsed: draft.sheetParsed,
        sheetAttempts: attempts,
      },
      attempts
    );

    return {
      step: STEPS.ACCREDITED,
      blocked: true,
      attempts,
      match,
      reply: `${mismatchMessage(match, { channel: "whatsapp" })}\n\nHow many voters were accredited?`,
    };
  }

  await whatsapp.saveSession(contact.id, STEPS.CONFIRM, {
    ...draft,
    sheetMatch: matchRecord(match),
  });

  return {
    step: STEPS.CONFIRM,
    match,
    reply: match.comparable
      ? `Sheet received, and it agrees with your figures.\n\n${summarise(draft)}\n\nIs that correct?`
      : `Sheet received.\n\n${summarise(draft)}${draft.sheetNote ?? ""}\n\nIs that correct?`,
    buttons: CONFIRM_TWO,
  };
}

/* ── the sheet reader ─────────────────────────────────────────────────────── */

/**
 * Read a photographed sheet, if there is anything to read it with.
 *
 * Always returns something rather than throwing. A reader that is not
 * configured, an image that will not download, a page of text that makes no
 * sense: all three end the same way, with the bot asking its questions, and
 * none of them may take the conversation down with them.
 */
async function readSheetIfPossible({ contact, draft, mediaId, imageBytes }) {
  if (!visionAvailable()) {
    return { note: "", parsed: null, id: null, reason: "no reader configured" };
  }

  const bytes = imageBytes ?? (await downloadMedia(mediaId));
  if (!bytes) {
    return { note: "\n\nI could not open the picture.", parsed: null, id: null, reason: "download failed" };
  }

  const read = await readSheet(bytes);
  if (!read.ok) {
    return { note: "\n\nI could not read the picture.", parsed: null, id: null, reason: read.reason };
  }

  const parsed = read.parsed;

  /* ── WHICH PROJECT THIS READING BELONGS TO ──────────────────────────────
     A message has no cookie and no reader, so the same rule the filing uses
     applies here: whatever project is actually running. Where none is, the
     reading is still returned — the conversation carries on and the agent is
     still asked to confirm the figures — but it is not stored, because a row
     with no project is a row nobody will ever find. */
  const project = await elections.active();

  const id = project ? await sheetReads.record({
    electionId: project.id,
    contactId: contact.id,
    unitCode: parsed.unitCode ?? draft.unitCode ?? contact.unitCode ?? null,
    mediaId,
    /* Null when a model did the reading: it returns figures rather than a
       page of text, and `parsed` below is the whole of what it said. */
    rawText: read.text,
    parsed,
    confidence: read.confidence,
    reader: read.reader ?? null,
  }) : null;
  const readAt = parsed.unitCode ?? draft.unitCode ?? contact.unitCode ?? null;
  if (id && readAt) await roomNoted({ project, unitCode: readAt, kind: "sheet.read", payload: { source: "WHATSAPP" } });

  return {
    id,
    parsed,
    confidence: read.confidence,
    /* The agent is told what went wrong in their own terms. "Could not
       reconcile the arithmetic" is not something to send to somebody standing
       in a schoolyard. */
    note: parsed.usable
      ? ""
      : `\n\nI could read some of the sheet but not all of it: ${parsed.problems[0] ?? "the figures did not add up"}.`,
  };
}

/**
 * Fetch the picture from Meta.
 *
 * Two calls, not one: the first exchanges the media id for a short-lived URL,
 * the second downloads it, and both need the access token. Meta expires that
 * URL in minutes, which is why the bytes are read now rather than a link
 * being stored for later.
 */
async function downloadMedia(mediaId) {
  const token = process.env.WHATSAPP_TOKEN;
  if (!token || !mediaId) return null;

  try {
    const lookup = await fetch(`https://graph.facebook.com/v21.0/${mediaId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!lookup.ok) return null;

    const { url } = await lookup.json();
    if (!url) return null;

    const file = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!file.ok) return null;

    return Buffer.from(await file.arrayBuffer());
  } catch {
    return null;
  }
}

/* ── where the coordinator is ─────────────────────────────────────────────── */

function describePlace(location) {
  const at = `${Number(location.latitude).toFixed(5)}, ${Number(location.longitude).toFixed(5)}`;
  return location.name ? `Sent a location: ${location.name} (${at})` : `Sent a location: ${at}`;
}

/**
 * Bank a position and say something useful back.
 *
 * ── WHY THE DISTANCE IS QUOTED, AND WHAT IT IS NOT ─────────────────────────
 * If we know where the unit is, the agent is told how far from it they appear
 * to be. That is a courtesy and a check in one: a coordinator who has walked
 * to the wrong school finds out immediately, from a number rather than from
 * an accusation. It corroborates a filing and never authorises one, because a
 * phone fix drifts and a booth genuinely does get moved across a compound.
 */
async function recordPlace(contact, location) {
  const unitCode = contact.unitCode ?? null;
  const known = unitCode ? await units.at(unitCode) : null;

  const distance =
    known?.lat != null && known?.lon != null
      ? metresBetween(location.latitude, location.longitude, known.lat, known.lon)
      : null;

  await positions.record({
    contactId: contact.id,
    unitCode,
    lat: location.latitude,
    lon: location.longitude,
    accuracy: location.accuracy ?? null,
    label: location.name ?? location.address ?? null,
    distance,
  });

  /* The first fix from a unit we have never placed becomes that unit's
     position. Somebody standing at a booth is the best source we will ever
     have for where that booth is. */
  if (unitCode && known && known.lat == null) {
    /* The registry is keyed by (election, code), so a project has to be named.
       No project running means there is nowhere for this booth to be recorded,
       and the fix is still stored against the contact above — the position is
       not lost, it simply has no unit row to attach itself to yet. */
    const running = await elections.active();
    if (running) {
      await units.register({
        electionId: running.id,
        code: unitCode,
        lat: location.latitude,
        lon: location.longitude,
      });
    }
  }

  if (distance !== null && distance > 2000) {
    return {
      located: true,
      reply: `Location received. It puts you about ${Math.round(distance / 100) / 10} kilometres from where we have your polling unit. If that is wrong, tell the desk, and carry on either way.`,
    };
  }

  return {
    located: true,
    reply: unitCode
      ? `Location received. The desk can see you at unit ${unitCode}.`
      : "Location received. The desk can see you.",
  };
}

/** Great circle distance in metres. */
function metresBetween(lat1, lon1, lat2, lon2) {
  const R = 6_371_000;
  const toRad = (value) => (value * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

/** The figures read back, so somebody confirms what they actually said. */
function summarise(draft) {
  const votes = draft.votes ?? [];
  const lines = parties.map((party, index) => `${party.id}: ${votes[index] ?? 0}`);
  if (votes.length > parties.length) lines.push(`Others: ${votes[parties.length]}`);
  return [
    `Unit ${unitLabel(draft.unitCode)}`,
    `Accredited: ${draft.accredited}`,
    `Rejected: ${draft.rejected}`,
    ...lines,
  ].join("\n");
}

/**
 * Write the return, but only for a number an operator has tied to an account.
 *
 * A stranger's figures are kept as a draft on the desk instead. That is the
 * whole trust boundary of this channel: WhatsApp proves somebody controls a
 * phone, and nothing more, so it can never on its own put a number into the
 * count.
 */
/**
 * A photographed result sheet, for a ballot already chosen.
 */
async function takeSheet({ contact, draft, mediaId, imageBytes }) {
  const read = await readSheetIfPossible({ contact, draft, mediaId, imageBytes });

  if (read?.parsed?.usable) {
    const parsed = read.parsed;
    /* A code read off a photograph is only believed if INEC lists it: a
       misread digit must not invent a unit, and a unit that does not exist
       is no better than none. Then the person is asked, from the list. */
    const readUnit = parsed.unitCode && isRealUnit(parsed.unitCode) ? parseUnitCode(parsed.unitCode).code : null;
    /* The unit the person tapped is the one they are standing at, so it wins
       over a code read off the photograph. A disagreement is said out loud in
       the confirmation rather than settled silently either way. */
    const unitCode = draft.unitCode ?? readUnit ?? (await singleUnit(contact));
    const differs = draft.unitCode && readUnit && readUnit !== draft.unitCode ? readUnit : null;

    /* A sheet from a unit this person does not hold is refused here, before
       they are asked to confirm figures that could never be filed. */
    if (unitCode && !(await mayFileHere(contact, unitCode))) {
      await whatsapp.endSession(contact.id);
      return {
        step: STEPS.IDLE,
        read,
        reply: `This sheet is for polling unit ${unitCode}, which is not assigned to you, so it cannot be filed from this number. Speak to your coordinator if that is wrong.`,
      };
    }

    if (unitCode) {
      const filled = {
        ...draft,
        unitCode,
        registered: parsed.registered ?? undefined,
        accredited: parsed.accredited,
        rejected: parsed.rejected ?? 0,
        votes: [...parsed.votes, Math.max(0, parsed.accredited - (parsed.rejected ?? 0) - parsed.sum)],
        repName: parsed.repName ?? null,
        mediaId,
        readId: read.id,
        fromSheet: true,
        /* ── THE READING IS KEPT, NOT JUST USED ────────────────────────
           Two things depend on it surviving this step.

           The return needs a match record. These figures came off the
           sheet, so they agree with it by construction — but "agreed with
           its photograph" and "had no photograph" are different facts about
           a return, and without this the strongest-corroborated filing the
           product can produce would be stored as the weakest.

           And the agent may answer NO. That branch re-asks for the figures,
           and if the reading did not survive to meet them, an agent could
           send a sheet, decline what it said, and then type anything at all
           with nothing to check it against. The hard block would have had a
           door in it exactly where somebody looking for one would push. */
        sheetParsed: parsed,
        sheetMatch: matchRecord(matchSheet(parsed, {
          registered: parsed.registered,
          accredited: parsed.accredited,
          rejected: parsed.rejected ?? 0,
          votes: parsed.votes,
        })),
      };
      await whatsapp.saveSession(contact.id, STEPS.CONFIRM, filled);
      return {
        step: STEPS.CONFIRM,
        read,
        reply: `I read your result sheet.\n\n${summarise(filled)}${parsed.repName ? `\nPresiding officer: ${parsed.repName}` : ""}${differs ? `\n\nNote: the sheet seems to say polling unit ${differs}. It will be filed for ${unitCode}, the unit you chose. Cancel if that is wrong.` : ""}\n\nIs that right?`,
        buttons: CONFIRM_THREE,
      };
    }
  }

  /* Either there is no reader configured, or it could not make the figures
     add up. Either way the agent is asked, and told why. */
  const shown = await unitList(contact, { ...draft, mediaId, readId: read?.id ?? null }, STEPS.UNIT);
  return {
    ...shown,
    read,
    reply: `Thank you for the sheet.${read?.note ?? ""}\n\nI will take the figures from you instead. ${shown.reply}`,
  };
}

/**
 * Begin a result for one ballot. The race rides in the draft from here to
 * the filing, so the figures can only ever land in that election's table.
 */
async function startResult(contact, race) {
  /* ── WHICH UNIT, FROM WHAT THEY HOLD ─────────────────────────────────
     An agent holding exactly one polling unit files for it without being
     asked. An agent holding several, or a coordinator over a ward, LGA or
     state, is asked which unit, and the answer is checked at once. */
  const scope = await scopeFor(contact);
  if (scope && !(scope.units.length === 1 && scope.areas.length === 0)) {
    if (scope.units.length === 0 && scope.areas.length === 0) {
      return { step: STEPS.IDLE, reply: "No polling unit is assigned to you yet, so nothing can be filed. Speak to your coordinator." };
    }
    const shown = await unitList(contact, { race }, STEPS.UNIT);
    return { ...shown, reply: `${raceLabel(race)} result. ${shown.reply}` };
  }
  if (scope) {
    const only = scope.units[0].code;
    await whatsapp.saveSession(contact.id, STEPS.ACCREDITED, { race, unitCode: only });
    return {
      step: STEPS.ACCREDITED,
      reply: `${raceLabel(race)} result for polling unit ${unitLabel(only)}.\n\n${FIGURES_PROMPT}`,
    };
  }
  if (contact.unitCode) {
    await whatsapp.saveSession(contact.id, STEPS.ACCREDITED, { race, unitCode: contact.unitCode });
    return {
      step: STEPS.ACCREDITED,
      reply: `${raceLabel(race)} result for polling unit ${unitLabel(contact.unitCode)}.\n\n${FIGURES_PROMPT}`,
    };
  }
  /* A staff account, on no roster: the whole country, from the list. */
  const shown = await unitList(contact, { race }, STEPS.UNIT);
  return { ...shown, reply: `${raceLabel(race)} result. ${shown.reply}` };
}

/* Confirming is a tap, never a typed YES. Typing YES, NO or CANCEL still works. */
const CONFIRM_TWO = [{ id: "YES", title: "File it" }, { id: "CANCEL", title: "Cancel" }];
const CONFIRM_THREE = [{ id: "YES", title: "File it" }, { id: "NO", title: "Type figures" }, { id: "CANCEL", title: "Cancel" }];

/* After a unit: the photograph is the one-step way, typing is the other. */
const FIGURES_PROMPT =
  "Send a photograph of the result sheet now and I will read the figures, or type the number of accredited voters (digits only).";

/* One tap files the report without a description. */
const FILE_NOW = [{ id: "SKIP", title: "File it now" }];

const DETAIL_PROMPT =
  "Describe what happened in one message: how many people, what they did, and when. You can send a photograph instead, with the description as its caption. Send SKIP to file without a description.";

/**
 * Where is this report or update from? An agent with one unit is not asked;
 * anybody holding more, or a coordinator over an area, is.
 */
async function askWhere(contact, extra, unitStep, detailStep) {
  const scope = await scopeFor(contact);
  let unitCode = null;
  if (scope) {
    if (scope.units.length === 0 && scope.areas.length === 0) {
      await whatsapp.endSession(contact.id);
      return { step: STEPS.IDLE, reply: "No polling unit is assigned to you yet. Speak to your coordinator." };
    }
    if (scope.units.length === 1 && scope.areas.length === 0) unitCode = scope.units[0].code;
  } else {
    unitCode = contact.unitCode ?? null;
  }

  if (!unitCode) {
    const shown = await unitList(contact, extra, unitStep);
    return { ...shown, reply: `Which polling unit is this about? ${shown.reply}` };
  }
  const placed = { ...extra, unitCode };
  if (!detailStep) return fileUpdate(contact, placed);
  await whatsapp.saveSession(contact.id, detailStep, placed);
  return { step: detailStep, reply: DETAIL_PROMPT, buttons: FILE_NOW };
}

/**
 * A situation report, filed as an incident exactly as the agents' app files
 * one: the account sealed, a photograph checked byte by byte, and the room
 * and its alarm told at once.
 */
async function fileReport(contact, draft, { text, mediaId, imageBytes }) {
  const report = draft.report;
  if (!report || !draft.unitCode) return menu(STEPS.IDLE);

  const project = await elections.active();
  if (!project) {
    await whatsapp.endSession(contact.id);
    return { step: STEPS.IDLE, reply: "No election is running, so there is nowhere to send a report yet. If anyone is in danger, call your coordinator now." };
  }

  const detail = String(text ?? "").trim().slice(0, 1500);
  const incidentId = await incidents.create({
    electionId: project.id,
    unitCode: draft.unitCode,
    stateCode: draft.unitCode.slice(0, 2),
    kind: report.label,
    severity: report.urgency ?? "INFO",
    detailSealed: detail ? seal(detail) : null,
    reportedBy: contact.coordinatorId ? null : contact.userId ?? null,
    coordinatorId: contact.coordinatorId ?? null,
  });

  /* Never allowed to cost the report: a photograph that cannot be fetched or
     is not an image is dropped, and the report stands. */
  if (mediaId || imageBytes) {
    try {
      const bytes = imageBytes ?? (await downloadMedia(mediaId));
      const mime = bytes && bytes.length <= 6_000_000 ? sniffImage(bytes) : null;
      if (mime) await media.attach({ incidentId, mime, bytes });
    } catch {
      /* The report is what matters. */
    }
  }

  const critical = report.urgency === "CRITICAL";
  await roomHeard({ project, unitCode: draft.unitCode, incidentId, critical, name: contact.name ?? null });
  await whatsapp.endSession(contact.id);

  return {
    step: STEPS.IDLE,
    filed: true,
    buttons: MAIN_MENU,
    reply: critical
      ? `Report filed for unit ${draft.unitCode}: ${report.label}. The situation room has it now. If anyone is in danger, call your coordinator as well.`
      : `Report filed for unit ${draft.unitCode}: ${report.label}. Thank you. Anything else?`,
  };
}

/**
 * An update on the day, written to the same log the agents' app writes to.
 * The position comes from the last location the agent shared on WhatsApp,
 * if it is recent; a moment that only means something at the unit asks for
 * one when there is none.
 */
async function fileUpdate(contact, draft) {
  const moment = updateStep(draft.update);
  if (!moment || !draft.unitCode) return menu(STEPS.IDLE);

  if (!contact.coordinatorId) {
    await whatsapp.endSession(contact.id);
    return { step: STEPS.IDLE, buttons: MAIN_MENU, reply: "Updates on the day are sent by agents and coordinators on the roster. Anything else?" };
  }

  const project = await elections.active();
  if (!project) {
    await whatsapp.endSession(contact.id);
    return { step: STEPS.IDLE, reply: "No election is running, so there is nowhere to send this yet." };
  }

  const fix = await positions.latestFor(contact.id);
  const fresh = fix && Date.now() - fix.at.getTime() < 30 * 60 * 1000 ? fix : null;

  await unitUpdates.record({
    electionId: project.id,
    unitCode: draft.unitCode,
    coordinatorId: contact.coordinatorId,
    step: moment.type,
    lat: fresh?.lat ?? null,
    lon: fresh?.lon ?? null,
    accuracy: fresh?.accuracy ?? null,
  });
  await roomNoted({ project, unitCode: draft.unitCode, kind: "update.filed", payload: { step: moment.type, name: contact.name ?? null, source: "WHATSAPP" } });
  await whatsapp.endSession(contact.id);

  const pin = moment.needsLocation && !fresh
    ? "\n\nPlease also share your location now: tap the paperclip, then Location, then Send your current location."
    : "";
  return { step: STEPS.IDLE, filed: true, buttons: MAIN_MENU, reply: `Update sent for unit ${draft.unitCode}: ${moment.label}.${pin}` };
}

/* ── WHAT AN AGENT OR COORDINATOR HOLDS ─────────────────────────────────────
   Read from the assignments on every question, never from the conversation,
   so a change made on the roster a minute ago applies to the very next
   message. Staff accounts are not on the roster and are not limited by it. */
async function scopeFor(contact) {
  if (!contact.coordinatorId) return null;
  const { assignments } = await import("./room/assign.js");
  const [units, areas] = await Promise.all([assignments.unitsOf(contact.coordinatorId), assignments.areasOf(contact.coordinatorId)]);
  return { units, areas };
}

/**
 * Hello by name, with the unit or area they file for (lib/whatsapp-greeting.js).
 * A failed lookup never costs them the menu: they get the plain question.
 */
async function greet(contact) {
  try {
    if (contact.coordinatorId) {
      const [person, scope] = await Promise.all([coordinators.byId(contact.coordinatorId), scopeFor(contact)]);
      return greetingFor({ name: person?.name ?? contact.name, units: scope?.units ?? [], areas: scope?.areas ?? [] });
    }
    if (contact.userId) {
      return greetingFor({ name: contact.name, staff: true });
    }
  } catch {
    /* fall through */
  }
  return "What would you like to send?";
}

async function mayFileHere(contact, unitCode) {
  if (!contact.coordinatorId) return true;
  const { assignments } = await import("./room/assign.js");
  return assignments.mayFile(contact.coordinatorId, unitCode);
}

/* ══════════════════════════════════════════════════════════════════════════
   CHOOSING THE POLLING UNIT, FROM A LIST

   See lib/whatsapp-places.js. Anybody who holds more than one polling unit
   is shown their places by name, level by level, and picks; a typed code
   still works. Every choice, picked or typed, is checked against INEC's
   register and against what this person holds before anything is filed.
   ══════════════════════════════════════════════════════════════════════════ */

/** The list at one place, saved as where this person is in it. */
async function unitList(contact, draft, step, code = null, page = 0) {
  const scope = await scopeFor(contact);
  const ground = groundOfScope(scope);
  const start = startOf(ground) ?? "";
  const at = code ?? draft.pickAt ?? start;
  let filed = new Set();
  if (draft.race) {
    try {
      const project = await elections.active();
      if (project) filed = new Set(await results.filedUnder(project.id, draft.race, at));
    } catch {
      /* The ticks are a help, not a gate. */
    }
  }
  const shown = listAt(at, ground, { page, filed, start, counting: Boolean(draft.race) });
  await whatsapp.saveSession(contact.id, step, { ...draft, pickAt: at });
  if (!shown.list.rows.length) {
    return { step: STEPS.IDLE, reply: "No polling unit is assigned to you yet. Speak to your coordinator." };
  }
  return { step, reply: shown.body, list: shown.list };
}

/** The one unit a person holds, or null if they hold more or none. */
async function singleUnit(contact) {
  const scope = await scopeFor(contact);
  if (!scope) return contact.unitCode ?? null;
  return scope.units.length === 1 && scope.areas.length === 0 ? scope.units[0].code : null;
}

/**
 * What was sent at a unit step: a list choice, a typed code, or the words of
 * a row typed by hand. `{ code }` when a unit has been settled on, otherwise
 * `{ answer }` to send back (the next list, or why that was refused).
 */
async function pickUnit(contact, draft, step, text) {
  const pick = readPick(text);
  if (pick && levelOf(pick.code) !== "pu") {
    return { answer: await unitList(contact, draft, step, pick.code, pick.page) };
  }

  let at = parseUnitCode(pick ? pick.code : text);

  /* A row's words typed by hand ("003 Eziama Square"), or just its number
     ("3"), from the list they were last shown. */
  if (!at && draft.pickAt != null && levelOf(draft.pickAt) === "ward") {
    const typed = String(text ?? "").trim().toLowerCase();
    const number = /^\d{1,3}$/.test(typed) ? typed.padStart(3, "0") : typed.split(/\s+/)[0];
    const candidate = `${draft.pickAt}/${number}`;
    if (/^\d{3}$/.test(number) && isRealUnit(candidate)) at = parseUnitCode(candidate);
  }

  if (!at) {
    const shown = await unitList(contact, draft, step);
    return { answer: { ...shown, reply: `That is not a polling unit I can find. ${shown.reply}` } };
  }
  if (!isRealUnit(at.code)) {
    const shown = await unitList(contact, draft, step);
    return { answer: { ...shown, reply: `INEC lists no polling unit ${at.code}. Check the code on the sheet, or choose from the list.` } };
  }
  if (!(await mayFileHere(contact, at.code))) {
    const shown = await unitList(contact, draft, step);
    return { answer: { ...shown, reply: `Polling unit ${unitLabel(at.code)} is not assigned to you. Choose one of yours from the list.` } };
  }
  return { code: at.code };
}

/**
 * Send to Data Bank after the reply, without the host freezing the send.
 *
 * Inside a request, `after()` keeps the instance alive until the send settles;
 * on a serverless host a bare background promise is frozen the moment the
 * webhook answers Meta, which lost the figures without a trace. Outside a
 * request (a script, a test) `after()` throws, and the plain background send
 * is used instead.
 */
function keepSending(input) {
  try {
    after(() => sendToDataBank(input).catch(() => {}));
  } catch {
    forwardToDataBank(input);
  }
}

async function commit(contact, draft) {
  if (contact.status !== "VERIFIED" || (!contact.userId && !contact.coordinatorId)) {
    await whatsapp.saveSession(contact.id, STEPS.DONE, { ...draft, held: true });
    return {
      step: STEPS.DONE,
      held: true,
      reply: "Thank you. Your figures are with the desk and are waiting for an officer to confirm who you are before they are counted. You will get a message when that is done.",
    };
  }

  /* ── THE SHAPE OF A VOTE RECORD IS NOT OURS TO CHOOSE ───────────────────
     Returns are stored keyed by party, {"APC": 34, "PDP": 30, ...}, and 485
     of them already are. Filing an array here produced rows the rest of the
     product could not read: the same column held two shapes, and everything
     downstream had to guess which. The conversation collects figures in party
     order because that is the order it asks in; it converts before it writes. */
  const ordered = draft.votes ?? [];
  const votes = {};
  for (const [index, party] of parties.entries()) votes[party.id] = ordered[index] ?? 0;
  const spare = ordered[parties.length] ?? 0;
  if (spare > 0) votes.OTH = spare;

  const registered = draft.registered ?? draft.accredited;
  const at = parseUnitCode(draft.unitCode);

  const screening = screenReturn({
    unitCode: draft.unitCode,
    registered,
    accredited: draft.accredited,
    rejected: draft.rejected,
    votes: ordered,
  });

  /* The newest position from this coordinator rides along with the return, so
     the filing carries a fix even though it arrived over a channel that has
     no idea what a GPS reading is. */
  const fix = await positions.latestFor(contact.id);

  /* A message has no reader and no cookie, so it files into whatever election
     is actually running. Refusing beats guessing: filing a governorship return
     into a closed presidential project is not a small mistake. */
  const project = await elections.active();
  if (!project) {
    /* An object, like every other answer: a bare string here was spread
       into the outcome character by character and the agent got no reply. */
    return {
      step: STEPS.CONFIRM,
      reply: "No election is running at the moment, so this return has nowhere to go. Your situation room needs to start a project first.",
    };
  }

  /* ── THE BALLOT IT WAS FILED FOR, AND ONLY THAT ONE ─────────────────────
     Chosen with a button at the start of the conversation. Each ballot is
     stored in its own table (results_presidential, results_senate,
     results_representatives), so this one value decides which. A draft from
     before the buttons existed carries none and files as the project's
     headline contest, as it always did. */
  const race = draft.race ?? defaultRace(project);

  /* ── AN AGENT FILES ONLY FOR THE UNIT ASSIGNED TO THEM ──────────────────
     The same question the agent app asks before it files, asked of storage
     at the moment of filing: a unit reassigned a minute ago is refused
     whatever the conversation thought, and a second agent's differing
     figures go to the verification desk rather than becoming a result. */
  let agent = null;
  if (contact.coordinatorId) {
    agent = await coordinators.byId(contact.coordinatorId);
    if (!agent?.canFile) {
      await whatsapp.endSession(contact.id);
      return {
        step: STEPS.IDLE,
        reply: "Your account is not able to file right now, so nothing was filed. Speak to your coordinator.",
      };
    }
    const gate = await agentMayFile({
      person: agent,
      project,
      race,
      unitCode: draft.unitCode,
      figures: { accredited: draft.accredited, rejected: draft.rejected, votes },
    });
    if (!gate.allow) {
      await whatsapp.endSession(contact.id);
      return { step: STEPS.IDLE, reply: gate.error };
    }
  }

  /* ── WHICH BALLOT PAPER THIS IS ─────────────────────────────────────────
     The conversation never asks, because a step that asks costs a round trip
     to a phone on a rural signal for an answer that is the same all evening.
     It files into the project's headline contest — the one the day is named
     after — which is the only position a project is guaranteed to hold. An
     agent who has counted five ballots files the other four on the screen,
     where picking a position costs a tap and nothing else. */
  /* The unit registers itself as its return arrives, which is what makes the
     ward, local government and state totals fill in behind it without anybody
     maintaining a list. Done here rather than earlier because the registry is
     keyed by (election, code) and the project is not known until above. */
  await units.register({
    electionId: project.id,
    code: draft.unitCode,
    registered,
    repName: draft.repName ?? null,
    source: "WHATSAPP",
  });

  await roomSaw({ project, race, unitCode: draft.unitCode, cause: "Result filed over WhatsApp" });

  await results.file({
    electionId: project.id,
    race,
    unitCode: draft.unitCode,
    stateCode: contact.stateCode ?? at?.stateCode ?? draft.unitCode.slice(0, 2),
    registered,
    accredited: draft.accredited,
    rejected: draft.rejected,
    votes,
    note: draft.fromSheet ? "Filed over WhatsApp, read from the sheet" : "Filed over WhatsApp",
    /* Exactly one of the pair, which the database enforces: an agent is not
       in `users`, so their filing hangs off `coordinator_id` instead. */
    submittedBy: agent ? null : contact.userId,
    coordinatorId: agent ? agent.id : null,
    source: "WHATSAPP",
    repName: draft.repName ?? null,
    /* Null where no sheet was compared, which the desk must be able to tell
       apart from a sheet that was compared and agreed. A return that reaches
       this line having disagreed with its photograph does not exist: reconcile
       sends those back rather than forward. */
    sheetMatch: draft.sheetMatch ?? null,
    position: fix ? { lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy, distance: fix.distance } : null,
  });

  /* What the reader proposed is marked accepted against what was filed, so the
     difference between machine and human stays on the record. */
  if (draft.readId) {
    await sheetReads.accept(draft.readId, {
      accredited: draft.accredited,
      rejected: draft.rejected,
      votes: ordered,
    });
  }

  await whatsapp.endSession(contact.id);

  /* ── AND ON TO THE HUB ──────────────────────────────────────────────────
     The webhook already forwards the raw message the moment it lands. This is
     a different thing and both are needed: the message is what arrived, and
     these are the figures a six-turn conversation resolved it into. A hub
     holding only the messages would hold the evidence and not the count.

     ── THE CHANNEL TRAVELS WITH IT ──────────────────────────────────────
     Marked WHATSAPP rather than left to be inferred. Data Bank caps WhatsApp
     at a trust ceiling of 62 — Meta strips EXIF, and a location arrives as a
     bare pin with no accuracy radius and no device attestation — and a figure
     that arrived this way must never be weighed downstream as though it came
     from an attested device. See SOURCES in that project's lib/taxonomy.js.

     Never awaited, like every other call site: an agent on a failing rural
     signal must not wait on a hub to finish filing. See lib/databank.js. */
  keepSending({
    kind: KIND.RESULT_FIGURES,
    externalId: `poll360:result:${project.id}:${race}:${draft.unitCode}`,
    sender: contact.phone ?? null,
    /* ── NO HASH ON THIS PATH, AND THAT IS STATED ─────────────────────
       A sheet sent over WhatsApp is read and matched, but the draft the
       conversation carries between turns holds the *reading* — parsed
       figures, a match record, a reader id — and never the bytes, so there
       is nothing here to hash. An empty list is the honest answer; inventing
       a field that is always undefined is how the pairing came to be broken
       everywhere else in this product. See app/field/actions.js. */
    mediaHashes: [],
    payload: {
      unitCode: draft.unitCode,
      stateCode: contact.stateCode ?? at?.stateCode ?? draft.unitCode.slice(0, 2),
      race,
      electionId: project.id,
      registered,
      accredited: draft.accredited,
      rejected: draft.rejected,
      votes,
      channel: "WHATSAPP",
      /* Whether the agent typed these or a reader pulled them off a
         photograph they sent. The bot knows; nothing downstream can tell
         without being told. */
      readBy: draft.fromSheet ? "MACHINE" : "HUMAN",
      position: fix
        ? { lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy, distance: fix.distance }
        : null,
      flags: screening?.flags ?? [],
      filedAt: new Date().toISOString(),
    },
  });

  const flagged = screening?.flags?.length ?? 0;
  return {
    step: STEPS.DONE,
    filed: true,
    flags: screening?.flags ?? [],
    buttons: MAIN_MENU,
    reply: flagged
      ? `${raceLabel(race)} result filed for unit ${draft.unitCode}. The desk has been asked to look at it, so somebody may call you to check a figure. That is routine.`
      : `${raceLabel(race)} result filed for unit ${draft.unitCode}. Thank you. Anything else?`,
  };
}

async function statusFor(contact) {
  if (!contact.unitCode) {
    return "Your number is not yet tied to a polling unit. Send RESULT and the desk will match you up.";
  }
  const running = await elections.active();
  if (!running) return "No election is running at the moment.";
  const filed = await results.forUnit(contact.unitCode, running.id, defaultRace(running));
  if (!filed) return `Nothing filed yet for unit ${contact.unitCode}. Send RESULT to file now.`;
  return `Unit ${contact.unitCode} was filed and is marked ${String(filed.status).toLowerCase()}.`;
}

export { HELP };
