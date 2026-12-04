import { el, link } from "./dom";
import { isWatchCode } from "./watch-link";

export function tableVisibility() {
  const control = el("select", "", new Option("Invite-only", "invite"), new Option("Public", "public"));
  const hint = el("p", "muted", "Public tables can be watched by anyone and joined when a seat is available.");
  hint.id = "table-visibility-hint";
  control.setAttribute("aria-describedby", hint.id);
  return { control, field: el("label", "field", el("span", "", "Table visibility"), control), hint };
}

export function readPublicJoin(): string | null {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const id = fragment.get("join");
  return id === null ? null : fragment.size === 1 && isWatchCode(id) ? id : "";
}

export const invalidPublicJoin = "This public table link is invalid. Return to Public Tables for a current link.";
export const publicTablesLink = (mount: string) => link("Back to public tables", `${mount}watch/`, "button secondary");

export function publicJoinError(code: string): string | undefined {
  if (code === "already_seated") return "You already have a saved seat. Joining won’t replace it.";
  if (["room_not_found", "room_full", "room_closed", "stale_room", "invalid_state"].includes(code)) {
    return "This public table no longer has a seat you can join. Return to Public Tables to see what’s available.";
  }
}
