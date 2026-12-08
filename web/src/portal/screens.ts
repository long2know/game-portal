import "./board-room.css";
import { tableHostPicker } from "../next-host";
import type { Guest } from "../protocol";
import { isLive } from "./api";
import type { BotDifficulty, ChessBotLevel, ChessRating, GameDefinition, Move, Table } from "./api";
import { side, sideName, tableau } from "./art";
import { BoardView } from "./board";
import { catalog } from "./catalog";
import type { BoardId } from "./catalog";
import { Confirmation } from "./confirm";
import { button, el, text } from "./dom";
import { publicTablesLink, tableVisibility } from "./table-setup";

function field(label: string, input: HTMLInputElement | HTMLSelectElement): HTMLLabelElement {
  return el("label", "field", el("span", "", label), input);
}

const difficulties: Record<BotDifficulty, string> = { easy: "Easy", standard: "Standard", hard: "Hard" };
const elo = new Intl.NumberFormat("en-US");
const delta = new Intl.NumberFormat("en-US", { signDisplay: "exceptZero" });
type RatingState = ChessRating | "checking" | "account" | "unavailable";
export type TableMode = "bots" | "casual" | "rated";

export class SetupView {
  readonly root = el("div", "setup");
  readonly heading: HTMLHeadingElement;
  readonly name = el("input");
  readonly variant = el("select");
  readonly players = el("select");
  readonly difficulty = el("select");
  readonly visibility = tableVisibility();
  private readonly variantField = field("Variant", this.variant);
  private readonly playerField = field("Players", this.players);
  private readonly options = el("div", "setup-options", this.variantField, this.playerField);
  private readonly bots = button("Play a bot", "button primary");
  private readonly friends = button("Invite a friend", "button secondary");
  private readonly join = button("Join table", "button primary");
  private readonly rated = button("Create rated table", "button primary");
  private readonly signIn = button("Sign in for rated Chess", "button secondary");
  private readonly retryRating = button("Retry rating", "button secondary");
  private readonly retry = button("Try again", "button secondary");
  private readonly progress = el("p", "setup-progress");
  private readonly nameHint = el("p", "field-hint", "Optional. This is the name other players see.");
  private readonly difficultyHint = el("p", "field-hint");
  private readonly ratingInfo = el("p", "muted");
  private readonly confirmation = new Confirmation();
  private readonly chessSetup: boolean;
  private ratedSupported = false;
  private rating: RatingState = "checking";
  private unavailable = true;
  private guestName = "";

