import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildSeatBoard, sharedLgas } from "../lib/seat-board.js";

/** Who is leading in each senate district or House constituency. */
const SEATS = [
  { key: "08/a", name: "Alpha", state: "08", stateName: "Katsina", lgas: ["08/01", "08/02"] },
  { key: "08/b", name: "Bravo", state: "08", stateName: "Katsina", lgas: ["08/03", "08/09"] },
  { key: "08/c", name: "Charlie", state: "08", stateName: "Katsina", lgas: ["08/04", "08/09"] },
];

describe("a seat is the sum of its local governments", () => {
  it("adds each seat's LGAs and names the leader, the runner-up and the margin", () => {
    const board = buildSeatBoard({
      seats: SEATS,
      byLga: {
        "08/01": { units: 3, votes: { APC: 100, PDP: 80 } },
        "08/02": { units: 2, votes: { APC: 10, PDP: 50 } },
      },
    });
    const alpha = board.seats.find((seat) => seat.key === "08/a");
    assert.equal(alpha.units, 5);
    assert.deepEqual(alpha.leader.party, "PDP");
    assert.equal(alpha.leader.votes, 130);
    assert.equal(alpha.runnerUp.party, "APC");
    assert.equal(alpha.margin, 20);
    assert.equal(alpha.status, "LEADING");
    assert.deepEqual(board.tally, [{ party: "PDP", seats: 1 }]);
    assert.equal(board.reported, 1);
    assert.equal(board.total, 3);
  });

  it("says no returns rather than inventing a leader", () => {
    const board = buildSeatBoard({ seats: SEATS, byLga: {} });
    assert.ok(board.seats.every((seat) => seat.status === "NO_RETURNS" && seat.leader === null));
    assert.deepEqual(board.tally, []);
  });

  it("calls a level seat tied and gives it to nobody", () => {
    const board = buildSeatBoard({ seats: SEATS, byLga: { "08/03": { units: 1, votes: { APC: 40, LP: 40 } } } });
    const bravo = board.seats.find((seat) => seat.key === "08/b");
    assert.equal(bravo.status, "TIED");
    assert.equal(bravo.leader, null);
    assert.deepEqual(board.tally, []);
  });
});

describe("a local government split between two seats", () => {
  it("is found", () => {
    assert.deepEqual([...sharedLgas(SEATS)], ["08/09"]);
  });

  it("is counted as cannot be placed, and never guessed into either seat", () => {
    const board = buildSeatBoard({ seats: SEATS, byLga: { "08/09": { units: 4, votes: { APC: 999 } } } });
    assert.equal(board.unplaced, 4);
    for (const key of ["08/b", "08/c"]) {
      const seat = board.seats.find((row) => row.key === key);
      assert.equal(seat.units, 0);
      assert.equal(seat.hasSharedLga, true);
    }
  });
});

describe("a room that holds part of the country", () => {
  it("shows only the seats inside its ground", () => {
    const board = buildSeatBoard({ seats: SEATS, byLga: {}, territoryLgas: ["08/01"] });
    assert.deepEqual(board.seats.map((seat) => seat.key), ["08/a"]);
  });
});
