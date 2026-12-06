import "./holdem-table.css";
import type { Seat } from "../api";
import { el, svg, text } from "../dom";
import { cardFace, suits } from "./cards";

export type HoldemCard = { rank: number; suit: number };
export type HoldemPublicPosition = {
  handNumber: number; buttonSeat: number; street: number; potChips: number; matchWinnerSeat: number | null;
  board: readonly HoldemCard[];
  seats: readonly {
    seat: number; stack: number; streetCommitted: number; handCommitted: number;
    dealtIn: boolean; folded: boolean; isAllIn: boolean;
  }[];
};
type PublicTable = { position: HoldemPublicPosition; roster: readonly Seat[]; turnSeat: number | null };
type PlayerPresentation = {
  viewerSeat: number; blinds: readonly [number, number]; chipsAwarded: number | null;
  blindSeats: readonly [number, number];
  hands: ReadonlyMap<number, { faces: readonly HoldemCard[]; category?: string }>;
};

const streets = ["Preflop", "Flop", "Turn", "River"];
const cast = ["fox", "rabbit", "tanuki", "dragon", "crane", "otter", "stag", "owl"] as const;
const castSheet = new URL("./holdem-cast.svg?no-inline", import.meta.url).href;
// Clockwise from six o'clock. Rotate the seat IDs, not the portraits or cards.
const spots = [
  ["near", "far"],
  ["near", "upper-left", "upper-right"],
  ["near", "left", "far", "right"],
  ["near", "lower-left", "upper-left", "upper-right", "lower-right"],
  ["near", "lower-left", "upper-left", "far", "upper-right", "lower-right"],
  ["near", "lower-left", "side-left", "back-left", "back-right", "side-right", "lower-right"],
  ["near", "lower-left", "side-left", "upper-left", "far", "upper-right", "side-right", "lower-right"],
];

function cards(projected: readonly HoldemCard[]): HTMLElement[] {
  return projected.map(card => cardFace({ rank: card.rank, suit: suits[card.suit] }));
}

function portrait(seat: number): SVGSVGElement {
  const art = svg("svg", { class: "poker-portrait", viewBox: "0 0 48 48", "aria-hidden": "true", focusable: "false" });
  art.append(svg("use", { href: `${castSheet}#${cast[seat]}` }));
  return art;
}

function renderSeat({ position, roster, turnSeat }: PublicTable, chair: HoldemPublicPosition["seats"][number],
  spot: string, player?: PlayerPresentation): HTMLElement {
  const { seat, stack, streetCommitted, dealtIn, folded, isAllIn } = chair;
  const member = roster.find(item => item.seat === seat);
  const mine = seat === player?.viewerSeat;
  const name = mine ? "You" : member?.name || `Seat ${seat + 1}`;
  const label = el("strong", "poker-seat-name", name);
  label.title = name;
  const dealer = seat === position.buttonSeat;
  const acting = seat === turnSeat;
  const state = folded ? "Folded" : isAllIn ? "All-in" : !dealtIn ? "Sitting out" : "";
  const hand = player?.hands.get(seat);
  const blind = seat === player?.blindSeats[0] ? "Small blind" : seat === player?.blindSeats[1] ? "Big blind" : null;
  const blindMark = blind ? el("abbr", "poker-blind", blind === "Small blind" ? "SB" : "BB") : null;
  if (blindMark && blind) blindMark.title = blind;
  const marks = el("div", "poker-seat-marks",
    ...(dealer ? [el("span", "poker-dealer", "Dealer")] : []),
    ...(blindMark ? [blindMark] : []),
    ...(acting ? [el("span", "poker-turn", "To act")] : []),
    ...(state ? [el("span", "poker-seat-state", state)] : []),
    ...(hand?.category ? [el("span", "poker-category", hand.category)] : []));
  const plate = el("div", "poker-nameplate",
    portrait(seat), el("div", "poker-seat-copy", label, el("p", "poker-stack", `${stack} chips`)), marks);
  const anchor = el("div", "poker-seat-anchor", plate);
  const row = el("li", "poker-seat", anchor);
  row.dataset.seat = String(seat);
  row.dataset.spot = spot;
  row.toggleAttribute("data-acting", acting);
  row.toggleAttribute("data-you", mine);
  row.toggleAttribute("data-folded", folded);

  if (hand || dealtIn) {
    const pocket = el("div", `poker-seat-cards${mine ? " poker-own" : ""}`,
      ...(hand?.faces.length ? cards(hand.faces) : mine ? [el("span", "poker-no-cards", "No cards this hand.")] :
        [cardFace(), cardFace()]));
    pocket.setAttribute("role", "group");
    pocket.setAttribute("aria-label", mine ? "Your cards" : `${name}’s cards`);
    anchor.append(pocket);
  }
  if (streetCommitted > 0) {
    const stack = el("span", "poker-chip-stack");
    stack.setAttribute("aria-hidden", "true");
    const amount = el("div", "poker-commitment", stack, el("span", "", `In ${streetCommitted}`));
    amount.setAttribute("role", "group");
    amount.setAttribute("aria-label", `${name}: ${streetCommitted} chips committed this street`);
    row.append(amount);
  }
  return row;
}

