import type { Seat } from "../api";
import { el, svg, text } from "../dom";
import { feltName, feltRosterName, noFeltMotion, osReducedMotion } from "./felt";
import { ballColor, ballRadius, poolRenderer, project, unproject, viewHeight, viewWidth } from "./pool-gl";
import { poolPockets, poolVariants, type PoolBall, type PoolMotion, type PoolPoint, type PoolView } from "./pool-types";

const viewBox = `${-viewWidth / 2} ${-viewHeight / 2} ${viewWidth} ${viewHeight}`;
export type PoolAim = { cue: PoolPoint; angle: number; ballInHand: boolean; pocket: number | null };
export const ballName = (id: number) => id ? `Ball ${id}` : "Cue ball";

export function feltLocation({ x, y }: PoolPoint): string {
  return `${Math.round(x * 50)}% from left, ${Math.round(y * 100)}% from far rail`;
}

const fouls: Record<string, string> = {
  scratch: "Scratch", no_contact: "No ball contacted", wrong_first: "Wrong ball hit first", no_rail: "No rail or pocket after contact",
};

function svgLine(cls: string) { return svg("line", { class: cls, "vector-effect": "non-scaling-stroke" }); }
function setLine(line: SVGLineElement, a: PoolPoint, b: PoolPoint): void {
  line.setAttribute("x1", String(a.x)); line.setAttribute("y1", String(a.y));
  line.setAttribute("x2", String(b.x)); line.setAttribute("y2", String(b.y));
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
  ref.append(flat);
  if (id > 0) {
    const numeral = svg("text", { y: .0006, "text-anchor": "middle", "dominant-baseline": "central", "font-size": id > 9 ? .0142 : .0175 });
    numeral.textContent = String(id);
    ref.append(svg("circle", { class: "pool-number", r: .013 }), numeral);
  }
  return ref;
}

export class PoolTable {
  readonly heading = el("h2");
  readonly stage = el("div", "pool-stage");
  private readonly canvas = el("canvas");
  private readonly overlay = svg("svg", { viewBox, "aria-hidden": "true" });
  private readonly cue = svgLine("pool-stick");
  private readonly guide = svgLine("pool-guide-line");
  private readonly targetRing = svg("circle", { class: "pool-target-ring", r: .032 });
  private readonly placementRing = svg("circle", { class: "pool-placement-ring", r: .034 });
  private readonly pocketRing = svg("ellipse", { class: "pool-target-ring", rx: .059, ry: .04 });
  private readonly marks = Array.from({ length: 16 }, (_, id) => ballMark(id));
  private readonly motion = el("span", "felt-tag", "Shot replay");
  private readonly flatNote = el("p", "felt-note", "WebGL2 unavailable. The 2D table has the same controls.");
  private readonly variant = el("span");
  private readonly number = el("span");
  private readonly target = el("p", "felt-note");
  private readonly foul = el("p", "felt-note pool-foul");
  private readonly roster = el("ul", "felt-seats pool-seats");
  private readonly ballList = el("ul", "pool-ball-list");
  private readonly preferences = new AbortController();
  private readonly resize: ResizeObserver;
  readonly root: HTMLElement;
  private renderer?: ReturnType<typeof poolRenderer>;
  private ready = false;
  private won = false;
  private balls: PoolBall[] = [];
  private displayed: PoolBall[] = [];
  private targetId: number | null = null;
  private aim?: PoolAim;
  private animation = 0;

  constructor() {
    this.heading.tabIndex = -1;
    this.heading.setAttribute("aria-live", "polite");
    this.stage.setAttribute("role", "img");
    this.stage.setAttribute("aria-label", "Pool table. Ball positions are listed below the table.");
    this.overlay.append(flatTable(), this.cue, this.guide, this.targetRing, this.placementRing, this.pocketRing, ...this.marks);
    this.stage.append(this.canvas, this.overlay);
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.hidden = true;
    this.motion.setAttribute("aria-hidden", "true");
    this.roster.setAttribute("role", "list");
    this.roster.setAttribute("aria-label", "Pool seats");
    this.foul.setAttribute("role", "status");
    const details = el("details", "felt-details", el("summary", "", "Ball positions"), this.ballList);
    this.root = el("div", "felt-table pool-table",
      el("section", "felt-feature",
        el("header", "felt-header", el("div", "", el("p", "felt-kicker", this.variant), this.heading),
          el("div", "felt-meta", this.number, this.motion)),
        this.stage,
        el("div", "felt-caption", this.target, this.foul, this.flatNote)),
      this.roster, details);
    this.resize = new ResizeObserver(() => this.paint(this.displayed));
    this.resize.observe(this.stage);
    const { signal } = this.preferences;
    this.canvas.addEventListener("webglcontextlost", event => {
      event.preventDefault();
      this.renderer = undefined;
      this.mode();
      this.stop();
    }, { signal });
    this.canvas.addEventListener("webglcontextrestored", () => this.openRenderer(), { signal });
    const reduce = () => { if (noFeltMotion()) this.stop(); };
    document.addEventListener("visibilitychange", reduce, { signal });
    document.addEventListener("court-motion-preference", reduce, { signal });
    osReducedMotion.addEventListener("change", reduce, { signal });
  }

