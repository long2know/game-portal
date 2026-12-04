/// <reference types="vite/client" />

import { button, el, icon, reconcile, text, winds } from "./dom";
import heroTiles from "./hero-tiles.svg?raw";
import { canMakePublic } from "./mahjong-lifecycle";
import { rulesProfile } from "./mahjong-profile";
import { appPath } from "./paths";
import { fragmentPath, isMahjongRoomId } from "./portal/watch-link";
import type { Guest, PublicRoom, RoomSeat, Seat, Snapshot } from "./protocol";

export function iconButton(name: Parameters<typeof icon>[0], label: string, run: () => void): HTMLButtonElement {
  const control = button("", "btn icon-btn", run);
  control.setAttribute("aria-label", label);
  control.title = label;
  control.append(icon(name));
  return control;
}

export function field(label: string, control: HTMLInputElement | HTMLSelectElement): HTMLLabelElement {
  return el("label", "field", el("span", "", label), control);
}

export function toggle(label: string, checked: boolean): { field: HTMLLabelElement; input: HTMLInputElement } {
  const input = el("input");
  input.type = "checkbox";
  input.checked = checked;
  return { field: el("label", "check", input, el("span", "", label)), input };
}

export function submit(label: string, style = "btn primary"): HTMLButtonElement {
  const control = button(label, style);
  control.type = "submit";
  return control;
}

export function nameField(name = ""): HTMLInputElement {
  const input = el("input");
  input.maxLength = 24;
  input.placeholder = "Guest";
  input.value = name;
  input.setAttribute("autocomplete", "nickname");
  return input;
}

export function inviteCode(raw: string): string | null {
  let candidate = raw.trim();
  if (candidate.includes("#")) candidate = new URLSearchParams(candidate.split("#", 2)[1]).get("invite") ?? "";
  return /^[A-Za-z0-9_-]{16}$/.test(candidate) ? candidate : null;
}

function panelHeading(kicker: string, title: string, control?: HTMLElement): HTMLElement {
  return el("div", "panel-heading", el("div", "", el("p", "eyebrow", kicker), el("h2", "", title)), ...(control ? [control] : []));
}

type RoomList = { kind: "loading" } | { kind: "error" } | { kind: "ready"; items: PublicRoom[] };

export class HomeScreen {
  readonly root = el("section", "home");
  readonly name = nameField();
  private readonly invite = el("input");
  private readonly list = el("ul", "public-list");
  private readonly listStatus = el("p", "empty small");
  private readonly search?: HTMLInputElement;
  private publicRooms: PublicRoom[] = [];
  private roomState: RoomList["kind"] = "loading";
  private readonly intro = el("p", "note");
  private readonly inviteStatus = el("p", "note");
  private readonly quick = submit("Play with bots", "btn secondary");
  private readonly create: HTMLButtonElement;
  private readonly resume: HTMLButtonElement;
  private readonly join = submit("Join", "btn secondary");
  private readonly refresh: HTMLButtonElement;
  private handoff?: { id: string | null; takeBot: boolean; panel: HTMLElement; control: HTMLButtonElement; note: HTMLElement };
  private ready = false;
  private guestName = "";

