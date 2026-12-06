import "./felt-tables.css";
import type { Seat } from "../api";

export const osReducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
export const noFeltMotion = () =>
  document.hidden || osReducedMotion.matches || document.documentElement.dataset.reducedMotion === "true";

export function feltName(roster: Seat[], seat: number, viewer: number | null): string {
  const member = roster.find(row => row.seat === seat);
  return seat === viewer ? "You" : member?.name || `Seat ${seat + 1}`;
}

export function feltRosterName(roster: Seat[], seat: number, viewer: number | null): string {
  const name = feltName(roster, seat, viewer);
  return roster.some(row => row.seat === seat && row.bot) && !/^Bot(?: \d+)?$/.test(name) ? `${name} · Bot` : name;
}
