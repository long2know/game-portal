import { el, places, reconcile, text, wind } from "./dom";
import { publicMelds, setMelds } from "./melds";
import type { Face, Game, GameSeat, MatchHands, RoomSeat, Seat } from "./protocol";
import { tileLabel } from "./tile";

type Trigger = { seat: Seat; faces: Face[] };
type BoardSeat = Pick<RoomSeat, "seat" | "kind" | "displayName"> & { away?: boolean };
type BoardFrame = Pick<Game, "handNumber" | "dealerSeat" | "phase" | "turnSeat" | "wallCount" | "seats"> & {
  matchHands: MatchHands;
  trigger?: Trigger | null;
  kongDiscards?: Trigger | null;
  recentDiscard?: Trigger | null;
};

function lane(stage: HTMLElement, plane: HTMLElement, place: string, inspect?: HTMLButtonElement) {
  const wall = el("div", `wall wall--${place}`);
  const backs = el("div", `backs backs--${place}`);
  const river = el("ol", `river river--${place}`);
  const label = el("div", `seat-label seat-label--${place}`);
  const wind = el("span", "seat-wind");
  wind.setAttribute("aria-hidden", "true");
  const name = el("strong", "seat-name");
  const details = el("span", "seat-details");
  const melds = el("div", "edge-melds");
  const reveals = el("div", "edge-reveals");
  const score = el("span", "seat-score");
  const feedback = el("span", "seat-feedback");
  feedback.setAttribute("aria-hidden", "true");
  feedback.hidden = true;
  const plate = inspect ?? el("div", "seat-plate");
  plate.append(wind, el("span", "seat-label-text", name, details),
    el("span", "seat-ledger", el("small", "", "Table"), score));
  if (inspect) {
    const mark = el("span", "seat-inspect-mark");
    mark.setAttribute("aria-hidden", "true");
    inspect.append(mark);
  } else backs.setAttribute("role", "img");
  label.append(plate, feedback, melds, reveals);
  stage.append(label);
  plane.append(wall, backs, river);
  wall.setAttribute("aria-hidden", "true");
  if (inspect) backs.setAttribute("aria-hidden", "true");
  return { inspect, plate, name, wind, details, label, wall, backs, river, melds, reveals, score, feedback };
}

export type Lane = ReturnType<typeof lane>;

function blocks(parent: HTMLElement, count: number): void {
  while (parent.childElementCount > count) parent.lastElementChild!.remove();
  while (parent.childElementCount < count) parent.append(el("span"));
}

export function setPublicFaces(parent: HTMLElement, faces: readonly Face[]): void {
  reconcile(parent, faces, (face, i) => `${i}:${face}`, face => tileLabel(face));
}

function updateLane(
  lane: Lane, lobby: BoardSeat, game: GameSeat, localSeat: Seat | null, dealer: Seat,
  active: boolean, wall: number, latest: number, total: number,
): void {
  const own = lobby.seat === localSeat;
  const direction = wind(lobby.seat, dealer);
  const name = own ? "You" : lobby.displayName ?? "Open seat";
  text(lane.name, name);
  text(lane.wind, direction[0]);
  lane.label.classList.toggle("current", active);
  lane.label.classList.toggle("quiet-seat", !!lobby.away);
  lane.label.dataset.seat = String(lobby.seat);
  if (lane.inspect) {
    lane.inspect.dataset.inspectSeat = String(lobby.seat);
    lane.inspect.setAttribute("aria-label", `${name} (${direction}) exposed tiles`);
  } else {
    lane.backs.setAttribute("aria-label", `${name}’s rack: ${game.concealedCount} concealed tiles`);
  }
  const isDealer = lobby.seat === dealer;
  const presence = lobby.kind === "bot" ? " · Bot" : lobby.away ? " · Away" : "";
  text(lane.details, `${isDealer ? "Dealer" : direction}${presence}`);
  text(lane.score, total);
  lane.plate.title = `${isDealer ? "Dealer" : direction}${presence} · ${game.concealedCount} concealed · Table total: ${total} · Match total: ${game.total}`;
  lane.river.setAttribute("aria-label", `${direction} discards, oldest first`);
  if (lane.inspect) lane.river.style.setProperty("--tiles", String(game.discards.length));
  blocks(lane.wall, wall);
  blocks(lane.backs, own ? 0 : game.concealedCount);
  if (!own) setMelds(lane.melds, publicMelds(game.melds), dealer);
  reconcile(lane.river, game.discards, (face, i) => `${i}:${face}`, face =>
    el("li", "river-tile", tileLabel(face)), (node, _, i) =>
    node.classList.toggle("last-discard", i >= game.discards.length - latest));
  setPublicFaces(lane.reveals, game.revealedTiles);
}