  constructor(private readonly hooks: {
    quick: () => void;
    create: () => void;
    resume: () => void;
    join: (code: string) => void;
    publicJoin: (id: string, takeBot: boolean) => void;
    refresh: () => void;
  }, portal: boolean) {
    const form = el("form", "hero-copy");
    const headline = el("h1", "", "Find your ", el("em", "", "fourth."));
    const lead = el("p", "detail", "A place for Changsha mahjong. Bring friends, take an open seat, or call in three bots.");
    this.create = button("Play with friends", "btn primary", hooks.create);
    this.resume = button("Resume your table", "btn primary", hooks.resume);
    this.create.append(icon("arrow"));
    this.intro.setAttribute("role", "status");
    this.intro.hidden = true;
    form.append(el("p", "eyebrow", "Four seats · one table"), headline, lead, field("Display name", this.name),
      el("div", "hero-actions", this.resume, this.create, this.quick), this.intro);
    form.addEventListener("submit", event => { event.preventDefault(); hooks.quick(); });

    const decoration = el("div", "hero-art");
    decoration.setAttribute("aria-hidden", "true");
    decoration.innerHTML = heroTiles;
    const hero = el("div", "panel hero", form, decoration);

    this.refresh = iconButton("refresh", "Refresh public tables", hooks.refresh);
    this.listStatus.setAttribute("role", "status");
    this.list.setAttribute("aria-label", "Joinable public tables");
    const publicPanel = el("section", "panel",
      panelHeading("Walk in", "Public tables", this.refresh),
      el("p", "detail", portal ? "Find a waiting table or take over a bot seat in an ongoing game." : "Only tables with an open seat are listed."));
    if (portal) {
      this.list.setAttribute("role", "list");
      this.search = el("input");
      this.search.type = "search";
      this.search.autocomplete = "off";
      this.search.addEventListener("input", () => this.showRooms());
      const search = field("Search by host name", this.search);
      search.classList.add("public-search");
      publicPanel.append(search);
    }
    publicPanel.append(this.listStatus, this.list);

    this.invite.autocomplete = "off";
    this.invite.spellcheck = false;
    this.invite.placeholder = "Paste a code or link";
    this.invite.maxLength = 512;
    const fragment = inviteCode(location.hash);
    if (fragment) {
      this.invite.value = fragment;
      text(this.inviteStatus, "Invitation detected. Join when you’re ready.");
    }
    this.inviteStatus.setAttribute("role", "status");
    const inviteForm = el("form", "invite-form", field("Invitation", this.invite), this.join);
    inviteForm.addEventListener("submit", event => {
      event.preventDefault();
      if (!this.ready) return;
      const code = inviteCode(this.invite.value);
      if (code) {
        text(this.inviteStatus, "");
        hooks.join(code);
      } else {
        text(this.inviteStatus, "Enter a valid invitation code or link.");
        this.invite.focus();
      }
    });
    const privatePanel = el("section", "panel",
      panelHeading("By invitation", "Join friends"),
      el("p", "detail", "An invite-only table won’t appear in the public list."), inviteForm, this.inviteStatus);
    this.root.append(hero);
    const publicLink = new URLSearchParams(portal ? location.hash.slice(1) : "");
    const takeBot = !publicLink.has("join") && publicLink.has("takeBot");
    const target = publicLink.get(takeBot ? "takeBot" : "join");
    if (target !== null) {
      const id = publicLink.size === 1 && isMahjongRoomId(target) ? target : null;
      const control = button(takeBot ? "Take a bot seat" : "Join table", "btn primary", () => {
        if (id && this.ready) hooks.publicJoin(id, takeBot);
      });
      const note = el("p", "detail");
      note.setAttribute("role", "status");
      control.hidden = id === null;
      const panel = el("section", "panel takeover-panel",
        panelHeading(takeBot ? "From a watch link" : "From Public Tables", "Join this table"), note, control);
      panel.setAttribute("aria-label", "Join this table");
      this.handoff = { id, takeBot, panel, control, note };
      this.root.append(panel);
    }
    this.root.append(...(fragment ? [privatePanel, publicPanel] : [publicPanel, privatePanel]));
  }

  identity(guest: Guest): void {
    if (this.name.value === this.guestName) this.name.value = guest.displayName === "Guest" ? "" : guest.displayName;
    this.guestName = guest.displayName === "Guest" ? "" : guest.displayName;
  }

  consumedInvitation(): void {
    this.invite.value = "";
    text(this.inviteStatus, "");
  }

  get hasPublicJoin(): boolean { return !!this.handoff; }