  private openRenderer(): void {
    this.renderer = poolRenderer(this.canvas);
    this.mode();
    this.paint(this.displayed);
  }

  private mode(): void {
    this.stage.dataset.renderer = this.renderer ? "webgl2" : "2d";
    this.canvas.hidden = !this.renderer;
    this.flatNote.hidden = !!this.renderer;
  }

  pointAt(event: MouseEvent, placing: boolean): PoolPoint {
    const box = this.stage.getBoundingClientRect();
    return unproject(viewWidth * ((event.clientX - box.left) / box.width - .5),
      viewHeight * ((event.clientY - box.top) / box.height - .5), placing ? 0 : ballRadius, !this.renderer);
  }

  show(position: PoolView, roster: Seat[], viewer: number | null, aim?: PoolAim, trace?: PoolMotion): void {
    if (!this.ready) { this.ready = true; this.openRenderer(); }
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
    this.stop();
    if (trace) this.replay(trace);
  }

  setAim(aim?: PoolAim): void {
    this.aim = aim;
    this.stop();
  }

  stop(): void {
    cancelAnimationFrame(this.animation);
    this.animation = 0;
    this.motion.hidden = true;
    this.stage.removeAttribute("data-replaying");
    this.paint(this.balls);
  }

  destroy(): void {
    cancelAnimationFrame(this.animation);
    this.resize.disconnect();
    this.preferences.abort();
    this.renderer?.destroy();
  }

  private replay({ frameMs, frames }: PoolMotion): void {
    if (noFeltMotion() || !this.stage.clientWidth || !Number.isFinite(frameMs) || frameMs <= 0 ||
      frames.length < 2 || frames.length > 40 || frames.some(frame => frame.length !== this.balls.length ||
        frame.some(ball => !Number.isInteger(ball.id) || !this.marks[ball.id] || !Number.isFinite(ball.x) || !Number.isFinite(ball.y)))) return;
    const duration = Math.min(850, frameMs * (frames.length - 1));
    const start = performance.now();
    this.stage.setAttribute("data-replaying", "");
    this.motion.hidden = false;
    const tick = (now: number) => {
      if (noFeltMotion() || !this.stage.isConnected || now - start >= duration) { this.stop(); return; }
      const ratio = Math.max(0, now - start) / duration * (frames.length - 1);
      const i = Math.floor(ratio), t = ratio - i;
      this.paint(frames[i].map(ball => {
        const next = frames[i + 1].find(next => next.id === ball.id);
        // A pocket or spot is a discrete change, not a path across the cloth.
        return !next || ball.pocketed !== next.pocketed || ball.pocketed ? ball :
          { ...ball, x: ball.x + (next.x - ball.x) * t, y: ball.y + (next.y - ball.y) * t };
      }));
      this.animation = requestAnimationFrame(tick);
    };
    this.paint(frames[0]);
    this.animation = requestAnimationFrame(tick);
  }

  private paint(balls: PoolBall[]): void {
    this.displayed = balls;
    const staging = this.stage.hasAttribute("data-replaying");
    const aim = staging ? undefined : this.aim;
    const flat = !this.renderer;
    const lift = (p: PoolPoint, z = ballRadius) => project(p.x, p.y, z, flat);
    const drawn = balls.filter(ball => !ball.pocketed && !(aim?.ballInHand && ball.id === 0));
    if (aim?.ballInHand) drawn.push({ ...aim.cue, id: 0, pocketed: false });
    this.renderer?.draw(drawn);
    for (const [id, mark] of this.marks.entries()) {
      const ball = drawn.find(ball => ball.id === id);
      mark.toggleAttribute("data-off", !ball);
      if (!ball) continue;
      const p = lift(ball);
      mark.setAttribute("transform", `translate(${p.x} ${p.y})`);
    }
    const ring = (node: SVGCircleElement | SVGEllipseElement, point?: PoolPoint) => {
      node.toggleAttribute("data-off", !point);
      if (point) { node.setAttribute("cx", String(point.x)); node.setAttribute("cy", String(point.y)); }
    };
    const target = !this.won && !staging ? drawn.find(ball => ball.id === this.targetId) : undefined;
    ring(this.targetRing, target ? lift(target) : undefined);
    ring(this.placementRing, aim?.ballInHand ? lift(aim.cue) : undefined);
    const pocket = aim?.pocket == null ? undefined : poolPockets[aim.pocket];
    ring(this.pocketRing, pocket ? lift(pocket, .008) : undefined);
    this.cue.toggleAttribute("data-off", !aim);
    this.guide.toggleAttribute("data-off", !aim);
    if (aim) {
      const { cue, angle } = aim;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      const along = (distance: number) => lift({ x: cue.x + dx * distance, y: cue.y + dy * distance });
      // The guide is an aim direction only; it shows neither contacts nor rebounds.
      const rail = (at: number, max: number, direction: number) => Math.abs(direction) < 1e-8 ?
        Infinity : ((direction > 0 ? max : 0) - at) / direction;
      const limit = Math.min(rail(cue.x, 2, dx), rail(cue.y, 1, dy));
      this.guide.toggleAttribute("data-off", !(limit > ballRadius));
      if (limit > ballRadius) setLine(this.guide, along(ballRadius), along(limit));
      setLine(this.cue, along(-.27), along(-.035));
    }
  }
}
