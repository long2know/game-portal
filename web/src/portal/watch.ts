import { apiCode, mountedJson } from "./api";
import type { Seat } from "./api";
import { button, el, link, text } from "./dom";
import { gameName, insights, statusLine as liveStatus } from "./insights";
import { isBotRoomId, isWatchCode, fragmentPath } from "./watch-link";
import { watchPosition } from "./watch-position";

type View = {
  game: string; revision: number; status: "waiting" | "playing" | "finished";
  turnSeat: number | null; seats: Seat[]; position: object | null; takeBotRoomId?: string | null;
};
const pollDelay = 4_000;

export function watch(main: HTMLElement, mount: string): void {
  const root = insights(main, "Watch a table", "Watch only", "Watch public play without signing in or taking a seat.");
  const heading = root.querySelector("h1")!;
  heading.tabIndex = -1;
  const json = mountedJson(mount, { credentials: "omit" });
  const notice = liveStatus();
  const result = liveStatus();
  const retry = button("Retry watch link", "button secondary", () => void read());
  retry.hidden = true;
  const seats = el("ul", "watch-roster");
  seats.setAttribute("aria-label", "Table seats");
  const board = el("section", "insights-panel");
  const takeSeat = link("Take a bot seat (opens in a new tab)", "", "button primary");
  takeSeat.target = "_blank";
  takeSeat.rel = "noopener noreferrer";
  const takeover = el("div", "insights-panel", el("p", "", "An eligible Mahjong bot seat is available to claim."),
    el("div", "insights-actions", takeSeat));
  const content = el("div", "watch-content", result, seats, board, takeover);
  content.hidden = true;
  takeover.hidden = true;
  root.append(notice, el("div", "insights-actions", retry), content);

  let code: string | null = null;
  let request: AbortController | undefined;
  let timer = 0;
  let rendered = "";
  let denied = false;
  let paused = false;

  function suspend(): void {
    window.clearTimeout(timer);
    request?.abort();
    request = undefined;
    takeover.hidden = true;
  }

  function hide(): void {
    if (content.contains(document.activeElement)) heading.focus({ preventScroll: true });
    text(result, "");
    seats.replaceChildren();
    board.replaceChildren();
    content.hidden = true;
    takeSeat.removeAttribute("href");
    text(heading, "Watch a table");
    document.title = "Watch · Jade Court";
    rendered = "";
  }

  function paint(view: View): void {
    const name = (seat: number) => view.seats.find(item => item.seat === seat)?.name || `Seat ${seat + 1}`;
    const title = gameName(view.game);
    text(heading, `Watch ${title}`);
    document.title = `Watch ${title} · Jade Court`;
    const status = view.status === "waiting" ? "Waiting for players" : view.status === "finished" ? "Table finished" :
      view.turnSeat === null ? "Game in progress" : `${name(view.turnSeat)}’s turn`;
    text(result, status);
    content.hidden = false;

    const key = JSON.stringify([view.game, view.revision, view.status, view.turnSeat, view.seats]);
    if (key !== rendered) {
      rendered = key;
      seats.replaceChildren(...view.seats.map(seat => {
        const row = el("li", "", el("strong", "", seat.occupied ? name(seat.seat) : "Open seat"),
          el("span", "", `Seat ${seat.seat + 1}${seat.bot ? " · Bot" : ""}${view.turnSeat === seat.seat ? " · Turn" : ""}`));
        row.toggleAttribute("data-current", view.turnSeat === seat.seat);
        return row;
      }));
      board.replaceChildren(el("h2", "", "Public play"), ...(view.position ?
        watchPosition(view.game, view.position, name, view.status === "finished") :
        [el("p", "muted", view.status === "waiting" ? "Play will appear here when the game starts." : "No moves have been played.")]));
    }

    if (view.game === "mahjong" && isBotRoomId(view.takeBotRoomId)) {
      takeSeat.href = fragmentPath(mount, "mahjong", "takeBot", view.takeBotRoomId).href;
      takeover.hidden = false;
    } else {
      if (document.activeElement === takeSeat) heading.focus({ preventScroll: true });
      takeover.hidden = true;
      takeSeat.removeAttribute("href");
    }
  }

  function schedule(): void {
    if (!document.hidden && !paused && !denied && code) timer = window.setTimeout(() => void read(), pollDelay);
  }

  async function read(): Promise<void> {
    if (!code || request || denied || paused || document.hidden) return;
    clearTimeout(timer);
    const current = new AbortController();
    request = current;
    if (!retry.hidden) retry.setAttribute("aria-disabled", "true");
    let view: View;
    try {
      view = await json<View>("api/watch/read", "POST", { code }, current.signal);
    } catch (error) {
      if (current.signal.aborted) return;
      request = undefined;
      retry.removeAttribute("aria-disabled");
      if (apiCode(error) === "watch_unavailable") {
        denied = true;
        if (document.activeElement === retry) heading.focus({ preventScroll: true });
        retry.hidden = true;
        hide();
        text(notice, "This watch link is no longer available. Ask the host for a new link.");
      } else {
        if (document.activeElement === takeSeat) heading.focus({ preventScroll: true });
        takeover.hidden = true;
        takeSeat.removeAttribute("href");
        retry.hidden = false;
        text(notice, "Couldn’t refresh live play. Reconnecting…");
        schedule();
      }
      return;
    }
    if (current.signal.aborted) return;
    request = undefined;
    retry.removeAttribute("aria-disabled");
    if (document.activeElement === retry) heading.focus({ preventScroll: true });
    retry.hidden = true;
    text(notice, "");
    paint(view);
    schedule();
  }

  function start(): void {
    suspend();
    hide();
    if (document.activeElement === retry) heading.focus({ preventScroll: true });
    retry.hidden = true;
    retry.removeAttribute("aria-disabled");
    denied = false;
    const fragment = new URLSearchParams(location.hash.slice(1)).get("watch");
    code = isWatchCode(fragment) ? fragment : null;
    text(notice, code ? "Opening watch link…" : "Open the full watch link shared by the table’s host.");
    if (code) void read();
  }

  document.addEventListener("visibilitychange", () => { if (document.hidden) suspend(); else void read(); });
  window.addEventListener("pagehide", () => { paused = true; suspend(); hide(); });
  window.addEventListener("pageshow", event => { if (event.persisted) { paused = false; start(); } });
  window.addEventListener("online", () => void read());
  window.addEventListener("hashchange", start);
  start();
}