  consumedPublicJoin(id: string | undefined, takeBot: boolean): boolean {
    if (!this.handoff || this.handoff.id !== id || this.handoff.takeBot !== takeBot) return false;
    this.handoff.panel.remove();
    this.handoff = undefined;
    return new URLSearchParams(location.hash.slice(1)).get(takeBot ? "takeBot" : "join") === id;
  }

  controls(online: boolean, saved: boolean, hasGuest: boolean, message: string): void {
    this.ready = online && !saved;
    if (this.name.disabled !== !hasGuest) this.name.disabled = !hasGuest;
    this.resume.hidden = !saved;
    this.resume.disabled = !online;
    this.quick.hidden = this.create.hidden = saved;
    this.quick.disabled = this.create.disabled = this.join.disabled = !this.ready;
    this.refresh.disabled = !hasGuest;
    this.intro.hidden = !message;
    text(this.intro, message);
    if (this.handoff) {
      const { control, id, note, takeBot } = this.handoff;
      control.disabled = !this.ready || !id;
      text(note, !id ? `This ${takeBot ? "bot-seat" : "public table"} link is invalid. Return to Public Tables for a current link.` : saved ?
        "You already have a saved Mahjong seat. This link won’t replace it." :
        `When you’re ready, try to join this public table as a player. The ${takeBot ? "bot " : ""}seat may no longer be free.`);
    }
    this.list.querySelectorAll("button").forEach(control => {
      control.disabled = !this.ready || this.roomState !== "ready";
    });
  }

  rooms(state: RoomList): void {
    this.roomState = state.kind;
    if (state.kind === "ready") this.publicRooms = state.items;
    this.showRooms();
  }

  private showRooms(): void {
    const portal = !!this.search;
    const query = this.search?.value.trim().toLowerCase();
    const rooms = this.roomState === "ready" || portal ? this.publicRooms : [];
    const items = rooms.filter(item => !query || item.hostName?.toLowerCase().includes(query));
    const description = this.roomState === "loading" ?
      (items.length ? "Refreshing public tables…" : portal ? "Looking for public tables…" : "Looking for open tables…") :
      this.roomState === "error" ? (items.length ? "Couldn’t refresh the list. These results may be out of date; refresh before joining." :
        "Couldn’t load the list. Use Refresh public tables to try again.") :
      items.length ? "" : query ? "No public tables match that host name. Try another name or clear the search." :
      portal ? "No joinable public tables. Create one or use an invitation." : "No open public tables. Create one or use an invitation.";
    this.listStatus.hidden = !portal && !description;
    text(this.listStatus, description);
    reconcile(this.list, items, item => item.roomId, () => {
      const join = button("Join table", "btn secondary");
      return el("li", "room-row",
        portal ? el("div", "small room-summary", el("span", "chip"), el("p"), el("p")) : el("span", "small"),
        portal ? el("div", "room-choices", join, el("a", "btn subtle", "Watch")) : join);
    }, (node, item) => {
      const profile = item.rulesVersion && rulesProfile(item.rulesVersion).label;
      const summary = node.firstElementChild!;
      const playing = item.status === "playing";
      const openSeat = !playing && item.occupiedSeats < 4;
      const bots = item.botSeats;
      const host = portal && item.hostName ? item.hostName : "";
      const detail = `${item.occupiedSeats} / 4 seats · ${item.matchHands === 1 ? "One hand" : "Four hands"}${profile ? ` · ${profile}` : ""}`;
      if (portal) {
        const [badge, name, counts] = summary.children;
        const botDetail = bots === undefined ? "" : openSeat ?
          ` · ${bots} ${bots === 1 ? "bot" : "bots"} seated` : ` · ${bots} bot ${bots === 1 ? "seat" : "seats"} available`;
        text(badge, playing ? "In progress" : "Waiting");
        text(name, host ? `Host: ${host}` : "");
        text(counts, detail + botDetail);
        const watch = node.querySelector("a")!;
        watch.hidden = !isMahjongRoomId(item.roomId);
        if (!watch.hidden) {
          watch.href = fragmentPath(appPath, "watch", "table", item.roomId).href;
          watch.setAttribute("aria-label", host ? `Watch ${host}’s table` : "Watch this table");
        }
      } else text(summary, detail);

      const takeBot = portal && !openSeat && (bots ?? 0) > 0;
      const control = node.querySelector("button")!;
      control.hidden = portal && !openSeat && !takeBot;
      control.disabled = !this.ready || this.roomState !== "ready";
      text(control, takeBot ? "Take a bot seat" : "Join table");
      control.setAttribute("aria-label", takeBot ? `Take a bot seat${host ? ` at the table hosted by ${host}` : ""}` :
        `Join public table with ${item.occupiedSeats} of 4 seats, ${item.matchHands === 1 ? "one hand" : "four hands"}${profile ? `, ${profile}` : ""}${host ? `, hosted by ${host}` : ""}`);
      control.onclick = () => {
        if (this.ready && this.roomState === "ready" && !control.hidden) this.hooks.publicJoin(item.roomId, takeBot);
      };
    });
  }
}

