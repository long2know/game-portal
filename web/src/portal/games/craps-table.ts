import type { Seat } from "../api";
import { el, text } from "../dom";
import { drawDie } from "./craps-die";
import { feltName, feltRosterName, noFeltMotion, osReducedMotion } from "./felt";

export type CrapsLine = "pass" | "dont-pass";
type Result = {
  round: number; shooter: number; rollNumber: number; dice: number[]; total: number; point: number | null;
  outcome: CrapsLine | "dont-pass-push";
  reason: "come-out-7-or-11" | "come-out-2-or-3" | "come-out-12" | "point-made" | "seven-out";
  seats: { seat: number; bet: CrapsLine | null; stake: number; outcome: "win" | "loss" | "push" | "sit-out";
    returned: number; net: number; stack: number }[];
};
export type CrapsView = {
  phase: "betting" | "rolling" | "finished";
  round: number; totalRounds: number; shooter: number; turnSeat: number | null; point: number | null;
  dice: number[]; rollNumber: number;
  seats: { seat: number; stack: number; bet: CrapsLine | null; stake: number; decided: boolean }[];
  winners: number[];
  lastResult?: Result | null;
};

const points = [4, 5, 6, 8, 9, 10];
const format = new Intl.NumberFormat("en-US");
const amount = (n: number) => format.format(n);
const chips = (n: number) => `${amount(n)} ${n === 1 ? "chip" : "chips"}`;
const lineName = (line: CrapsLine) => line === "pass" ? "Pass" : "Don’t Pass";
const reasons: Record<Result["reason"], string> = {
  "come-out-7-or-11": "Come-out win", "come-out-2-or-3": "Craps on the come-out",
  "come-out-12": "Come-out 12", "point-made": "Point made", "seven-out": "Seven-out",
};

function settlement(seat: Result["seats"][number]): string {
  if (!seat.bet) return "Sat out";
  const { outcome, returned, net } = seat;
  const signed = net === 0 ? "0" : `${net > 0 ? "+" : "−"}${amount(Math.abs(net))}`;
  const result = outcome === "win" ? "Won" : outcome === "loss" ? "Lost" : "Push";
  return `${lineName(seat.bet)} · ${result} · ${signed} net · ${chips(returned)} returned`;
}

export class CrapsTable {
  readonly heading = el("h2");
  private readonly round = el("span");
  private readonly point = el("span", "felt-tag");
  private readonly shooter = el("p", "felt-note");
  private readonly note = el("p", "felt-note craps-roll-value");
  private readonly empty = el("span", "craps-ready", "Dice ready");
  private readonly dice = [el("div", "craps-die"), el("div", "craps-die")];
  private readonly tray = el("div", "craps-tray", ...this.dice);
  private readonly numbers = points.map(n => el("span", "", String(n)));
  private readonly stage = el("div", "craps-stage");
  private readonly roster = el("ul", "felt-seats craps-seats");
  private readonly resultTitle = el("h3");
  private readonly resultCaption = el("p", "felt-note");
  private readonly payoutList = el("ul", "felt-seats craps-seats");
  private readonly result = el("section", "felt-controls craps-result", this.resultTitle, this.resultCaption,
    el("details", "felt-details", el("summary", "", "Payouts by seat"), this.payoutList));
  private readonly preferences = new AbortController();
  readonly root: HTMLElement;
  private animations: Animation[] = [];

  constructor() {
    this.heading.tabIndex = -1;
    this.heading.setAttribute("aria-live", "polite");
    this.note.setAttribute("role", "status");
    this.tray.setAttribute("role", "img");
    this.roster.setAttribute("role", "list");
    this.roster.setAttribute("aria-label", "Play-chip stacks");
    this.payoutList.setAttribute("role", "list");
    this.payoutList.setAttribute("aria-label", "Settled payouts");
    const band = el("div", "craps-points", ...this.numbers);
    band.setAttribute("aria-hidden", "true");
    const lines = el("div", "craps-lines", el("span", "", "Don’t Pass"), el("span", "", "Pass Line"));
    lines.setAttribute("aria-hidden", "true");
    this.stage.append(band, el("div", "craps-dice-bay", this.empty, this.tray), lines);
    this.root = el("div", "felt-table craps-table",
      el("section", "felt-feature",
        el("header", "felt-header", el("div", "", el("p", "felt-kicker", "Play chips · No cash value"), this.heading),
          el("div", "felt-meta", this.round, this.point)),
        this.stage,
        el("div", "felt-caption", this.shooter, this.note)),
      this.roster, this.result);
    const reduce = () => { if (noFeltMotion()) this.stop(); };
    const { signal } = this.preferences;
    document.addEventListener("visibilitychange", reduce, { signal });
    document.addEventListener("court-motion-preference", reduce, { signal });
    osReducedMotion.addEventListener("change", reduce, { signal });
  }

