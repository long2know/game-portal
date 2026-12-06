import "./multiplayer.css";
import { tableHostPicker } from "../../next-host";
import type { Guest } from "../../protocol";
import { ApiError, apiCode, isLive, mountedJson } from "../api";
import type { Table } from "../api";
import { Confirmation } from "../confirm";
import { button, el, text } from "../dom";
import { readInvite } from "../host";
import type { PortalHost } from "../host";
import { rememberTable, tableEntry } from "../invite-handoff";
import { invalidPublicJoin, publicJoinError, publicTablesLink, readPublicJoin, tableVisibility } from "../table-setup";
import { watchSharing } from "../watch-share-entry";
import { expired, field, gameFrame, invitationField, messageFor } from "./shared";
import { poolVariants, type PoolVariant } from "./pool-types";

type Game = "holdem" | "word-tiles" | "farkle" | "backgammon" | "big-two" | "koi-koi" | "jade-harbors" | "conquest" | "pool" | "craps";
export type MultiplayerTable<P> = Pick<Table, "id" | "revision" | "status" | "seat" | "seats" | "invite" | "endReason" |
  "endedBySeat" | "defaultNextHostSeat">
  & { position: P | null; hostSeat?: number };
export interface MatchView<P, M = never> {
  root: HTMLElement;
  show: (table: MultiplayerTable<P>, enabled: boolean, actionMotion?: M) => void;
}
type Options<P, A, M> = {
  game: Game;
  endpoint: Exclude<Game, "holdem" | "word-tiles"> | "poker" | "words";
  playerCounts: number[];
  defaultPlayers?: number;
  view: (play: (action: A) => void, next: () => void) => MatchView<P, M>;
  setupHint?: string;
  study?: HTMLElement;
  guide?: HTMLElement;
};
type TableSetup = { players: number; bots: boolean; visibility?: "public"; variant?: PoolVariant };

export const nameAt = <P>({ seats, seat }: MultiplayerTable<P>, index: number) =>
  index === seat ? "You" : seats.find(item => item.seat === index)?.name || `Seat ${index + 1}`;

const humanCount = <P>(table: MultiplayerTable<P>) => table.seats.filter(seat => seat.occupied && !seat.bot).length;

export class Multiplayer<P, A extends object, M = never> {
  private readonly frame;
  private readonly json;
  private readonly path;
  private readonly view;
  private readonly watch;
  private readonly share = invitationField(opener => this.host.social.open(opener, true));
  private readonly confirm = new Confirmation();
  private readonly name = el("input");
  private readonly players = el("select");
  private readonly variant?: HTMLSelectElement;
  private readonly visibility = tableVisibility();
  private readonly setup: HTMLFormElement;
  private readonly setupPanel: HTMLElement;
  private readonly setupActions: HTMLButtonElement[];
  private readonly status = el("p", "feature-status");
  private readonly roster = el("ul", "waiting-roster");
  private readonly waiting = el("section", "feature-panel", el("h2", "", "At this table"), this.roster);
  private readonly leave = button("Leave table", "button secondary", () => this.askLeave());
  private readonly restart = button("Set up another game", "button primary seated-restart", () => this.restartSetup());
  private readonly retry = button("Reconnect now", "button secondary", () => {
    void (this.current && this.guest ? this.sync() : this.open());
  });
  private readonly match: HTMLElement;
  private publicJoin = readPublicJoin();
  private invite = this.publicJoin === null ? readInvite() : null;
  private readonly entry = this.publicJoin !== null ? "public" : this.invite !== null ? "invite" : null;
  private acceptedId?: string;
  private guest?: Guest;
  private current?: MultiplayerTable<P>;
  private online = true;
  private busy = false;
  private leftLocally = false;
  private timer = 0;
  private read?: AbortController;

