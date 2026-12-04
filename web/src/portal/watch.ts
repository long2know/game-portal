import "./watch.css";
import { apiCode, mountedJson } from "./api";
import type { Seat } from "./api";
import type { GameId } from "./catalog";
import { button, el, link, text } from "./dom";
import { gameName, insights, statusLine as liveStatus } from "./insights";
import { fragmentPath, isMahjongRoomId, isWatchCode } from "./watch-link";
import type { MahjongWatch, MahjongWatchBoard } from "./watch-mahjong";

type View = (MahjongWatch | {
  game: Exclude<GameId, "mahjong">; status: MahjongWatch["status"];
  turnSeat: number | null; seats: Seat[]; position: object | null;
}) & { revision: number; takeBotRoomId?: string | null };
const tableStatuses = { waiting: "Waiting", playing: "In progress", betweenHands: "Between hands" };
type PublicTable = {
  roomId: string; hostName: string; status: keyof typeof tableStatuses;
  occupiedSeats: number; botSeats: number; matchHands: 1 | 4;
};
type Target = { kind: "directory" } | { kind: "invalid" } | { kind: "public"; roomId: string } | { kind: "link"; code: string };
type RenderPosition = typeof import("./watch-position").watchPosition;
type BoardConstructor = typeof import("./watch-mahjong").MahjongWatchBoard;
const pollDelay = 4_000;
const liveMahjongDelay = 2_500;

function targetFrom(hash: string): Target {
  if (!hash) return { kind: "directory" };
  const entries = [...new URLSearchParams(hash.slice(1))];
  if (entries.length === 1) {
    const [[key, value]] = entries;
    if (key === "table" && isMahjongRoomId(value)) return { kind: "public", roomId: value };
    if (key === "watch" && isWatchCode(value)) return { kind: "link", code: value };
  }
  return { kind: "invalid" };
}

