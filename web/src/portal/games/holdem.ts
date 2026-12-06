import "./holdem.css";
import { button, el, text } from "../dom";
import type { PortalHost } from "../host";
import { HoldemTable } from "./holdem-table";
import type { HoldemCard, HoldemPublicPosition } from "./holdem-table";
import { Multiplayer, nameAt } from "./multiplayer";
import type { MatchView, MultiplayerTable } from "./multiplayer";
import { field } from "./shared";

type Wager = { minTo: number; maxTo: number };
type HandResult = {
  reason: number;
  pots: { chips: number; awards: { seat: number; chips: number }[] }[];
  showdownHands: { seat: number; cards: HoldemCard[]; rank: { category: number } }[];
};
type Position = HoldemPublicPosition & {
  revision: number; smallBlind: number; bigBlind: number; actingSeat: number | null;
  smallBlindSeat: number; bigBlindSeat: number;
  ownCards: HoldemCard[]; result: HandResult | null;
  legalActions: { canFold: boolean; canCheck: boolean; callAmount: number | null; bet: Wager | null; raise: Wager | null } | null;
};
type Action = { kind: "fold" | "check" | "call" | "bet" | "raise"; to?: number };
const categories = ["High card", "One pair", "Two pair", "Three of a kind", "Straight", "Flush",
  "Full house", "Four of a kind", "Straight flush"];

function confirmedCommit(before: MultiplayerTable<Position>, after: MultiplayerTable<Position>): number | null {
  const a = before.position!, b = after.position!;
  // The host can batch bot turns into one outer revision; the engine revision must advance only once.
  if (before.id !== after.id || after.revision !== before.revision + 1 || b.revision !== a.revision + 1 ||
    a.handNumber !== b.handNumber || a.street !== b.street || a.result || b.result || a.actingSeat == null) return null;
  const actor = a.actingSeat;
  const member = before.seats.find(item => item.seat === actor);
  const nextMember = after.seats.find(item => item.seat === actor);
  if (member?.bot !== nextMember?.bot || member?.name !== nextMember?.name) return null;
  const committed = (position: Position) => position.seats.find(item => item.seat === actor)?.streetCommitted ?? 0;
  return committed(b) > committed(a) ? actor : null;
}

