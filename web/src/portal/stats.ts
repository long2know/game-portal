import { apiCode, mountedJson } from "./api";
import type { AccountSession } from "./api";
import { button, el, link, text } from "./dom";
import { dataTable, gameName, insights, number, statusLine } from "./insights";

type GameStats = {
  game: string; played: number; completed: number; wins: number; losses: number; draws: number; activeSeconds: number;
};
type Stats = {
  published: boolean;
  games: GameStats[];
  chess: { elo: number; ratedGames: number; rank: number | null };
};
const endpoint = "api/account/stats";
const solo = (game: string) => game === "solitaire" || game === "sudoku";
const missingAccount = (error: unknown) => ["account_required", "not_authenticated"].includes(apiCode(error));
const amount = (quantity: number) => number.format(quantity);
const gameCounts = ({ played, completed, wins, losses, draws }: GameStats) => [played, completed, wins, losses, draws].map(amount);
const countedResultColumns = ["Played", "Completed", "Wins", "Losses", "Draws"];

function duration(seconds: number): string {
  if (seconds > 0 && seconds < 60) return "<1 min";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours ? `${amount(hours)} h` : "", minutes || !hours ? `${minutes} min` : ""].filter(Boolean).join(" ");
}

function totals(games: GameStats[]): HTMLElement {
  const sum = (field: "played" | "completed" | "activeSeconds") => games.reduce((total, game) => total + game[field], 0);
  return el("section", "insights-panel", el("h2", "", "At a glance"),
    el("dl", "", ...[
      ["Played", amount(sum("played"))],
      ["Completed", amount(sum("completed"))],
      ["Estimated active time", duration(sum("activeSeconds"))],
    ].map(([label, value]) => el("div", "", el("dt", "", label), el("dd", "", value)))),
    el("p", "muted", "Played includes games you started but haven’t finished. Active time is an estimate, not time spent with a tab open."));
}

function results(games: GameStats[]): HTMLElement {
  return el("section", "insights-panel", el("h2", "", "By game"),
    games.length ? dataTable("Game history",
      ["Game", ...countedResultColumns, "Est. active time"],
      games.map(game => [gameName(game.game), ...gameCounts(game), duration(game.activeSeconds)])) :
      el("p", "", "No game history yet."),
    el("p", "muted", "In Mahjong, each hand counts separately and a completion need not be a win, loss or draw. " +
      "In Solitaire and Sudoku, a solve counts as a win. Browser-only games don’t report stats."));
}

function rating({ chess, published }: Stats): HTMLElement {
  return el("section", "insights-panel", el("h2", "", "Chess Elo"),
    el("p", "", el("strong", "", amount(chess.elo)),
      chess.ratedGames ? ` · ${amount(chess.ratedGames)} rated ${chess.ratedGames === 1 ? "game" : "games"}` :
        " · Starting Elo · No rated games yet"),
    el("p", "", published ? chess.rank === null ? "No published rank yet." : `Published rank: ${amount(chess.rank)}` :
      "Private · Not ranked on the public leaderboard."),
    el("p", "muted", "Elo measures rated Chess games against other accounts, not casual games or games against bots."));
}

