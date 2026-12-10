import type { Seat } from "../api";
import { button, el, svg, text } from "../dom";
import { feltName, feltRosterName, noFeltMotion, osReducedMotion } from "./felt";
import { PoolFullscreen } from "./pool-fullscreen";
import { ballColor, ballRadius, defaultPoolCamera, poolRenderer, project, unproject, viewHeight, viewWidth,
  type PoolCamera, type PoolCameraMode } from "./pool-gl";
import { poolRoll, type PoolOrientations } from "./pool-roll";
import { PoolTouch } from "./pool-touch";
import { poolPockets, poolVariants, type PoolBall, type PoolMotion, type PoolPoint, type PoolView } from "./pool-types";

const viewBox = `${-viewWidth / 2} ${-viewHeight / 2} ${viewWidth} ${viewHeight}`;
const views = [["table", "Table view"], ["cue", "Cue view"], ["overhead", "Overhead view"]] as const;
const minZoom = .80, maxZoom = 1.60, zoomStep = 1.15;
const minPitch = .30, maxPitch = 1.45;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
export type PoolAim = { cue: PoolPoint; angle: number; ballInHand: boolean; placing: boolean; pocket: number | null };
export type PoolPick = (event: PointerEvent, placing: boolean) => PoolPoint | null;
type Sightline = Pick<PoolAim, "cue" | "angle">;
type Gesture = { id: number; x: number; y: number; orbit: boolean; moved: boolean };
type ShotInput = { aim: (event: PointerEvent, pick: PoolPick) => void; power: () => number; setPower: (value: number) => void };
type Grip = { at: PoolPoint; backwards: PoolPoint };
export const ballName = (id: number) => id ? `Ball ${id}` : "Cue ball";

export function feltLocation({ x, y }: PoolPoint, compact = false): string {
  const along = Math.round(x * 50), across = Math.round(y * 100);
  return compact ? `${along}% along, ${across}% across` : `${along}% from left, ${across}% from far rail`;
}

const fouls: Record<string, string> = {
  scratch: "Scratch", no_contact: "No ball contacted", wrong_first: "Wrong ball hit first", no_rail: "No rail or pocket after contact",
};

function svgLine(cls: string) { return svg("line", { class: cls, "vector-effect": "non-scaling-stroke" }); }
function setLine(line: SVGLineElement, a: PoolPoint, b: PoolPoint): void {
  line.setAttribute("x1", String(a.x)); line.setAttribute("y1", String(a.y));
  line.setAttribute("x2", String(b.x)); line.setAttribute("y2", String(b.y));
}

function drawGuide(line: SVGLineElement, along: (distance: number) => PoolPoint | null, end: number): void {
  const start = ballRadius;
  line.setAttribute("data-off", "");
  if (end <= start) return;
  const first = along(start), last = along(end);
  if (first && last) {
    setLine(line, first, last);
  } else {
    // At low angles or high zoom, part of the guide can leave the viewport.
    let inside = first ? start : end;
    for (let i = 1; !first && !last && i <= 8; i++) {
      inside = start + (end - start) * i / 9;
      if (along(inside)) break;
    }
    if (!along(inside)) return;
    const edge = (outside: number) => {
      let inner = inside;
      for (let i = 0; i < 10; i++) {
        const mid = (inner + outside) / 2;
        if (along(mid)) inner = mid;
        else outside = mid;
      }
      return along(inner)!;
    };
    setLine(line, first ?? edge(start), last ?? edge(end));
  }
  line.removeAttribute("data-off");
}

function flatTable(): SVGGElement {
  const board = svg("g", { class: "pool-flat-table" });
  board.append(
    svg("rect", { x: -1.115, y: -.525, width: 2.23, height: 1.05, rx: .072, fill: "#835638" }),
    svg("rect", { x: -1.018, y: -.446, width: 2.036, height: .892, rx: .046, fill: "#35775d", stroke: "#213c2f", "stroke-width": .019 }),
    svg("path", { d: "M-.5-.409V.409", stroke: "#5c8f73", "stroke-width": .003 }),
  );
  for (const { x, y } of poolPockets) {
    const p = project(x, y, 0, true);
    board.append(svg("ellipse", { cx: p.x, cy: p.y, rx: .054, ry: .048, fill: "#14251d", stroke: "#a48153", "stroke-width": .009 }));
  }
  return board;
}

