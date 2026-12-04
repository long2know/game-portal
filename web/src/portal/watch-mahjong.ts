import "../mahjong-board.css";
import "./watch-mahjong.css";
import { SeatCast } from "../actors";
import { el, reconcile, text, wind } from "../dom";
import { MahjongBoard, setPublicFaces } from "../mahjong-board";
import { rulesProfile } from "../mahjong-profile";
import { meldKey, meldTitle, publicMelds, setMelds } from "../melds";
import type { Face, GameSeat, MatchHands, Meld, RulesVersion, Seat } from "../protocol";
import { faceName } from "../tile";

type Position = {
  handNumber: number; matchHands: MatchHands; rulesVersion: RulesVersion; dealerSeat: Seat;
  phase: "turn" | "claim" | "settled"; paused: boolean; wallCount: number;
  kongRoll: { seat: Seat; dice: [number, number] } | null;
  trigger: { seat: Seat; faces: Face[] } | null;
  seats: (GameSeat & { tableTotal: number })[];
  settlement: { reason: "win" | "draw"; nextDealerSeat: Seat; winners: Seat[] } | null;
};

export type MahjongWatch = {
  game: "mahjong"; revision: number; status: "waiting" | "playing" | "finished"; turnSeat: Seat | null;
  seats: { seat: Seat; name: string; bot: boolean; occupied: boolean }[];
  position: Position | null;
};

type BoardUpdate = MahjongWatch & { position: Position };
type Sample = Pick<BoardUpdate, "revision" | "position">;
type PublicPlay = { seat: Seat; faces: Face[] } | { seat: Seat; meld: Meld };

function observedPlay(before: Sample | undefined, after: BoardUpdate): PublicPlay | undefined {
  const { position: game } = after;
  const prior = before?.position;
  // A poll gap is not a move log. Only name a change when two adjacent commits establish it.
  if (!before || !prior || after.revision !== before.revision + 1 || game.handNumber !== prior.handNumber ||
    game.dealerSeat !== prior.dealerSeat || game.wallCount > prior.wallCount || prior.phase === "settled" ||
    game.phase === "settled" || game.paused || game.trigger) return;
  const plays: PublicPlay[] = [];
  for (const seat of game.seats) {
    const previous = prior.seats.find(item => item.seat === seat.seat);
    if (!previous) continue;
    if (seat.discards.length > previous.discards.length &&
      previous.discards.every((face, i) => face === seat.discards[i])) {
      plays.push({ seat: seat.seat, faces: seat.discards.slice(previous.discards.length) });
    }
    seat.melds.forEach((meld, i) => {
      if (!previous.melds[i] || meldKey(previous.melds[i], i) !== meldKey(meld, i)) plays.push({ seat: seat.seat, meld });
    });
  }
  if (plays.length === 1) return plays[0];
}

const viewFrom = 0;
const publicTiles = (className: string, label: string) => {
  const group = el("div", className);
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", label);
  return group;
};

export class MahjongWatchBoard {
  readonly root = el("div", "watch-mahjong-shell");
  private readonly board = new MahjongBoard();
  private readonly castLayer = el("div", "seat-cast");
  private readonly cast = new SeatCast(this.castLayer, this.board.center);
  private readonly phase = el("strong", "turn-title");
  private readonly profile = el("span", "game-info");
  private readonly cue = el("span", "game-info watch-play-cue");
  private readonly outcome = el("strong");
  private readonly continuation = el("p", "muted");
  private readonly result = el("div", "watch-mahjong-result", this.outcome, this.continuation);
  private readonly tileRows = el("div", "watch-tile-rows");
  private readonly noTiles = el("p", "muted", "No public tiles yet.");
  private readonly table = el("section", "play watch-mahjong",
    el("div", "turnbar", el("div", "turn-ident", this.phase, this.profile, this.cue)), this.board.stage, this.result,
    el("details", "watch-tile-details", el("summary", "", "Read public tiles"), this.noTiles, this.tileRows));
  private previous: Sample | undefined;

