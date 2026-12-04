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
const boardTitle = (game: string, metric: Metric) => `${gameName(game)} · ${metric === "elo" ? "Elo" : "Wins"}`;
const eloDescription = "Elo is for rated games between verified accounts; casual and bot games don’t affect it.";
const winsDescription = "Wins include completed games against humans or bots. These totals aren’t an Elo rating.";

function standings({ game, metric, players }: Board): HTMLElement {
  const elo = metric === "elo";
  return dataTable(`${gameName(game)} ${elo ? "Elo standings" : "win standings"}`,
    elo ? ["Rank", "Player", "Elo", "Rated games"] : ["Rank", "Player", "Played", "Completed", "Wins", "Losses", "Draws"],
    players.map(player => [format(player.rank), player.displayName, ...(elo ?
      [player.elo, player.ratedGames] : [player.played, player.completed, player.wins, player.losses, player.draws]).map(format)]));
}

function groupedStandings(boards: Board[]): HTMLElement[] {
  if (!boards.length) throw new Error("Missing leaderboards");
  const sections: HTMLElement[] = [];
  const empty: string[] = [];
  for (const board of boards) {
    const title = boardTitle(board.game, board.metric);
    if (board.players.length) sections.push(el("section", "", el("h3", "", title), standings(board)));
    else empty.push(title);
  }
  if (!sections.length) sections.push(el("p", "", "No players are listed for any ranking yet."));
  if (empty.length) sections.push(el("details", "",
    el("summary", "", `Rankings with no players (${empty.length})`),
    el("ul", "", ...empty.map(title => el("li", "", title)))));
  return sections;
}

export function leaderboards(main: HTMLElement, mount: string): void {
  const root = insights(main, "Leaderboards", "Around the court",
    "Rankings for this Jade Court only. Only accounts that choose to publish are shown; ties share a rank.");
  const json = mountedJson(mount, { credentials: "omit" });
  const game = el("select");
  game.id = "ranking-game";
  game.append(new Option("All games", "all"), ...games.map(id => new Option(gameName(id), id)));
  game.value = "chess";
  const metric = el("select");
  metric.id = "ranking-metric";
  metric.append(new Option("Rated Chess Elo", "elo"), new Option("Wins", "wins"));
  const description = el("p", "muted");
  const status = statusLine();
  const results = el("div", "insights-panel");
  const heading = el("h2");
  heading.tabIndex = -1;
  const output = el("div", "insights-output");
  const retry = button("Retry leaderboard", "button secondary", () => { if (!reading) void load(); });
  retry.hidden = true;
  const field = (label: string, select: HTMLSelectElement) => {
    const caption = el("label", "", label);
    caption.htmlFor = select.id;
    return el("div", "", caption, select);
  };
  const rankingField = field("Ranking", metric);
  root.append(el("div", "insights-filters", field("Game", game), rankingField),
    description, status, results);
  results.append(heading, output, el("div", "insights-actions", retry));
  let reading: AbortController | undefined;

  async function load(): Promise<void> {
    reading?.abort();
    const request = new AbortController();
    reading = request;
    const ranking = metric.value as Metric;
    const selected = game.value;
    const all = selected === "all";
    text(heading, all ? "All games" : boardTitle(selected, ranking));
    text(description, all ? `${eloDescription} Wins include completed games against humans or bots; each Solitaire or Sudoku solve counts as a win.` :
      ranking === "elo" ? eloDescription :
      selected === "solitaire" || selected === "sudoku" ? "Each solved game counts as a win." :
        winsDescription);
    text(status, all ? "Loading all game rankings…" : "Loading leaderboard…");
    output.replaceChildren();
    results.setAttribute("aria-busy", "true");
    if (document.activeElement === retry) retry.setAttribute("aria-disabled", "true");
    else retry.hidden = true;
    try {
      const boards = all
        ? (await json<{ boards: Board[] }>("api/leaderboards/all", "GET", undefined, request.signal)).boards
        : [await json<Board>(`api/leaderboards?${new URLSearchParams({ game: selected, metric: ranking })}`,
          "GET", undefined, request.signal)];
      if (request.signal.aborted) return;
      if (all) output.append(...groupedStandings(boards));
      else {
        const [board] = boards;
        if (board.game !== selected || board.metric !== ranking) throw new Error("Mismatched leaderboard");
        output.append(board.players.length ? standings(board) : el("p", "", "No players are listed for this ranking yet."));
      }
      text(status, "");
      if (document.activeElement === retry) heading.focus({ preventScroll: true });
      retry.hidden = true;
    } catch {
      if (request.signal.aborted) return;
      text(status, all ? "Couldn’t load all game rankings. Try again." : "Couldn’t load the leaderboard. Try again.");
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
    rankingField.hidden = game.value === "all";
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
