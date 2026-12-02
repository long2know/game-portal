import { faceName } from "../tile";
import type { Face } from "../protocol";
import type { Cell } from "./api";
import { sideName, token } from "./art";
import { isBoardId } from "./catalog";
import type { BoardId } from "./catalog";
import { el, svg } from "./dom";
import { cardFace, suits } from "./games/cards";
import { gameName, number } from "./insights";
import "./watch.css";

type SeatName = (seat: number) => string;
type Board = { rows: number; columns: number; cells: Cell[]; scores: number[] | null; winners: number[] };
type Card = { rank: number; suit: number };
type Group<T> = { seats: ({ seat: number } & T)[] };
type Outcome = { winnerSeat: number | null };
type Mahjong = Group<{
  concealedCount: number; discards: Face[]; melds: { kind: string; tiles: (Face | null)[] }[]; total: number;
}> & { handNumber: number; dealerSeat: number; phase: "turn" | "claim" | "settled"; wallCount: number; paused: boolean;
  settlement: { reason: string; winners: number[] } | null };
type Holdem = Group<{ stack: number; streetCommitted: number; folded: boolean; isAllIn: boolean }> & {
  handNumber: number; street: number; potChips: number; board: Card[]; matchWinnerSeat: number | null;
};
type Words = { rows: number; columns: number; scores: number[]; rackSizes: number[]; bagCount: number; winners: number[];
  board: { row: number; column: number; tile: { letter: string; points: number; blank: boolean } }[];
  premiums: { row: number; column: number; kind: string }[];
};
type DiceGame = { phase: string; scores: number[]; dice: number[]; kept: number[]; turnPoints: number; winners: number[] };
type Backgammon = { points: number[]; bar: number[]; off: number[]; dice: number[]; winner: number | null };
type BigTwo = Group<{ cardsRemaining: number }> & Outcome & { lastPlay: { seat: number; cards: Card[] } | null };
type Flower = { month: number; kind: string; name: string };
type KoiKoi = Group<{ handCount: number; score: number; captured: Flower[]; continued: boolean }> & {
  round: number; totalRounds: number; field: Flower[]; drawnCard: Flower | null; matchWinnerSeat: number | null;
  result: (Outcome & { points: number }) | null;
};
type Point = { x: number; y: number };
type HarborNode = Point & { id: number; seat: number | null; level: number };
type Harbors = Group<{ points: number; resourceCount: number }> & Outcome & {
  phase: string; turn: number; lastRoll: number[] | null; tiles: (Point & { resource: number | null; number: number | null })[];
  nodes: HarborNode[]; routes: { a: number; b: number; seat: number | null }[];
};
type Territory = Point & { id: number; name: string; region: number; seat: number; troops: number; neighbors: number[] };
type Conquest = Group<{ territories: number; troops: number; eliminated: boolean }> & Outcome & {
  phase: string; turn: number; territories: Territory[];
};

const format = (n: number) => number.format(n);
const count = (n: number, label: string) => `${format(n)} ${label}${n === 1 ? "" : "s"}`;
const points = (n: number) => count(n, "point");
const outcome = (winners: number[], name: SeatName) =>
  !winners.length ? "Draw." : winners.length === 1 ? `${name(winners[0])} wins.` : `${winners.map(name).join(" and ")} tie.`;
const oneWinner = (seat: number | null) => seat === null ? [] : [seat];
const scoreList = (label: string, lines: string[]) => group("ul", "watch-score-list", label, lines.map(line => el("li", "", line)));
const named = (label: string, art: string, cls: string) => {
  const face = el("span", cls, art);
  face.setAttribute("role", "img");
  face.setAttribute("aria-label", label);
  return face;
};

function group<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, label: string, children: HTMLElement[]) {
  const element = el(tag, cls, ...children);
  element.setAttribute("role", tag === "ul" ? "list" : "group");
  element.setAttribute("aria-label", label);
  return element;
}

function grid(label: string, columns: number, rows: number, cells: HTMLElement[]): HTMLElement {
  const board = group("div", "watch-grid", label, cells);
  board.style.setProperty("--watch-cols", String(columns));
  board.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
  return board;
}