function view(play: (action: Action) => void, next: () => void): MatchView<Position> {
  const status = el("p", "feature-status");
  status.tabIndex = -1;
  status.setAttribute("role", "status");
  const surface = new HoldemTable("Hold’em table");
  const awards = el("p", "poker-awards");
  const nextHand = button("Next hand", "button primary", next);
  const fold = button("Fold", "button secondary", () => play({ kind: "fold" }));
  const check = button("Check", "button primary", () => play({ kind: "check" }));
  const call = button("Call", "button primary", () => play({ kind: "call" }));
  const chips = el("input");
  chips.type = "number";
  chips.inputMode = "numeric";
  chips.required = true;
  chips.step = "1";
  const range = el("p", "feature-hint");
  range.id = "holdem-range";
  chips.setAttribute("aria-describedby", range.id);
  const submit = button("", "button primary");
  submit.type = "submit";
  const wager = el("form", "poker-wager", field("Street total (chips)", chips), submit, range);
  const controls = el("section", "feature-panel", el("h2", "", "At the rail"),
    status, awards, el("div", "feature-controls", check, call, fold, nextHand), wager);
  let action: "bet" | "raise" = "bet";
  let previous = "";
  let enabled = false;
  let live: MultiplayerTable<Position> | undefined;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const resetMotion = () => { live = undefined; surface.stopCommit(); };
  reduced.addEventListener("change", resetMotion);
  document.addEventListener("court-motion-preference", resetMotion);
  document.addEventListener("visibilitychange", () => { if (document.hidden) resetMotion(); });
  window.addEventListener("pagehide", resetMotion);
  window.addEventListener("offline", resetMotion);
  wager.addEventListener("submit", event => {
    event.preventDefault();
    if (enabled && !wager.hidden && chips.checkValidity()) play({ kind: action, to: chips.valueAsNumber });
  });
  const root = el("div", "feature-stack holdem-layout", surface.root, controls);
  return {
    root,
    show(table, canPlay) {
      const position = table.position!;
      const { actingSeat, result, matchWinnerSeat, legalActions: legal } = position;
      const describe = (seat: number) => nameAt(table, seat);
      enabled = canPlay;
      text(status, matchWinnerSeat != null ? matchWinnerSeat === table.seat ? "You won the table." : `${describe(matchWinnerSeat)} wins the table.` :
        result ? result.reason === 1 ? "Showdown · hand complete" : "Hand complete · all other players folded" :
          actingSeat === table.seat ? "Your turn" :
            actingSeat != null ? `${describe(actingSeat)}’s turn` : "Hand in progress");
      const awardTotals = new Map<number, number>();
      for (const { awards } of result?.pots ?? []) {
        for (const { seat, chips } of awards) awardTotals.set(seat, (awardTotals.get(seat) ?? 0) + chips);
      }
      text(awards, [...awardTotals].map(([seat, amount]) => seat === table.seat
        ? `You take ${amount} chips.` : `${describe(seat)} takes ${amount} chips.`).join(" "));
      awards.hidden = !awardTotals.size;

      const active = document.activeElement;
      for (const [control, available] of [[fold, legal?.canFold], [check, legal?.canCheck], [call, legal?.callAmount != null],
        [nextHand, !!result && matchWinnerSeat == null && table.status === "playing"]] as const) {
        control.hidden = !available;
        control.disabled = !canPlay;
      }
      if (legal?.callAmount != null) text(call, `Call ${legal.callAmount}`);
      const allowed = legal?.bet ?? legal?.raise;
      wager.hidden = !allowed;
      if (allowed) {
        action = legal?.bet ? "bet" : "raise";
        chips.min = String(allowed.minTo);
        chips.max = String(allowed.maxTo);
        if (previous !== `${table.id}/${table.revision}`) chips.value = chips.min;
        text(range, `Choose a total from ${allowed.minTo} to ${allowed.maxTo} chips, including any chips you’ve put in this street.`);
        text(submit, action === "raise" ? "Raise" : "Bet");
      }
      chips.disabled = submit.disabled = !canPlay;
      if (active instanceof HTMLElement && active.closest("[hidden]")) status.focus();

      const stamp = `${table.id}/${table.revision}`;
      const before = live;
      if (canPlay && !document.hidden) live = table;
      else resetMotion();
      if (stamp === previous) return;
      previous = stamp;
      const hands = new Map<number, { faces: HoldemCard[]; category?: string }>();
      hands.set(table.seat, { faces: position.ownCards });
      for (const shown of result?.showdownHands ?? []) {
        hands.set(shown.seat, { faces: shown.seat === table.seat ? position.ownCards : shown.cards,
          category: categories[shown.rank.category] ?? "Shown hand" });
      }
      const { handNumber, buttonSeat, street, potChips, board, seats } = position;
      surface.show({ position: { handNumber, buttonSeat, street, potChips, board, seats, matchWinnerSeat },
        roster: table.seats, turnSeat: actingSeat }, {
        viewerSeat: table.seat, blinds: [position.smallBlind, position.bigBlind], hands,
        blindSeats: [position.smallBlindSeat, position.bigBlindSeat],
        chipsAwarded: result ? [...awardTotals.values()].reduce((total, chips) => total + chips, 0) : null,
      });
      if (before && live && !reduced.matches && document.documentElement.dataset.reducedMotion !== "true") {
        const seat = confirmedCommit(before, live);
        if (seat != null) surface.confirmCommit(seat);
      }
    },
  };
}

export function mount(host: PortalHost): void {
  new Multiplayer(host, {
    game: "holdem", endpoint: "poker", playerCounts: [2, 3, 4, 5, 6, 7, 8], view,
    setupHint: "Choose 2–8 players, including you. At an eight-player table, play with seven bots or open seven seats for other players.",
  });
}