  constructor(private readonly host: PortalHost, private readonly options: Options<P, A, M>) {
    if (this.publicJoin === null) this.acceptedId = tableEntry(host.mount, options.game)?.tableId;
    this.frame = gameFrame(options.game, "Jade Court table");
    this.watch = watchSharing(host.mount, options.game);
    const title = el("div", "seated-title");
    this.frame.heading.before(title);
    title.append(this.frame.heading, this.leave);
    this.path = `api/${options.endpoint}`;
    this.json = mountedJson(host.mount);
    this.view = options.view(action => void this.command("actions", { action }), () => void this.command("next"));
    this.name.placeholder = "Guest";
    this.name.setAttribute("autocomplete", "nickname");
    this.name.maxLength = 24;
    this.players.append(...options.playerCounts.map(count => new Option(count === 1 ? "1 player (solo)" : `${count} players`, String(count))));
    if (!this.entry && options.game === "pool")
      this.variant = el("select", "", ...poolVariants.map(([id, label]) => new Option(label, id)));
    if (options.defaultPlayers !== undefined) this.players.value = String(options.defaultPlayers);
    const bots = button("Play a bot", "button primary");
    const friends = button("Invite a friend", "button secondary");
    const join = button("Join table", "button primary");
    this.setupActions = this.entry ? [join] : [bots, friends];
    const labels = () => {
      const count = Number(this.players.value);
      const solo = count === 1, many = count > 2;
      friends.hidden = this.visibility.field.hidden = this.visibility.hint.hidden = solo;
      text(bots, solo ? "Play solo" : many ? "Play with bots" : "Play a bot");
      text(friends, many ? "Invite friends" : "Invite a friend");
    };
    labels();
    this.players.addEventListener("change", labels);
    for (const control of this.setupActions) control.type = "submit";
    const hint = el("p", "muted", this.entry === "public" ? "Join if there’s an open seat. Opening this link doesn’t reserve a seat." :
      this.entry ? "Join with the name your friends will see." : options.setupHint ??
      (options.game === "big-two" ? "Play with three bots, or share a private invitation for four human seats." :
        options.game === "jade-harbors" ? "Play with two bots, or invite two friends to fill the three seats." :
          "Start with a bot or share a private invitation."));
    if (!this.entry && options.setupHint) {
      hint.id = `${options.game}-setup-hint`;
      this.players.setAttribute("aria-describedby", hint.id);
    }
    this.setup = el("form", "setup-form",
      el("h2", "", this.entry === "public" ? "Join this table" : this.entry ? "A friend saved you a seat." : "Set the table."),
      hint, field("Display name", this.name),
      ...(this.variant ? [field("Game variant", this.variant)] : []),
      ...(this.entry || options.playerCounts.length < 2 ? [] : [field("Players", this.players)]),
      ...(this.entry ? [] : [this.visibility.field, this.visibility.hint]),
      el("div", "setup-actions", ...this.setupActions, ...(this.entry === "public" ? [publicTablesLink(host.mount)] : [])));
    this.setup.addEventListener("submit", event => {
      event.preventDefault();
      void this.enter(event.submitter !== friends);
    });
    this.setupPanel = options.study ? el("div", "setup", this.setup, options.study) : this.setup;
    this.status.setAttribute("role", "status");
    this.match = el("div", "feature-stack", this.status, this.share.root, this.waiting, this.view.root,
      this.watch.trigger, this.restart);
    host.main.append(this.frame.root);
    this.frame.root.append(this.setupPanel, this.match, this.retry);
    if (options.guide) this.frame.root.append(options.guide);
    this.frame.root.append(this.confirm.root);
    void this.open();
    document.addEventListener("court-display-name", () => {
      void host.openGuest().then(guest => this.remember(guest), () => {});
    });
    document.addEventListener("visibilitychange", () => document.hidden ? this.pause() : void this.sync());
    window.addEventListener("pagehide", () => this.pause());
    window.addEventListener("pageshow", event => { if (event.persisted) void this.sync(); });
    window.addEventListener("online", () => void this.sync());
    window.addEventListener("offline", () => {
      this.pause();
      if (this.current && !isLive(this.current)) return;
      this.online = false;
      this.show();
    });
    window.addEventListener("hashchange", () => {
      if (readPublicJoin() !== this.publicJoin || this.publicJoin === null && readInvite() !== this.invite) location.reload();
    });
  }

  private href(): string { return `${this.host.mount}${this.options.game}/`; }
  private tablePath(id: string): string { return `${this.path}/tables/${encodeURIComponent(id)}`; }