function boardGame(game: BoardId, state: Board, name: SeatName): HTMLElement[] {
  const { columns, rows, cells, scores } = state;
  const square = (cell: Cell): HTMLElement => {
    const { row, column, owner, piece } = cell;
    const coordinate = game === "chess" ? `${"abcdefgh"[column]}${rows - row}` : cell.id;
    const label = owner !== null && piece ? `${coordinate}: ${sideName(game, owner)} ${piece}` : `${coordinate}: empty`;
    const node = named(label, "", "watch-square");
    node.style.gridArea = `${row + 1} / ${column + 1}`;
    node.dataset.tone = (row + column) % 2 ? "dark" : "light";
    if (owner !== null && piece) node.append(token(game, owner, piece));
    return node;
  };
  const board = grid(`${gameName(game)} board`, columns, rows, cells.map(square));
  board.dataset.game = game;
  return [board, ...(scores?.length ? [scoreList("Scores", scores.map((n, i) => `${name(i)}: ${points(n)}`))] : [])];
}

function tile(face: Face | null): HTMLElement {
  return named(faceName(face), face ? `${face[1]}${{ b: "竹", c: "萬", d: "●" }[face[0]] ?? ""}` : "◆", "watch-tile");
}

function mahjong(state: Mahjong, name: SeatName): HTMLElement[] {
  const phase = state.paused ? "Paused" : state.phase === "settled" ? "Hand complete" :
    state.phase === "claim" ? "Claim window" : "In play";
  const wind = ["East", "South", "West", "North"];
  const summary = el("p", "", `Hand ${state.handNumber} · ${phase} · ${count(state.wallCount, "tile")} in wall`);
  const scores = state.seats.map(seat => {
    const title = `${name(seat.seat)} · ${wind[(seat.seat - state.dealerSeat + 4) % 4]}`;
    const discards = seat.discards.length ? group("div", "watch-pieces", `${name(seat.seat)}’s discards`, seat.discards.map(tile)) :
      el("p", "muted", "No discards yet.");
    const melds = seat.melds.map(meld => group("div", "watch-pieces", `${name(seat.seat)}’s ${
      { chi: "chi", peng: "peng", gang: "kong", bu: "supplement" }[meld.kind] ?? "meld"}`, meld.tiles.map(tile)));
    return el("section", "watch-seat-card", el("h3", "", title),
      el("p", "muted", `${count(seat.concealedCount, "concealed tile")} · ${points(seat.total)}`), discards, ...melds);
  });
  return [summary, ...(state.settlement ? [el("p", "", outcome(state.settlement.winners, name))] : []),
    el("div", "watch-seat-cards", ...scores)];
}

function cards(label: string, items: Card[], empty: string): HTMLElement {
  return items.length ? group("div", "watch-pieces watch-cards", label, items.map(card =>
    cardFace({ rank: card.rank, suit: suits[card.suit] }))) : el("p", "muted", empty);
}

function holdem(state: Holdem, name: SeatName): HTMLElement[] {
  return [el("p", "", `Hand ${state.handNumber} · ${["Preflop", "Flop", "Turn", "River"][state.street]}`),
    el("p", "", `Pot: ${count(state.potChips, "chip")}`),
    el("h3", "", "Community cards"), cards("Community cards", state.board, "No community cards dealt yet."),
    scoreList("Chip counts", state.seats.map(seat => `${name(seat.seat)}: ${count(seat.stack, "chip")}${
      seat.folded ? " · Folded" : seat.isAllIn ? " · All-in" : seat.streetCommitted ? ` · ${count(seat.streetCommitted, "chip")} in this street` : ""}`))];
}

function words(state: Words, name: SeatName): HTMLElement[] {
  const index = (row: number, column: number) => row * state.columns + column;
  const played = new Map(state.board.map(cell => [index(cell.row, cell.column), cell.tile]));
  const premiumLabels: Record<string, string> = { "double-letter": "2L", "triple-letter": "3L", "double-word": "2W", "triple-word": "3W" };
  const premiums = new Map(state.premiums.map(mark => [index(mark.row, mark.column), premiumLabels[mark.kind]]));
  const cells = Array.from({ length: state.rows * state.columns }, (_, i) => {
    const tile = played.get(i);
    const mark = premiums.get(i) ?? "";
    const at = `${String.fromCharCode(65 + i % state.columns)}${Math.floor(i / state.columns) + 1}`;
    return tile ? named(`${at}: ${tile.letter}, ${points(tile.points)}${tile.blank ? ", blank" : ""}`, tile.letter, "watch-word-tile") :
      named(`${at}: ${mark || "empty"}`, mark, "watch-word-empty");
  });
  return [grid("Jade Letters board", state.columns, state.rows, cells),
    el("p", "muted", `${count(state.bagCount, "tile")} in bag`),
    scoreList("Scores and rack sizes", state.scores.map((n, i) => `${name(i)}: ${points(n)} · ${count(state.rackSizes[i], "tile")} in rack`))];
}

