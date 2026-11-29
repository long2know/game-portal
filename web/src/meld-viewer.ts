import "./meld-viewer.css";
import { button, el, reconcile, text, wind } from "./dom";
import { isExposedMeld, meldKey, meldLabel, publicMelds, setMelds } from "./melds";
import type { Face, Meld, Seat, Snapshot } from "./protocol";
import { faceName, tileLabel } from "./tile";

function nameOf(state: Snapshot, seat: Seat): string {
  const direction = wind(seat, state.game!.dealerSeat);
  const name = seat === state.self.seat ? "You" : state.room.seats.find(player => player.seat === seat)?.displayName;
  return name ? `${name} (${direction})` : direction;
}

type Addition = { seat: Seat; index: number } & ({ meld: Meld } | { face: Face });

function openKeys(state: Snapshot | null): Map<string, Addition> {
  const keys = new Map<string, Addition>();
  if (!state?.game) return keys;
  for (const { seat, melds, revealedTiles } of state.game.seats) {
    if (seat === state.self.seat) continue;
    melds.forEach((meld, index) => {
      if (isExposedMeld(meld)) keys.set(`${seat}:meld:${meldKey(meld, index)}`, { seat, index, meld });
    });
    revealedTiles.forEach((face, index) => keys.set(`${seat}:reveal:${index}:${face}`, { seat, index, face }));
  }
  return keys;
}

export class MeldViewer {
  private readonly badge = el("span", "exposed-new", "New");
  readonly trigger = button("Exposed tiles", "btn secondary exposed-trigger", () => this.toggle(null, this.trigger));
  readonly announce = el("p", "sr-only");
  private readonly seats: HTMLButtonElement[] = [];
  private readonly title = el("h2", "", "Exposed tiles");
  private readonly note = el("p", "note");
  private readonly rows = el("div", "exposed-rows");
  private readonly content = el("div", "exposed-content", this.note, this.rows);
  private readonly all = button("All seats", "btn secondary", () => this.show(null));
  private readonly back = button("Back to table", "btn subtle", () => this.close());
  readonly root = el("section", "exposed-panel",
    el("header", "exposed-head", this.title, el("div", "exposed-actions", this.all, this.back)), this.content);
  private latest?: string;
  private latestSeat?: Seat;
  private scope: Seat | null = null;
  private opener?: HTMLButtonElement;
  private returnScroll?: number;

  constructor(private readonly table: HTMLElement, private readonly inspect?: () => void) {
    this.trigger.append(this.badge);
    this.badge.setAttribute("aria-hidden", "true");
    this.trigger.hidden = this.badge.hidden = this.root.hidden = true;
    this.root.id = "exposed-tiles";
    this.title.id = "exposed-title";
    this.title.tabIndex = -1;
    this.bind(this.trigger);
    this.root.setAttribute("aria-labelledby", this.title.id);
    this.announce.setAttribute("role", "status");
    this.content.tabIndex = 0;
    this.content.setAttribute("role", "group");
    this.content.setAttribute("aria-label", "Public tiles by seat");
    table.addEventListener("keydown", event => {
      if (event.key === "Escape" && !this.root.hidden) {
        event.preventDefault();
        event.stopPropagation();
        this.close();
      }
    }, true);
  }

  seatTrigger(): HTMLButtonElement {
    const control = button("", "seat-inspect", () => {
      const seat = control.dataset.inspectSeat;
      if (seat !== undefined) this.toggle(Number(seat) as Seat, control);
    });
    this.bind(control);
    this.seats.push(control);
    return control;
  }

  private bind(control: HTMLButtonElement): void {
    control.setAttribute("aria-expanded", "false");
    control.setAttribute("aria-controls", this.root.id);
  }

