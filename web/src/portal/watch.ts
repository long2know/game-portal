import "./watch.css";
import { apiCode, mountedJson } from "./api";
import type { Seat } from "./api";
import type { GameId } from "./catalog";
import { button, el, link, text } from "./dom";
import type { CrapsTable, CrapsView } from "./games/craps-table";
import type { HoldemPublicPosition } from "./games/holdem-table";
import type { PoolTable } from "./games/pool-table";
import type { PoolView } from "./games/pool-types";
import { gameName, insights, statusLine as liveStatus } from "./insights";
import { isInviteGame, isInviteTable } from "./invite-handoff";
import type { InviteGame, InviteTable } from "./invite-handoff";
import { fragmentPath, isMahjongRoomId, isWatchCode } from "./watch-link";
import type { MahjongWatch, MahjongWatchBoard } from "./watch-mahjong";

type PublicTableView = { status: MahjongWatch["status"]; turnSeat: number | null; seats: Seat[] };
type View = (MahjongWatch | (PublicTableView & (
  { game: "holdem"; position: HoldemPublicPosition | null } |
  { game: "pool"; position: PoolView | null } |
  { game: "craps"; position: CrapsView | null } |
  { game: Exclude<GameId, "mahjong" | "holdem" | "pool" | "craps">; position: object | null }
))) & { revision: number; takeBotRoomId?: string | null };
const tableStatuses = { waiting: "Waiting", playing: "In progress", betweenHands: "Between hands" };
type PublicTable = {
  tableId: string; hostName: string; status: keyof typeof tableStatuses;
  occupiedSeats: number; totalSeats: number; botSeats: number; matchHands?: 1 | 4;
  join?: "seat" | "bot" | "rated" | null;
};
type Group = { game: InviteGame; tables: PublicTable[] };
type Target = { kind: "directory" } | { kind: "invalid" } | ({ kind: "public" } & InviteTable) | { kind: "link"; code: string };
type RenderPosition = typeof import("./watch-position").watchPosition;
type ChessConstructor = typeof import("./watch-position").ChessWatchBoard;
type BoardConstructor = typeof import("./watch-mahjong").MahjongWatchBoard;
type HoldemConstructor = typeof import("./games/holdem-table").HoldemTable;
const pollDelay = 4_000;
const liveMahjongDelay = 2_500;

const publicPath = (game: InviteGame, tableId: string) => game === "mahjong" ? tableId : `${game}/${tableId}`;

function targetFrom(hash: string): Target {
  if (!hash) return { kind: "directory" };
  const entries = [...new URLSearchParams(hash.slice(1))];
  if (entries.length === 1) {
    const [[key, value]] = entries;
    if (key === "table") {
      const [game, tableId, extra] = value.split("/");
      const table = { game, tableId };
      if (extra === undefined && game !== "mahjong" && isInviteTable(table)) return { kind: "public", ...table };
      if (isMahjongRoomId(value)) return { kind: "public", game: "mahjong", tableId: value };
    }
    if (key === "watch" && isWatchCode(value)) return { kind: "link", code: value };
  }
  return { kind: "invalid" };
}

function validRow(game: InviteGame, table: PublicTable): boolean {
  return isInviteTable({ game, tableId: table?.tableId }) && typeof table.hostName === "string" && !!table.hostName.trim() &&
    typeof table.status === "string" && Object.hasOwn(tableStatuses, table.status) &&
    [table.occupiedSeats, table.totalSeats, table.botSeats].every(Number.isSafeInteger) &&
    table.botSeats >= 0 && table.botSeats <= table.occupiedSeats &&
    table.totalSeats > 0 && table.occupiedSeats <= table.totalSeats;
}

function joinLink(mount: string, game: InviteGame, table: PublicTable): HTMLAnchorElement | undefined {
  const { tableId, hostName, status, occupiedSeats, totalSeats, botSeats, join } = table;
  const bot = join === "bot" && game === "mahjong" && botSeats > 0 &&
    (status === "playing" || status === "waiting" && occupiedSeats === totalSeats);
  const rated = join === "rated" && game === "chess";
  if (!bot && !((join === "seat" || rated) && status === "waiting" && occupiedSeats < totalSeats)) return;
  const label = bot ? "Take a bot seat" : rated ? "Join rated table" : "Join";
  const action = link(label, fragmentPath(mount, game, bot ? "takeBot" : "join", tableId).href, "button primary");
  action.setAttribute("aria-label", bot ? `Take a bot seat at ${hostName}’s table` :
    `${rated ? "Join rated" : "Join"} ${hostName}’s table`);
  return action;
}

