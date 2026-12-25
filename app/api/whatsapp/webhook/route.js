import { createHmac, timingSafeEqual } from "node:crypto";

import { after } from "next/server";

import { handleInbound } from "@/lib/whatsapp-bot";
/* Everything that arrives by phone is also delivered to the hub that seals,
   classifies and routes it. Off Meta's path, but not fire-and-forget: see the
   note at the call site. */
import { KIND as DUMP_KIND, sendToDataBank } from "@/lib/databank";

import { whatsapp } from "@/lib/db";
import { SENDER, WAITING_REPLY, whoIsSending } from "@/lib/whatsapp-gate";
import { plainFallback, shapeMessage } from "@/lib/whatsapp-message";

/**
 * The WhatsApp Cloud API webhook.
 *
 * ── TWO JOBS, AND THE SECOND ONE IS THE SECURITY BOUNDARY ──────────────────
 * GET answers Meta's subscription challenge once, at setup. POST receives
 * every message thereafter, and it is a public URL: anybody who finds it can
 * post whatever they like at it. So the signature is checked before the body
 * is trusted for anything, using the app secret only Meta and this server
 * hold, and compared in constant time so the comparison itself leaks nothing.
 *
 * ── AND IT ALWAYS ANSWERS 200 ──────────────────────────────────────────────
 * Once a delivery is authentic, this returns 200 even if handling it fails.
 * Meta retries a non-200 with backoff and eventually disables the webhook, so
 * a bug in one message must not cost the channel every message after it. The
 * failure is recorded and the delivery is acknowledged.
 * ───────────────────────────────────────────────────────────────────────────
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/* ── WHY THIS ROUTE IS ALLOWED A LONG MINUTE ───────────────────────────────
   Reading a photographed sheet on the server takes seconds rather than
   milliseconds, and more of them on a cold instance, which has to fetch its
   language file before it can read anything at all. The host's default
   ceiling is around ten seconds — under it, and the read is killed halfway
   with nothing to show for the work. This is a ceiling, not a reservation:
   a message with no photograph in it still answers as fast as it ever did. */
export const maxDuration = 60;

/** Meta's one-time subscription handshake. */
export async function GET(request) {
  const params = request.nextUrl.searchParams;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");

  const expected = process.env.WHATSAPP_VERIFY_TOKEN;

  if (!expected) {
    return new Response("WHATSAPP_VERIFY_TOKEN is not set on this server", { status: 503 });
  }

  if (mode === "subscribe" && token && safeEqual(token, expected)) {
    return new Response(challenge ?? "", { status: 200 });
  }

  return new Response("verification failed", { status: 403 });
}

