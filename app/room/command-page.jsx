import { redirect } from "next/navigation";

import RoomScreen from "./screen";
import { COMMANDS } from "@/components/room/CommandBar";
import { viewing } from "@/lib/viewing";

/**
 * One Command per ballot: the same room, fixed to presidential, senate or
 * House, opening on its Command view.
 *
 * ── ONE ROOM, THREE ADDRESSES, NOT THREE ROOMS ─────────────────────────────
 * A copy of the room per contest would be three sets of queries to keep in
 * step and three places for one of them to go wrong. This sets the contest
 * and nothing else; every figure on the page is still narrowed by the
 * account's ground exactly as /room is, and read only from that ballot's
 * own table.
 *
 * An account pinned to one contest is sent to its own Command if it opens
 * another's address, because the others are not its to read.
 */
export async function CommandPage({ race, path }) {
  const view = await viewing(path);
  if (view.pinned && view.race !== race) {
    redirect(COMMANDS.find((command) => command.race === view.race)?.href ?? "/room");
  }
  return <RoomScreen view={{ ...view, race }} command={race} landing="command" />;
}