export function stats(main: HTMLElement, mount: string, openAccount: (opener: HTMLButtonElement) => void): void {
  const root = insights(main, "My stats", "Your account",
    "Only eligible results can appear on leaderboards. Activity before tracking began isn’t included in play totals.");
  const json = mountedJson(mount);
  const status = statusLine();
  const content = el("div", "insights");
  let reading: AbortController | undefined;
  let writing: AbortController | undefined;
  let changingSession = false;
  let focusVisibility = false;

  const signIn = button("Sign in to see my stats", "button primary", () => openAccount(signIn));
  function showSignIn(expired = false): void {
    content.replaceChildren(el("section", "insights-panel",
      el("h2", "", "Sign in to see your stats"),
      el("p", "", expired ? "This browser’s session expired. Sign in again to see your private stats." :
        "Sign in with a verified email to see your private stats. You can still play as a guest."),
      el("div", "insights-actions", signIn)));
    if (focusVisibility) signIn.focus({ preventScroll: true });
    focusVisibility = false;
  }

  function render(data: Stats, displayName: string): void {
    const save = button(data.published ? "Make my stats private" : "Publish my stats", "button primary", () => {
      if (!writing && !changingSession && !document.hidden) void publish(!data.published, save);
    });
    const completed = data.games.filter(game => game.completed > 0);
    const preview = el("details", "", el("summary", "", "Preview what goes public"),
      el("p", "", "Your public name: ", el("strong", "", displayName.includes("@") ? "Player" : displayName)),
      el("p", "muted", "Public rankings show your display name and rank alongside the results below. Only the top 50 are listed."),
      data.chess.ratedGames ? dataTable("Chess Elo", ["Elo", "Rated games"], [[amount(data.chess.elo), amount(data.chess.ratedGames)]]) :
        el("p", "", "Chess Elo can appear after your first rated game."),
      completed.length ? dataTable("Wins by game", ["Game", ...countedResultColumns],
        completed.map(game => [gameName(game.game), ...gameCounts(game)])) :
        el("p", "", "Results by game can appear after your first completion in that game."),
      el("p", "", "Your email, estimated active time, saves and individual game history stay private."));
    content.replaceChildren(totals(data.games), results(data.games), rating(data),
      el("section", "insights-panel", el("h2", "", "Leaderboard visibility"),
        el("p", "", data.published ? "Published · Your eligible results can appear on public leaderboards." :
          "Private · You aren’t listed on public leaderboards."),
        el("p", "muted", "Publishing is optional. Anyone can see your listed results, and you can make them private again."),
        preview, el("div", "insights-actions", save, link("View leaderboards", `${mount}leaderboards/`, "button secondary"))));
    if (focusVisibility) save.focus({ preventScroll: true });
    focusVisibility = false;
  }

  async function load(confirmation = ""): Promise<void> {
    if (document.hidden || changingSession) return;
    reading?.abort();
    const request = new AbortController();
    reading = request;
    content.replaceChildren();
    text(status, confirmation || "Checking your session…");
    try {
      const session = await json<AccountSession>("api/account/session", "GET", undefined, request.signal);
      if (request.signal.aborted) return;
      if (session.kind !== "account" || !session.profile) {
        text(status, "");
        showSignIn(session.kind === "expired");
        return;
      }
      const data = await json<Stats>(endpoint, "GET", undefined, request.signal);
      if (request.signal.aborted) return;
      render(data, session.profile.displayName);
      text(status, confirmation);
    } catch (error) {
      if (request.signal.aborted) return;
      if (missingAccount(error)) {
        text(status, "");
        showSignIn(true);
      } else {
        text(status, [confirmation, "Couldn’t load your stats. Try again."].filter(Boolean).join(" "));
        const retry = button("Retry stats", "button secondary", () => void load());
        content.append(el("div", "insights-actions", retry));
        if (focusVisibility) retry.focus({ preventScroll: true });
        focusVisibility = false;
      }
    } finally {
      if (reading === request) reading = undefined;
    }
  }

  async function publish(published: boolean, control: HTMLButtonElement): Promise<void> {
    const request = new AbortController();
    writing = request;
    control.setAttribute("aria-disabled", "true");
    text(status, "Saving your leaderboard visibility…");
    try {
      const receipt = await json<{ published: boolean }>(`${endpoint}/visibility`, "PATCH", { published }, request.signal);
      if (request.signal.aborted) return;
      if (receipt.published !== published) throw new Error("Unconfirmed visibility");
      focusVisibility = document.activeElement === control;
      await load(published ? "Your leaderboard results are published." : "Your leaderboard results are private.");
    } catch (error) {
      if (request.signal.aborted) return;
      if (missingAccount(error)) {
        focusVisibility = document.activeElement === control;
        text(status, "Sign in again before changing your visibility.");
        showSignIn(true);
      } else text(status, "Couldn’t save your leaderboard choice. Try again.");
    } finally {
      control.removeAttribute("aria-disabled");
      if (writing === request) writing = undefined;
    }
  }

  function clear(): void {
    reading?.abort();
    writing?.abort();
    content.replaceChildren();
    text(status, "");
  }
  window.addEventListener("court-session-change", () => { changingSession = true; clear(); });
  window.addEventListener("pagehide", clear);
  window.addEventListener("pageshow", event => { if (event.persisted) void load(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) clear(); else void load(); });
  document.addEventListener("court-display-name", () => void load());
  root.append(status, content);
  void load();
}
