import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MAIN_MENU, REPORT_LIST, RESULT_RACES, UPDATE_LIST, alias, plainFallback, shapeMessage } from "../lib/whatsapp-message.js";

/** The buttons agents see, inside the limits Meta enforces. */
describe("the buttons", () => {
  it("opens on three: upload results, situation report, updates", () => {
    assert.deepEqual(MAIN_MENU.map((button) => button.title), ["Upload results", "Situation report", "Updates"]);
  });

  it("asks which ballot a result is for: presidential, senate or House", () => {
    assert.deepEqual(RESULT_RACES.map((option) => option.race), ["PRESIDENTIAL", "SENATE", "REPRESENTATIVES"]);
  });

  it("keeps every button and list inside Meta's limits", () => {
    for (const set of [MAIN_MENU, RESULT_RACES]) {
      assert.ok(set.length <= 3);
      for (const button of set) assert.ok(button.title.length <= 20, button.title);
    }
    for (const list of [REPORT_LIST, UPDATE_LIST]) {
      assert.ok(list.rows.length <= 10);
      for (const row of list.rows) {
        assert.ok(row.title.length <= 24, row.title);
        assert.ok(!row.description || row.description.length <= 72, row.description);
      }
    }
  });
});

describe("the message sent to Meta", () => {
  it("is reply buttons when there are buttons", () => {
    const out = shapeMessage("What would you like to send?", { buttons: MAIN_MENU });
    assert.equal(out.type, "interactive");
    assert.equal(out.interactive.type, "button");
    assert.equal(out.interactive.action.buttons[0].reply.id, "MENU_RESULT");
  });

  it("is a list when there is a list", () => {
    const out = shapeMessage("What is happening?", { list: REPORT_LIST });
    assert.equal(out.interactive.type, "list");
    assert.equal(out.interactive.action.sections[0].rows.length, REPORT_LIST.rows.length);
  });

  it("is plain text otherwise, and the fallback spells the choices out", () => {
    assert.equal(shapeMessage("Thank you.").type, "text");
    assert.match(plainFallback("Choose", { buttons: RESULT_RACES }), /Senate/);
  });
});

describe("words typed by hand", () => {
  it("are read as the button they name", () => {
    assert.equal(alias("upload results"), "MENU_RESULT");
    assert.equal(alias("Senate"), "RACE_SENATE");
    assert.equal(alias("house of representatives"), "RACE_REPRESENTATIVES");
    assert.equal(alias("situation report"), "MENU_REPORT");
    assert.equal(alias("120"), "120");
  });
});