export class WaitingRoom {
  readonly root = el("section", "panel waiting");
  private readonly seats = el("div", "lobby-seats");
  private readonly visibility = el("span", "chip");
  private readonly match = el("span", "chip");
  private readonly profile = el("span", "chip");
  private readonly nextDealer = el("span", "chip");
  private readonly role = el("span", "chip gold");
  private readonly hint = el("p", "detail");
  private readonly ready: HTMLButtonElement;
  private readonly start: HTMLButtonElement;
  private readonly share: HTMLElement;
  private readonly shareLink: HTMLButtonElement;
  private readonly shareHint = el("p", "detail", "Copy one link to share with your friends before starting.");
  private readonly onlineInvite?: HTMLButtonElement;
  private readonly makePublic?: HTMLButtonElement;
  private readonly leave: HTMLButtonElement;
  private state: Snapshot | null = null;
  private enabled = false;

  constructor(private readonly hooks: {
    ready: (ready: boolean) => void; bot: (seat: Seat, enabled: boolean) => void; start: () => void;
    invite: () => void; invitePlayers?: (opener: HTMLButtonElement) => void;
    makePublic?: (opener: HTMLButtonElement) => void; leave: (opener: HTMLButtonElement) => void;
    watch?: HTMLButtonElement;
  }) {
    this.ready = button("Mark ready", "btn primary", () => {
      const seat = this.state?.room.seats.find(item => item.seat === this.state?.self.seat);
      if (seat) hooks.ready(!seat.ready);
    });
    this.start = button("Start match", "btn primary", hooks.start);
    if (hooks.invitePlayers) this.onlineInvite = button("Invite players", "btn secondary",
      () => hooks.invitePlayers!(this.onlineInvite!));
    this.shareLink = button("Invite friends", "btn primary", hooks.invite);
    this.leave = button("Leave table", "btn subtle", () => hooks.leave(this.leave));
    if (hooks.makePublic) {
      this.makePublic = button("Make public", "btn secondary", () => hooks.makePublic!(this.makePublic!));
      this.makePublic.setAttribute("aria-haspopup", "dialog");
      this.leave.setAttribute("aria-haspopup", "dialog");
    }
    this.share = el("div", "row-actions", this.shareLink, ...(this.onlineInvite ? [this.onlineInvite] : []),
      ...(this.makePublic ? [this.makePublic] : []), ...(hooks.watch ? [hooks.watch] : []), this.shareHint);
    const hero = el("div", "room-heading", el("div", "", el("p", "eyebrow", "Waiting room"),
      el("h1", "", "Take a seat."), el("p", "detail", "Four seats are needed to start the match.")), this.leave);
    this.seats.setAttribute("aria-label", "Table seats");
    this.hint.setAttribute("role", "status");
    this.root.append(hero, this.share, el("div", "room-meta", this.visibility, this.match, this.profile, this.nextDealer, this.role), this.seats,
      el("div", "waiting-actions", this.hint, this.ready, this.start));
  }