export class MahjongBoard {
  readonly stage = el("div", "board-stage");
  readonly plane = el("div", "board-plane");
  readonly trigger = el("div", "center-trigger");
  private readonly discardTiles = el("div", "kong-tiles");
  readonly kongDiscards = el("div", "kong-discards", el("strong", "kong-title", "Kong discards"), this.discardTiles);
  private readonly wallText = el("strong", "wall-count");
  private readonly tableCaption = el("span", "table-caption");
  readonly center = el("div", "board-center", this.tableCaption, el("div", "center-wall", this.wallText, " wall"),
    this.trigger, this.kongDiscards);
  readonly lanes: Lane[];

  constructor(seatTrigger?: () => HTMLButtonElement) {
    this.stage.setAttribute("aria-label", "Four-seat table and discard rivers");
    const corners = ["nw", "ne", "sw", "se"].map(position => {
      const marker = el("i", `plane-corner corner-${position}`);
      marker.dataset.corner = position;
      marker.setAttribute("aria-hidden", "true");
      return marker;
    });
    this.lanes = places.map(place => lane(this.stage, this.plane, place, seatTrigger?.()));
    this.plane.prepend(el("div", "board-well"), ...corners);
    this.plane.append(this.center);
    this.stage.prepend(this.plane);
    this.kongDiscards.setAttribute("role", "group");
    this.kongDiscards.setAttribute("aria-label", "Kong discards");
    this.kongDiscards.hidden = true;
  }

  update(frame: BoardFrame, roster: readonly BoardSeat[], viewFrom: Seat, localSeat: Seat | null,
    score: (seat: Seat) => number): void {
    const { dealerSeat, handNumber, matchHands, phase, turnSeat, wallCount, trigger, kongDiscards, recentDiscard } = frame;
    text(this.wallText, wallCount);
    text(this.tableCaption, `Hand ${handNumber} / ${matchHands}`);
    const ordinaryTrigger = kongDiscards ? null : trigger;
    setPublicFaces(this.trigger, ordinaryTrigger?.faces ?? []);
    this.trigger.setAttribute("aria-label", ordinaryTrigger ? `${wind(ordinaryTrigger.seat, dealerSeat)} played` : "");
    setPublicFaces(this.discardTiles, kongDiscards?.faces ?? []);
    this.kongDiscards.hidden = !kongDiscards;
    const blocksLeft = Math.ceil(wallCount / 3);
    this.lanes.forEach((lane, i) => {
      const seat = ((viewFrom + i) % 4) as Seat;
      const lobby = roster.find(item => item.seat === seat);
      const table = frame.seats.find(item => item.seat === seat);
      if (!lobby || !table) return;
      const wall = Math.floor(blocksLeft / 4) + (seat < blocksLeft % 4 ? 1 : 0);
      // An added-kong robbery offer has no matching tile in the river.
      const last = recentDiscard ?? (phase === "claim" ? trigger : null);
      const recent = kongDiscards?.seat === seat ? kongDiscards.faces.length :
        last?.seat === seat && last.faces.every((face, i) =>
          face === table.discards.at(i - last.faces.length)) ? last.faces.length : 0;
      updateLane(lane, lobby, table, localSeat, dealerSeat, turnSeat === seat && phase === "turn", wall, recent, score(seat));
    });
  }
}
