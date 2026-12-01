// SPDX-License-Identifier: GPL-3.0-or-later
// Cube and ship motion adapted 2026-11-30 from OpenGD, Copyright (C) 2023 OpenGD Team.
// See scripts/licenses/OpenGD-NOTICE.txt.

export const courseHeight = 240;
export const floor = 218;
export const ceiling = 18;
export const flightEntry = 114;

interface Spike { x: number; width: number; height: number }
interface Gate { x: number; width: number; top: number; bottom: number }
interface Ring { x: number; y: number }

export interface DashCourse {
  id: "ink-steps" | "kite-pass";
  name: string;
  description: string;
  speed: number;
  finish: number;
  spikes: readonly Spike[];
  ring?: Ring;
  portal?: number;
  gates?: readonly Gate[];
}

const spike = (x: number, width: number, height: number): Spike => ({ x, width, height });
const gate = (x: number, width: number, top: number, bottom: number): Gate => ({ x, width, top, bottom });

export const dashCourses: readonly DashCourse[] = [
  {
    id: "ink-steps", name: "Ink Steps", description: "Time your jumps over single teeth and tight clusters.",
    speed: 208, finish: 2496,
    spikes: [spike(310, 28, 30), spike(568, 31, 34), spike(822, 24, 31), spike(851, 23, 29),
      spike(1140, 32, 38), spike(1418, 25, 32), spike(1448, 27, 34), spike(1740, 31, 41),
      spike(2006, 22, 32), spike(2032, 22, 29), spike(2058, 22, 26), spike(2315, 28, 39)],
    ring: { x: 2040, y: 151 },
  },
  {
    id: "kite-pass", name: "Kite Pass", description: "Jump to the jade portal. Then hold to climb, release to dive.",
    speed: 228, finish: 2784, portal: 748,
    spikes: [spike(285, 28, 33), spike(498, 25, 32), spike(528, 26, 34)],
    gates: [gate(960, 52, 42, 140), gate(1248, 72, 102, 194), gate(1535, 60, 40, 132),
      gate(1835, 62, 84, 181), gate(2110, 64, 33, 123), gate(2410, 80, 91, 180)],
  },
];

type End = "clear" | "spike" | "gate" | "ceiling" | "floor";
const stepTime = 1 / 120;
const cubeRest = floor - 12;

export class SealRun {
  readonly course: DashCourse;
  x = 0;
  y = cubeRest;
  vy = 0;
  turn = 0;
  mode: "cube" | "ship" = "cube";
  end?: End;
  ringUsed = false;
  private remaining = 0;
  private pressed = false;
  private wasHeld = false;
  private grounded = true;

  constructor(course: DashCourse) { this.course = course; }

  get progress(): number {
    return this.end === "clear" ? 100 : Math.min(99, Math.floor(100 * this.x / this.course.finish));
  }

  advance(seconds: number, held: boolean, pressed = false): void {
    // Slow down on a stalled frame instead of skipping hazards; retain substep taps.
    this.remaining += Math.max(0, Math.min(.1, seconds));
    this.pressed ||= pressed || (held && !this.wasHeld);
    this.wasHeld = held;
    while (this.remaining + 1e-9 >= stepTime && !this.end) {
      this.remaining = Math.max(0, this.remaining - stepTime);
      this.step(held || this.pressed, this.pressed);
      this.pressed = false;
    }
  }

  clearInput(): void { this.pressed = this.wasHeld = false; }

  private step(held: boolean, pressed: boolean): void {
    this.x = Math.min(this.course.finish, this.x + this.course.speed * stepTime);
    if (this.mode === "cube" && this.course.portal !== undefined && this.x >= this.course.portal) {
      this.mode = "ship";
      this.y = flightEntry;
      this.vy = 0;
    }

    if (this.mode === "cube") {
      if (this.grounded && held) {
        this.vy = -374;
        this.grounded = false;
      } else if (!this.grounded && pressed && !this.ringUsed && this.course.ring) {
        const { x, y } = this.course.ring;
        if ((this.x - x) ** 2 + (this.y - y) ** 2 <= 23 ** 2) {
          this.vy = -266;
          this.ringUsed = true;
        }
      }
      if (!this.grounded) {
        this.y += this.vy * stepTime;
        this.vy += 1220 * stepTime;
        this.turn += Math.PI * stepTime / .62;
        if (this.y >= cubeRest) {
          this.y = cubeRest;
          this.vy = 0;
          this.grounded = true;
          this.turn = Math.round(this.turn / (Math.PI / 2)) * (Math.PI / 2);
        }
      }
      if (this.course.spikes.some(spike => hitsSpike(this.x, this.y, spike))) this.end = "spike";
    } else {
      // As in OpenGD's ship, countering vertical movement is stronger than continuing it.
      const acceleration = held ? (this.vy > 0 ? -580 : -464) : (this.vy < 0 ? 557 : 371);
      this.vy = Math.max(-212, Math.min(170, this.vy + acceleration * stepTime));
      this.y += this.vy * stepTime;
      if (this.y - 7 <= ceiling) this.end = "ceiling";
      else if (this.y + 7 >= floor) this.end = "floor";
      else if (this.course.gates?.some(gate => this.x + 11 > gate.x && this.x - 11 < gate.x + gate.width &&
          (this.y - 7 < gate.top || this.y + 7 > gate.bottom))) this.end = "gate";
    }
    if (this.x === this.course.finish) this.end ??= "clear";
  }
}

function hitsSpike(x: number, y: number, spike: Spike): boolean {
  if (x + 9 <= spike.x || x - 9 >= spike.x + spike.width) return false;
  // The highest point of the triangle under the inset hit box determines contact.
  const half = spike.width / 2;
  const above = Math.max(0, Math.abs(x - (spike.x + half)) - 9);
  return y + 9 > floor - spike.height * (1 - above / half);
}