  update(state: Snapshot, enabled: boolean): void {
    this.state = state;
    this.enabled = enabled;
    const { room, self } = state;
    const host = room.hostSeat === self.seat;
    const own = room.seats.find(seat => seat.seat === self.seat);
    const full = room.seats.every(seat => seat.kind !== "open");
    const allReady = full && room.seats.every(seat => seat.ready || seat.kind === "bot");
    text(this.visibility, room.visibility === "invite" ? "Invite only" : "Public");
    text(this.match, room.matchHands === 1 ? "One hand" : "Four hands");
    text(this.profile, rulesProfile(room.rulesVersion).label);
    const dealer = room.nextDealerSeat;
    this.nextDealer.hidden = dealer == null;
    text(this.nextDealer, dealer == null ? "" :
      `Next dealer: ${room.seats.find(seat => seat.seat === dealer)?.displayName ?? `${winds[dealer]} seat`}`);
    text(this.role, host ? "You’re the host" : "Guest seat");
    this.leave.disabled = !enabled;
    this.shareLink.hidden = this.shareHint.hidden = !host || room.visibility !== "invite" || !self.inviteCode;
    if (this.onlineInvite) {
      this.onlineInvite.hidden = !host || full;
      this.onlineInvite.disabled = !enabled;
    }
    if (this.makePublic) {
      this.makePublic.hidden = !canMakePublic(state);
      this.makePublic.disabled = !enabled;
    }
    this.share.hidden = this.shareLink.hidden && (!this.onlineInvite || this.onlineInvite.hidden) &&
      (!this.makePublic || this.makePublic.hidden) && (!this.hooks.watch || this.hooks.watch.hidden);
    this.start.hidden = !host;
    this.start.disabled = !enabled || !allReady;
    this.ready.disabled = !enabled;
    this.ready.className = `btn ${own?.ready ? "secondary" : "primary"}`;
    text(this.ready, own?.ready ? "Not ready" : "Mark ready");
    text(this.hint, !full ? (host ? "Add bots to fill any open seats." : "Waiting for more players.") :
      !allReady ? "All human players must mark ready." : host ? "Everyone is ready. Start when you like." : "Everyone is ready. Waiting for the host to start.");
    reconcile(this.seats, room.seats, seat => String(seat.seat), seat => this.card(seat), (node, seat) => {
      const caption = node.querySelector("h2")!;
      const details = node.querySelector("p")!;
      const bot = node.querySelector("button")!;
      node.classList.toggle("self", seat.seat === self.seat);
      text(caption, seat.kind === "open" ? "Open seat" : `${seat.displayName ?? "Player"}${seat.seat === self.seat ? " (you)" : ""}`);
      text(details, seat.kind === "open" ? winds[seat.seat] :
        `${winds[seat.seat]}${seat.seat === room.hostSeat ? " · Host" : ""} · ${
          seat.kind === "bot" ? "Bot · Ready" : `${seat.connected ? "Online" : "Away"} · ${seat.ready ? "Ready" : "Not ready"}`}`);
      bot.hidden = !host || seat.kind === "human";
      bot.disabled = !this.enabled;
      text(bot, seat.kind === "bot" ? "Remove bot" : "Add bot");
      bot.setAttribute("aria-label", `${seat.kind === "bot" ? "Remove bot from" : "Add bot to"} ${winds[seat.seat]} seat`);
    });
  }

  private card(seat: RoomSeat): HTMLElement {
    const wind = el("span", "seat-wind", winds[seat.seat][0]);
    wind.setAttribute("aria-hidden", "true");
    const bot = button("Add bot", "btn subtle", () => {
      const current = this.state?.room.seats.find(item => item.seat === seat.seat);
      if (current) this.hooks.bot(seat.seat, current.kind === "open");
    });
    return el("article", "seat-card", wind, el("div", "", el("h2"), el("p")), bot);
  }
}
