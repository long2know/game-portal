import type { PoolPoint } from "./pool-types";

type TouchDrag = { move: (event: PointerEvent) => void; tap?: (event: PointerEvent) => void };
type Single = { id: number; x: number; y: number; drag: TouchDrag; last?: PoolPoint };

export class PoolTouch {
  private readonly contacts = new Map<number, PoolPoint>();
  private single?: Single;
  private spread?: number;
  private latest?: PointerEvent;
  private frame = 0;

  constructor(private readonly stage: HTMLElement, enabled: () => boolean, start: (event: PointerEvent) => TouchDrag | undefined,
    private readonly zoom: (factor: number) => void, signal: AbortSignal) {
    stage.addEventListener("pointerdown", event => {
      if (event.pointerType !== "touch" || !enabled()) return;
      const { pointerId: id, clientX: x, clientY: y } = event;
      this.contacts.set(id, { x, y });
      stage.setPointerCapture(id);
      if (this.contacts.size === 1 && event.isPrimary) {
        const drag = start(event);
        if (drag) this.single = { id, x, y, drag };
      } else {
        this.cancelSingle();
        this.spread = this.contacts.size === 2 ? this.distance() : undefined;
      }
    }, { signal });
    stage.addEventListener("pointermove", event => {
      if (!this.contacts.has(event.pointerId)) return;
      this.contacts.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.single?.id === event.pointerId) this.latest = event;
      if (!this.frame) this.frame = requestAnimationFrame(() => this.apply());
    }, { signal });
    stage.addEventListener("pointerup", event => this.end(event, true), { signal });
    stage.addEventListener("pointercancel", event => this.end(event, false), { signal });
    stage.addEventListener("lostpointercapture", event => {
      if (event.target === stage) this.end(event, false);
    }, { signal });
  }

  get active(): boolean { return this.contacts.size > 0; }

  cancelSingle(): void {
    this.single = undefined;
    this.latest = undefined;
  }

  reset(): void {
    const ids = [...this.contacts.keys()];
    this.contacts.clear();
    this.clear();
    for (const id of ids) if (this.stage.hasPointerCapture(id)) this.stage.releasePointerCapture(id);
  }

  private clear(): void {
    this.cancelSingle();
    this.spread = undefined;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private distance(): number {
    const [a, b] = this.contacts.values();
    return Math.max(12, Math.hypot(a.x - b.x, a.y - b.y));
  }

  private apply(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.spread !== undefined) {
      const distance = this.distance();
      this.zoom(distance / this.spread);
      this.spread = distance;
    } else if (this.single && this.latest) {
      const { single, latest } = this;
      this.latest = undefined;
      const { clientX: x, clientY: y } = latest;
      if (single.last ? single.last.x !== x || single.last.y !== y : Math.hypot(x - single.x, y - single.y) > 4) {
        single.last = { x, y };
        single.drag.move(latest);
      }
    }
  }

  private end(event: PointerEvent, up: boolean): void {
    if (!this.contacts.has(event.pointerId)) return;
    if (up) {
      if (this.single?.id === event.pointerId) this.latest = event;
      this.apply();
      if (this.single?.id === event.pointerId && !this.single.last) this.single.drag.tap?.(event);
    }
    this.contacts.delete(event.pointerId);
    // Never hand the remainder of a pinch or a cancelled contact back to one-finger input.
    this.clear();
  }
}
