/**
 * Who is leading in each seat, from the polling-unit returns.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  WHY A SENATE COMMAND CANNOT BE A PRESIDENTIAL ONE WITH A NEW TITLE
 *
 *  A presidential race is one contest: every vote in the country goes into
 *  one total, and the board that matters is that total. A senate election is
 *  109 separate contests and the House is 360. Adding the votes for a party
 *  across all of them gives a number nobody is elected by. What a senate or
 *  House room needs to see is each seat: who is leading, by how much, on how
 *  many units, and so how many seats each party is ahead in.
 *
 *  A district or a constituency is a list of local governments, and every
 *  return names its LGA in the first five characters of its unit code. So a
 *  seat's figure is the sum of its LGAs' figures, done here, in a function
 *  that touches no database and is tested on its own.
 *
 *  ── THE FIVE LGAs THAT BELONG TO TWO SEATS ──────────────────────────────
 *  A handful of local governments are split between two House constituencies
 *  along ward lines that no file in this repository records. A return from
 *  one of them cannot be placed in a seat honestly, so it is counted as
 *  "cannot be placed" and shown as such, never guessed into either.
 * ══════════════════════════════════════════════════════════════════════════
 */

/** LGAs that sit in more than one of the given seats. */
export function sharedLgas(seats) {
  const seen = new Map();
  for (const seat of seats) for (const lga of seat.lgas ?? []) seen.set(lga, (seen.get(lga) ?? 0) + 1);
  return new Set([...seen].filter(([, count]) => count > 1).map(([lga]) => lga));
}

/**
 * Build the board.
 *
 *   byLga          { "08/03": { units, votes: { APC: 120, PDP: 98 } }, ... }
 *   seats          [{ key, name, state, stateName, lgas: ["08/03", ...] }]
 *   territoryLgas  optional list of LGA codes the viewer holds; seats with
 *                  none of them are left off the board
 *
 * Returns { seats, tally, reported, total, unplaced }, seats ordered by
 * state then name, tally ordered by seats led.
 */
export function buildSeatBoard({ byLga = {}, seats = [], territoryLgas = null }) {
  const shared = sharedLgas(seats);
  const held = territoryLgas?.length ? new Set(territoryLgas) : null;
  const inView = held ? seats.filter((seat) => seat.lgas.some((lga) => held.has(lga))) : seats;

  let unplaced = 0;
  for (const lga of shared) {
    if (held && !held.has(lga)) continue;
    unplaced += byLga[lga]?.units ?? 0;
  }

  const rows = inView.map((seat) => {
    const votes = {};
    let units = 0;
    for (const lga of seat.lgas) {
      if (shared.has(lga)) continue;
      const here = byLga[lga];
      if (!here) continue;
      units += here.units ?? 0;
      for (const [party, count] of Object.entries(here.votes ?? {})) votes[party] = (votes[party] ?? 0) + Number(count ?? 0);
    }
    const ranked = Object.entries(votes)
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const cast = ranked.reduce((sum, [, count]) => sum + count, 0);
    const [first, second] = ranked;
    const tied = Boolean(first && second && first[1] === second[1]);
    return {
      key: seat.key,
      name: seat.name,
      state: seat.state,
      stateName: seat.stateName,
      units,
      cast,
      leader: first && !tied ? { party: first[0], votes: first[1], share: cast ? first[1] / cast : 0 } : null,
      runnerUp: second ? { party: second[0], votes: second[1] } : null,
      margin: first ? first[1] - (second?.[1] ?? 0) : 0,
      status: !units ? "NO_RETURNS" : tied ? "TIED" : first ? "LEADING" : "NO_VOTES",
      hasSharedLga: seat.lgas.some((lga) => shared.has(lga)),
    };
  });

  rows.sort((a, b) => String(a.stateName).localeCompare(String(b.stateName)) || a.name.localeCompare(b.name));

  const led = {};
  for (const row of rows) if (row.leader) led[row.leader.party] = (led[row.leader.party] ?? 0) + 1;
  const tally = Object.entries(led)
    .map(([party, count]) => ({ party, seats: count }))
    .sort((a, b) => b.seats - a.seats || a.party.localeCompare(b.party));

  return {
    seats: rows,
    tally,
    reported: rows.filter((row) => row.units > 0).length,
    total: rows.length,
    unplaced,
  };
}
