import "./last-turns.css";
import { el, wind } from "./dom";
import { meldTitle, publicMelds } from "./melds";
import type { Face, Meld, Seat, Settlement, Snapshot } from "./protocol";
import { faceName } from "./tile";

type PublicWin = Pick<Settlement["winners"][number], "winBy" | "winningTiles">;
export type PublicTurn = { seat: Seat } & ({ discards: Face[] } | { meld: Meld } | { win: PublicWin });
const turnLimit = 6;

export class LastTurns {
  private readonly empty = el("p", "note", "No public turns seen in this hand yet.");
  private readonly list = el("ol", "last-turns-list");
  readonly root = el("div", "last-turns",
    el("p", "note", "Newest first. Only public discards and calls seen here. Opening this doesn’t pause play."),
    this.empty, this.list);

  constructor() {
    this.list.setAttribute("role", "list");
    this.list.setAttribute("aria-label", "Recent public actions");
    this.list.hidden = true;
  }

  add(state: Snapshot, turns: PublicTurn[]): void {
    if (!turns.length) return;
    const nameOf = (seat: Seat) => seat === state.self.seat ? "You" :
      state.room.seats.find(player => player.seat === seat)?.displayName ?? wind(seat, state.game!.dealerSeat);
    this.list.prepend(...turns.map(turn => {
      const name = nameOf(turn.seat);
      let action: string, detail: string;
      if ("discards" in turn) {
        action = `${name} discarded`;
        detail = turn.discards.map(faceName).join(", ");
      } else if ("meld" in turn) {
        const [meld] = publicMelds([turn.meld]);
        const title = meld.kind === "chi" ? "Cha (sequence)" : meld.kind === "peng" ? "Peng (triplet)" : meldTitle(meld);
        action = `${name} called ${title}`;
        const tiles = meld.tiles.map(faceName);
        detail = meld.tiles.every(face => face === null) ? "Tiles concealed" :
          tiles.every(face => face === tiles[0]) ? `${tiles[0]} × ${tiles.length}` : tiles.join(", ");
        if (meld.fromSeat !== null && meld.method !== "added") {
          detail += meld.fromSeat === state.self.seat ? " · from you" : ` · from ${nameOf(meld.fromSeat)}`;
        }
      } else {
        const { winBy, winningTiles } = turn.win;
        const method = winBy === "selfDraw" ? "Self-draw" : winBy === "robKong" ? "Robbed a Kong" : "Off a discard";
        action = `${name} won with Hu`;
        detail = `${winningTiles.map(faceName).join(", ")} · ${method}`;
      }
      return el("li", "", el("strong", "", action), el("span", "", detail));
    }));
    while (this.list.childElementCount > turnLimit) this.list.lastElementChild!.remove();
    this.list.hidden = false;
    this.empty.hidden = true;
  }

  reset(): void {
    this.list.replaceChildren();
    this.list.hidden = true;
    this.empty.hidden = false;
  }
}
