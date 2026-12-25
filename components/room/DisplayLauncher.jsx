"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { ExternalLink, Monitor, Plus, Trash2 } from "lucide-react";

import Button from "@/components/ui/Button";
import { Card } from "@/components/dash/DashCard";
import { viewFromPanels } from "@/lib/room/display-panels";
import { cn } from "@/lib/utils";

/**
 * Where the room puts its displays on its projectors.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ONE COMPUTER, SEVERAL SCREENS
 *
 *  A room usually drives its projectors from one machine with several
 *  outputs. Chrome and Edge can tell a page which screens are attached and
 *  open a window exactly on any of them, once somebody allows it; then each
 *  display is one press of "Open" and one click on the display to fill its
 *  screen. Other browsers cannot place a window, so there the display opens
 *  in a window to drag across — said plainly rather than failing quietly.
 *
 *  The room's choices are kept in this browser, so the machine by the
 *  projectors opens the same set tomorrow without anybody setting it up
 *  again. Nothing here is stored on the server: it is a layout, not a fact.
 * ══════════════════════════════════════════════════════════════════════════
 */

const KEEP = "poll360-displays";

const noop = () => () => {};
/* Where the choices live when the browser keeps nothing (a private window). */
let memory = null;
const readKept = () => {
  try {
    return window.localStorage.getItem(KEEP) ?? memory;
  } catch {
    return memory;
  }
};
const watchKept = (notify) => {
  window.addEventListener(KEEP, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(KEEP, notify);
    window.removeEventListener("storage", notify);
  };
};

const fresh = (presets, race) => presets.map((preset, index) => ({ id: `d${index + 1}`, name: preset.name, view: preset.view, race, screen: index }));

/* A sketch of each view's arrangement, so the choice is made by looking at
   the shape of the screen rather than by reading about it. Dark is the map's
   frame; white are the cards. */
function Sketch({ map, on }) {
  const card = on ? "bg-white/90" : "bg-dash-card border border-dash-line";
  const frame = on ? "bg-white/30" : "bg-dash-ink";
  return (
    <span aria-hidden="true" className="grid h-10 w-[4.5rem] shrink-0 grid-cols-[1fr_0.42fr] grid-rows-[1fr_0.42fr] gap-[2px]">
      <span className={cn("rounded-[2px]", map ? frame : card)} />
      <span className={cn("row-span-2 rounded-[2px]", card)} />
      <span className={cn("rounded-[2px]", card)} />
    </span>
  );
}

