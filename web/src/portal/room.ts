import type { Guest } from "../protocol";
import { ApiError, apiCode as code, isLive, mountedJson } from "./api";
import type { BoardCatalog, BotDifficulty, ChessRating, GameDefinition, Move, MoveReply, Table, TurnMotion } from "./api";
import { catalog, isBoardId } from "./catalog";
import type { BoardId } from "./catalog";
import { el, text } from "./dom";
import { readInvite } from "./host";
import type { PortalHost } from "./host";
import { rememberTable, tableEntry } from "./invite-handoff";
import { watchSharing } from "./watch-share-entry";
import { reduceMotion, turnSteps } from "./motion";
import { SetupView, TableView } from "./screens";
import type { TableMode } from "./screens";
import { invalidPublicJoin, publicJoinError, readPublicJoin } from "./table-setup";

const invalidName = /[\u0000-\u001f\u007f-\u009f]/u;
const pollDelay = 2500;

function boardApi(mount: string) {
  const json = mountedJson(mount);
  const tablePath = (id: string) => `api/board/tables/${encodeURIComponent(id)}`;
  return {
    games: (game: BoardId) => json<BoardCatalog>(game === "chess" ? "api/board/games?game=chess" : "api/board/games"),
    rating: () => json<ChessRating>("api/board/chess/rating"),
    create: (game: string, variant: string, players: number, bots: boolean, botDifficulty?: BotDifficulty, rated?: true,
      visibility?: "public") => json<Table>("api/board/tables", "POST", { game, variant, players, bots, botDifficulty, rated, visibility }),
    join: (target: { invite: string } | { game: BoardId; tableId: string }, acceptRated?: true) =>
      json<Table>("api/board/join", "POST", { ...target, acceptRated }),
    resume: (game: string) => json<{ tableId: string | null }>(`api/board/resume?game=${encodeURIComponent(game)}`),
    read: (id: string, signal?: AbortSignal) => json<Table>(tablePath(id), "GET", undefined, signal),
    move: (id: string, revision: number, moveId: string) => json<MoveReply>(`${tablePath(id)}/moves`, "POST", { revision, moveId }),
    exit: (id: string, revision: number, nextHostSeat?: number) =>
      json<{ revision: number }>(`${tablePath(id)}/exit`, "POST", { revision, nextHostSeat }),
    resign: (id: string, revision: number) => json<Table>(`${tablePath(id)}/resign`, "POST", { revision }),
  };
}

export class GameRoom {
  private readonly api: ReturnType<typeof boardApi>;
  private readonly watch;
  private readonly notice = el("p", "room-notice");
  private guest: Guest | null = null;
  private boardCatalog: BoardCatalog = { games: [] };
  private current: Table | null = null;
  private publicJoin = readPublicJoin();
  private invite = this.publicJoin === null ? readInvite() : null;
  private acceptedId?: string;
  private setup: SetupView;
  private match: TableView;
  private busy = false;
  private opened = false;
  private online = true;
  private timer = 0;
  private request: AbortController | null = null;
  private motionEpoch = 0;
  private needsBaseline = false;
  private checkingRating = false;

