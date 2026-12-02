import { mountedJson } from "./api";
import { isLocalGameId, catalog, type GameId } from "./catalog";
import { button, el, text } from "./dom";
import { dataTable, gameName, insights, number, statusLine } from "./insights";

type Metric = "elo" | "wins";
type Player = {
  rank: number; displayName: string; played?: number; completed?: number;
  wins?: number; losses?: number; draws?: number; elo?: number; ratedGames?: number;
};
type Board = { game: string; metric: Metric; players: Player[] };
const games = (Object.keys(catalog) as GameId[]).filter(game => !isLocalGameId(game) && game !== "lantern-run");
const format = (n: number | undefined) => n === undefined ? "—" : number.format(n);

export function leaderboards(main: HTMLElement, mount: string): void {
  const root = insights(main, "Leaderboards", "Around the court",
    "Rankings for this Jade Court only. Only accounts that choose to publish are shown; ties share a rank.");
  const json = mountedJson(mount, { credentials: "omit" });
  const game = el("select");
  game.id = "ranking-game";
  game.append(...games.map(id => new Option(gameName(id), id)));
  game.value = "chess";
  const metric = el("select");
  metric.id = "ranking-metric";
  metric.append(new Option("Rated Chess Elo", "elo"), new Option("Wins", "wins"));
  const description = el("p", "muted");
  const status = statusLine();
  const results = el("div", "insights-panel");
  const heading = el("h2");
  const output = el("div", "insights-output");
  const retry = button("Retry leaderboard", "button secondary", () => void load());
  retry.hidden = true;
  const field = (label: string, select: HTMLSelectElement) => {
    const caption = el("label", "", label);
    caption.htmlFor = select.id;
    return el("div", "", caption, select);
  };
  root.append(el("div", "insights-filters", field("Game", game), field("Ranking", metric)),
    description, status, results);
  results.append(heading, output, el("div", "insights-actions", retry));
  let reading: AbortController | undefined;

  async function load(): Promise<void> {
    reading?.abort();
    const request = new AbortController();
    reading = request;
    const ranking = metric.value as Metric;
    const name = gameName(game.value);
    const selected = game.value;
    text(heading, `${name} · ${ranking === "elo" ? "Elo" : "Wins"}`);
    text(description, ranking === "elo" ? "Elo is for rated games between verified accounts; casual and bot games don’t affect it." :
      selected === "solitaire" || selected === "sudoku" ? "Each solved game counts as a win." :
        "Wins include completed games against humans or bots. These totals aren’t an Elo rating.");
    text(status, "Loading leaderboard…");
    output.replaceChildren();
    results.setAttribute("aria-busy", "true");
    const retryFocused = document.activeElement === retry;
    if (retryFocused) retry.setAttribute("aria-disabled", "true");
    else retry.hidden = true;
    try {
      const { players, game, metric } = await json<Board>(
        `api/leaderboards?${new URLSearchParams({ game: selected, metric: ranking })}`, "GET", undefined, request.signal);
      if (request.signal.aborted) return;
      if (game !== selected || metric !== ranking) throw new Error("Mismatched leaderboard");
      output.append(players.length ? dataTable(`${name} ${ranking === "elo" ? "Elo standings" : "win standings"}`,
        ranking === "elo" ? ["Rank", "Player", "Elo", "Rated games"] :
          ["Rank", "Player", "Played", "Completed", "Wins", "Losses", "Draws"],
        players.map(player => [format(player.rank), player.displayName, ...(ranking === "elo" ?
          [player.elo, player.ratedGames] : [player.played, player.completed, player.wins, player.losses, player.draws]).map(format)])) :
        el("p", "", "No players are listed for this ranking yet."));
      text(status, "");
      if (retryFocused) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
      retry.hidden = true;
    } catch {
      if (request.signal.aborted) return;
      text(status, "Couldn’t load the leaderboard. Try again.");
      retry.hidden = false;
    } finally {
      if (reading === request) {
        results.setAttribute("aria-busy", "false");
        retry.removeAttribute("aria-disabled");
        reading = undefined;
      }
    }
  }
  let chessMetric: Metric = "elo";
  game.addEventListener("change", () => {
    const isChess = game.value === "chess";
    metric.options[0].disabled = !isChess;
    metric.value = isChess ? chessMetric : "wins";
    metric.disabled = !isChess;
    void load();
  });
  metric.addEventListener("change", () => { chessMetric = metric.value as Metric; void load(); });
  window.addEventListener("pagehide", () => { reading?.abort(); output.replaceChildren(); });
  window.addEventListener("pageshow", event => { if (event.persisted) void load(); });
  void load();
}