  constructor(game: BoardId, private readonly entry: "invite" | "public" | null, mount: string, submit: (mode: TableMode) => void,
    retry: () => void, openAccount: (opener: HTMLButtonElement) => void, retryRating: () => void) {
    const info = catalog[game];
    this.heading = el("h1", "", info.name);
    this.heading.tabIndex = -1;
    const kicker = el("p", "eyebrow", "The board game parlor");
    this.name.placeholder = "Guest";
    this.name.setAttribute("autocomplete", "nickname");
    this.name.maxLength = 24;
    this.nameHint.id = "profile-hint";
    this.name.setAttribute("aria-describedby", this.nameHint.id);
    this.progress.setAttribute("role", "status");
    this.bots.type = this.friends.type = this.join.type = this.rated.type = "submit";
    this.signIn.addEventListener("click", () => openAccount(this.signIn));
    this.retryRating.addEventListener("click", retryRating);
    this.retry.addEventListener("click", retry);
    this.retry.hidden = true;
    this.players.addEventListener("change", () => this.setModeLabels());
    const controls = entry ? [this.join] : [this.bots, this.friends];
    this.chessSetup = game === "chess" && !entry;
    if (this.chessSetup) {
      this.difficultyHint.id = "bot-difficulty-hint";
      this.difficulty.setAttribute("aria-describedby", this.difficultyHint.id);
      this.setBotLevels();
    }
    this.ratingInfo.setAttribute("role", "status");
    const ratedSetup = el("section", "rated-setup", el("h3", "", "Rated Chess"),
      el("p", "muted", "Standard Chess for two signed-in players. Unlike bot and casual games, the result can change your Human Elo."),
      this.ratingInfo, el("div", "setup-actions", this.rated, this.signIn, this.retryRating));
    const form = el("form", "setup-form", el("p", "eyebrow", entry === "public" ? "Public table" : entry ? "Private invitation" : "New table"),
      el("h2", "", entry === "public" ? "Join this table" : entry ? "A friend saved you a seat." : "Set the table."),
      el("p", "muted", entry === "public" ? "Join if there’s an open seat. Opening this link doesn’t reserve a seat." :
        entry ? "Join with the name your friends will see." : "Start right away against a bot, or share a link to fill open seats."),
      el("div", "profile-field", field("Display name", this.name), this.nameHint),
      ...(entry ? [] : [this.options, this.visibility.field, this.visibility.hint]),
      ...(this.chessSetup ? [field("Bot difficulty", this.difficulty), this.difficultyHint] : []),
      el("div", "setup-actions", ...controls, ...(entry ? [this.signIn] : []), this.retry,
        ...(entry === "public" ? [publicTablesLink(mount)] : [])),
      this.progress, ...(this.chessSetup ? [ratedSetup] : []));
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (event.submitter === this.rated) {
        if (!this.rated.disabled && !this.rated.hidden) submit("rated");
      } else if (controls.some(control => !control.disabled)) {
        submit(entry || event.submitter === this.friends ? "casual" : "bots");
      }
    });
    const study = el("aside", "setup-study", tableau(game), el("div", "study-caption",
      el("span", "eyebrow", "On the board"), el("span", "", info.seats)));
    this.root.append(el("div", "setup-copy", kicker, this.heading, el("p", "intro", info.description), form), study, this.confirmation.root);
    this.state(false, true, false);
  }

  setDefinition(definition?: GameDefinition, botLevels?: ChessBotLevel[]): void {
    this.variant.replaceChildren(...(definition?.variants ?? []).map(({ id, label }) => new Option(label, id)));
    this.players.replaceChildren(...(definition?.playerCounts ?? []).map(count => new Option(`${count} players`, String(count))));
    this.variantField.hidden = this.variant.options.length < 2;
    this.playerField.hidden = this.players.options.length < 2;
    this.options.hidden = this.variantField.hidden && this.playerField.hidden;
    if (this.chessSetup) this.setBotLevels(botLevels);
    this.ratedSupported = !!definition?.variants.some(item => item.id === "standard") && definition.playerCounts.includes(2);
    this.renderRating();
    this.setModeLabels();
  }

  private setBotLevels(levels: ChessBotLevel[] = []): void {
    const selected = this.difficulty.value || "standard";
    this.difficulty.replaceChildren(...Object.entries(difficulties).map(([id, label]) => {
      const level = levels.find(item => item.id === id);
      return new Option(level ? `${label} — ${elo.format(level.minElo)}–${elo.format(level.maxElo)} Elo` : label, id);
    }));
    this.difficulty.value = selected;
    text(this.difficultyHint, (levels.length ? "Shown Elo ranges are Stockfish targets, not measured strength. " :
      "No Stockfish Elo targets are shown. ") + "The built-in fallback has no Elo target. Bot matches are unrated.");
  }

  remember(guest: Guest): void {
    const value = guest.displayName === "Guest" ? "" : guest.displayName;
    if (this.name.value === this.guestName) this.name.value = value;
    this.guestName = value;
  }

  setRating(rating: RatingState): void {
    this.rating = rating;
    this.renderRating();
  }

  confirmRatedJoin(accept: () => void): void {
    this.confirmation.show("Join rated table", "This is rated Chess. The result can change your Human Elo.", this.join, accept);
  }

  private renderRating(): void {
    const { rating, entry, ratedSupported, unavailable } = this;
    this.signIn.hidden = rating !== "account";
    this.retryRating.hidden = rating !== "unavailable" || !ratedSupported;
    this.rated.hidden = typeof rating !== "object" || !ratedSupported;
    this.rated.disabled = this.signIn.disabled = this.retryRating.disabled = unavailable;
    if (!entry) text(this.ratingInfo, !ratedSupported ? "" : rating === "checking" ? "Checking rating…" :
      rating === "account" ? "Sign in to see your Human Elo and create a rated table." :
      rating === "unavailable" ? "Couldn’t load your Human Elo. Casual and bot tables are still available." :
      `Human Elo: ${elo.format(rating.elo)} · ${elo.format(rating.ratedGames)} rated ${rating.ratedGames === 1 ? "game" : "games"}`);
  }

  state(ready: boolean, busy: boolean, canRetry: boolean, message = ""): void {
    const unavailable = this.unavailable = !ready || busy;
    this.name.disabled = this.variant.disabled = this.players.disabled = this.difficulty.disabled = this.visibility.control.disabled = unavailable;
    this.bots.disabled = this.friends.disabled = this.join.disabled = unavailable;
    this.retry.hidden = !canRetry;
    this.retry.disabled = busy;
    this.renderRating();
    text(this.progress, message);
  }

  private setModeLabels(): void {
    const many = Number(this.players.value) > 2;
    text(this.bots, many ? "Play with bots" : "Play a bot");
    text(this.friends, many ? "Invite friends" : "Invite a friend");
  }
}