export async function POST(request) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  /* Read once, as text, because the signature is over the exact bytes sent.
     Parsing first and re-serialising would change them and the check would
     fail for reasons that have nothing to do with authenticity. */
  const raw = await request.text();

  if (!secret) return new Response("not configured", { status: 503 });
  if (!verifySignature(raw, request.headers.get("x-hub-signature-256"), secret)) {
    return new Response("bad signature", { status: 401 });
  }

  /* Messages dropped at the gate in this delivery. Only the count is
     logged, never the numbers: a log full of strangers' phone numbers is a
     list nobody should be keeping. */
  let refused = 0;

  try {
    const payload = JSON.parse(raw);

    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value ?? {};
        const profiles = new Map(
          (value.contacts ?? []).map((row) => [row.wa_id, row.profile?.name ?? null])
        );

        for (const message of value.messages ?? []) {
          const phone = message.from;
          const kind = message.type;

          /* ── THE NUMBER IS CHECKED BEFORE ANYTHING ELSE ──────────────────
             The signature above proves Meta sent this, which is what makes
             `from` trustworthy. The first thing done with it is asking whether
             it belongs to a registered, approved person. A number that does
             not is dropped here, whole: nothing stored, no photograph fetched
             or read, nothing forwarded to Data Bank, and no reply, because a
             reply tells a stranger the number is live. See lib/whatsapp-gate.js. */
          const sender = await whoIsSending(phone);

          if (sender.state === SENDER.UNKNOWN) {
            refused += 1;
            continue;
          }

          if (sender.state === SENDER.WAITING) {
            await send(phone, WAITING_REPLY);
            continue;
          }

          /* Only the shapes this bot can act on are unpacked. An unknown type
             is still recorded, so the desk sees that something arrived and
             can ring the agent, rather than the message vanishing. */
          const text =
            kind === "text"
              ? message.text?.body
              : kind === "button"
                ? message.button?.text
                : kind === "interactive"
                  ? /* The id, not the title: the bot's buttons carry ids like
                       RACE_SENATE, which cannot be mistyped or translated. */
                    message.interactive?.button_reply?.id ??
                    message.interactive?.list_reply?.id ??
                    message.interactive?.button_reply?.title ??
                    message.interactive?.list_reply?.title
                  : (message[kind]?.caption ?? "");

          const mediaId = message[kind]?.id ?? null;

          /* A shared location, or a live one. WhatsApp sends the first as a
             one-off and the second as a stream of updates, and both carry the
             same coordinates, so both are banked the same way. */
          const location =
            kind === "location" && message.location
              ? {
                  latitude: Number(message.location.latitude),
                  longitude: Number(message.location.longitude),
                  name: message.location.name ?? null,
                  address: message.location.address ?? null,
                }
              : null;

          const outcome = await handleInbound({
            phone,
            name: profiles.get(phone) ?? null,
            waId: message.id,
            text: text ?? "",
            kind:
              kind === "location"
                ? "location"
                : kind === "image" || kind === "document"
                  ? "image"
                  : "text",
            mediaId,
            location,
            sender: sender.person,
          });

          /* A redelivery of a message already handled: it was answered and
             forwarded the first time, so neither happens again. */
          if (outcome.duplicate) continue;

          /* ── AND ON TO THE HUB ────────────────────────────────────────
             Everything that arrives by phone, whether or not this bot could
             act on it. Data Bank classifies it — a situation report, a figure,
             a registration, or an unknown for a human to look at — which is
             the job it exists to do and one this webhook should not be
             attempting on its own.

             The channel travels with it because it changes what the figure is
             worth downstream: Meta delivers a location as a bare pin with no
             accuracy and strips EXIF from every photograph, so a number that
             arrived this way must never be weighed as though it came from an
             attested device. Sending `channel` at the door is what stops that.

             Not awaited — this webhook has to return 200 quickly or Meta
             retries and eventually drops the channel — but handed to
             `after()` rather than left dangling. On a serverless host an
             un-awaited promise is frozen the moment the 200 goes out, and the
             hub was measured at up to eleven seconds to answer, so a bare
             `void` lost WhatsApp traffic without even reaching the outbox.
             `after()` keeps the instance alive until the send settles, up to
             this route's maxDuration. */
          const forward = {
            kind: DUMP_KIND.MESSAGE,
            externalId: `poll360:wa:${message.id}`,
            sender: phone,
            payload: {
              channel: "WHATSAPP",
              waId: message.id,
              from: phone,
              name: profiles.get(phone) ?? null,
              type: kind,
              text: text ?? "",
              /* The id, not the bytes. Fetching a six-megabyte photograph on
                 the webhook path is the thing that makes Meta time out. The
                 desk pulls it when it opens the message. */
              mediaId,
              location,
              /* What this product made of it, so the hub can see whether the
                 two classifiers agree. */
              handledAs: outcome.kind ?? null,
              /* Passed the gate: a registered, approved person. The kind and
                 the id, so the hub can tie the message to its sender without
                 Poll360 sending any more identity than it already did. */
              registered: { kind: sender.person.kind, id: sender.person.id },
              receivedAt: new Date().toISOString(),
            },
          };
          /* Failures are caught and kept in the outbox inside sendToDataBank;
             this catch only stops an unexpected throw becoming unhandled. */
          after(() => sendToDataBank(forward).catch(() => {}));

          if (outcome.reply) {
            const sent = await send(phone, outcome.reply, outcome);
            /* SENT or FAILED against the reply the bot recorded, so the desk
               and the admin screen see what Meta actually did with it. With no
               token configured `send` says nothing and the reply stays QUEUED,
               which is the truth: it was never sent. */
            if (sent) await whatsapp.markReply(outcome.replyId, sent).catch(() => {});
          }
        }
      }
    }
  } catch (error) {
    /* Acknowledged anyway. See the note at the top: a 500 here costs the
       channel, not just this message. */
    console.error("whatsapp webhook", error);
  }

  if (refused > 0) console.warn(`whatsapp gate: ignored ${refused} message(s) from unregistered numbers`);

  /* 200 for ignored messages too. Anything else and Meta retries them, and
     eventually disables the webhook for everybody. */
  return new Response("ok", { status: 200 });
}

/** Constant time compare of the HMAC Meta signs each delivery with. */
function verifySignature(raw, header, secret) {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(raw, "utf8").digest("hex");
  return safeEqual(header.slice(7), expected);
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  /* Length is compared first because timingSafeEqual throws on a mismatch,
     and a thrown comparison is a failed comparison, not an error. */
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Send a reply.
 *
 * With no access token configured the reply is already recorded as QUEUED by
 * the bot and simply never leaves, which is what makes the whole channel
 * demonstrable end to end without credentials: the desk shows the exact
 * conversation the agent would have had.
 */
async function send(to, body, { buttons = null, list = null } = {}) {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_ID;
  if (!token || !phoneId) return null;

  const post = (message) =>
    fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to, ...message }),
    });

  try {
    let response = await post(shapeMessage(body, { buttons, list }));
    /* A refused button message is resent as plain text, so a formatting
       limit Meta enforces never costs the agent their answer. */
    if (!response.ok && (buttons || list)) {
      await refusal("buttons", response);
      response = await post(shapeMessage(plainFallback(body, { buttons, list })));
    }
    if (response.ok) return "SENT";
    await refusal("reply", response);
    return "FAILED";
  } catch (error) {
    console.error("whatsapp send", error);
    return "FAILED";
  }
}

/* Meta says why it refused (an expired token, a number outside the 24 hour
   window, a malformed button) in the body. A refusal used to be dropped
   without a word, so the only sign was an agent saying the bot went quiet. */
async function refusal(what, response) {
  const reason = await response.text().catch(() => "");
  console.error(`whatsapp ${what} refused: ${response.status} ${reason.slice(0, 300)}`);
}
