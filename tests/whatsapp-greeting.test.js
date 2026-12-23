import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { greetingFor, partOfDay } from "../lib/whatsapp-greeting.js";

const noon = new Date("2026-12-23T12:30:00Z"); // 13:30 in Lagos

describe("WhatsApp greeting", () => {
  it("names the part of the day by Lagos time", () => {
    assert.equal(partOfDay(new Date("2026-12-23T07:00:00Z")), "Good morning");
    assert.equal(partOfDay(noon), "Good afternoon");
    assert.equal(partOfDay(new Date("2026-12-23T19:00:00Z")), "Good evening");
  });

  it("greets an LGA coordinator by name and local government", () => {
    const text = greetingFor({ name: "Opeyemi Ojurongbe", areas: [{ type: "LGA", code: "28/06" }], now: noon });
    assert.match(text, /^Good afternoon, Opeyemi Ojurongbe!/);
    assert.match(text, /LGA coordinator for Akure South local government, Ondo State/);
    assert.match(text, /What would you like to send\?$/);
  });

  it("greets an agent with the unit's name, ward and code", () => {
    const text = greetingFor({ name: "Ada", units: [{ code: "28/06/01/001" }], now: noon });
    assert.match(text, /Your polling unit: .+\(28\/06\/01\/001\), .+ ward, Akure South, Ondo State\./);
  });

  it("names a ward and a state", () => {
    assert.match(greetingFor({ name: "A", areas: [{ type: "WARD", code: "28/06/01" }] }), /Ward coordinator for .+ ward, Akure South, Ondo State/);
    assert.match(greetingFor({ name: "A", areas: [{ type: "STATE", code: "28" }] }), /State coordinator for all of Ondo State/);
  });

  it("says plainly when nothing is assigned yet", () => {
    assert.match(greetingFor({ name: "A" }), /no polling unit has been assigned/);
  });

  it("stays within WhatsApp's 1024-character button message", () => {
    const units = Array.from({ length: 40 }, (_, i) => ({ code: `28/06/01/${String(i + 1).padStart(3, "0")}` }));
    assert.ok(greetingFor({ name: "A".repeat(100), units, areas: [{ type: "LGA", code: "28/06" }, { type: "LGA", code: "28/05" }] }).length < 1024);
  });
});

describe("WhatsApp greeting, several wards", () => {
  it("lists every ward with Roman numerals in capitals", () => {
    const areas = ["04/21/01", "04/21/02", "04/21/03", "04/21/04"].map((code) => ({ type: "WARD", code }));
    const text = greetingFor({ name: "Michaella Chialu", areas });
    assert.match(text, /Ward coordinator for Awkuzu I, Awkuzu II, Awkuzu III and Awkuzu IV wards in Oyi, Anambra State\./);
    assert.doesNotMatch(text, / {2,}/);
  });
});
