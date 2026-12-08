import "./chess-presentation.css";
import type { Cell } from "./api";
import type { ChessScene } from "./chess-3d";
import { button, el, text } from "./dom";

export type ChessCell = Cell & { selected?: boolean; target?: boolean; last?: boolean; focused?: boolean };

export class ChessPresentation {
  readonly root: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly status = el("p", "chess-view-status");
  private readonly flatView = button("2D", "button small", () => this.reset());
  private readonly perspective = button("3D", "button small", () => void this.open());
  private scene?: ChessScene;
  private canvas?: HTMLCanvasElement;
  private listeners?: AbortController;
  private resize?: ResizeObserver;
  private pending?: object;
  private frame = 0;

  constructor(flat: HTMLElement, private readonly cells: () => readonly ChessCell[],
    private readonly pick?: (id: string) => void, private readonly beforeOpen?: () => void) {
    flat.classList.add("chess-flat");
    const controls = el("div", "chess-view-controls", el("span", "", "Board view"), this.flatView, this.perspective);
    controls.setAttribute("role", "group");
    controls.setAttribute("aria-label", "Chess board view");
    this.status.setAttribute("role", "status");
    this.stage = el("div", "chess-view-stage", flat);
    this.root = el("div", "chess-view", controls, this.status, this.stage);
    this.setPressed(false);
  }

  get active(): boolean { return !!this.scene; }

  redraw(): void {
    if (!this.scene || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  }

  reset(message = ""): void {
    this.pending = undefined;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.resize?.disconnect();
    this.resize = undefined;
    this.listeners?.abort();
    this.listeners = undefined;
    this.scene?.destroy();
    this.scene = undefined;
    this.canvas?.remove();
    this.canvas = undefined;
    this.stage.removeAttribute("data-perspective");
    this.setPressed(false);
    text(this.status, message);
  }

  private setPressed(active: boolean): void {
    this.flatView.setAttribute("aria-pressed", String(!active));
    this.perspective.setAttribute("aria-pressed", String(active));
  }

  private async open(): Promise<void> {
    if (this.scene || this.pending) return;
    const pending = this.pending = {};
    text(this.status, "Loading 3D board…");
    try {
      const { createChess3D } = await import("./chess-3d");
      if (this.pending !== pending) return;
      if (!this.root.isConnected) { this.reset(); return; }
      this.beforeOpen?.();
      const canvas = this.canvas = el("canvas", "chess-scene");
      canvas.setAttribute("aria-hidden", "true");
      const controller = this.listeners = new AbortController();
      const { signal } = controller;
      canvas.addEventListener("webglcontextlost", () => this.fallback(), { signal });
      this.scene = createChess3D(canvas);
      if (this.pick) {
        canvas.classList.add("chess-scene-playable");
        canvas.addEventListener("click", event => {
          if (event.button !== 0) return;
          const id = this.scene?.pick(event.clientX, event.clientY, this.cells());
          if (id !== undefined) this.pick?.(id);
        }, { signal });
      }
      this.stage.append(canvas);
      this.stage.setAttribute("data-perspective", "");
      this.setPressed(true);
      text(this.status, "");
      this.resize = new ResizeObserver(() => this.redraw());
      this.resize.observe(canvas);
      window.addEventListener("resize", () => this.redraw(), { signal });
      this.pending = undefined;
      this.paint();
    } catch {
      if (this.pending === pending) this.fallback();
    }
  }

  private paint(): void {
    try { this.scene?.draw(this.cells()); }
    catch { this.fallback(); }
  }

  private fallback(): void {
    this.reset("3D is unavailable. Showing the 2D board.");
  }
}
