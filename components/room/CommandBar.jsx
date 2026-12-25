import Link from "next/link";
import { MonitorUp } from "lucide-react";

import { cn, formatNumber } from "@/lib/utils";

/**
 * The three Commands, one tab each.
 *
 * Presidential, senate and House results are kept in separate tables and
 * each has its own Command: the same room, fixed to one ballot. An account
 * pinned to one contest sees only its own tab, because the others are not
 * its to read.
 */
export const COMMANDS = [
  { race: "PRESIDENTIAL", href: "/room/presidential", label: "Presidential command" },
  { race: "SENATE", href: "/room/senate", label: "Senate command" },
  { race: "REPRESENTATIVES", href: "/room/representatives", label: "Representatives command" },
];

export default function CommandBar({ race, filedByRace = {}, pinned = false }) {
  const shown = pinned ? COMMANDS.filter((command) => command.race === race) : COMMANDS;
  return (
    <nav aria-label="Commands" className="mb-4 flex flex-wrap gap-2">
      {shown.map((command) => {
        const active = command.race === race;
        const filed = Number(filedByRace[command.race] ?? 0);
        return (
          <Link
            key={command.race}
            href={command.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-10 items-center gap-2 rounded-dash-sm border px-4 text-[0.8125rem] font-semibold transition-colors",
              active ? "border-dash-ink bg-dash-ink text-white" : "border-dash-line bg-white text-dash-ink hover:bg-dash-bg"
            )}
          >
            {command.label}
            <span className={cn("rounded-full px-2 py-0.5 text-[0.6875rem] font-bold tabular-nums", active ? "bg-white/15 text-white" : "bg-dash-bg text-dash-muted")}>
              {formatNumber(filed)}
            </span>
          </Link>
        );
      })}
      <DisplaysLink className="ml-auto" />
    </nav>
  );
}

/**
 * The way to the projectors: the room's figures drawn to be read from across
 * it, one display per screen. Shown on every room screen (the Commands, the
 * main room and each desk's bar), because a feature only one page links to is
 * a feature nobody finds.
 */
export function DisplaysLink({ className, round = false }) {
  return (
    <Link
      href="/room/display"
      className={cn(
        "inline-flex shrink-0 items-center gap-2 border font-semibold text-dash-ink transition-colors",
        round ? "h-11 rounded-full border-dash-ink px-3.5 text-[0.875rem] font-bold hover:bg-dash-ink hover:text-white sm:px-4" : "h-10 rounded-dash-sm border-dash-line bg-white px-4 text-[0.8125rem] hover:bg-dash-bg",
        className
      )}
    >
      <MonitorUp size={15} aria-hidden="true" />
      <span className={round ? "max-sm:sr-only" : undefined}>Put on the screens</span>
    </Link>
  );
}
