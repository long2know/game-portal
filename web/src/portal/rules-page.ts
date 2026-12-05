import "./rules-page.css";
import { catalog, type GameId } from "./catalog";
import { el, link, text } from "./dom";
import { insights, statusLine } from "./insights";
import { guides, type RuleId } from "./rules-content";

const ruleIds: readonly RuleId[] = [...Object.keys(catalog) as GameId[], "daily-court"];
const gameName = (id: RuleId) => id === "daily-court" ? "Daily Court" : catalog[id].name;

function figure(picture: HTMLElement, description: string, caption: string): HTMLElement {
  picture.setAttribute("role", "img");
  picture.setAttribute("aria-label", description);
  return el("figure", "rules-figure", picture, el("figcaption", "", caption));
}

function cells(marks: readonly string[], style: (mark: string) => string = () => ""): HTMLElement {
  return el("span", "rules-cells", ...marks.map(mark => el("span", `rules-cell ${style(mark)}`, mark)));
}

function mahjongFigure(): HTMLElement {
  const set = (name: string, tiles: string) => el("div", "rules-tile-set", cells([...tiles]), el("span", "", name));
  return figure(el("div", "rules-rack",
    set("Dots · run", "234"), set("Bamboo · run", "345"), set("Characters · run", "678"),
    set("Dots · triplet", "777"), set("Dots · pair", "55")),
  "Three runs: dots 2–3–4, bamboo 3–4–5, and characters 6–7–8; a triplet of dot 7s and a pair of dot 5s.",
  "A typical Changsha win has four sets and a pair. An ordinary win pairs 2s, 5s or 8s. Special hands such as seven pairs can use a different shape.");
}

function reversiFigure(): HTMLElement {
  const row = (label: string, discs: string) => el("div", "rules-example-row", el("span", "", label),
    cells([...discs], disc => disc === "+" ? "rules-empty" : disc === "B" ? "rules-disc rules-dark" : "rules-disc"));
  return figure(el("div", "rules-example",
    row("Place at +", "BWW+"), row("After flipping", "BBBB")),
  "Before: black, white, white, open square. After placing black on the open square: four black discs.",
  "Place at + to bracket two white discs (W) between your black discs (B). Both white discs flip to black.");
}

function inkGridsFigure(): HTMLElement {
  return figure(el("div", "rules-example-row", el("span", "", "2, 1"),
    cells(["■", "■", "×", "■", "×"], mark => mark === "■" ? "rules-dark" : "")),
  "Clue 2, 1. The row reads ink, ink, empty, ink, empty.",
  "A 2, 1 clue means a run of two inked squares, at least one empty square, then a run of one. An × marks an empty square.");
}

const illustrations: Partial<Record<RuleId, () => HTMLElement>> = {
  mahjong: mahjongFigure, reversi: reversiFigure, nonograms: inkGridsFigure,
};

function article(id: RuleId): HTMLElement {
  const heading = el("h2", "", gameName(id));
  heading.id = `rules-guide-${id}`;
  const { goal, sections } = guides[id];
  const illustration = illustrations[id]?.();
  const guide = el("article", "insights-panel rules-guide",
    el("header", "", heading, ...(id === "daily-court" ? [] : [el("p", "eyebrow", catalog[id].seats)])),
    el("p", "rules-goal", el("strong", "", "Goal: "), goal),
    ...(illustration ? [illustration] : []),
    ...sections.map(({ heading, paragraphs, bullets }) => el("section", "",
      el("h3", "", heading), ...(paragraphs ?? []).map(paragraph => el("p", "", paragraph)),
      ...(bullets?.length ? [el("ul", "", ...bullets.map(bullet => el("li", "", bullet)))] : []))));
  guide.setAttribute("aria-labelledby", heading.id);
  return guide;
}

export function rulesPage(main: HTMLElement, mount: string): void {
  const root = insights(main, "Rules", "The game library",
    "Read the rules before you play. Choose a game below, or scroll through the full collection.");
  root.classList.add("rules-library");
  const game = el("select");
  game.id = "rules-game";
  game.append(new Option("All games", "all"), ...ruleIds.map(id => new Option(gameName(id), id)));
  const label = el("label", "", "Game");
  label.htmlFor = game.id;
  const status = statusLine();
  const articles = ruleIds.map(id => [id, article(id)] as const);
  root.append(el("div", "insights-filters", el("div", "", label, game)), status,
    el("div", "insights-output", ...articles.map(([, guide]) => guide)),
    el("div", "", link("Back to lobby", mount, "button secondary")));

  const filter = () => {
    const all = game.value === "all";
    for (const [id, guide] of articles) guide.hidden = !all && id !== game.value;
    text(status, all ? `Showing all ${articles.length} guides.` : "Showing 1 guide.");
  };
  game.addEventListener("change", filter);
  filter();
}