  private show(actionMotion?: M): void {
    const table = this.current;
    this.watch.update(table && table.status !== "closed" && table.seat === table.hostSeat ? table.id : undefined, this.online && !this.busy);
    const openSeat = table?.seats.some(seat => !seat.occupied);
    this.host.social.update({ ready: !!table || !!this.guest && this.online && !this.busy && !this.acceptedId,
      busy: !!table && isLive(table),
      table: table?.status === "waiting" && this.online && !this.busy && table.invite && openSeat
        ? { game: this.options.game, tableId: table.id } : undefined });
    this.setupPanel.hidden = !!table || this.leftLocally;
    this.match.hidden = !table && !this.leftLocally;
    this.match.setAttribute("aria-busy", String(this.busy));
    const unavailable = !this.guest || this.busy || !this.online;
    this.name.disabled = this.players.disabled = this.visibility.control.disabled = unavailable;
    if (this.variant) this.variant.disabled = unavailable;
    for (const control of this.setupActions) control.disabled = unavailable || this.entry === "public" && !this.publicJoin;
    this.retry.hidden = this.online && !!this.guest || this.busy;
    const previouslyFocused = document.activeElement;
    this.leave.hidden = !table || !isLive(table);
    this.leave.disabled = unavailable;
    this.restart.hidden = !!table && isLive(table);
    if (!table) {
      this.status.hidden = this.waiting.hidden = this.share.root.hidden = this.view.root.hidden = true;
      if (previouslyFocused === this.leave) this.frame.heading.focus();
      return;
    }
    const { status, seats, seat, position, endedBySeat: closedBy } = table;
    const finished = !isLive(table);
    const waiting = status === "waiting";
    text(this.status, status === "closed" ? closedBy === seat ? "Table closed. You left the table." :
      closedBy != null ? `Table closed. ${nameAt(table, closedBy)} left the table.` :
        table.endReason === "left" ? "Table closed. A player left the table." : "Table closed." :
      !this.online ? "Reconnecting. Your seat is saved." : waiting ? "Waiting for players" : "");
    this.status.hidden = !this.status.textContent;
    this.waiting.hidden = !waiting;
    if (waiting) this.roster.replaceChildren(...seats.map(item => el("li", "", item.occupied
      ? `${item.name || `Seat ${item.seat + 1}`}${item.seat === seat ? " · You" : item.bot ? " · Bot" : ""}` +
        (item.seat === table.hostSeat ? " · Host" : "")
      : `Open seat ${item.seat + 1}`)));
    this.share.root.hidden = !waiting || !table.invite;
    this.share.invite.hidden = !openSeat;
    this.share.invite.disabled = unavailable;
    if (!this.share.root.hidden && table.invite) {
      const invitation = new URL(this.href(), location.origin);
      invitation.hash = new URLSearchParams({ invite: table.invite }).toString();
      this.share.setValue(invitation.href);
    }
    this.view.root.hidden = !position || status === "closed";
    if (!this.view.root.hidden) this.view.show(table, !unavailable && !finished, actionMotion);
    const focused = document.activeElement;
    if (previouslyFocused instanceof HTMLElement && previouslyFocused.closest("[hidden]") &&
      (focused === previouslyFocused || focused === document.body)) this.frame.heading.focus();
  }

  private adopt(table: MultiplayerTable<P>): void {
    if (this.current?.id === table.id && this.current.revision > table.revision) return;
    if (this.current?.id !== table.id || this.current.status !== table.status ||
      humanCount(this.current) !== humanCount(table)) this.confirm.close();
    this.current = table;
    this.online = true;
  }

  private remember(guest: Guest): void {
    const label = (guest?: Guest) => guest?.displayName && guest.displayName !== "Guest" ? guest.displayName : "";
    if (this.name.value === label(this.guest)) this.name.value = label(guest);
    this.guest = guest;
  }