export class TableView {
  readonly root = el("div", "match");
  readonly heading: HTMLHeadingElement;
  readonly board: BoardView;
  readonly retry = button("Reconnect now", "button secondary");
  readonly confirmation = new Confirmation();
  private readonly exit = button("Leave table", "button secondary");
  private readonly resign = button("Resign", "button secondary");
  private readonly newGame = button("Set up another game", "button primary");
  private readonly turn = el("strong", "turn-text");
  private readonly badge = el("p", "turn-badge", el("span", "turn-light"), this.turn);
  private readonly note = el("p", "match-note");
  private readonly last = el("p", "last-move");
  private readonly detail = el("p", "position-detail");
  private readonly notes = el("div", "", this.last, this.detail);
  private readonly variant = el("p", "match-variant");
  private readonly seats = el("ol", "seats");
  private readonly count = el("p", "seat-count");
  private readonly changes = el("ul", "rating-changes");
  private readonly ratingOutcome = el("p", "muted");
  private readonly ratings = el("section", "match-card", el("h2", "", "Human Elo changes"), this.ratingOutcome, this.changes);
  private readonly seatsSummary = el("section", "match-card seats-card", el("h2", "", "At this table"), this.count, this.seats);
  private readonly inviteInput = el("input");
  private readonly copy = button("Copy invite link", "button primary", () => void this.copyInvite());
  private readonly onlineInvite = button("Invite players", "button secondary");
  private readonly copied = el("p", "copy-status");
  private readonly shareNote = el("p", "muted");
  private readonly share = el("section", "match-card share-card", el("p", "eyebrow", "Table invitation"),
    el("h2", "", "Send the invitation"), this.shareNote,
    field("Invite link", this.inviteInput), el("div", "invite-actions", this.copy, this.onlineInvite), this.copied);
  private readonly art: HTMLElement;
  private seatKey = "";
  private ratingKey = "";

