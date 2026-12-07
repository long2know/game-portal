import { button, el, text } from "../dom";
import type { PortalHost } from "../host";
import { Multiplayer, type MatchView, type MultiplayerTable } from "./multiplayer";
import { ballRadius } from "./pool-gl";
import { ballName, feltLocation, PoolTable, type PoolAim, type PoolPick } from "./pool-table";
import { poolPockets, type PoolAction, type PoolActionMotion, type PoolBall, type PoolPoint, type PoolView } from "./pool-types";
import { field } from "./shared";

const tau = 2 * Math.PI;
const inset = ballRadius + .001;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const range = (min: number, max: number, step: number, value: number) => Object.assign(el("input"), {
  type: "range", min: String(min), max: String(max), step: String(step), value: String(value),
});
const angleTo = (from: PoolPoint, to: PoolPoint) => (Math.atan2(to.y - from.y, to.x - from.x) + tau) % tau;
const dist = (a: PoolPoint, b: PoolPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const cueDefault = { x: .42, y: .5 };

function isClear(point: PoolPoint, balls: PoolBall[]): boolean {
  return point.x >= inset && point.x <= 2 - inset && point.y >= inset && point.y <= 1 - inset &&
    !poolPockets.some(p => dist(point, p) < .064) &&
    !balls.some(ball => ball.id !== 0 && !ball.pocketed && dist(point, ball) < 2 * ballRadius + .001);
}

function clearCue(cue: PoolPoint, balls: PoolBall[]): PoolPoint {
  if (isClear(cue, balls)) return cue;
  for (const x of [.42, .3, .7, 1, 1.3, 1.6]) for (const y of [.5, .34, .66, .22, .78])
    if (isClear({ x, y }, balls)) return { x, y };
  return cueDefault;
}

function match(play: (action: PoolAction) => void): MatchView<PoolView, PoolActionMotion> {
  const scene = new PoolTable({ aim: aimOnTable, power: () => power.valueAsNumber, setPower: adjustPower });
  const angleControl = range(0, 359.9, .1, 0);
  const power = range(1, 100, 1, 60);
  const aimAt = el("select");
  const cueX = range(inset, 2 - inset, .001, cueDefault.x);
  const cueY = range(inset, 1 - inset, .001, cueDefault.y);
  const pocket = el("select", "", new Option("Choose a pocket", ""), ...poolPockets.map(({ label }, i) => new Option(label, String(i))));
  const requiredPocket = field("Call pocket", pocket);
  const cueNote = el("p", "felt-note");
  cueNote.setAttribute("role", "status");
  const cuePlacement = el("div", "felt-controls-row", field("Cue along table", cueX), field("Cue across table", cueY));
  const feedback = el("p", "felt-note pool-aim-help");
  const angleRead = el("span");
  const powerRead = el("span", "", " · 60%");
  angleRead.setAttribute("aria-hidden", "true");
  powerRead.setAttribute("aria-hidden", "true");
  power.setAttribute("aria-valuetext", "60 percent");
  const angleField = field("Aim angle", angleControl);
  const powerField = field("Power", power);
  angleField.firstElementChild!.append(angleRead);
  powerField.firstElementChild!.append(powerRead);
  const aimFields = el("div", "felt-controls-row pool-aim-fields", field("Aim at ball", aimAt), angleField, powerField);
  const changeCue = button("Confirm cue position", "button secondary", () => {
    if (!active || !position?.ballInHand || placing && !isClear(cue, position.balls)) return;
    placing = !placing;
    refresh();
    if (!placing) aimAt.focus({ preventScroll: true });
  });
  const shoot = button("Shoot", "button primary", () => {
    if (!active || !position || scene.touching || placing || callsPocket() && pocket.value === "") return;
    scene.stop();
    play({ kind: "shoot", angle, power: power.valueAsNumber / 100,
      ...(position.ballInHand ? { cueX: cue.x, cueY: cue.y } : {}),
      ...(callsPocket() ? { pocket: Number(pocket.value) } : {}) });
  });
  const actions = el("section", "felt-controls pool-play", el("h3", "", "Your cue"), feedback,
    cuePlacement, cueNote, aimFields, requiredPocket, el("div", "felt-actions", changeCue, shoot));
  actions.setAttribute("aria-label", "Shot controls");
  scene.addShotControls(actions);
  let table: MultiplayerTable<PoolView> | undefined;
  let position: PoolView | undefined;
  let cue = cueDefault;
  let angle = 0;
  let placing = false;
  let active = false;
  let localTurn = false;
  const callsPocket = () => position?.variant === "eight-ball" && position.targetBall === 8;
  const currentAim = (): PoolAim | undefined => localTurn && position ?
    { angle, cue, ballInHand: position.ballInHand, placing,
      pocket: callsPocket() && pocket.value !== "" ? Number(pocket.value) : null } : undefined;

  function defaultAim(): void {
    if (!position) return;
    const objects = position.balls.filter(ball => !ball.pocketed && ball.id > 0);
    const target = objects.find(ball => ball.id === position!.targetBall) ??
      objects.reduce<PoolBall | undefined>((near, ball) => !near || dist(ball, cue) < dist(near, cue) ? ball : near, undefined);
    aimAt.replaceChildren(new Option("Custom angle", ""), ...objects.map(ball =>
      new Option(`${ballName(ball.id)} · ${feltLocation(ball, true)}`, String(ball.id))));
    aimAt.value = target ? String(target.id) : "";
    angle = target ? angleTo(cue, target) : 0;
  }

  function reflectAngle(): void {
    const degrees = Math.round(angle * 1800 / Math.PI) / 10 % 360;
    angleControl.value = String(degrees);
    angleControl.setAttribute("aria-valuetext", `${degrees} degrees`);
    text(angleRead, ` · ${degrees}°`);
  }

  function refresh(draw = true): void {
    if (!position) return;
    const focus = document.activeElement;
    const clear = isClear(cue, position.balls);
    actions.hidden = !localTurn;
    actions.toggleAttribute("data-quick-shot", !position.ballInHand && !callsPocket());
    cuePlacement.hidden = cueNote.hidden = !placing;
    aimFields.hidden = placing;
    requiredPocket.hidden = !callsPocket() || placing;
    changeCue.hidden = !position.ballInHand;
    shoot.hidden = placing;
    changeCue.setAttribute("aria-disabled", String(!active || placing && !clear));
    shoot.setAttribute("aria-disabled", String(!active || callsPocket() && pocket.value === ""));
    text(changeCue, placing ? "Confirm cue position" : "Move cue ball");
    for (const control of [cueX, cueY, aimAt, angleControl, pocket, power]) control.disabled = !active;
    if (scene.isFullscreen && focus instanceof HTMLElement && actions.contains(focus) && focus.closest("[hidden]"))
      scene.heading.focus({ preventScroll: true });
    scene.stage.toggleAttribute("data-aimable", active);
    text(feedback, placing ? "Tap clear felt or use the sliders to place the cue ball." :
      "Tap the felt to aim. The line shows direction, not the outcome.");
    text(cueNote, clear ? `Cue position: ${feltLocation(cue)}.` : "Leave room around the cue ball and stay clear of pockets.");
    reflectAngle();
    if (draw) scene.setAim(currentAim());
  }

  function setCue(point: PoolPoint, requireClear = false): void {
    const candidate = { x: clamp(Math.round(point.x * 1000) / 1000, inset, 2 - inset),
      y: clamp(Math.round(point.y * 1000) / 1000, inset, 1 - inset) };
    if (requireClear && position && !isClear(candidate, position.balls)) return;
    cue = candidate;
    cueX.value = String(cue.x); cueY.value = String(cue.y);
    const target = position?.balls.find(ball => String(ball.id) === aimAt.value);
    if (target) angle = angleTo(cue, target);
  }

  function aimOnTable(event: PointerEvent, pick: PoolPick): void {
    if (!active) return;
    if (scene.stage.hasAttribute("data-replaying")) { scene.stop(); return; }
    const point = pick(event, placing);
    const margin = placing ? inset : 0;
    if (!point || point.x < margin || point.x > 2 - margin || point.y < margin || point.y > 1 - margin) return;
    if (placing) setCue(point, event.pointerType === "touch");
    else if (dist(cue, point) > .01) { angle = angleTo(cue, point); aimAt.value = ""; }
    refresh();
  }
  for (const control of [cueX, cueY]) control.addEventListener("input", () => {
    setCue({ x: cueX.valueAsNumber, y: cueY.valueAsNumber }); refresh();
  });
  aimAt.addEventListener("change", () => {
    const ball = position?.balls.find(ball => String(ball.id) === aimAt.value);
    if (ball) angle = angleTo(cue, ball);
    refresh();
  });
  angleControl.addEventListener("input", () => {
    angle = angleControl.valueAsNumber * Math.PI / 180;
    aimAt.value = "";
    refresh();
  });
  function reflectPower(): void {
    text(powerRead, ` · ${power.value}%`);
    power.setAttribute("aria-valuetext", `${power.value} percent`);
  }

  function adjustPower(value: number): void {
    if (!active || placing || value === power.valueAsNumber) return;
    power.value = String(value);
    reflectPower();
  }

  power.addEventListener("input", () => {
    reflectPower();
    scene.stop();
  });
  pocket.addEventListener("change", () => refresh());

  return {
    root: scene.root,
    show(next, enabled, actionMotion) {
      if (!next.position) return;
      const sameTable = table?.id === next.id;
      if (table && sameTable && next.revision < table.revision) return;
      const previous = position;
      position = next.position;
      const { turnSeat, shotNumber, ballInHand, finished, balls } = position;
      localTurn = !finished && next.seat === turnSeat;
      active = enabled && localTurn;
      const changed = !sameTable || table?.revision !== next.revision;
      const contiguous = sameTable && table!.revision + 1 === next.revision && !!previous && shotNumber > previous.shotNumber;
      const trace = contiguous ? actionMotion?.fromShotNumber === previous.shotNumber ? actionMotion :
        shotNumber === previous.shotNumber + 1 ? position.motion ?? undefined : undefined : undefined;
      if (!sameTable || previous?.shotNumber !== shotNumber || previous?.turnSeat !== turnSeat || previous?.ballInHand !== ballInHand) {
        const current = balls.find(ball => ball.id === 0 && !ball.pocketed) ?? cueDefault;
        if (ballInHand && localTurn) setCue(clearCue(current, balls));
        else cue = current;
        placing = ballInHand && localTurn;
        pocket.value = "";
        defaultAim();
      }
      table = next;
      refresh(false);
      if (changed) scene.show(position, next.seats, next.seat, currentAim(), trace, !sameTable);
    },
  };
}

export function mount(host: PortalHost): void {
  new Multiplayer(host, { game: "pool", endpoint: "pool", playerCounts: [1, 2, 3, 4], view: match,
    setupHint: "Practice solo, fill empty seats with bots, or invite friends to share two to four seats." });
}