  update(state: Snapshot, prior: Snapshot | null): void {
    const game = state.game;
    this.trigger.hidden = !game;
    if (!prior || !game) {
      this.close(!this.root.hidden && this.root.contains(document.activeElement));
      this.latest = undefined;
      this.badge.hidden = true;
      text(this.announce, "");
    }
    if (!game) { this.rows.replaceChildren(); return; }
    const current = openKeys(state);
    const before = openKeys(prior);
    const added = [...current.keys()].filter(key => !before.has(key));
    if (added.length) {
      // Several commits may have arrived together; do not guess their order across seats.
      this.latest = added.length === 1 ? added[0] : undefined;
    }
    const latest = this.latest ? current.get(this.latest) : undefined;
    this.latestSeat = latest?.seat;
    const description = latest ? `Latest seen: ${nameOf(state, latest.seat)} · ${
      "meld" in latest ? meldLabel(latest.meld, game.dealerSeat) : `Revealed ${faceName(latest.face)}`
    }` : "";
    text(this.note, description);
    if (added.length) {
      this.badge.hidden = !this.root.hidden && (this.scope === null || this.scope === latest?.seat);
      const faces = latest && "meld" in latest ? `: ${latest.meld.tiles.map(faceName).join(", ")}` : "";
      text(this.announce, `${description ? `${description}${faces}.` : "More public tiles this hand."}${
        this.badge.hidden ? "" : " Open Exposed tiles to review."}`);
    } else if (!current.size) this.badge.hidden = true;

    const positions = Array.from(this.rows.children, node => (node as HTMLElement).dataset.key);
    const rows = [...game.seats].sort((a, b) => this.root.hidden
      ? Number(b.seat === this.latestSeat) - Number(a.seat === this.latestSeat)
      : positions.indexOf(String(a.seat)) - positions.indexOf(String(b.seat)));
    reconcile(this.rows, rows, row => String(row.seat), () => {
      const revealed = el("div", "meld-group exposed-reveals",
        el("div", "exposed-reveal-tiles"), el("span", "meld-caption", "Revealed tiles"));
      revealed.setAttribute("role", "group");
      revealed.setAttribute("aria-label", "Revealed tiles");
      return el("section", "exposed-seat", el("h3"),
        el("p", "note exposed-empty", "No exposed tiles yet."),
        el("div", "exposed-groups", el("div", "exposed-melds"), revealed));
    }, (node, row) => {
      node.hidden = this.scope !== null && row.seat !== this.scope;
      text(node.firstElementChild!, nameOf(state, row.seat));
      (node.children[1] as HTMLElement).hidden = !!(row.melds.length || row.revealedTiles.length);
      const groups = node.lastElementChild!;
      const meldGroups = groups.firstElementChild as HTMLElement;
      const revealed = groups.lastElementChild as HTMLElement;
      const melds = publicMelds(row.melds);
      const first = latest?.seat === row.seat && "meld" in latest ? latest.index : -1;
      if (first > 0) melds.unshift(...melds.splice(first, 1));
      setMelds(meldGroups, melds, game.dealerSeat);
      [...meldGroups.children].forEach((group, index) =>
        group.classList.toggle("meld-latest", first >= 0 && index === 0));
      const reveal = latest?.seat === row.seat && "face" in latest ? latest.index : -1;
      revealed.hidden = !row.revealedTiles.length;
      revealed.classList.toggle("meld-latest", reveal >= 0);
      reconcile(revealed.firstElementChild as HTMLElement, row.revealedTiles, (face, i) => `${i}:${face}`,
        face => tileLabel(face, "meld-tile"), (node, _, i) => node.classList.toggle("exposed-latest-tile", reveal === i));
    });
    if (!this.root.hidden) this.updateScope();
  }

  private toggle(scope: Seat | null, opener: HTMLButtonElement): void {
    if (this.trigger.hidden) return;
    if (!this.root.hidden && this.scope === scope) { this.close(); return; }
    this.opener ??= opener;
    this.show(scope);
  }

  private show(scope: Seat | null): void {
    this.scope = scope;
    this.root.hidden = false;
    this.badge.hidden = true;
    if (scope === null && this.latestSeat !== undefined) {
      const latest = this.rows.querySelector(`[data-key="${this.latestSeat}"]`);
      if (latest && latest !== this.rows.firstElementChild) this.rows.prepend(latest);
    }
    this.updateScope();
    this.content.scrollTop = 0;
    this.title.focus({ preventScroll: true });
    const claim = this.table.querySelector(".phone-claim:not([hidden])");
    if (claim) {
      // Reveal as much of the lower inspector as fits without scrolling active claims away.
      const top = window.visualViewport?.offsetTop ?? 0;
      const bottom = top + (window.visualViewport?.height ?? innerHeight);
      const scroll = Math.min(this.root.getBoundingClientRect().bottom + 6 - bottom,
        claim.getBoundingClientRect().top - top - 4);
      if (scroll > 0) {
        this.returnScroll ??= scrollY;
        window.scrollBy({ top: scroll, behavior: "instant" });
      }
    } else this.root.scrollIntoView({ block: "nearest", behavior: "instant" });
    this.inspect?.();
  }

  private updateScope(): void {
    this.trigger.setAttribute("aria-expanded", String(!this.root.hidden && this.scope === null));
    this.all.hidden = this.scope === null;
    this.note.hidden = this.latestSeat === undefined || this.scope !== null && this.scope !== this.latestSeat;
    for (const seat of this.seats) {
      seat.setAttribute("aria-expanded", String(!this.root.hidden && seat.dataset.inspectSeat === String(this.scope)));
    }
    for (const row of this.rows.children) {
      (row as HTMLElement).hidden = this.scope !== null && (row as HTMLElement).dataset.key !== String(this.scope);
    }
  }

  close(restore = true): void {
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.scope = null;
    this.updateScope();
    const from = this.opener;
    this.opener = undefined;
    const scroll = this.returnScroll;
    this.returnScroll = undefined;
    if (restore) {
      const destination = from?.isConnected && !this.trigger.hidden ? from : this.table;
      destination.focus({ preventScroll: true });
      if (scroll !== undefined) window.scrollTo({ top: scroll, behavior: "instant" });
      destination.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
  }
}
