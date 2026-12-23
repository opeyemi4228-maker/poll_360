import { Badge, Card, Empty } from "@/components/dash/DashCard";
import { partyById } from "@/lib/party-register";
import { formatNumber } from "@/lib/utils";

/**
 * Seat by seat, for a senate or House Command.
 *
 * Built by lib/seat-board.js from the returns filed for this ballot alone.
 * "Leading" is all it ever says: these are counts from the units that have
 * reported, not declarations, and a seat is only won when INEC declares it.
 */
const colour = (party) => partyById(party)?.token ?? "var(--color-dash-muted)";

export default function SeatBoard({ board, raceLabel, seatWord }) {
  const { seats, tally, reported, total, unplaced } = board;
  const plural = `${seatWord}s`;
  return (
    <Card
      className="mb-4"
      title={`${raceLabel}: who is leading in each ${seatWord}`}
      subtitle={`${formatNumber(reported)} of ${formatNumber(total)} ${plural} have returns. Leading means ahead on the units reported so far, not declared.`}
    >
      {tally.length > 0 ? (
        <div className="mb-4 flex flex-wrap gap-2" aria-label={`${plural} led by party`}>
          {tally.map((row) => (
            <span key={row.party} className="inline-flex items-center gap-2 rounded-dash-sm border border-dash-line bg-white px-3 py-1.5 text-[0.8125rem]">
              <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: colour(row.party) }} />
              <b className="text-dash-ink">{row.party}</b>
              <span className="tabular-nums text-dash-muted">leading in {formatNumber(row.seats)}</span>
            </span>
          ))}
        </div>
      ) : null}

      {unplaced > 0 && (
        <p className="mb-3 text-[0.75rem] text-dash-muted">
          {formatNumber(unplaced)} unit{unplaced === 1 ? "" : "s"} reported from local governments split between two {plural}. They are counted in the totals but not placed in a {seatWord}, because the ward lines that divide them are not on file.
        </p>
      )}

      {seats.length === 0 ? (
        <Empty>No {plural} fall inside the ground this room holds.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[0.8125rem]">
            <thead className="text-[0.6875rem] font-semibold tracking-wide text-dash-muted uppercase">
              <tr className="border-b border-dash-line">
                <th className="py-2 pr-3">{seatWord.charAt(0).toUpperCase() + seatWord.slice(1)}</th>
                <th className="py-2 pr-3">State</th>
                <th className="py-2 pr-3 text-right">Units</th>
                <th className="py-2 pr-3">Leading</th>
                <th className="py-2 pr-3">Next</th>
                <th className="py-2 text-right">Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dash-line">
              {seats.map((seat) => (
                <tr key={seat.key}>
                  <td className="py-2 pr-3 font-semibold text-dash-ink">{seat.name}{seat.hasSharedLga ? <span className="ml-1 text-dash-muted" title="Part of this seat shares a local government with another">*</span> : null}</td>
                  <td className="py-2 pr-3 text-dash-muted">{seat.stateName}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(seat.units)}</td>
                  <td className="py-2 pr-3">
                    {seat.status === "LEADING" ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: colour(seat.leader.party) }} />
                        <b className="text-dash-ink">{seat.leader.party}</b>
                        <span className="tabular-nums text-dash-muted">{formatNumber(seat.leader.votes)} · {Math.round(seat.leader.share * 100)}%</span>
                      </span>
                    ) : seat.status === "TIED" ? (
                      <Badge tone="warn">Tied</Badge>
                    ) : (
                      <span className="text-dash-muted">No returns yet</span>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-dash-muted">{seat.runnerUp ? `${seat.runnerUp.party} ${formatNumber(seat.runnerUp.votes)}` : "—"}</td>
                  <td className="py-2 text-right tabular-nums">{seat.status === "LEADING" ? formatNumber(seat.margin) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
