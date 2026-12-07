import { button, el, text } from "../dom";

export class PoolFullscreen {
  readonly control = button("Fullscreen", "button secondary pool-fullscreen-toggle", () => void this.toggle());
  private readonly dialog = el("dialog", "pool-viewport");
  private readonly lifetime = new AbortController();
  private readonly visibility: MutationObserver;
  private scroll?: [number, number];
  private pending = false;

  constructor(private readonly root: HTMLElement, private readonly panel: HTMLElement, private readonly moved: () => void) {
    const { signal } = this.lifetime;
    this.dialog.setAttribute("aria-label", "Pool fullscreen");
    root.append(this.dialog);
    this.dialog.addEventListener("cancel", event => {
      event.preventDefault();
      void this.leave();
    }, { signal });
    panel.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !this.active) return;
      event.preventDefault();
      event.stopPropagation();
      void this.leave();
    }, { capture: true, signal });
    document.addEventListener("fullscreenchange", () => this.reflectNative(), { signal });
    window.addEventListener("pagehide", () => void this.leave(false), { signal });
    this.visibility = new MutationObserver(() => {
      if (!this.available()) void this.leave(false);
    });
    this.visibility.observe(root, { attributes: true, attributeFilter: ["hidden"] });
  }

  get active(): boolean { return this.panel.hasAttribute("data-fullscreen"); }

  private available(): boolean {
    return !this.lifetime.signal.aborted && this.root.isConnected && !this.root.closest("[hidden]");
  }

  private show(mode: "native" | "in-app"): void {
    if (this.active) return;
    this.moved();
    this.panel.dataset.fullscreen = mode;
    text(this.control, "Exit fullscreen");
    this.control.focus({ preventScroll: true });
  }

  private restore(refocus: boolean): void {
    const scroll = this.scroll;
    this.scroll = undefined;
    this.moved();
    this.panel.removeAttribute("data-fullscreen");
    text(this.control, "Fullscreen");
    if (!refocus || !this.available()) return;
    // Let the browser release the top layer and its focus restriction before focusing inline.
    requestAnimationFrame(() => {
      if (!this.available() || this.active || this.pending) return;
      if (scroll) window.scrollTo({ left: scroll[0], top: scroll[1], behavior: "instant" });
      this.control.focus({ preventScroll: true });
    });
  }

  private reflectNative(): void {
    if (document.fullscreenElement === this.panel) {
      if (this.available()) this.show("native");
    } else if (this.panel.dataset.fullscreen === "native") this.restore(true);
  }

  private async toggle(): Promise<void> {
    if (this.pending || !this.available()) return;
    if (this.active) { await this.leave(); return; }
    this.pending = true;
    this.scroll = [window.scrollX, window.scrollY];
    try {
      if (!document.fullscreenElement && document.fullscreenEnabled && typeof this.panel.requestFullscreen === "function" &&
        typeof document.exitFullscreen === "function") {
        const entered = await this.panel.requestFullscreen({ navigationUI: "hide" }).then(() => true, () => false);
        if (entered) {
          if (this.available()) this.reflectNative();
          else await this.leave(false);
          return;
        }
      }
      if (!this.available()) return;
      // The modal keeps the rest of the page inert without replacing the live table.
      this.dialog.append(this.panel);
      this.dialog.showModal();
      this.show("in-app");
    } finally { this.pending = false; }
  }

  private async leave(refocus = true): Promise<void> {
    if (this.dialog.open) {
      this.dialog.close();
      this.root.prepend(this.panel);
      this.restore(refocus);
    } else if (document.fullscreenElement === this.panel) {
      try { await document.exitFullscreen(); }
      catch (error) { console.warn("Could not exit Pool fullscreen.", error); }
      if (this.active && document.fullscreenElement !== this.panel) this.restore(refocus);
    }
  }

  destroy(): void {
    this.lifetime.abort();
    this.visibility.disconnect();
    void this.leave(false);
  }
}