function ballMark(id: number) {
  const ref = svg("g", { "data-ball-id": id, class: "pool-ball-mark" });
  const flat = svg("g", { class: "pool-flat-ball" });
  const stripe = id > 8;
  const tone = ballColor(id);
  flat.append(svg("circle", { r: ballRadius, fill: stripe ? "#efe1bd" : tone, stroke: "#142b21", "stroke-width": .002 }));
  if (stripe) flat.append(svg("path", {
    d: "M-.019-.011H.019A.022.022 0 0 1 .019.011H-.019A.022.022 0 0 1-.019-.011Z", fill: tone,
  }));
  if (id > 0) {
    const numeral = svg("text", { y: .0006, "text-anchor": "middle", "dominant-baseline": "central", "font-size": id > 9 ? .0142 : .0175 });
    numeral.textContent = String(id);
    flat.append(svg("circle", { class: "pool-number", r: .013 }), numeral);
  }
  ref.append(flat);
  return ref;
}

export class PoolTable {
  readonly heading = el("h2");
  readonly stage = el("div", "pool-stage");
  private readonly canvas = el("canvas");
  private readonly powerGrip = el("span", "pool-power-grip", "↔");
  private readonly overlay = svg("svg", { viewBox, "aria-hidden": "true" });
  private readonly cue = svgLine("pool-stick");
  private readonly guide = svgLine("pool-guide-line");
  private readonly targetRing = svg("circle", { class: "pool-target-ring", r: .032 });
  private readonly placementRing = svg("circle", { class: "pool-placement-ring", r: .034 });
  private readonly pocketRing = svg("ellipse", { class: "pool-target-ring", rx: .059, ry: .04 });
  private readonly marks = Array.from({ length: 16 }, (_, id) => ballMark(id));
  private readonly motion = el("span", "felt-tag", "Shot replay");
  private readonly skip = button("Skip replay", "button pool-skip-replay", () => this.stop());
  private readonly flatNote = el("p", "felt-note", "WebGL2 unavailable. Showing the 2D overhead table.");
  private readonly cameraHint = el("p", "felt-note");
  private readonly presets = views.map(([mode, label]) => button(label, "button secondary", () => this.selectCamera(mode)));
  private readonly orbit = button("Orbit", "button secondary", () => this.setOrbit(!this.orbiting));
  private readonly zoomOut = button("−", "button secondary", () => this.zoom(1 / zoomStep));
  private readonly zoomIn = button("+", "button secondary", () => this.zoom(zoomStep));
  private readonly reset = button("Reset view", "button secondary", () => this.resetCamera());
  private readonly cameraControls = el("div", "pool-camera",
    el("div", "pool-presets", ...this.presets),
    el("div", "pool-camera-tools", this.orbit, this.zoomOut, this.zoomIn, this.reset), this.cameraHint);
  private readonly variant = el("span");
  private readonly number = el("span");
  private readonly target = el("p", "felt-note");
  private readonly foul = el("p", "felt-note pool-foul");
  private readonly roster = el("ul", "felt-seats pool-seats");
  private readonly ballList = el("ul", "pool-ball-list");
  private readonly preferences = new AbortController();
  private readonly resize: ResizeObserver;
  private readonly presentation: HTMLElement;
  private readonly fullscreen: PoolFullscreen;
  private readonly touch: PoolTouch;
  private readonly touchCapable = navigator.maxTouchPoints > 0 || matchMedia("(pointer: coarse)").matches;
  readonly root: HTMLElement;
  private renderer?: ReturnType<typeof poolRenderer>;
  private ready = false;
  private won = false;
  private balls: PoolBall[] = [];
  private displayed: PoolBall[] = [];
  private orientations: PoolOrientations = [];
  private displayedOrientations: PoolOrientations = [];
  private targetId: number | null = null;
  private shotNumber = -1;
  private aim?: PoolAim;
  private replayAnchor?: Sightline;
  private animation = 0;
  private camera: PoolCamera = { ...defaultPoolCamera };
  private presented3D = false;
  private orbiting = false;
  private gesture?: Gesture;
  private grip?: Grip;