  constructor(private game: BoardId, private readonly host: PortalHost) {
    const { main } = host;
    this.api = boardApi(host.mount);
    this.watch = watchSharing(host.mount, game);
    if (this.publicJoin === null) this.acceptedId = tableEntry(host.mount, game)?.tableId;
    this.setup = this.makeSetup();
    this.match = this.makeMatch();
    this.notice.setAttribute("role", "status");
    this.notice.hidden = true;
    main.append(this.notice, this.setup.root, this.match.root);
    this.show();
    void this.open();
    document.addEventListener("court-display-name", () => {
      void host.openGuest().then(guest => { this.guest = guest; this.setup.remember(guest); }, () => {});
    });
    const stopMotion = () => this.stopMotion();
    matchMedia(reduceMotion).addEventListener("change", stopMotion);
    document.addEventListener("court-motion-preference", stopMotion);
    window.addEventListener("resize", stopMotion, { passive: true });
    window.visualViewport?.addEventListener("resize", stopMotion, { passive: true });
    for (const event of ["pointerdown", "keydown", "click"]) main.addEventListener(event, stopMotion, true);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.suspend();
      else this.reconnect();
    });
    window.addEventListener("pagehide", () => {
      this.suspend();
      this.match.board.clearPresentation();
    });
    window.addEventListener("pageshow", event => { if (event.persisted) this.reconnect(); });
    window.addEventListener("online", () => this.reconnect());
    window.addEventListener("offline", () => {
      this.suspend();
      if (this.current && !isLive(this.current)) return;
      this.online = false;
      this.show();
    });
    window.addEventListener("hashchange", () => {
      if (readPublicJoin() !== this.publicJoin || this.publicJoin === null && readInvite() !== this.invite) location.reload();
    });
  }

  private get definition(): GameDefinition | undefined {
    return this.boardCatalog.games.find(definition => definition.id === this.game);
  }

  private gamePath(game: BoardId): string { return `${this.host.mount}${game}/`; }

  private makeSetup(): SetupView {
    document.title = `${catalog[this.game].name} · Jade Court`;
    const entry = this.publicJoin !== null ? "public" : this.invite !== null ? "invite" : null;
    return new SetupView(this.game, entry, this.host.mount, mode => void this.enter(mode), () => void this.open(),
      this.host.openAccount, () => void this.loadRating());
  }

  private makeMatch(): TableView {
    return new TableView(this.game, this.gamePath(this.game), move => void this.play(move), () => this.reconnect(),
      () => this.anotherGame(), (table, action, nextHostSeat) => void this.end(table, action, nextHostSeat),
      opener => this.host.social.open(opener, true), this.watch.trigger);
  }

  private message(value: string): void {
    this.notice.hidden = !value;
    text(this.notice, value);
  }

  private show(reset = false): void {
    const table = this.current;
    this.watch.update(table && table.status !== "closed" && table.seat === table.hostSeat ? table.id : undefined, this.online && !this.busy);
    this.host.social.update({ ready: !!table || this.opened && !this.busy && !this.acceptedId,
      busy: !!table && isLive(table),
      table: table?.status === "waiting" && this.online && !this.busy && table.invite && table.seats.some(seat => !seat.occupied)
        ? { game: this.game, tableId: table.id } : undefined });
    this.setup.root.hidden = !!this.current;
    this.match.root.hidden = !this.current;
    if (this.current) {
      const variant = this.definition?.variants.find(item => item.id === this.current!.variant)?.label ?? "Standard";
      this.match.show(this.current, variant, this.online, this.busy, reset);
    } else {
      this.match.confirmation.close();
      this.match.board.clearPresentation();
    }
  }

  private async open(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.opened = false;
    this.message("");
    this.setup.state(false, true, false, "Opening your player session…");
    let failed = false;
    const { api } = this;
    const { openGuest } = this.host;
    try {
      const [boardCatalog, guest] = await Promise.all([api.games(this.game), openGuest()]);
      this.boardCatalog = boardCatalog;
      this.guest = guest;
      this.setup.setDefinition(this.definition, boardCatalog.chessBotLevels);
      this.setup.remember(guest);
      if (this.acceptedId) {
        const table = await api.read(this.acceptedId);
        if (table.id !== this.acceptedId || table.game !== this.game || table.status === "closed") throw new ApiError("room_not_found");
        this.adopt(table);
      } else if (this.invite === null && this.publicJoin === null) {
        const { tableId } = await api.resume(this.game);
        if (tableId) {
          const table = await api.read(tableId);
          if (table.status !== "closed") this.adopt(table);
        }
      }
    } catch (error) {
      if (this.acceptedId) {
        if (code(error) === "not_authenticated") this.host.forgetGuest();
        failed = true;
        this.message("Couldn’t open the accepted table. Try again, or ask your friend for their full invite link.");
      } else if (code(error) === "room_not_found") {
        this.message("Your previous table is no longer available. You can start a new one below.");
      } else {
        if (code(error) === "not_authenticated") this.host.forgetGuest();
        failed = true;
        this.message("Couldn’t open the game. Check your connection and try again.");
      }
    } finally {
      this.busy = false;
      const ready = !failed && !!this.guest && this.publicJoin !== "" &&
        (this.invite !== null || this.publicJoin !== null || !!this.definition);
      this.opened = ready;
      this.setup.state(ready, false, !ready && this.publicJoin !== "", this.publicJoin === "" ? invalidPublicJoin :
        ready ? "" : "This table isn’t available yet.");
      this.show();
      if (this.acceptedId && this.current) this.match.heading.focus();
      if (ready) void this.loadRating();
      this.schedule();
    }
  }

  private async loadRating(): Promise<void> {
    if (this.game !== "chess" || this.invite !== null || this.publicJoin !== null || this.current || this.checkingRating) return;
    this.checkingRating = true;
    this.setup.setRating("checking");
    try {
      const rating = await this.api.rating();
      if (!Number.isInteger(rating.elo) || !Number.isInteger(rating.ratedGames) || rating.ratedGames < 0) throw new ApiError("unavailable");
      this.setup.setRating(rating);
    } catch (error) {
      const problem = code(error);
      this.setup.setRating(problem === "account_required" || problem === "not_authenticated" ? "account" : "unavailable");
    } finally { this.checkingRating = false; }
  }

  private async enter(mode: TableMode, acceptRated?: true): Promise<void> {
    if (this.busy || this.current || !this.guest || this.publicJoin === "") return;
    const name = this.setup.name.value.trim() || this.guest.displayName;
    if (invalidName.test(name)) {
      this.message("Use a display name without control characters.");
      this.setup.name.focus();
      return;
    }
    if (this.invite === "") {
      this.message("This invitation is missing its code. Ask your friend for the full link.");
      return;
    }
    this.busy = true;
    this.show();
    this.message("");
    const variant = this.setup.variant.value;
    const players = Number(this.setup.players.value);
    const joining = this.invite !== null || this.publicJoin !== null;
    this.setup.state(true, true, false, joining ? "Taking your seat…" : "Setting the table…");
    let ready = true;
    let confirmRated = false;
    const { api } = this;
    const { changeProfile } = this.host;
    try {
      if (name !== this.guest.displayName) this.guest = await changeProfile(() => ({ displayName: name }));
      this.setup.remember(this.guest);
      const bots = mode === "bots";
      const difficulty = bots && this.game === "chess" ? this.setup.difficulty.value as BotDifficulty : undefined;
      const visibility = this.setup.visibility.control.value === "public" ? "public" : undefined;
      const table = this.invite ? await api.join({ invite: this.invite }, acceptRated) :
        this.publicJoin ? await api.join({ game: this.game, tableId: this.publicJoin }, acceptRated) : mode === "rated"
          ? await api.create("chess", "standard", 2, false, undefined, true, visibility)
          : await api.create(this.game, variant, players, bots, difficulty, undefined, visibility);
      if (!isBoardId(table.game) || this.publicJoin && (table.id !== this.publicJoin || table.game !== this.game))
        throw new ApiError("unavailable");
      if (joining) {
        history.replaceState(this.invite ? null : history.state, "", this.gamePath(table.game) + location.search);
        if (this.publicJoin) rememberTable(this.host.mount, this.game, table.id);
        this.invite = null;
        this.publicJoin = null;
        this.game = table.game;
        const setup = this.makeSetup();
        const match = this.makeMatch();
        this.match.board.clearPresentation();
        this.setup.root.replaceWith(setup.root);
        this.match.root.replaceWith(match.root);
        this.setup = setup;
        this.match = match;
        this.setup.setDefinition(this.definition, this.boardCatalog.chessBotLevels);
        this.setup.remember(this.guest);
      }
      this.adopt(table);
      this.match.heading.focus();
    } catch (error) {
      const problem = code(error);
      ready = problem !== "not_authenticated";
      if (!ready) this.host.forgetGuest();
      if (problem === "account_required") this.setup.setRating("account");
      confirmRated = joining && !acceptRated && problem === "rated_confirmation_required";
      this.message(problem === "account_required" ? joining ?
        "Sign in to join rated Chess. This link will be here so you can choose to join again." :
        "Sign in to create a rated Chess table." :
        confirmRated ? (this.publicJoin ? "This public table is for rated Chess." : "This invitation is for rated Chess.") :
        !ready ? "Your player session ended. Try again to reconnect." :
        problem === "invalid_request" ? "Check your display name and table settings, then try again." :
        problem === "busy" ? "The court is busy. Give it a moment, then try again." :
        this.invite && problem && problem !== "unavailable" ? "This invitation couldn’t be accepted. Ask your friend for a fresh link." :
        (this.publicJoin && publicJoinError(problem)) || "Couldn’t open the table. Check your connection and try again.");
    } finally {
      this.busy = false;
      this.setup.state(ready, false, !ready);
      this.show();
      if (confirmRated && !document.hidden) this.setup.confirmRatedJoin(() => void this.enter("casual", true));
      this.schedule();
    }
  }

  private adopt(next: Table, epoch?: number, motion?: TurnMotion): void {
    const prior = this.current;
    if (prior?.id === next.id && next.revision < prior.revision) return;
    if (!isLive(next)) this.pause();
    if (prior?.id !== next.id || prior.status !== next.status) this.match.confirmation.close();
    const changed = prior?.id !== next.id || prior.revision !== next.revision;
    const steps = prior && epoch === this.motionEpoch && !document.hidden &&
      document.documentElement.dataset.reducedMotion !== "true" && !matchMedia(reduceMotion).matches
      ? turnSteps(prior, next, motion) : [];
    if (changed) {
      this.match.board.stopMotion();
      if (prior?.id !== next.id) {
        this.match.board.clearPresentation();
        this.needsBaseline = document.hidden;
      }
    }
    this.current = next;
    if (next.rated === true && prior?.id !== next.id) rememberTable(this.host.mount, this.game, next.id);
    this.online = true;
    this.show(changed);
    if (prior?.position && steps.length) this.match.board.replay(prior.position, steps);
  }

  private anotherGame(): void {
    this.suspend();
    const saved = history.state?.courtTable;
    if (this.current && saved?.mount === this.host.mount && saved.game === this.game && saved.tableId === this.current.id) {
      rememberTable(this.host.mount, this.game, null);
    }
    this.acceptedId = undefined;
    this.current = null;
    this.message("");
    this.show();
    this.setup.heading.focus();
    void this.loadRating();
  }

  private pause(): void {
    window.clearTimeout(this.timer);
    this.request?.abort();
    this.request = null;
  }

  private stopMotion(): void {
    this.motionEpoch++;
    this.match.board.stopMotion();
  }

  private suspend(): void {
    this.needsBaseline = true;
    this.stopMotion();
    this.pause();
  }

  private schedule(): void {
    window.clearTimeout(this.timer);
    if (this.current && isLive(this.current) && !document.hidden && !this.busy && !this.request) {
      this.timer = window.setTimeout(() => void this.sync(), pollDelay);
    }
  }

  private reconnect(): void {
    this.needsBaseline = true;
    this.stopMotion();
    if (this.current && isLive(this.current)) void this.sync();
  }

  private async sync(): Promise<boolean> {
    const id = this.current?.id;
    if (!id || document.hidden || this.busy || this.request) return false;
    this.pause();
    const request = new AbortController();
    const epoch = this.motionEpoch;
    this.request = request;
    try {
      const fresh = await this.api.read(id, request.signal);
      if (request.signal.aborted) return false;
      this.adopt(fresh, this.online && !this.needsBaseline ? epoch : undefined);
      this.needsBaseline = false;
      return true;
    } catch (error) {
      if (request.signal.aborted) return false;
      const problem = code(error);
      if (problem === "room_not_found" || problem === "not_authenticated") {
        if (problem === "not_authenticated") this.host.forgetGuest();
        if (problem === "not_authenticated" && this.acceptedId) {
          this.suspend();
          this.current = null;
          this.message("Couldn’t open the accepted table. Try again, or ask your friend for their full invite link.");
          this.setup.state(false, false, true);
          this.show();
          return false;
        }
        this.anotherGame();
        this.message(problem === "room_not_found" ? "This table is no longer available. Start another game below." :
          "Your guest session ended. Try again to reconnect.");
        this.setup.state(problem === "room_not_found", false, problem === "not_authenticated");
        return false;
      }
      this.stopMotion();
      this.online = false;
      this.show();
      return false;
    } finally {
      if (this.request === request) {
        this.request = null;
        this.schedule();
      }
    }
  }

  private async play(move: Move): Promise<void> {
    const table = this.current;
    if (table?.status !== "playing" || table.position?.turn !== table.seat || !this.online || this.busy) return;
    this.pause();
    this.stopMotion();
    const epoch = this.motionEpoch;
    this.busy = true;
    this.message("");
    this.show();
    let refresh = false;
    let stale = false;
    try {
      const { turnMotion, ...next } = await this.api.move(table.id, table.revision, move.id);
      this.adopt(next, epoch, turnMotion);
    } catch (error) {
      stale = code(error) === "stale_room" || code(error) === "not_your_turn" || code(error) === "illegal_move";
      refresh = true;
      this.online = false;
      this.show(true);
      this.message(stale ? "The table changed before your move could be played. Refreshing the board…" :
        "Couldn’t confirm your move. Checking the board before you try again…");
    } finally {
      this.busy = false;
      this.show();
      if (refresh && await this.sync()) {
        this.message(stale ? "The table changed. The board is up to date; choose your move again if it’s your turn." :
          "The board is up to date. Check the last move before playing again.");
      }
      this.schedule();
    }
  }

  private async end(table: Table, action: "exit" | "resign", nextHostSeat?: number): Promise<void> {
    if (this.current?.id !== table.id || !isLive(this.current) || !this.online || this.busy) return;
    this.suspend();
    this.busy = true;
    this.message("");
    this.show();
    let failed = false;
    let stale = false;
    try {
      if (action === "exit") {
        const { revision } = await this.api.exit(table.id, table.revision, nextHostSeat);
        if (revision !== table.revision + 1) throw new ApiError("unavailable");
        this.anotherGame();
        this.message("You left the table.");
      } else {
        this.adopt(await this.api.resign(table.id, table.revision));
        this.match.heading.focus();
      }
    } catch (error) {
      failed = true;
      stale = code(error) === "stale_room";
      this.online = false;
      this.message(stale ? "The table changed. Refreshing before you try again…" : action === "exit" ?
        "Couldn’t confirm you left. Checking your seat…" : "Couldn’t confirm your resignation. Checking for updates…");
    } finally {
      this.busy = false;
      this.show();
      if (failed && await this.sync()) {
        this.message(this.current && isLive(this.current) ? action === "exit" ?
          "The table is up to date. Check it before trying to leave again." :
          "The table is up to date. Check it before trying to resign again." : "");
      }
      this.schedule();
    }
  }
}
