import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { SENDER, judge, spellings } from "../lib/whatsapp-gate.js";

/**
 * Only a registered, approved number gets past the WhatsApp door.
 *
 * The rule itself is pure and tested here without a database. The last block
 * reads the webhook's source to hold the order in place: the number must be
 * checked before the message is stored, read, forwarded or answered.
 */

const agent = (over = {}) => ({ id: "c1", name: "Ada Obi", unit_code: "08-03-07-012", state_code: "08", status: "ACTIVE", disabled_at: null, ...over });
const staff = (over = {}) => ({ id: "u1", name: "Desk Officer", status: "ACTIVE", disabled_at: null, ...over });

describe("finding a number however it was stored", () => {
  it("writes the WhatsApp form in every common spelling", () => {
    const forms = spellings("2348031234567");
    for (const form of ["2348031234567", "+2348031234567", "08031234567", "8031234567", "+234 803 123 4567", "0803 123 4567"]) {
      assert.ok(forms.includes(form), form);
    }
  });

  it("gives nothing to look up for an empty sender", () => {
    assert.deepEqual(spellings(""), []);
    assert.deepEqual(spellings(null), []);
  });
});

describe("who may pass", () => {
  it("lets an approved agent through, with their unit", () => {
    const out = judge({ agent: agent() });
    assert.equal(out.state, SENDER.APPROVED);
    assert.equal(out.person.kind, "AGENT");
    assert.equal(out.person.unitCode, "08-03-07-012");
  });

  it("lets an active staff account through", () => {
    assert.equal(judge({ staff: staff() }).state, SENDER.APPROVED);
  });

  it("ignores a number nobody holds", () => {
    assert.deepEqual(judge(), { state: SENDER.UNKNOWN, person: null });
  });

  it("tells a waiting agent they are waiting, and nothing more", () => {
    assert.equal(judge({ agent: agent({ status: "PENDING" }) }).state, SENDER.WAITING);
  });

  it("treats turned down, suspended and switched off exactly like a stranger", () => {
    for (const row of [agent({ status: "DECLINED" }), agent({ status: "SUSPENDED" }), agent({ disabled_at: new Date() })]) {
      assert.equal(judge({ agent: row }).state, SENDER.UNKNOWN);
    }
    assert.equal(judge({ staff: staff({ disabled_at: new Date() }) }).state, SENDER.UNKNOWN);
    assert.equal(judge({ staff: staff({ status: "PENDING" }) }).state, SENDER.UNKNOWN);
  });

  it("prefers the approved agent when a number is on both lists", () => {
    assert.equal(judge({ agent: agent(), staff: staff() }).person.kind, "AGENT");
  });
});

describe("the webhook checks the number first", () => {
  const source = readFileSync(new URL("../app/api/whatsapp/webhook/route.js", import.meta.url), "utf8");
  const loop = source.slice(source.indexOf("for (const message of value.messages"));

  it("asks before handling, forwarding or replying", () => {
    const gate = loop.indexOf("await whoIsSending(");
    assert.ok(gate > 0, "the gate is called inside the message loop");
    for (const later of ["handleInbound(", "sendToDataBank(", "send(phone, outcome.reply"]) {
      assert.ok(loop.indexOf(later) > gate, `${later} comes after the gate`);
    }
  });

  it("skips an unknown number without a reply", () => {
    const branch = loop.slice(loop.indexOf("SENDER.UNKNOWN"), loop.indexOf("SENDER.WAITING"));
    assert.match(branch, /continue;/);
    assert.doesNotMatch(branch, /send\(/);
  });
});