export default function DisplayLauncher({ views, groups, presets, races, race, ready, seconds = [20, 30, 60] }) {
  /* The room's choices live in this browser, read through the store React
     provides for exactly that: the server draws the suggestions, and the
     browser swaps in what it kept without a second render pass. */
  const kept = useSyncExternalStore(watchKept, readKept, () => null);
  const displays = useMemo(() => {
    try {
      const rows = JSON.parse(kept ?? "null");
      if (Array.isArray(rows) && rows.length) {
        const known = new Set(races.map((row) => row.id));
        /* Layouts kept before views existed hold a list of panels. */
        return rows.map((row) => ({ ...row, view: views[row.view] ? row.view : viewFromPanels(row.panels), race: known.has(row.race) ? row.race : race }));
      }
    } catch {
      /* Unreadable: start from the suggestions. */
    }
    return fresh(presets, race);
  }, [kept, presets, race, races, views]);
  const [screens, setScreens] = useState(null);
  const [note, setNote] = useState("");
  /* Known only in the browser; the server assumes it can, so the button is
     drawn the same on both sides and the browser corrects it. */
  const placeable = useSyncExternalStore(noop, () => "getScreenDetails" in window, () => true);

  const change = (next) => {
    memory = JSON.stringify(next);
    try {
      window.localStorage.setItem(KEEP, JSON.stringify(next));
    } catch {
      /* Private window: nothing kept. */
    }
    window.dispatchEvent(new Event(KEEP));
  };
  const edit = (id, patch) => change(displays.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  /* Asking needs a press: the browser shows its own question the first time. */
  async function findScreens() {
    try {
      const details = await window.getScreenDetails();
      const list = details.screens.map((screen, index) => ({
        index,
        label: `${screen.isPrimary ? "Main screen" : `Screen ${index + 1}`}${screen.label ? ` · ${screen.label}` : ""} · ${screen.width}×${screen.height}`,
        left: screen.availLeft,
        top: screen.availTop,
        width: screen.availWidth,
        height: screen.availHeight,
      }));
      setScreens(list);
      setNote(list.length > 1 ? `${list.length} screens found.` : "Only one screen is attached. Connect the projectors, then look again.");
      details.addEventListener?.("screenschange", () => findScreens());
    } catch {
      setNote("The browser was not allowed to see the screens. Allow window management for this site in the address bar, then try again.");
    }
  }

  function address(row) {
    /* Taking turns: the chosen view first, then the others in the order picked. */
    const turns = (row.turns ?? []).filter((key) => key !== row.view && views[key]);
    const query = new URLSearchParams(
      turns.length
        ? { cycle: [row.view, ...turns].join(","), every: String(row.every ?? 30), race: row.race, name: row.name }
        : { view: row.view, race: row.race, name: row.name }
    );
    return `/room/display?${query}`;
  }

  function open(row) {
    const screen = screens?.[row.screen] ?? null;
    const shape = screen
      ? `popup,left=${screen.left},top=${screen.top},width=${screen.width},height=${screen.height}`
      : "popup,width=1280,height=720";
    const opened = window.open(address(row), `poll360-display-${row.id}`, shape);
    if (opened && screen) {
      /* Some browsers ignore the position in the features and accept it after. */
      try {
        opened.moveTo(screen.left, screen.top);
        opened.resizeTo(screen.width, screen.height);
      } catch {
        /* Cross-window placement refused: the window is open, drag it. */
      }
    }
    return Boolean(opened);
  }

  function openAll() {
    let blocked = 0;
    for (const row of displays) if (!open(row)) blocked += 1;
    setNote(blocked ? `The browser stopped ${blocked} of them opening. Allow pop-ups for this site, or open those one at a time.` : "Opened. Click each display once, or press F on it, to fill its screen.");
  }

  if (!ready) {
    return (
      <Card title="Displays" className="m-4 lg:m-6">
        <p className="px-6 pb-6 text-[0.9375rem] text-dash-muted">There is no election to show on this account yet, so there is nothing to put on a screen.</p>
      </Card>
    );
  }

  return (
    <div className="space-y-5 p-4 lg:p-6">
      <Card
        title="Put the room on its screens"
        subtitle="Each display fills one projector or wall screen and keeps itself current: results, updates, reports and sheet photographs appear as they arrive, from WhatsApp and the app alike. Nothing on a display can be pressed except to fill the screen."
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="dash" size="sm" type="button" onClick={openAll}>
            <ExternalLink size={15} aria-hidden="true" /> Open every display
          </Button>
          {placeable ? (
            <Button variant="dashOutline" size="sm" type="button" onClick={findScreens}>
              <Monitor size={15} aria-hidden="true" /> Find the screens on this computer
            </Button>
          ) : (
            <p className="text-[0.8125rem] text-dash-muted">This browser cannot place a window on another screen. Each display opens in a window: drag it to its projector, then click it once to fill the screen. Chrome or Edge can place them for you.</p>
          )}
          {note && <p role="status" className="text-[0.8125rem] font-semibold text-dash-ink">{note}</p>}
        </div>
      </Card>

      <ul className="grid gap-4 xl:grid-cols-2">
        {displays.map((row, index) => (
          <li key={row.id}>
            <Card padded={false} className="h-full">
              <div className="space-y-4 p-5 sm:p-6">
                <div className="flex items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-dash-ink text-[0.875rem] font-bold text-white tabular-nums">{index + 1}</span>
                  <input
                    aria-label="Name of this display"
                    value={row.name}
                    maxLength={40}
                    onChange={(event) => edit(row.id, { name: event.target.value })}
                    className="min-w-0 flex-1 rounded-dash-sm border border-dash-line bg-white px-3 py-2 text-[0.9375rem] font-bold text-dash-ink"
                  />
                  <button type="button" onClick={() => change(displays.filter((item) => item.id !== row.id))} className="rounded-dash-sm p-2 text-dash-muted hover:bg-dash-bg hover:text-dash-ink" aria-label={`Remove ${row.name}`}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>

                <fieldset>
                  <legend className="mb-2 text-[0.8125rem] font-semibold text-dash-ink">What it shows</legend>
                  {/* In the groups the room's own tabs use, so a screen is found
                      where its tab would be. */}
                  <div className="space-y-3">
                    {groups.map((group) => (
                      <div key={group.id}>
                        <p className="mb-1.5 text-[0.75rem] font-semibold text-dash-muted">{group.name}</p>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          {group.views.map((key) => {
                            const view = views[key];
                            const on = row.view === key;
                            return (
                              <button
                                key={key}
                                type="button"
                                aria-pressed={on}
                                onClick={() => edit(row.id, { view: key, name: !row.name || Object.values(views).some((item) => item.name === row.name) ? view.name : row.name })}
                                className={cn(
                                  "flex min-w-0 flex-col items-start gap-1.5 rounded-dash-sm border p-2.5 text-left transition-colors",
                                  on ? "border-dash-ink bg-dash-ink text-white" : "border-dash-line bg-white text-dash-ink hover:border-dash-ink/40"
                                )}
                              >
                                <Sketch map={view.map} on={on} />
                                <span className="text-[0.8125rem] leading-tight font-bold">{view.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-[0.8125rem] leading-snug text-dash-muted">{views[row.view]?.says}</p>
                </fieldset>

                {/* One projector, several screens: the display changes over by
                    itself, on the clock, and says which is up. */}
                <fieldset>
                  <legend className="mb-1.5 text-[0.8125rem] font-semibold text-dash-ink">Take turns with</legend>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {Object.entries(views)
                      .filter(([key]) => key !== row.view)
                      .map(([key, view]) => {
                        const on = (row.turns ?? []).includes(key);
                        return (
                          <button
                            key={key}
                            type="button"
                            aria-pressed={on}
                            onClick={() => edit(row.id, { turns: on ? row.turns.filter((item) => item !== key) : [...(row.turns ?? []), key] })}
                            className={cn(
                              "rounded-full border px-2.5 py-1 text-[0.75rem] font-semibold transition-colors",
                              on ? "border-dash-ink bg-dash-ink text-white" : "border-dash-line bg-white text-dash-muted hover:border-dash-ink/40 hover:text-dash-ink"
                            )}
                          >
                            {view.name}
                          </button>
                        );
                      })}
                    {(row.turns ?? []).some((key) => key !== row.view) && (
                      <label className="ml-1 flex items-center gap-1.5 text-[0.75rem] font-semibold text-dash-muted">
                        every
                        <select value={row.every ?? 30} onChange={(event) => edit(row.id, { every: Number(event.target.value) })} className="rounded-dash-sm border border-dash-line bg-white px-2 py-1 text-[0.75rem] font-normal text-dash-ink">
                          {seconds.map((value) => <option key={value} value={value}>{value} seconds</option>)}
                        </select>
                      </label>
                    )}
                  </div>
                  <p className="mt-1.5 text-[0.75rem] text-dash-muted">
                    {(row.turns ?? []).some((key) => key !== row.view) ? "This display changes screen by itself and shows which one is up." : "Leave these off for a display that always shows the same screen."}
                  </p>
                </fieldset>

                <div className="flex flex-wrap items-end gap-3">
                  {races.length > 1 && (
                    <label className="text-[0.8125rem] font-semibold text-dash-ink">
                      Command
                      <select value={row.race} onChange={(event) => edit(row.id, { race: event.target.value })} className="mt-1 block rounded-dash-sm border border-dash-line bg-white px-3 py-2 text-[0.875rem] font-normal">
                        {races.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                      </select>
                    </label>
                  )}
                  {screens && (
                    <label className="text-[0.8125rem] font-semibold text-dash-ink">
                      Screen
                      <select value={row.screen} onChange={(event) => edit(row.id, { screen: Number(event.target.value) })} className="mt-1 block max-w-[18rem] rounded-dash-sm border border-dash-line bg-white px-3 py-2 text-[0.875rem] font-normal">
                        {screens.map((screen) => <option key={screen.index} value={screen.index}>{screen.label}</option>)}
                      </select>
                    </label>
                  )}
                  <Button variant="dashOutline" size="sm" type="button" onClick={() => open(row)} className="ml-auto">
                    <ExternalLink size={15} aria-hidden="true" /> Open
                  </Button>
                </div>
              </div>
            </Card>
          </li>
        ))}
        <li>
          <button
            type="button"
            onClick={() => change([...displays, { id: `d${Date.now()}`, name: `Display ${displays.length + 1}`, view: "command", race, screen: displays.length }])}
            className="flex h-full min-h-32 w-full items-center justify-center gap-2 rounded-dash border border-dashed border-dash-line text-[0.9375rem] font-semibold text-dash-muted hover:border-dash-ink hover:text-dash-ink"
          >
            <Plus size={16} aria-hidden="true" /> Add a display
          </button>
        </li>
      </ul>
    </div>
  );
}