  show(position: CrapsView, roster: Seat[], viewer: number | null, animate = false): void {
    const { phase, round, totalRounds, shooter, turnSeat, point, dice, rollNumber, winners, lastResult } = position;
    const name = (seat: number) => feltName(roster, seat, viewer);
    const finished = phase === "finished";
    text(this.heading, finished ? winners.length > 1 ? `Tie: ${winners.map(name).join(", ")}` :
      winners.length === 0 ? "Match complete" : winners[0] === viewer ? "You win" : `${name(winners[0])} wins` :
      phase === "rolling" ? "Ready to roll" : turnSeat === null ? "Line decisions" :
        turnSeat === viewer ? "Choose your line" : `Waiting for ${name(turnSeat)}`);
    text(this.round, `Round ${round} of ${totalRounds}`);
    text(this.point, finished ? "Final" : point === null ? "Come-out" : `Point ${point}`);
    text(this.shooter, `${finished ? "Last shooter" : "Shooter"}: ${feltRosterName(roster, shooter, viewer)}`);
    this.stage.dataset.roll = String(rollNumber);
    this.numbers.forEach((node, i) => node.toggleAttribute("data-point", point === points[i]));
    const hasDice = dice.length === 2;
    this.tray.hidden = !hasDice;
    this.empty.hidden = hasDice;
    if (hasDice) {
      this.tray.setAttribute("aria-label", `Dice: ${dice[0]} and ${dice[1]}`);
      text(this.note, `Roll ${rollNumber} · ${dice[0]} + ${dice[1]} = ${dice[0] + dice[1]}`);
      this.dice.forEach((node, i) => {
        if (node.dataset.face === String(dice[i])) return;
        node.dataset.face = String(dice[i]);
        node.replaceChildren(drawDie(dice[i], i === 1));
      });
    } else text(this.note, "No roll yet");

    this.roster.replaceChildren(...position.seats.map(({ seat, stack, bet, stake, decided }) => {
      const marks = [...(seat === shooter ? ["Shooter"] : []),
        ...(phase === "betting" && seat === turnSeat ? ["Choosing"] : []),
        ...(winners.includes(seat) ? ["Winner"] : [])];
      const line = bet ? `${lineName(bet)} · ${chips(stake)} in play` : stack === 0 && !finished ? "Out of chips" :
        finished ? "" : decided ? "Sat out" : "No line yet";
      const row = el("li", "felt-seat",
        el("strong", "", feltRosterName(roster, seat, viewer)), el("b", "craps-stack", chips(stack)),
        el("span", "", [line, ...marks].filter(Boolean).join(" · ")));
      row.toggleAttribute("data-winner", winners.includes(seat));
      if (phase === "betting" && seat === turnSeat) row.setAttribute("aria-current", "true");
      return row;
    }));
    this.result.hidden = !lastResult;
    if (lastResult) {
      const { outcome, reason, total, round: settledRound, dice: settledDice, seats } = lastResult;
      const verdict = outcome === "dont-pass-push" ? "Don’t Pass pushes; Pass loses." : `${lineName(outcome)} wins.`;
      text(this.resultTitle, `Round ${settledRound} · ${reasons[reason]}`);
      const mine = seats.find(seat => seat.seat === viewer);
      text(this.resultCaption, `${settledDice.join(" + ")} = ${total}. ${verdict}${mine ? ` You: ${settlement(mine)}.` : ""}`);
      this.payoutList.replaceChildren(...seats.map(seat => el("li", "felt-seat",
        el("strong", "", feltRosterName(roster, seat.seat, viewer)), el("span", "", settlement(seat)))));
    }

    this.stop();
    if (animate && hasDice && !noFeltMotion()) {
      this.animations = this.dice.map((die, i) => die.animate([
        { transform: `translate(${i ? 16 : -16}px, -22px) rotate(${i ? 17 : -19}deg)`, opacity: .46 },
        { transform: "translateY(3px) rotate(0)", opacity: 1, offset: .74 },
        { transform: "translateY(0)", opacity: 1 },
      ], { duration: 310, delay: i * 28, easing: "ease-out", fill: "backwards" }));
    }
  }

  stop(): void { this.animations.splice(0).forEach(animation => animation.cancel()); }
  destroy(): void { this.stop(); this.preferences.abort(); }
}