  private async open(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.frame.say("Opening your guest session…");
    this.show();
    try {
      this.remember(await this.host.openGuest());
      this.online = true;
      if (this.acceptedId) {
        const table = await this.json<MultiplayerTable<P>>(this.tablePath(this.acceptedId));
        if (table.id !== this.acceptedId || table.status === "closed") throw new ApiError("room_not_found");
        this.adopt(table);
        this.frame.heading.focus();
      } else if (this.invite === null && this.publicJoin === null) {
        const { tableId } = await this.json<{ tableId: string | null }>(`${this.path}/resume`);
        if (tableId) {
          const table = await this.json<MultiplayerTable<P>>(this.tablePath(tableId));
          if (table.status !== "closed") this.adopt(table);
        }
      }
      this.frame.say(this.publicJoin === "" ? invalidPublicJoin : "");
    } catch (error) {
      const missing = apiCode(error) === "room_not_found";
      if (this.acceptedId || !missing) this.offline(error);
      this.frame.say(this.acceptedId ? "Couldn’t open the accepted table. Reconnect, or ask your friend for their full invite link." :
        missing ? "Your previous table is no longer available. You can start a new one." :
        messageFor(error, "Couldn’t open the game. Check your connection and try again."));
    } finally { this.busy = false; this.show(); this.schedule(); }
  }

  private async enter(bots: boolean): Promise<void> {
    if (!this.guest || this.busy || this.current || !this.online || this.entry === "public" && !this.publicJoin) return;
    const displayName = this.name.value.trim() || this.guest.displayName;
    if (/[\u0000-\u001f\u007f-\u009f]/u.test(displayName)) {
      this.frame.say("Use a display name without control characters.");
      this.name.focus();
      return;
    }
    if (this.invite === "") {
      this.frame.say("This invitation is missing its code. Ask your friend for the full link.");
      return;
    }
    this.busy = true;
    const joining = this.invite !== null || this.publicJoin !== null;
    this.frame.say(joining ? "Taking your seat…" : "Setting the table…");
    this.show();
    try {
      if (displayName !== this.guest.displayName) this.guest = await this.host.changeProfile(() => ({ displayName }));
      const players = Number(this.players.value);
      const setup: TableSetup = { players, bots: players > 1 && bots,
        visibility: players > 1 && this.visibility.control.value === "public" ? "public" : undefined,
        variant: poolVariants.find(([id]) => id === this.variant?.value)?.[0] };
      const table = joining ? await this.json<MultiplayerTable<P>>(`${this.path}/join`, "POST", this.invite
        ? { invite: this.invite } : { tableId: this.publicJoin }) :
        await this.json<MultiplayerTable<P>>(`${this.path}/tables`, "POST", setup);
      if (this.publicJoin && table.id !== this.publicJoin) throw new ApiError("unavailable");
      if (joining) {
        history.replaceState(this.invite ? null : history.state, "", this.href() + location.search);
        if (this.publicJoin) rememberTable(this.host.mount, this.options.game, table.id);
        this.invite = null;
        this.publicJoin = null;
      }
      this.adopt(table);
      this.frame.say("");
      this.frame.heading.focus();
    } catch (error) {
      if (expired(error)) this.offline(error);
      this.frame.say(messageFor(error, this.invite && apiCode(error) && apiCode(error) !== "unavailable"
        ? "This invitation couldn’t be accepted. Ask your friend for a fresh link."
        : (this.publicJoin && publicJoinError(apiCode(error))) || "Couldn’t open the table. Check your connection and try again."));
    } finally { this.busy = false; this.show(); this.schedule(); }
  }

  private restartSetup(): void {
    if (this.acceptedId || this.entry === "public") rememberTable(this.host.mount, this.options.game, null);
    if (this.entry && this.invite === null && this.publicJoin === null) {
      location.reload();
      return;
    }
    this.acceptedId = undefined;
    this.current = undefined;
    this.leftLocally = false;
    this.frame.say("");
    this.show();
    this.frame.heading.focus();
  }

  private offline(error: unknown): void {
    this.online = false;
    if (expired(error)) {
      this.host.forgetGuest();
      this.guest = undefined;
    }
  }

  private pause(): void {
    window.clearTimeout(this.timer);
    this.read?.abort();
    this.read = undefined;
  }

  private schedule(): void {
    window.clearTimeout(this.timer);
    if (!this.busy && !this.read && this.guest && this.current && isLive(this.current) && !document.hidden) {
      this.timer = window.setTimeout(() => void this.sync(), 2500);
    }
  }