  constructor(private readonly game: BoardId, private readonly href: string, send: (move: Move) => void,
    retry: () => void, newGame: () => void, private readonly end: (table: Table, action: "exit" | "resign", nextHostSeat?: number) => void,
    invitePlayers: (opener: HTMLButtonElement) => void, watchShare: HTMLButtonElement) {
    this.heading = el("h1", "", catalog[game].name);
    this.heading.tabIndex = -1;
    this.board = new BoardView(game, send);
    this.art = el("div", "waiting-study", tableau(game));
    this.inviteInput.readOnly = true;
    this.inviteInput.spellcheck = false;
    this.inviteInput.dir = "ltr";
    this.copied.setAttribute("role", "status");
    this.turn.setAttribute("role", "status");
    this.retry.addEventListener("click", retry);
    this.newGame.addEventListener("click", newGame);
    this.onlineInvite.addEventListener("click", () => invitePlayers(this.onlineInvite));
    const head = el("header", "match-head",
      el("div", "match-title", el("p", "eyebrow", "Jade Court table"), this.heading, this.variant),
      el("div", "match-state", this.badge, this.note, el("div", "match-actions", this.exit, this.resign, this.retry)));
    const rail = el("aside", "match-rail", this.share, this.seatsSummary, watchShare, this.ratings,
      el("section", "match-card game-notes", el("h2", "", "Game notes"), this.notes,
        el("div", "board-tools", this.newGame)));
    this.root.append(el("div", "match-layout", head, this.board.root, this.art, rail), this.confirmation.root);
  }