export class HoldemTable {
  readonly root: HTMLElement;
  private readonly caption = el("p", "poker-hand-caption");
  private readonly pot = el("strong", "poker-pot");
  private readonly board = el("div", "poker-community");
  private readonly seats = el("ul", "poker-seats");
  private readonly stage: HTMLElement;
  private flight?: Animation;

  constructor(label: string) {
    this.board.setAttribute("role", "group");
    this.board.setAttribute("aria-label", "Community cards");
    this.seats.setAttribute("role", "list");
    this.seats.setAttribute("aria-label", "Seats and chip counts");
    const rail = el("div", "poker-rail", el("div", "poker-felt"));
    rail.setAttribute("aria-hidden", "true");
    this.stage = el("div", "poker-stage", rail, el("div", "poker-board", this.caption, this.pot, this.board), this.seats);
    this.root = el("section", "poker-table", this.stage);
    this.root.setAttribute("aria-label", label);
  }

  show(table: PublicTable, player?: PlayerPresentation): void {
    this.stopCommit();
    const { handNumber, street, seats, board, potChips } = table.position;
    text(this.caption, `Hand ${handNumber} · ${streets[street]}${player ? ` · Blinds ${player.blinds.join("/")}` : ""}`);
    const awarded = player?.chipsAwarded;
    text(this.pot, awarded != null ? `${awarded} chips awarded` : `${potChips} chips in the pot`);
    this.board.replaceChildren(...cards(board), ...Array.from({ length: 5 - board.length }, () => {
      const slot = el("span", "poker-card-slot");
      slot.setAttribute("aria-hidden", "true");
      return slot;
    }));
    const order = [...seats].sort((a, b) => a.seat - b.seat);
    const near = order.findIndex(seat => seat.seat === (player?.viewerSeat ?? 0));
    order.push(...order.splice(0, Math.max(0, near)));
    this.stage.classList.toggle("poker-wide", order.length > 6);
    this.seats.replaceChildren(...order.map((seat, i) => renderSeat(table, seat, spots[order.length - 2][i], player)));
  }

  confirmCommit(seat: number): void {
    const row = this.seats.querySelector(`[data-seat="${seat}"]`);
    const from = row?.querySelector(".poker-portrait")?.getBoundingClientRect();
    const stack = row?.querySelector(".poker-chip-stack");
    if (!from || !stack) return;
    const to = stack.getBoundingClientRect();
    const chip = el("span", "poker-chip-flight");
    stack.append(chip);
    const x = from.x + from.width / 2 - to.x - to.width / 2;
    const y = from.y + from.height / 2 - to.y - to.height / 2;
    this.flight = chip.animate([
      { transform: `translate(${x}px, ${y}px)`, opacity: .7 },
      { opacity: 1, offset: .78 },
      { transform: "translate(0, 0)", opacity: 0 },
    ], { duration: 300, easing: "ease-out" });
    const remove = () => chip.remove();
    void this.flight.finished.then(remove, remove);
  }

  stopCommit(): void {
    this.flight?.cancel();
    this.flight = undefined;
  }
}