  private async sync(): Promise<boolean> {
    const table = this.current;
    if (!table || !isLive(table) || !this.guest || this.busy || this.read || document.hidden) return false;
    this.pause();
    const read = this.read = new AbortController();
    try {
      const fresh = await this.json<MultiplayerTable<P>>(this.tablePath(table.id), "GET", undefined, read.signal);
      if (read.signal.aborted) return false;
      if (fresh.revision !== table.revision || !this.online) {
        if (!this.online) this.frame.say("");
        this.adopt(fresh);
        this.show();
      }
      return true;
    } catch (error) {
      if (read.signal.aborted) return false;
      if (apiCode(error) === "room_not_found") {
        this.current = undefined;
        this.confirm.close();
        this.frame.say(this.acceptedId ? "The accepted table is no longer available. Reconnect, or ask for a full invite link." :
          "This table is no longer available.");
        this.online = !this.acceptedId;
      } else {
        this.offline(error);
        this.frame.say(messageFor(error, "Couldn’t refresh the table. We’ll try again."));
      }
      this.show();
      return false;
    } finally {
      if (this.read === read) this.read = undefined;
      this.schedule();
    }
  }

  private askLeave(): void {
    const table = this.current;
    if (!table || !isLive(table)) return;
    const message = humanCount(table) === 1 ? "You’re the last player. Leaving closes this table. It can’t be resumed." :
      table.status === "waiting" ? "Your seat will open for someone else. The invitation will still work." :
        "A bot will take your seat. The other players will keep playing this game, and you won’t be able to rejoin.";
    this.confirm.show("Leave table", message, this.leave,
      nextHostSeat => void this.command("exit", { nextHostSeat }, table), tableHostPicker(table));
  }

  private async command(action: "actions" | "next" | "exit", content = {}, table = this.current): Promise<void> {
    if (!table || this.current?.id !== table.id || !isLive(this.current) || this.busy || !this.online) return;
    this.pause();
    this.busy = true;
    this.frame.say("");
    this.show();
    let check = false;
    let actionMotion: M | undefined;
    try {
      const path = `${this.tablePath(table.id)}/${action}`;
      const body = { revision: table.revision, ...content };
      if (action === "exit") {
        const reply = await this.json<{ revision: number }>(path, "POST", body);
        if (reply?.revision !== table.revision + 1) throw new ApiError("unavailable");
        const saved = history.state?.courtTable;
        if (saved?.mount === this.host.mount && saved.game === this.options.game && saved.tableId === table.id)
          rememberTable(this.host.mount, this.options.game, null);
        if (this.acceptedId === table.id) this.acceptedId = undefined;
        this.current = undefined;
        this.leftLocally = true;
        this.frame.say("You left the table.");
        this.frame.heading.focus();
      } else {
        const next = await this.json<MultiplayerTable<P> & { actionMotion?: M }>(path, "POST", body);
        this.adopt(next);
        if (action === "actions" && this.current === next && next.id === table.id && next.revision === table.revision + 1)
          actionMotion = next.actionMotion;
        if (!isLive(next)) this.frame.heading.focus();
      }
    } catch (error) {
      const problem = apiCode(error);
      check = !problem || ["unavailable", "stale_room", "not_your_turn", "room_not_found"].includes(problem);
      if (expired(error) || check) this.offline(error);
      this.frame.say(messageFor(error, check ? "The table may have changed. Checking for updates…" :
        action === "exit" ? "The table couldn’t be left. Check the current table and try again." :
          this.options.game === "word-tiles" ? "That play wasn’t accepted. Check the word, placement, or tiles and try again." :
            "That action wasn’t accepted. Check the available table actions."));
    } finally {
      this.busy = false;
      this.show(actionMotion);
      if (check && await this.sync()) this.frame.say(this.current && isLive(this.current)
        ? "The table is up to date. Check the latest play before trying again." : "");
      if (action === "exit" && document.activeElement === document.body && !this.leave.hidden && !this.leave.disabled)
        this.leave.focus();
      this.schedule();
    }
  }
}
