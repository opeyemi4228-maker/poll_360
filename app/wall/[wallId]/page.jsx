import { notFound } from "next/navigation";

import DisplayBoard from "@/components/room/DisplayBoard";
import { elections } from "@/lib/elections";
import { loadDisplay } from "@/lib/room/display";
import { viewFrom, viewFromPanels } from "@/lib/room/display-panels";
import { isRace, raceLabel } from "@/lib/races";
import { walls } from "@/lib/room/store";
import { withinProject } from "@/lib/room/access";

export const metadata = { title: "Video wall", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * A screen on the wall that has no account of its own.
 *
 * It signs in with the key in its own address, which the Super Admin made
 * for that one display, and it can do nothing but show what it was set to
 * show. A wrong or missing key is "not found".
 *
 * It draws with the same board and reads with the same loader as the room's
 * own displays (/room/display), so a corridor television and the projector
 * above the Director never show two different counts. It reads the whole
 * project: there is no account here to narrow it.
 */
export default async function WallPage({ params, searchParams }) {
  const { wallId } = await params;
  const key = (await searchParams)?.key;
  const wall = await walls.open(String(wallId), Array.isArray(key) ? key[0] : key);
  if (!wall) notFound();

  const project = wall.layout.electionId ? await elections.get(wall.layout.electionId) : null;
  const race = isRace(wall.layout.race) ? wall.layout.race : null;
  if (!project || !race) {
    return (
      <main className="display dash flex h-dvh items-center justify-center bg-dash-sheet p-[3rem]">
        <p className="max-w-[46rem] rounded-[1.125rem] border border-dash-line bg-dash-card px-[2.5rem] py-[2rem] text-center text-[1.6rem] leading-relaxed text-dash-ink shadow-e2">
          This screen is not set to an election. Ask the Super Admin to set it up again.
        </p>
      </main>
    );
  }

  /* Screens made before views existed stored a list of panels; they open
     the nearest view. */
  const stored = wall.layout.panels ?? [];
  const view = wall.layout.view ? viewFrom(wall.layout.view) : viewFromPanels(stored);

  const data = await loadDisplay({ view, project, race, ground: withinProject(null, project) });

  return (
    <DisplayBoard
      title={`${project.title} · ${raceLabel(race)}`}
      name={wall.name}
      view={view}
      data={data}
      clock={wall.layout.clock ?? stored.includes("clock")}
      refreshSeconds={4}
    />
  );
}