  constructor(private readonly shotInput?: ShotInput) {
    this.heading.tabIndex = -1;
    this.heading.setAttribute("aria-live", "polite");
    this.stage.setAttribute("role", "img");
    this.stage.setAttribute("aria-label", "Pool table");
    this.overlay.append(flatTable(), this.cue, this.guide, this.targetRing, this.placementRing, this.pocketRing, ...this.marks);
    this.powerGrip.setAttribute("aria-hidden", "true");
    this.powerGrip.hidden = true;
    this.stage.append(this.canvas, this.overlay, this.powerGrip);
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.hidden = true;
    this.motion.setAttribute("aria-hidden", "true");
    this.skip.hidden = true;
    this.roster.setAttribute("role", "list");
    this.roster.setAttribute("aria-label", "Pool seats");
    this.flatNote.setAttribute("role", "status");
    this.foul.setAttribute("role", "status");
    this.cameraControls.setAttribute("role", "group");
    this.cameraControls.setAttribute("aria-label", "Camera controls");
    this.cameraControls.hidden = true;
    this.cameraHint.id = "pool-camera-help";
    this.orbit.setAttribute("aria-describedby", this.cameraHint.id);
    this.zoomOut.setAttribute("aria-label", "Zoom out");
    this.zoomIn.setAttribute("aria-label", "Zoom in");
    const details = el("details", "felt-details", el("summary", "", "Ball positions"), this.ballList);
    const header = el("header", "felt-header", el("div", "", el("p", "felt-kicker", this.variant), this.heading),
      el("div", "felt-meta", this.number, this.motion));
    this.presentation = el("div", "pool-presentation", el("div", "felt-feature pool-feature", header,
      el("div", "pool-scene", this.stage, this.skip), this.cameraControls,
      el("div", "felt-caption", this.target, this.foul, this.flatNote)));
    this.root = el("div", "felt-table pool-table", this.presentation, this.roster, details);
    this.fullscreen = new PoolFullscreen(this.root, this.presentation, () => this.resetGestures());
    header.append(this.fullscreen.control);
    this.resize = new ResizeObserver(() => this.redraw());
    this.resize.observe(this.stage);
    const { signal } = this.preferences;
    this.touch = new PoolTouch(this.stage, () => !!this.renderer, event => this.startTouch(event), factor => this.zoom(factor), signal);
    this.canvas.addEventListener("webglcontextlost", event => {
      event.preventDefault();
      this.renderer?.destroy();
      this.renderer = undefined;
      this.mode();
      this.stop();
    }, { signal });
    this.canvas.addEventListener("webglcontextrestored", () => this.openRenderer(), { signal });
    this.stage.addEventListener("pointerdown", event => {
      if ((this.renderer && event.pointerType === "touch") || this.touch.active) return;
      if (!event.isPrimary) {
        if (!this.gesture?.orbit) this.releaseMouse();
        return;
      }
      if (event.button !== 0 || this.gesture ||
        !this.orbitActive && (!shotInput || !this.stage.hasAttribute("data-aimable"))) return;
      this.gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, orbit: this.orbitActive, moved: false };
      if (this.orbitActive) this.stage.setPointerCapture(event.pointerId);
    }, { signal });
    this.stage.addEventListener("pointermove", event => {
      const gesture = this.gesture;
      if (!gesture || gesture.id !== event.pointerId) return;
      const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
      if (gesture.orbit) {
        gesture.x = event.clientX;
        gesture.y = event.clientY;
        this.rotate(-dx * .009, dy * .009);
      } else if (Math.hypot(dx, dy) > 8) gesture.moved = true;
    }, { signal });
    this.stage.addEventListener("pointerup", event => {
      const gesture = this.gesture;
      if (!gesture || gesture.id !== event.pointerId) return;
      this.releaseMouse();
      if (!gesture.orbit && !gesture.moved && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) <= 8)
        shotInput?.aim(event, this.picker());
    }, { signal });
    for (const type of ["pointercancel", "lostpointercapture", "pointerleave"] as const) {
      this.stage.addEventListener(type, event => {
        if (this.gesture?.id === event.pointerId && (type !== "pointerleave" || !this.gesture.orbit)) this.releaseMouse();
      }, { signal });
    }
    this.stage.addEventListener("wheel", event => {
      if (!this.orbitActive || !event.cancelable || event.ctrlKey || !event.deltaY) return;
      if (this.zoom(event.deltaY < 0 ? zoomStep : 1 / zoomStep)) event.preventDefault();
    }, { passive: false, signal });
    this.stage.addEventListener("keydown", event => {
      if (!this.orbitActive || event.altKey || event.ctrlKey || event.metaKey) return;
      switch (event.key) {
        case "ArrowLeft": this.rotate(-.16, 0); break;
        case "ArrowRight": this.rotate(.16, 0); break;
        case "ArrowUp": this.rotate(0, .12); break;
        case "ArrowDown": this.rotate(0, -.12); break;
        case "+": case "=": this.zoom(zoomStep); break;
        case "-": this.zoom(1 / zoomStep); break;
        case "Escape": this.setOrbit(false); break;
        default: return;
      }
      event.preventDefault();
    }, { signal });
    this.cameraControls.addEventListener("keydown", event => {
      if (event.key === "Escape" && this.orbitActive) {
        event.preventDefault();
        this.setOrbit(false);
      }
    }, { signal });
    const reduce = () => { if (noFeltMotion()) this.stop(); };
    document.addEventListener("visibilitychange", reduce, { signal });
    window.addEventListener("blur", () => this.resetGestures(), { signal });
    document.addEventListener("court-motion-preference", reduce, { signal });
    osReducedMotion.addEventListener("change", reduce, { signal });
  }

  get isFullscreen(): boolean { return this.fullscreen.active; }
  get touching(): boolean { return this.touch.active; }

  addShotControls(controls: HTMLElement): void { this.presentation.append(controls); }

  private get orbitActive(): boolean { return !!this.renderer && this.orbiting; }

  private openRenderer(): void {
    this.renderer = poolRenderer(this.canvas);
    this.mode();
    this.redraw();
  }

  private mode(): void {
    const perspective = !!this.renderer;
    const focus = document.activeElement;
    if (perspective && !this.presented3D) {
      this.presented3D = true;
      this.orbiting = this.touchCapable;
    }
    this.stage.dataset.renderer = perspective ? "webgl2" : "2d";
    this.overlay.setAttribute("preserveAspectRatio", perspective ? "none" : "xMidYMid meet");
    this.canvas.hidden = this.cameraControls.hidden = !perspective;
    this.flatNote.hidden = perspective;
    if (!perspective) {
      if (this.cameraControls.contains(focus) || focus === this.stage)
        this.heading.focus({ preventScroll: true });
      this.resetGestures();
    }
    this.reflectCamera();
  }

  private releaseMouse(): void {
    const gesture = this.gesture;
    this.gesture = undefined;
    if (gesture && this.stage.hasPointerCapture(gesture.id)) this.stage.releasePointerCapture(gesture.id);
  }

  private resetGestures(): void {
    this.releaseMouse();
    this.touch.reset();
  }

  private startTouch(event: PointerEvent) {
    let { clientX: x, clientY: y } = event;
    this.releaseMouse();
    if (this.orbitActive) return { move: (next: PointerEvent) => {
      const dx = next.clientX - x, dy = next.clientY - y;
      x = next.clientX; y = next.clientY;
      if (dx || dy) this.rotate(-dx * .009, dy * .009);
    } };
    const input = this.shotInput;
    if (!input || !this.stage.hasAttribute("data-aimable")) return;
    const grip = this.grip;
    if (grip && !this.powerGrip.hidden && !this.aim?.placing) {
      const box = this.stage.getBoundingClientRect();
      if (Math.hypot(x - box.left - grip.at.x, y - box.top - grip.at.y) <= 22) {
        const initial = input.power();
        const travel = clamp(Math.min(box.width, box.height) * .45, 70, 150);
        return { move: (next: PointerEvent) => {
          const pulled = (next.clientX - x) * grip.backwards.x + (next.clientY - y) * grip.backwards.y;
          input.setPower(Math.round(clamp(initial + 100 * pulled / travel, 1, 100)));
        } };
      }
    }
    // Cue view follows the guide; a drag must keep picking against the view it started in.
    const pick = this.picker();
    const aim = (next: PointerEvent) => input.aim(next, pick);
    return { move: aim, tap: aim };
  }

  private paintGrip(aim?: PoolAim): void {
    this.grip = undefined;
    const { clientWidth: width, clientHeight: height } = this.stage;
    if (this.touchCapable && this.shotInput && aim && !aim.placing && !this.orbitActive &&
      this.stage.hasAttribute("data-aimable")) {
      const points = this.renderer?.cuePoints().flatMap(point => point ?
        [{ x: width * (.5 + point.x / viewWidth), y: height * (.5 + point.y / viewHeight) }] : []);
      const front = points?.at(-1);
      const at = points?.find(({ x, y }) => x >= 22 && x <= width - 22 && y >= 22 && y <= height - 22);
      if (at && front) {
        const dx = at.x - front.x, dy = at.y - front.y, span = Math.hypot(dx, dy);
        if (span > 8) {
          this.grip = { at, backwards: { x: dx / span, y: dy / span } };
          this.powerGrip.style.left = `${at.x}px`;
          this.powerGrip.style.top = `${at.y}px`;
          this.powerGrip.style.rotate = `${Math.atan2(dy, dx)}rad`;
        }
      }
    }
    this.powerGrip.hidden = !this.grip;
  }

  private reflectCamera(): void {
    const orbit = this.orbitActive;
    if (this.renderer) this.stage.dataset.camera = this.camera.mode;
    else delete this.stage.dataset.camera;
    for (const [i, [mode]] of views.entries()) this.presets[i].setAttribute("aria-pressed", String(mode === this.camera.mode));
    this.orbit.setAttribute("aria-pressed", String(orbit));
    this.zoomOut.setAttribute("aria-disabled", String(this.camera.zoom <= minZoom));
    this.zoomIn.setAttribute("aria-disabled", String(this.camera.zoom >= maxZoom));
    this.stage.toggleAttribute("data-orbiting", orbit);
    if (orbit) {
      this.stage.tabIndex = 0;
      this.stage.setAttribute("aria-describedby", this.cameraHint.id);
      this.stage.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight ArrowUp ArrowDown Escape");
    } else {
      this.stage.removeAttribute("tabindex");
      this.stage.removeAttribute("aria-describedby");
      this.stage.removeAttribute("aria-keyshortcuts");
    }
    const aimHint = this.shotInput ? "Turn off Orbit to aim." : "Turn off Orbit to finish.";
    text(this.cameraHint, orbit ? (this.touchCapable ? `Drag to rotate. ${aimHint} Pinch to zoom.` :
      `Drag or use arrow keys to rotate. ${aimHint}`) : this.touchCapable ?
      `${this.shotInput ? "Drag to aim. Pull the cue grip back for power." : "Turn on Orbit to rotate."} Pinch to zoom.` :
      "Turn on Orbit to rotate the table.");
  }

  private updateCamera(): void {
    this.reflectCamera();
    this.redraw();
  }

  private selectCamera(mode: PoolCameraMode): void {
    if (!this.renderer) return;
    this.resetGestures();
    this.orbiting = false;
    this.camera = { ...this.camera, mode };
    this.updateCamera();
  }

  private setOrbit(enabled: boolean): void {
    if (!this.renderer) return;
    this.resetGestures();
    this.orbiting = enabled;
    if (enabled) this.camera = { ...this.camera, mode: "table" };
    this.updateCamera();
    (enabled ? this.stage : this.orbit).focus({ preventScroll: true });
  }

  private rotate(yaw: number, pitch: number): void {
    const angle = this.camera.yaw + yaw;
    this.camera = { ...this.camera, yaw: Math.atan2(Math.sin(angle), Math.cos(angle)),
      pitch: clamp(this.camera.pitch + pitch, minPitch, maxPitch) };
    this.redraw();
  }

  private zoom(factor: number): boolean {
    const zoom = clamp(this.camera.zoom * factor, minZoom, maxZoom);
    if (!this.renderer || this.camera.zoom === zoom) return false;
    this.camera = { ...this.camera, zoom };
    this.updateCamera();
    return true;
  }

  private resetCamera(): void {
    if (!this.renderer) return;
    this.resetGestures();
    this.orbiting = false;
    this.camera = { ...defaultPoolCamera };
    this.updateCamera();
  }

  private picker(): PoolPick {
    const box = this.stage.getBoundingClientRect();
    const perspective = this.renderer?.pick();
    if (!box.width || !box.height || this.orbitActive || (this.renderer && !perspective)) return () => null;
    const scale = Math.min(box.width / viewWidth, box.height / viewHeight);
    return (event, placing) => {
      const x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height;
      if (x < 0 || x > 1 || y < 0 || y > 1) return null;
      const z = placing ? 0 : ballRadius;
      return perspective ? perspective(viewWidth * (x - .5), viewHeight * (y - .5), z) :
        unproject(box.width * (x - .5) / scale, box.height * (y - .5) / scale, z, true);
    };
  }

  show(position: PoolView, roster: Seat[], viewer: number | null, aim?: PoolAim, trace?: PoolMotion, newTable = false): void {
    if (newTable) {
      this.shotNumber = -1;
      this.orientations = [];
      this.presented3D = this.orbiting = false;
      this.camera = { ...defaultPoolCamera };
      this.resetGestures();
    }
    if (position.shotNumber < this.shotNumber) return;
    const canReplay = this.shotNumber >= 0 && position.shotNumber > this.shotNumber;
    this.shotNumber = position.shotNumber;
    if (!this.ready) { this.ready = true; this.openRenderer(); }
    else if (newTable) this.mode();
    if (!this.gesture?.orbit) this.releaseMouse();
    if (!this.orbitActive) this.touch.cancelSingle();
    const previousAim = this.aim;
    this.balls = position.balls;
    this.aim = aim;
    this.targetId = position.targetBall;
    this.won = position.finished;
    this.stage.dataset.shot = String(position.shotNumber);
    const name = (seat: number) => feltName(roster, seat, viewer);
    const { winners, turnSeat, variant, finished, shotNumber, ballInHand } = position;
    const call = variant === "eight-ball" && this.targetId === 8;
    text(this.variant, `${poolVariants.find(([id]) => id === variant)?.[1] ?? "Pool"} · ${roster.length === 1 ? "Solo practice" : "Shared table"}`);
    text(this.number, shotNumber ? `Shot ${shotNumber}` : "Opening rack");
    text(this.heading, finished ? winners.length === 0 ? viewer === null ? `${name(0)} lost the rack` : "You lost the rack" : winners.length === 1 ?
      winners[0] === viewer ? "You win the rack" : `${name(winners[0])} wins the rack` :
      `Winning side: ${winners.map(name).join(", ")}` :
      turnSeat === null ? "Rack in play" : turnSeat === viewer ? "Your shot" : `${name(turnSeat)} to shoot`);
    const actingSide = position.seats.find(row => row.seat === turnSeat);
    text(this.target, finished ? "Final table" : [
      shotNumber === 0 ? "Break the rack" : call ? "Call a pocket for the 8-ball" :
        this.targetId !== null ? `Hit ball ${this.targetId} first` : actingSide?.group ? `Play ${actingSide.group}` : "Open table",
      ...(ballInHand ? ["Ball in hand"] : []),
    ].join(" · "));
    this.foul.hidden = !position.foul;
    text(this.foul, position.foul ? `Last shot foul: ${fouls[position.foul] ?? "Foul"}` : "");
    this.roster.replaceChildren(...position.seats.map(({ seat, side, group }) => {
      const tags = [roster.length > 1 ? `Side ${side + 1}` : "Practice",
        ...(variant === "eight-ball" ? [group ?? "Unassigned"] : []),
        ...(winners.includes(seat) ? ["Winner"] : [])];
      const row = el("li", "felt-seat", el("strong", "", feltRosterName(roster, seat, viewer)), el("span", "", tags.join(" · ")));
      row.toggleAttribute("data-winner", winners.includes(seat));
      if (!finished && turnSeat === seat) row.setAttribute("aria-current", "true");
      return row;
    }));
    this.ballList.replaceChildren(...position.balls.map(ball => el("li", "",
      el("strong", "", ballName(ball.id)), el("span", "", ball.pocketed ? "Pocketed" : feltLocation(ball)))));
    if (newTable || canReplay || !this.animation) {
      this.stop();
      if (trace && canReplay) this.replay(trace, previousAim);
    }
  }

  setAim(aim?: PoolAim): void {
    this.aim = aim;
    this.stop();
  }

  stop(): void {
    cancelAnimationFrame(this.animation);
    this.animation = 0;
    this.replayAnchor = undefined;
    if (document.activeElement === this.skip) this.heading.focus({ preventScroll: true });
    this.motion.hidden = this.skip.hidden = true;
    this.stage.removeAttribute("data-replaying");
    this.paint(this.balls);
  }

  destroy(): void {
    cancelAnimationFrame(this.animation);
    this.resetGestures();
    this.resize.disconnect();
    this.preferences.abort();
    this.fullscreen.destroy();
    this.renderer?.destroy();
  }

  private replay({ frameMs, frames }: PoolMotion, previousAim?: Sightline): void {
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 130 ||
      frames.length < 2 || frames.length > 40 || frames.some(frame => frame.length !== this.balls.length ||
        frame.some(ball => !Number.isInteger(ball.id) || !this.marks[ball.id] || !Number.isFinite(ball.x) || !Number.isFinite(ball.y)))) return;
    const rolling = poolRoll(frames, this.orientations);
    // Keep only observed travel, even when skipping to a committed layout after unseen bot shots.
    this.orientations = rolling.settled;
    if (noFeltMotion() || !this.stage.clientWidth) { this.paint(this.balls); return; }
    const cue = frames[0].find(ball => ball.id === 0 && !ball.pocketed) ?? previousAim?.cue ?? { x: .42, y: .5 };
    const target = frames[0].find(ball => ball.id !== 0 && !ball.pocketed);
    this.replayAnchor = { cue, angle: previousAim?.angle ?? (target ? Math.atan2(target.y - cue.y, target.x - cue.x) : 0) };
    this.stage.setAttribute("data-replaying", "");
    this.motion.hidden = this.skip.hidden = false;
    const opening = rolling.sample(0, 0);
    this.paint(opening.balls, opening.orientations);
    const start = performance.now();
    const tick = (now: number) => {
      const sample = Math.max(0, now - start) / frameMs;
      if (noFeltMotion() || !this.stage.isConnected || sample >= frames.length - 1) { this.stop(); return; }
      const i = Math.floor(sample);
      const { balls, orientations } = rolling.sample(i, sample - i);
      this.paint(balls, orientations);
      this.animation = requestAnimationFrame(tick);
    };
    this.animation = requestAnimationFrame(tick);
  }

  private redraw(): void { this.paint(this.displayed, this.displayedOrientations); }

  private paint(balls: PoolBall[], orientations = this.orientations): void {
    this.displayed = balls;
    this.displayedOrientations = orientations;
    const staging = this.stage.hasAttribute("data-replaying");
    const aim = staging ? undefined : this.aim;
    const renderer = this.renderer;
    const lift = (p: PoolPoint, z = ballRadius) => renderer ?
      renderer.project(p.x, p.y, z) : { ...project(p.x, p.y, z, true), scale: 1 };
    const yUnit = renderer && this.stage.clientHeight ? this.stage.clientWidth * viewHeight / (this.stage.clientHeight * viewWidth) : 1;
    const place = (node: SVGElement, point?: ReturnType<typeof lift>) => {
      node.toggleAttribute("data-off", !point);
      if (!point) return;
      const scale = clamp(point.scale, .25, 4);
      node.setAttribute("transform", `translate(${point.x} ${point.y}) scale(${scale} ${scale * yUnit})`);
    };
    const drawn = balls.filter(ball => !ball.pocketed && !(aim?.ballInHand && ball.id === 0));
    if (aim?.ballInHand) drawn.push({ ...aim.cue, id: 0, pocketed: false });
    const anchor = this.replayAnchor;
    renderer?.draw(drawn, orientations, this.camera, aim ?? (anchor && { ...anchor, visible: false }));
    this.paintGrip(aim);
    for (const [id, mark] of this.marks.entries()) {
      const ball = drawn.find(ball => ball.id === id);
      place(mark, ball && lift(ball));
    }
    const target = !this.won && !staging ? drawn.find(ball => ball.id === this.targetId) : undefined;
    place(this.targetRing, target && lift(target));
    place(this.placementRing, aim?.ballInHand ? lift(aim.cue) : undefined);
    const pocket = aim?.pocket == null ? undefined : poolPockets[aim.pocket];
    place(this.pocketRing, pocket && lift(pocket, .008));
    this.cue.setAttribute("data-off", "");
    this.guide.setAttribute("data-off", "");
    if (aim) {
      const { cue, angle } = aim;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      const along = (distance: number) => lift({ x: cue.x + dx * distance, y: cue.y + dy * distance });
      // The guide is an aim direction only; it shows neither contacts nor rebounds.
      const rail = (at: number, max: number, direction: number) => Math.abs(direction) < 1e-8 ?
        Infinity : ((direction > 0 ? max : 0) - at) / direction;
      const limit = Math.min(rail(cue.x, 2, dx), rail(cue.y, 1, dy));
      drawGuide(this.guide, along, limit);
      if (!renderer) {
        const start = along(-.27), tip = along(-.035);
        if (start && tip) { setLine(this.cue, start, tip); this.cue.removeAttribute("data-off"); }
      }
    }
  }
}
