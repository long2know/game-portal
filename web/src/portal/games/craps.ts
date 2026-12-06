import { button, el, text } from "../dom";
import type { PortalHost } from "../host";
import { CrapsTable, type CrapsLine, type CrapsView } from "./craps-table";
import { Multiplayer, type MatchView, type MultiplayerTable } from "./multiplayer";
import { field } from "./shared";

type Action = { kind: CrapsLine; amount: number } | { kind: "skip" | "roll" };

function match(play: (action: Action) => void): MatchView<CrapsView> {
  const scene = new CrapsTable();
  let table: MultiplayerTable<CrapsView> | undefined;
  let enabled = false;
  const input = Object.assign(el("input"), { type: "number", inputMode: "numeric", min: "1", step: "1", value: "5" });
  const mine = () => table?.position?.seats.find(seat => seat.seat === table?.seat);
  const choosing = () => table?.position?.phase === "betting" && table.position.turnSeat === table.seat && !mine()?.decided;
  const rolling = () => table?.position?.phase === "rolling" && !!mine();
  const valid = () => Number.isInteger(input.valueAsNumber) && input.valueAsNumber >= 1 && input.valueAsNumber <= (mine()?.stack ?? 0);
  const pass = button("Pass", "button primary", () => {
    if (enabled && choosing() && valid()) play({ kind: "pass", amount: input.valueAsNumber });
  });
  const dontPass = button("Don’t Pass", "button secondary", () => {
    if (enabled && choosing() && valid()) play({ kind: "dont-pass", amount: input.valueAsNumber });
  });
  const skip = button("Sit out", "button secondary", () => {
    if (enabled && choosing()) play({ kind: "skip" });
  });
  const roll = button("Roll dice", "button primary", () => {
    if (enabled && rolling()) play({ kind: "roll" });
  });
  const status = el("p", "felt-note");
  status.id = "craps-choice-status";
  input.setAttribute("aria-describedby", status.id);
  const betting = el("div", "craps-betting", field("Play chips to commit", input), el("div", "felt-actions", pass, dontPass, skip));
  const controls = el("section", "felt-controls", el("h3", "", "Line and roll"), status, betting, roll);
  controls.setAttribute("aria-label", "Craps controls");
  scene.root.firstElementChild!.after(controls);
  input.addEventListener("input", buttons);

  function buttons(): void {
    const available = !!choosing() && enabled;
    pass.setAttribute("aria-disabled", String(!available || !valid()));
    dontPass.setAttribute("aria-disabled", String(!available || !valid()));
    skip.setAttribute("aria-disabled", String(!available));
    roll.setAttribute("aria-disabled", String(!rolling() || !enabled));
    input.disabled = !available;
    if (choosing()) text(status, valid() ? `Choose a line or sit out. ${mine()?.stack} play chips available.` :
      `Enter a whole amount from 1 to ${mine()?.stack}, or sit out.`);
  }

  return {
    root: scene.root,
    show(next, available) {
      if (!next.position) return;
      const previous = table?.position;
      const same = next.id === table?.id;
      const changed = !same || next.revision !== table?.revision;
      const { phase, rollNumber } = next.position;
      const animate = same && table!.revision + 1 === next.revision && previous?.rollNumber === rollNumber - 1;
      const wasChoosing = choosing();
      const focused = document.activeElement;
      table = next;
      enabled = available;
      controls.hidden = phase === "finished";
      betting.hidden = !choosing();
      roll.hidden = !rolling();
      if (choosing()) {
        const stack = mine()?.stack ?? 0;
        input.max = String(stack);
        if (!same || !wasChoosing || previous?.round !== next.position.round) input.value = String(Math.min(stack, 5));
      } else text(status, rolling() ? "Roll for the shown shooter. Lines are locked for this round." :
        mine()?.bet ? "Your line is committed. Wait for the other seats." : mine()?.decided ? "You’re sitting out this round." :
          "Wait for your turn to choose a line.");
      buttons();
      if (changed) {
        scene.show(next.position, next.seats, next.seat, animate);
        if (focused && controls.contains(focused) && (betting.hidden && betting.contains(focused) || roll.hidden && focused === roll)) {
          (choosing() ? input : rolling() ? roll : scene.heading).focus({ preventScroll: true });
        }
      }
    },
  };
}

export function mount(host: PortalHost): void {
  new Multiplayer(host, { game: "craps", endpoint: "craps", playerCounts: Array.from({ length: 12 }, (_, i) => i + 1), view: match,
    setupHint: "Start with 100 play chips per seat. Play solo, invite friends, or fill the other seats with bots." });
}