export function watch(main: HTMLElement, mount: string): void {
  const root = insights(main, "Public Tables", "Jade Court", "");
  const heading = root.querySelector("h1")!;
  heading.tabIndex = -1;
  const intro = root.querySelector(".muted")!;
  const json = mountedJson(mount, { credentials: "omit" });
  const notice = liveStatus();
  const result = liveStatus();
  const refresh = button("Refresh public tables", "button secondary", () => void read());
  const back = link("Back to public tables", `${mount}watch/`, "button secondary");
  const retry = button("", "button secondary", () => void read());
  const directory = el("div", "watch-groups");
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
  let chess: InstanceType<ChessConstructor> | undefined;
  let pool: PoolTable | undefined;
  let craps: CrapsTable | undefined;
  let feltRevision = -1;
  let feltTurn = -1;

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
    chess?.destroy();
    chess = undefined;
    board.replaceChildren();
    mahjong = undefined;
    pool?.destroy();
    craps?.destroy();
    pool = craps = undefined;
    feltRevision = feltTurn = -1;
    content.hidden = true;
    hideTakeover();
    rendered = "";
  }

  function paintDirectory(groups: Group[]): void {
    if (!Array.isArray(groups)) throw new Error("Missing public table groups");
    const sections: HTMLElement[] = [];
    for (const group of groups) {
      if (!isInviteGame(group?.game) || !Array.isArray(group.tables)) continue;
      const { game } = group;
      const name = gameName(game);
      const rows = group.tables.filter(table => validRow(game, table)).map(table => {
        const action = link("Watch", fragmentPath(mount, "watch", "table", publicPath(game, table.tableId)).href, "button secondary");
        action.setAttribute("aria-label", `Watch ${table.hostName}’s table`);
        const hands = game === "mahjong" ? (table.matchHands === 1 ? " · One hand" : table.matchHands === 4 ? " · Four hands" : "") : "";
        const details = el("p", "muted", `${tableStatuses[table.status]} · ${table.occupiedSeats} / ${table.totalSeats} seats · ${
          table.botSeats} ${table.botSeats === 1 ? "bot" : "bots"}${hands}`);
        details.id = `watch-table-${game}-${table.tableId}`;
        action.setAttribute("aria-describedby", details.id);
        const join = joinLink(mount, game, table);
        join?.setAttribute("aria-describedby", details.id);
        return el("li", "", el("div", "", el("strong", "", table.hostName), details),
          el("div", "watch-row-actions", action, ...(join ? [join] : [])));
      });
      if (!rows.length) continue;
      const heading = el("h2", "", name);
      heading.id = `public-tables-${game}`;
      const list = el("ul", "watch-directory", ...rows);
      list.setAttribute("role", "list");
      list.setAttribute("aria-label", `Public ${name} tables`);
      const section = el("section", "watch-group", heading, list);
      section.setAttribute("aria-labelledby", heading.id);
      sections.push(section);
    }
    directory.replaceChildren(...sections);
    text(notice, sections.length ? "" : "No public tables right now. Refresh to check again.");
  }

  function paint(view: View, { renderPosition, createBoard, createHoldem, createPool, createCraps, createChess }: {
    renderPosition?: RenderPosition; createBoard?: BoardConstructor; createHoldem?: HoldemConstructor; createChess?: ChessConstructor;
    createPool?: typeof PoolTable; createCraps?: typeof CrapsTable;
  } = {}): void {
    const name = (seat: number) => view.seats.find(item => item.seat === seat)?.name || `Seat ${seat + 1}`;
    const title = gameName(view.game);
    text(heading, `Watch ${title}`);
    document.title = `Watch ${title} · Jade Court`;
    content.hidden = false;
    const key = JSON.stringify([view.game, view.revision, view.status, view.turnSeat, view.seats]);
    if (key !== rendered) {
      rendered = key;
      if (chess && (view.game !== "chess" || !view.position)) {
        if (board.contains(document.activeElement)) heading.focus({ preventScroll: true });
        chess.destroy();
        chess = undefined;
      }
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
      } else if (view.position && (view.game === "pool" && createPool || view.game === "craps" && createCraps)) {
        result.hidden = seats.hidden = true;
        seats.replaceChildren();
        board.classList.remove("insights-panel");
        const contiguous = feltRevision + 1 === view.revision;
        if (view.game === "pool" && createPool) {
          if (!pool) { pool = new createPool(); board.replaceChildren(pool.root); }
          const { shotNumber, motion } = view.position;
          pool.show(view.position, view.seats, null, undefined, contiguous && feltTurn + 1 === shotNumber ? motion ?? undefined : undefined);
          feltTurn = shotNumber;
        } else if (view.game === "craps" && createCraps) {
          if (!craps) { craps = new createCraps(); board.replaceChildren(craps.root); }
          craps.show(view.position, view.seats, null, contiguous && feltTurn + 1 === view.position.rollNumber);
          feltTurn = view.position.rollNumber;
        }
        feltRevision = view.revision;
      } else {
        if (mahjong && board.contains(document.activeElement)) heading.focus({ preventScroll: true });
        mahjong = undefined;
        result.hidden = false;
        text(result, view.status === "waiting" ? "Waiting for players" : view.status === "finished" ? "Table finished" :
          view.turnSeat === null ? "Game in progress" : `${name(view.turnSeat)}’s turn`);
        if (view.game === "holdem" && view.position && createHoldem) {
          const { position, turnSeat } = view;
          if (view.status === "finished" && position.matchWinnerSeat != null)
            text(result, `${name(position.matchWinnerSeat)} wins.`);
          else if (turnSeat === null) text(result, "Hand complete");
          const table = new createHoldem("Hold’em spectator table");
          table.show({ position, roster: view.seats, turnSeat });
          seats.hidden = true;
          seats.replaceChildren();
          board.classList.remove("insights-panel");
          board.replaceChildren(table.root);
        } else {
          seats.hidden = false;
          board.classList.add("insights-panel");
          seats.replaceChildren(...view.seats.map(seat => {
            const row = el("li", "", el("strong", "", seat.occupied ? name(seat.seat) : "Open seat"),
              el("span", "", `Seat ${seat.seat + 1}${seat.bot ? " · Bot" : ""}${view.turnSeat === seat.seat ? " · Turn" : ""}`));
            row.toggleAttribute("data-current", view.turnSeat === seat.seat);
            return row;
          }));
          if (view.game === "chess" && view.position && createChess) {
            if (!chess) {
              chess = new createChess();
              board.replaceChildren(el("h2", "", "Public play"), chess.root);
            }
            chess.update(view.position, name, view.status === "finished");
          } else {
            board.replaceChildren(el("h2", "", "Public play"), ...(view.position && renderPosition ?
              renderPosition(view.game, view.position, name, view.status === "finished") :
              [el("p", "muted", view.status === "waiting" ? "Play will appear here when the game starts." : "No moves have been played.")]));
          }
        }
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
        const { groups } = await json<{ groups: Group[] }>("api/watch/directory", "GET", undefined, current.signal);
        if (current.signal.aborted) return;
        paintDirectory(groups);
        directoryLoaded = true;
        return;
      }
      const view = await (selected.kind === "public" ?
        json<View>(`api/watch/public/${publicPath(selected.game, selected.tableId)}`, "GET", undefined, current.signal) :
        json<View>("api/watch/read", "POST", { code: selected.code }, current.signal));
      if (current.signal.aborted) return;
      if (selected.kind === "public" && view.game !== selected.game) throw new Error("Unexpected public game");
      if (view.game === "mahjong" && view.position) {
        const { MahjongWatchBoard } = await import("./watch-mahjong");
        if (current.signal.aborted) return;
        paint(view, { createBoard: MahjongWatchBoard });
        if (view.position.phase !== "settled" && !view.position.paused) delay = liveMahjongDelay;
      } else if (view.game === "holdem" && view.position) {
        const { HoldemTable } = await import("./games/holdem-table");
        if (current.signal.aborted) return;
        paint(view, { createHoldem: HoldemTable });
      } else if (view.game === "pool" && view.position) {
        const { PoolTable } = await import("./games/pool-table");
        if (current.signal.aborted) return;
        paint(view, { createPool: PoolTable });
      } else if (view.game === "craps" && view.position) {
        const { CrapsTable } = await import("./games/craps-table");
        if (current.signal.aborted) return;
        paint(view, { createCraps: CrapsTable });
      } else {
        const position = view.position ? await import("./watch-position") : undefined;
        if (current.signal.aborted) return;
        paint(view, { renderPosition: position?.watchPosition, createChess: position?.ChessWatchBoard });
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
    const title = browsing ? "Public Tables" : target.kind === "public" ? `Watch ${gameName(target.game)}` : "Watch a table";
    text(heading, title);
    document.title = `${title} · Jade Court`;
    text(intro, browsing ? "Watch any public table without signing in. Join where a seat is available. Private tables need a watch link from the host." :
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