export function watch(main: HTMLElement, mount: string): void {
  const root = insights(main, "Spectate", "Watch only", "");
  const heading = root.querySelector("h1")!;
  heading.tabIndex = -1;
  const intro = root.querySelector(".muted")!;
  const json = mountedJson(mount, { credentials: "omit" });
  const notice = liveStatus();
  const result = liveStatus();
  const refresh = button("Refresh public tables", "button secondary", () => void read());
  const back = link("Back to public tables", `${mount}watch/`, "button secondary");
  const retry = button("", "button secondary", () => void read());
  const directory = el("ul", "watch-directory");
  directory.setAttribute("role", "list");
  directory.setAttribute("aria-label", "Public Mahjong tables");
  const seats = el("ul", "watch-roster");
  seats.setAttribute("role", "list");
  seats.setAttribute("aria-label", "Table seats");
  const board = el("section", "insights-panel");
  const takeSeat = link("Take a bot seat (opens in a new tab)", "", "button primary");
  takeSeat.target = "_blank";
  takeSeat.rel = "noopener noreferrer";
  const takeover = el("div", "insights-panel", el("p", "", "An eligible Mahjong bot seat is available to claim."),
    el("div", "insights-actions", takeSeat));
  const content = el("div", "watch-content", result, seats, board, takeover);
  root.append(el("div", "insights-actions", back, refresh, retry), notice, directory, content);

  let target: Target;
  let request: AbortController | undefined;
  let timer = 0;
  let rendered = "";
  let denied = false;
  let directoryLoaded = false;
  let paused = false;
  let mahjong: MahjongWatchBoard | undefined;

  function hideTakeover(): void {
    if (document.activeElement === takeSeat) heading.focus({ preventScroll: true });
    takeover.hidden = true;
    takeSeat.removeAttribute("href");
  }

  function suspend(): void {
    window.clearTimeout(timer);
    request?.abort();
    request = undefined;
    refresh.removeAttribute("aria-disabled");
    retry.removeAttribute("aria-disabled");
    hideTakeover();
  }

  function clearPlay(): void {
    if (content.contains(document.activeElement)) heading.focus({ preventScroll: true });
    text(result, "");
    seats.replaceChildren();
    board.replaceChildren();
    mahjong = undefined;
    content.hidden = true;
    hideTakeover();
    rendered = "";
  }

  function paintDirectory(tables: PublicTable[]): void {
    const rows = tables.filter(table => isMahjongRoomId(table.roomId)).map(table => {
      const action = link("Watch", fragmentPath(mount, "watch", "table", table.roomId).href, "button secondary");
      action.setAttribute("aria-label", `Watch ${table.hostName}’s table`);
      const details = el("p", "muted", `${tableStatuses[table.status]} · ${table.occupiedSeats} / 4 seats · ${
        table.botSeats} ${table.botSeats === 1 ? "bot" : "bots"} · ${table.matchHands === 1 ? "One hand" : "Four hands"}`);
      details.id = `watch-table-${table.roomId}`;
      action.setAttribute("aria-describedby", details.id);
      return el("li", "", el("div", "", el("strong", "", table.hostName), details), action);
    });
    directory.replaceChildren(...rows);
    text(notice, rows.length ? "" : "No public Mahjong tables to watch right now.");
  }

  function paint(view: View, renderPosition?: RenderPosition, createBoard?: BoardConstructor): void {
    const name = (seat: number) => view.seats.find(item => item.seat === seat)?.name || `Seat ${seat + 1}`;
    const title = gameName(view.game);
    text(heading, `Watch ${title}`);
    document.title = `Watch ${title} · Jade Court`;
    content.hidden = false;
    const key = JSON.stringify([view.game, view.revision, view.status, view.turnSeat, view.seats]);
    if (key !== rendered) {
      rendered = key;
      if (view.game === "mahjong" && view.position && createBoard) {
        if (!mahjong) {
          mahjong = new createBoard();
          result.hidden = seats.hidden = true;
          text(result, "");
          seats.replaceChildren();
          board.classList.remove("insights-panel");
          board.replaceChildren(mahjong.root);
        }
        mahjong.update({ ...view, position: view.position });
      } else {
        if (mahjong && board.contains(document.activeElement)) heading.focus({ preventScroll: true });
        mahjong = undefined;
        result.hidden = seats.hidden = false;
        board.classList.add("insights-panel");
        text(result, view.status === "waiting" ? "Waiting for players" : view.status === "finished" ? "Table finished" :
          view.turnSeat === null ? "Game in progress" : `${name(view.turnSeat)}’s turn`);
        seats.replaceChildren(...view.seats.map(seat => {
          const row = el("li", "", el("strong", "", seat.occupied ? name(seat.seat) : "Open seat"),
            el("span", "", `Seat ${seat.seat + 1}${seat.bot ? " · Bot" : ""}${view.turnSeat === seat.seat ? " · Turn" : ""}`));
          row.toggleAttribute("data-current", view.turnSeat === seat.seat);
          return row;
        }));
        board.replaceChildren(el("h2", "", "Public play"), ...(view.position && renderPosition ?
          renderPosition(view.game, view.position, name, view.status === "finished") :
          [el("p", "muted", view.status === "waiting" ? "Play will appear here when the game starts." : "No moves have been played.")]));
      }
    }

    if (view.game === "mahjong" && isMahjongRoomId(view.takeBotRoomId)) {
      takeSeat.href = fragmentPath(mount, "mahjong", "takeBot", view.takeBotRoomId).href;
      takeover.hidden = false;
    } else hideTakeover();
  }

  async function read(): Promise<void> {
    const selected = target;
    if (selected.kind === "invalid" || request || denied || paused || document.hidden) return;
    clearTimeout(timer);
    const current = new AbortController();
    request = current;
    let delay = pollDelay;
    if (selected.kind === "directory") {
      refresh.setAttribute("aria-disabled", "true");
      text(notice, directoryLoaded ? "Refreshing public tables…" : "Loading public tables…");
      directoryLoaded = false;
      if (directory.contains(document.activeElement)) refresh.focus({ preventScroll: true });
      directory.replaceChildren();
    } else if (!retry.hidden) retry.setAttribute("aria-disabled", "true");

    try {
      if (selected.kind === "directory") {
        const { tables } = await json<{ tables: PublicTable[] }>("api/watch/public", "GET", undefined, current.signal);
        if (current.signal.aborted) return;
        paintDirectory(tables);
        directoryLoaded = true;
        return;
      }
      const view = await (selected.kind === "public" ?
        json<View>(`api/watch/public/${selected.roomId}`, "GET", undefined, current.signal) :
        json<View>("api/watch/read", "POST", { code: selected.code }, current.signal));
      if (current.signal.aborted) return;
      if (view.game === "mahjong" && view.position) {
        const { MahjongWatchBoard } = await import("./watch-mahjong");
        if (current.signal.aborted) return;
        paint(view, undefined, MahjongWatchBoard);
        if (view.position.phase !== "settled" && !view.position.paused) delay = liveMahjongDelay;
      } else {
        const renderPosition = view.position ? (await import("./watch-position")).watchPosition : undefined;
        if (current.signal.aborted) return;
        paint(view, renderPosition);
      }
      if (document.activeElement === retry) heading.focus({ preventScroll: true });
      retry.hidden = true;
      text(notice, "");
    } catch (error) {
      if (current.signal.aborted) return;
      if (selected.kind === "directory") {
        directoryLoaded = true;
        text(notice, "Couldn’t load public tables. Use Refresh public tables to try again.");
      } else if (apiCode(error) === "watch_unavailable") {
        denied = true;
        if (document.activeElement === retry) heading.focus({ preventScroll: true });
        retry.hidden = true;
        clearPlay();
        text(notice, selected.kind === "public" ? "This public table is no longer available." :
          "This watch link is no longer available. Ask the host for a new link.");
      } else {
        clearPlay();
        retry.hidden = false;
        text(notice, "Couldn’t refresh live play. Reconnecting…");
      }
    } finally {
      if (request === current) {
        request = undefined;
        refresh.removeAttribute("aria-disabled");
        retry.removeAttribute("aria-disabled");
        if (selected.kind !== "directory" && !denied && !paused && !document.hidden) {
          timer = window.setTimeout(() => void read(), delay);
        }
      }
    }
  }

  function start(moveFocus = false): void {
    suspend();
    clearPlay();
    target = targetFrom(location.hash);
    const browsing = target.kind === "directory";
    const title = browsing ? "Spectate" : target.kind === "public" ? `Watch ${gameName("mahjong")}` : "Watch a table";
    text(heading, title);
    document.title = `${title} · Jade Court`;
    text(intro, browsing ? "Watch public Mahjong without an account or a seat. Private tables need a watch link from the host." :
      "Watch live play without signing in or taking a seat.");
    if (moveFocus) heading.focus();
    directory.replaceChildren();
    directory.hidden = refresh.hidden = !browsing;
    back.hidden = browsing;
    retry.hidden = true;
    text(retry, target.kind === "public" ? "Retry public table" : "Retry watch link");
    directoryLoaded = false;
    denied = false;
    text(notice, browsing ? "Loading public tables…" : target.kind === "public" ? "Opening public table…" :
      target.kind === "link" ? "Opening watch link…" : "This watch link is invalid. Browse public tables or open the full link from the host.");
    void read();
  }

  back.addEventListener("click", event => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    history.pushState(null, "", back.href);
    start(true);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) suspend();
    else if (target.kind !== "directory" || !directoryLoaded) void read();
  });
  window.addEventListener("pagehide", () => { paused = true; suspend(); clearPlay(); });
  window.addEventListener("pageshow", event => { if (event.persisted) { paused = false; start(); } });
  window.addEventListener("online", () => { if (target.kind !== "directory") void read(); });
  window.addEventListener("hashchange", () => start(true));
  start();
}