  show(table: Table, variant: string, online: boolean, busy: boolean, reset: boolean): void {
    const { position, seat, hostSeat, status, rated, ratingResult } = table;
    const mine = status === "playing" && position?.turn === seat;
    const seatName = (id: number) => table.seats.find(item => item.seat === id)?.name || `Seat ${id + 1}`;
    this.root.dataset.state = status;
    this.badge.dataset.signal = !online ? "offline" : mine ? "turn" : status;
    const winners = ratingResult ? ratingResult.winnerSeat === null ? [] : [ratingResult.winnerSeat] : position?.winners ?? [];
    const resignation = table.result?.cause === "resignation" ? table.result : null;
    const outcome = resignation ? resignation.winnerSeat === seat ? "You won." : `${seatName(resignation.winnerSeat)} wins.` :
      winners.length === 0 ? "Draw." : winners.length > 1 ? `${winners.map(seatName).join(" and ")} tie.` :
      winners[0] === seat ? "You won." : `${seatName(winners[0])} wins.`;
    text(this.turn, status === "closed" ? "Table closed" : !online ? "Reconnecting…" : status === "waiting" ? "Waiting for players" :
      status === "finished" ? outcome : mine ? "Your turn" :
      position?.turn != null ? `${seatName(position.turn)}’s turn` : "Game in progress");
    text(this.note, status === "closed" ? table.endedBySeat === seat ? "You left the table." :
      table.endedBySeat != null ? `${seatName(table.endedBySeat)} left the table.` : "This table has ended." :
      resignation ? resignation.loserSeat === seat ? "You resigned." : `${seatName(resignation.loserSeat)} resigned.` :
      !online ? status === "waiting" ? "Your seat is saved. We’ll check whether your friends have joined." :
      "Your last board is still here. We’ll check for updates." :
      status === "waiting" ? "The game starts when every seat is filled." :
      status === "finished" ? "Game over" : busy ? "Updating the table…" : mine ? "Make your next move." : "Watch the board for the next move.");
    const bot = table.botDifficulty ? ` · ${difficulties[table.botDifficulty]} bot` : "";
    text(this.variant, `${variant} · ${table.seats.length} players${bot}${rated ? " · Rated Chess" : ""}`);
    text(this.count, `${table.seats.filter(item => item.occupied).length} of ${table.seats.length} seats filled`);
    text(this.last, position?.lastMove ? `Last move: ${position.lastMove.label}` : "No moves yet.");
    text(this.detail, position?.detail ?? "");
    this.detail.hidden = !position?.detail;
    this.retry.hidden = online;
    this.retry.disabled = busy;
    this.seatsSummary.hidden = false;
    const live = isLive(table);
    if (!live && (document.activeElement === this.exit || document.activeElement === this.resign)) this.heading.focus();
    this.newGame.hidden = live;
    this.exit.hidden = !live;
    const ratedLive = rated === true && status === "playing";
    this.resign.hidden = status !== "playing" || this.game !== "chess" || ratedLive;
    this.exit.disabled = this.resign.disabled = busy || !online;
    const others = table.seats.some(item => item.seat !== seat && item.occupied && !item.bot);
    const departure = !others ? "You’re the only human player. Leaving closes this table, and it can’t be resumed." :
      status === "waiting" ? "Your seat will open. The other players can still invite someone to fill it." :
      "A bot will take your seat. The other players can keep playing the same game.";
    const handoff = others && seat === hostSeat ? " Another player will become the host." : "";
    this.exit.onclick = () => {
      if (ratedLive) {
        this.confirmation.show("Resign", "Leaving a live rated game records a loss and can change both players’ Human Elo. Cancel to keep playing.",
          this.exit, () => this.end(table, "resign"));
      } else {
        const picker = tableHostPicker(table);
        this.confirmation.show("Leave table", departure + (picker ? "" : handoff), this.exit,
          nextHostSeat => this.end(table, "exit", nextHostSeat), picker);
      }
    };
    this.resign.onclick = () => this.confirmation.show("Resign", "Resigning records a loss, even when it’s not your turn.",
      this.resign, () => this.end(table, "resign"));
    this.board.root.hidden = !position;
    this.art.hidden = !!position;
    this.notes.hidden = !position;
    if (position) this.board.update(position, mine, online && !busy, reset);
    else this.board.clearPresentation();

    this.ratings.hidden = !ratingResult;
    if (ratingResult) {
      const { cause, changes } = ratingResult;
      const end = { checkmate: "Checkmate", draw: "Draw", resignation: "Resignation" }[cause];
      text(this.ratingOutcome, end);
      const key = JSON.stringify(changes.map(change => [seatName(change.seat), change]));
      if (this.ratingKey !== key) {
        this.ratingKey = key;
        this.changes.replaceChildren(...changes.map(({ seat, before, after, delta: change }) =>
          el("li", "", `${seatName(seat)}: ${elo.format(before)} → ${elo.format(after)} (${delta.format(change)})`)));
      }
    }

    const key = JSON.stringify([table.seats, seat, hostSeat, position?.turn, position?.scores]);
    if (key !== this.seatKey) {
      this.seatKey = key;
      const seats = table.seats.map(item => {
        const chip = el("span", "seat-chip");
        if (item.occupied) chip.dataset.side = side(this.game, item.seat);
        const label = [
          item.seat === seat ? "You" : item.bot ? "Bot" : "",
          item.seat === hostSeat ? "Host" : "",
          item.occupied ? sideName(this.game, item.seat) : `Seat ${item.seat + 1}`,
        ].filter(Boolean).join(" · ");
        const score = position?.scores?.[item.seat];
        const row = el("li", "seat", chip, el("div", "seat-label",
          el("strong", "", item.occupied ? seatName(item.seat) : "Open seat"), el("small", "", label)));
        row.toggleAttribute("data-current", position?.turn === item.seat);
        if (score != null) row.append(el("span", "seat-score", `${score} pts`));
        return row;
      });
      this.seats.replaceChildren(...seats);
    }

    this.share.hidden = status !== "waiting" || !table.invite;
    text(this.shareNote, rated ? "Share this link with another signed-in player who wants to play rated Chess." :
      "Anyone with this link can take an open seat.");
    this.onlineInvite.hidden = !table.seats.some(item => !item.occupied);
    this.onlineInvite.disabled = !online || busy;
    if (this.share.hidden) {
      if (this.share.contains(document.activeElement)) this.heading.focus();
      return;
    }
    const invitation = new URL(this.href, location.origin);
    invitation.hash = new URLSearchParams({ invite: table.invite! }).toString();
    if (this.inviteInput.value !== invitation.href) {
      this.inviteInput.value = invitation.href;
      text(this.copied, "");
    }
  }

  private async copyInvite(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.inviteInput.value);
      if (!this.share.hidden) text(this.copied, "Link copied.");
    } catch {
      if (this.share.hidden) return;
      this.inviteInput.focus();
      this.inviteInput.select();
      this.inviteInput.setSelectionRange(0, this.inviteInput.value.length);
      text(this.copied, "Link selected. Copy it to send your invitation.");
    }
  }
}