function dice(label: string, values: number[], kept: number[] = []): HTMLElement {
  return values.length ? group("div", "watch-pieces", label, values.map((n, i) =>
    named(`${n}${kept.includes(i) ? ", kept" : ""}`, "⚀⚁⚂⚃⚄⚅"[n - 1], `watch-die${kept.includes(i) ? " kept" : ""}`))) :
    el("p", "muted", "Waiting for a roll.");
}

function farkle(state: DiceGame, name: SeatName): HTMLElement[] {
  return [el("p", "", `Unbanked: ${points(state.turnPoints)}`), dice("Rolled dice", state.dice, state.kept),
    scoreList("Banked scores", state.scores.map((score, i) => `${name(i)}: ${points(score)}`))];
}

function backgammon(state: Backgammon, name: SeatName): HTMLElement[] {
  const cells = [13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(point => {
    const total = state.points[point - 1];
    const seat = total > 0 ? 0 : 1;
    const node = named(`Point ${point}: ${total ? `${count(Math.abs(total), "checker")} for ${name(seat)}` : "empty"}`,
      "", "watch-bg-point");
    node.append(el("small", "", String(point)));
    if (total) {
      const disk = el("span", "watch-bg-disk", `${Math.abs(total)}`);
      disk.dataset.owner = String(seat);
      node.append(disk);
    }
    return node;
  });
  return [grid("Backgammon points", 12, 2, cells), dice("Rolled dice", state.dice),
    scoreList("Checkers on the bar and borne off", state.bar.map((n, seat) => `${name(seat)}: ${n} on bar · ${state.off[seat]} borne off`))];
}

function bigTwo(state: BigTwo, name: SeatName): HTMLElement[] {
  const play = state.lastPlay;
  return [el("h3", "", play ? `Last played by ${name(play.seat)}` : "Last played cards"),
    cards("Last played cards", play?.cards ?? [], "No cards played yet."),
    scoreList("Cards remaining", state.seats.map(seat => `${name(seat.seat)}: ${count(seat.cardsRemaining, "card")}`))];
}

function flowers(label: string, field: Flower[]): HTMLElement {
  return field.length ? group("div", "watch-pieces", label, field.map(card => {
    const label = `Month ${card.month} · ${card.name}`;
    return named(label, `${card.month} · ${card.name}`, "watch-flower");
  })) : el("p", "muted", "No cards on the field.");
}

function koiKoi(state: KoiKoi, name: SeatName): HTMLElement[] {
  return [el("p", "", `Round ${state.round} of ${state.totalRounds}`), el("h3", "", "Field"), flowers("Field cards", state.field),
    ...(state.drawnCard ? [el("h3", "", "Revealed draw"), flowers("Revealed draw", [state.drawnCard])] : []),
    ...(state.result ? [el("p", "", state.result.winnerSeat !== null ?
      `${name(state.result.winnerSeat)} banked ${points(state.result.points)}.` : "Round drawn.")] : []),
    scoreList("Scores and captures", state.seats.map(seat =>
      `${name(seat.seat)}: ${points(seat.score)} · ${count(seat.handCount, "card")} in hand · ${seat.captured.length} captured${seat.continued ? " · Called Koi-Koi" : ""}`))];
}

function map(label: string, locations: Point[], padding: number): SVGSVGElement {
  const left = Math.min(...locations.map(p => p.x)) - padding;
  const top = Math.min(...locations.map(p => p.y)) - padding;
  const width = Math.max(...locations.map(p => p.x)) - left + padding;
  const height = Math.max(...locations.map(p => p.y)) - top + padding;
  return svg("svg", { viewBox: `${left} ${top} ${width} ${height}`, class: "watch-map", role: "img", "aria-label": label });
}

const ownerColor = (seat: number | null) => seat === null ? "#4d6657" : ["#e6be80", "#9bdab6", "#f7a9a0", "#acbdf6", "#dbc2df", "#e7e8a4"][seat];
function mapConnection(a: Point, b: Point, seat: number | null, width: number): SVGLineElement {
  return svg("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: ownerColor(seat), "stroke-width": width });
}

function mapMark(point: Point, mark: string, owner: number | null, radius: number, label: string): SVGGElement {
  const title = svg("title", {});
  title.textContent = label;
  const caption = svg("text", { x: point.x, y: point.y, "font-size": radius, "text-anchor": "middle", "dominant-baseline": "central" });
  caption.textContent = mark;
  const spot = svg("g", {});
  spot.append(title, svg("circle", { cx: point.x, cy: point.y, r: radius, fill: ownerColor(owner) }), caption);
  return spot;
}

function harbors(state: Harbors, name: SeatName): HTMLElement[] {
  const terrain = ["Timber", "Clay", "Grain", "Stone"];
  const phase: Record<string, string> = { placePier: "Place a pier", placeRoute: "Place a route", roll: "Roll", build: "Build and trade", finished: "Complete" };
  const chart = map("Jade Harbors map", state.nodes, 22);
  const nodes = new Map(state.nodes.map(node => [node.id, node]));
  for (const { a, b, seat } of state.routes) {
    const from = nodes.get(a), to = nodes.get(b);
    if (from && to) chart.append(mapConnection(from, to, seat, seat === null ? 1 : 5));
  }
  for (const tile of state.tiles) {
    chart.append(mapMark(tile, String(tile.number ?? "≈"), null, 11, tile.resource === null ? "Water" :
      `${terrain[tile.resource]} ${tile.number}`));
  }
  for (const node of state.nodes.filter(node => node.seat !== null)) {
    chart.append(mapMark(node, node.level > 1 ? "W" : "P", node.seat, 8,
      `${name(node.seat!)}’s ${node.level > 1 ? "warehouse" : "pier"}`));
  }
  return [el("p", "", `${state.turn > 0 ? `Turn ${state.turn} · ` : ""}${phase[state.phase]}`), el("figure", "watch-chart", chart),
    ...(state.lastRoll?.length ? [dice("Last roll", state.lastRoll)] : []),
    scoreList("Harbors scores", state.seats.map(seat =>
      `${name(seat.seat)}: ${points(seat.points)} · ${count(seat.resourceCount, "resource")}`))];
}

function conquest(state: Conquest, name: SeatName): HTMLElement[] {
  const phase: Record<string, string> = { deploy: "Deploy", attack: "Attack", occupy: "Occupy", fortify: "Fortify", finished: "Complete" };
  const chart = map("Conquest territory map", state.territories, 46);
  const sites = new Map(state.territories.map(site => [site.id, site]));
  for (const site of state.territories) for (const neighbor of site.neighbors) {
    const other = sites.get(neighbor);
    if (other && site.id < neighbor) chart.append(mapConnection(site, other, null, 6));
  }
  for (const site of state.territories) chart.append(mapMark(site, String(site.troops), site.seat, 31,
    `${site.name}: ${name(site.seat)}, ${count(site.troops, "troop")}`));
  return [el("p", "", `Turn ${state.turn} · ${phase[state.phase]}`), el("figure", "watch-chart", chart),
    scoreList("Control of the territories", state.seats.map(seat =>
      `${name(seat.seat)}: ${seat.eliminated ? "Eliminated" :
        `${seat.territories} ${seat.territories === 1 ? "territory" : "territories"} · ${count(seat.troops, "troop")}`}`))];
}

export function watchPosition(game: string, position: object, name: SeatName, finished: boolean): HTMLElement[] {
  let view: HTMLElement[];
  let winners: number[] | undefined;
  if (isBoardId(game)) {
    const state = position as Board;
    view = boardGame(game, state, name);
    winners = state.winners;
  } else switch (game) {
    case "mahjong": view = mahjong(position as Mahjong, name); break;
    case "holdem": view = holdem(position as Holdem, name); winners = oneWinner((position as Holdem).matchWinnerSeat); break;
    case "word-tiles": view = words(position as Words, name); winners = (position as Words).winners; break;
    case "farkle": view = farkle(position as DiceGame, name); winners = (position as DiceGame).winners; break;
    case "backgammon": view = backgammon(position as Backgammon, name); winners = oneWinner((position as Backgammon).winner); break;
    case "big-two": view = bigTwo(position as BigTwo, name); winners = oneWinner((position as BigTwo).winnerSeat); break;
    case "koi-koi": view = koiKoi(position as KoiKoi, name); winners = oneWinner((position as KoiKoi).matchWinnerSeat); break;
    case "jade-harbors": view = harbors(position as Harbors, name); winners = oneWinner((position as Harbors).winnerSeat); break;
    case "conquest": view = conquest(position as Conquest, name); winners = oneWinner((position as Conquest).winnerSeat); break;
    default: return [el("p", "", "A watch view isn’t available for this game.")];
  }
  return finished && winners ? [el("p", "", outcome(winners, name)), ...view] : view;
}
