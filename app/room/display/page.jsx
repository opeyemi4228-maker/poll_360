import DisplayBoard from "@/components/room/DisplayBoard";
import DisplayLauncher from "@/components/room/DisplayLauncher";
import RoomShell from "@/components/room/RoomShell";
import { roomContext } from "@/lib/room/access";
import { loadDisplay } from "@/lib/room/display";
import { DISPLAY_GROUPS, DISPLAY_PRESETS, DISPLAY_VIEWS, TURN_SECONDS, turnNow, turnsFrom, viewFrom, viewFromPanels } from "@/lib/room/display-panels";
import { isRace, raceLabel, RACES } from "@/lib/races";
import { viewing } from "@/lib/viewing";

export const metadata = { title: "Displays", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * The room's displays: what goes on the projectors and the screens on the wall.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  TWO PAGES AT ONE ADDRESS
 *
 *  /room/display                      where a desk sets the screens up: which
 *                                     panels on which projector, and a button
 *                                     that opens each one on its own screen.
 *  /room/display?view=command         one screen. Nothing to press, nothing
 *                                     that scrolls; it keeps itself current.
 *                                     Any of DISPLAY_VIEWS, see
 *                                     lib/room/display-panels.js.
 *  /room/display?cycle=a,b&every=30   one screen taking turns between views.
 *
 *  Opened by a signed-in room account, so every figure is narrowed to that
 *  account's ground exactly as its Commands are, and it hears what arrives
 *  over WhatsApp and the app as soon as the Commands do — they read the same
 *  tables. A screen with no account at all (a television in a corridor) is
 *  still the keyed wall at /wall, which draws with this same board.
 *
 *  `race` picks the Command per screen, so the presidential count can be on
 *  one projector and the senate on the next. An account pinned to one
 *  contest gets that contest whatever the address says.
 * ══════════════════════════════════════════════════════════════════════════
 */
export default async function DisplayPage({ searchParams }) {
  const asked = (await searchParams) ?? {};
  const one = (value) => (Array.isArray(value) ? value[0] : value) ?? "";
  const ctx = await roomContext("/room/display");
  const seen = await viewing("/room/display");
  /* `show` is the address the first version of this page gave out, a list
     of panels; it still opens the nearest view. */
  const opened = Boolean(one(asked.view) || one(asked.show) || one(asked.cycle));
  /* A display taking turns names its views in `cycle`; the one up now is read
     off the clock, so each refresh moves it on when its time is up. */
  const turns = turnsFrom(asked.cycle, asked.every);
  const turn = turns ? turnNow(turns) : 0;
  const view = turns ? turns.views[turn] : one(asked.view) ? viewFrom(one(asked.view)) : viewFromPanels(one(asked.show));
  const wanted = String(one(asked.race)).toUpperCase();
  const race = !seen.pinned && isRace(wanted) ? wanted : seen.race;
  const races = seen.pinned ? RACES.filter((row) => row.id === seen.race) : RACES;

  if (!opened) {
    return (
      <RoomShell ctx={{ ...ctx, race }} title="Displays">
        <DisplayLauncher
          views={DISPLAY_VIEWS}
          groups={DISPLAY_GROUPS}
          seconds={TURN_SECONDS}
          presets={DISPLAY_PRESETS}
          races={races.map((row) => ({ id: row.id, label: row.label }))}
          race={race}
          ready={Boolean(seen.project) && !seen.unresolved}
        />
      </RoomShell>
    );
  }

  if (!seen.project) {
    return <Message>No election is running, so there is nothing to show yet.</Message>;
  }
  if (seen.unresolved) {
    return <Message>This account&apos;s ground no longer names a place. Ask the Super Admin to set it again.</Message>;
  }

  const data = await loadDisplay({
    project: seen.project,
    race,
    ground: ctx.ground,
    territory: seen.territory,
    covers: ctx.covers,
    view,
  });

  return (
    <DisplayBoard
      title={`${seen.project.title} · ${raceLabel(race)}`}
      context={seen.territory ? seen.ground : null}
      name={one(asked.name).slice(0, 40) || null}
      view={view}
      data={data}
      clock={one(asked.clock) !== "0"}
      turns={turns ? { names: turns.views.map((id) => DISPLAY_VIEWS[id].name), at: turn, every: turns.every } : null}
    />
  );
}

function Message({ children }) {
  return (
    <main className="display dash flex h-dvh items-center justify-center bg-dash-sheet p-[3rem]">
      <p className="max-w-[46rem] rounded-[1.125rem] border border-dash-line bg-dash-card px-[2.5rem] py-[2rem] text-center text-[1.6rem] leading-relaxed text-dash-ink shadow-e2">{children}</p>
    </main>
  );
}