  constructor() {
    this.root.setAttribute("data-portal-mahjong", "");
    this.phase.setAttribute("role", "status");
    this.cue.setAttribute("aria-live", "polite");
    this.castLayer.setAttribute("aria-hidden", "true");
    this.board.plane.after(this.castLayer);
    this.result.setAttribute("aria-live", "polite");
    this.table.setAttribute("aria-label", "Mahjong spectator table");
    this.root.append(this.table);
  }

  update(view: BoardUpdate): void {
    const { position, revision, seats, turnSeat, status } = view;
    const { handNumber, phase, paused, dealerSeat, trigger, kongRoll, settlement } = position;
    const name = (seat: Seat) => seats.find(item => item.seat === seat)?.name || `Seat ${seat + 1}`;
    const observed = observedPlay(this.previous, view);
    this.previous = { revision, position };
    const publicFaces = (faces: readonly Face[]) => faces.map(faceName).join(", ");
    const recentDiscard = observed && "faces" in observed ? observed : null;
    this.board.update({ ...position, turnSeat, recentDiscard }, seats.map(seat => ({
      seat: seat.seat, displayName: seat.occupied ? name(seat.seat) : null,
      kind: seat.bot ? "bot" : seat.occupied ? "human" : "open",
    })), viewFrom, null, seat => position.seats.find(item => item.seat === seat)?.tableTotal ?? 0);
    this.cast.present({
      viewFrom, dealerSeat, turnSeat, triggerSeat: trigger?.seat ?? null, phase, paused,
      roll: kongRoll && { key: `${handNumber}:${kongRoll.seat}:${kongRoll.dice.join()}`,
        dice: kongRoll.dice, lowerDie: Math.min(...kongRoll.dice) },
      winners: settlement?.winners,
    });
    text(this.profile, rulesProfile(position.rulesVersion).label);
    text(this.phase, status === "finished" ? "Match finished" : phase === "settled" ? "Between hands" :
      paused ? "Table paused" : phase === "claim" ? "Claim window" : turnSeat === null ? "In play" : `${name(turnSeat)}’s turn`);
    text(this.cue, trigger ? `Claim from ${name(trigger.seat)} · ${publicFaces(trigger.faces)}` :
      recentDiscard ? `${name(recentDiscard.seat)} discarded ${publicFaces(recentDiscard.faces)}` :
      observed && "meld" in observed ? `${name(observed.seat)} · ${meldTitle(observed.meld)}` : "");
    this.table.toggleAttribute("data-finished", status === "finished");
    this.result.hidden = !settlement;
    if (settlement) {
      const { winners, nextDealerSeat } = settlement;
      text(this.outcome, settlement.reason === "draw" ? "This hand ended in a draw." :
        `${winners.map(name).join(" and ")} ${winners.length === 1 ? "wins" : "win"} the hand.`);
      text(this.continuation, status === "finished" ? "The final table remains on view." :
        `Waiting for the next hand. ${name(nextDealerSeat)} will deal.`);
    }

    const played = position.seats.filter(seat => seat.discards.length || seat.melds.length || seat.revealedTiles.length);
    this.noTiles.hidden = played.length > 0;
    reconcile(this.tileRows, played, seat => String(seat.seat), () =>
      el("section", "watch-tile-row", el("h2"), publicTiles("watch-detail-river", "Discards, oldest first"),
        publicTiles("watch-detail-melds", "Melds"), publicTiles("watch-detail-reveals", "Opening evidence")), (row, seat) => {
      const [heading, river, melds, reveals] = Array.from(row.children) as HTMLElement[];
      text(heading, `${name(seat.seat)} · ${wind(seat.seat, dealerSeat)}`);
      setPublicFaces(river, seat.discards);
      setMelds(melds, publicMelds(seat.melds), dealerSeat);
      setPublicFaces(reveals, seat.revealedTiles);
    });
  }
}
