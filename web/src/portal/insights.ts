import "./insights.css";
import { catalog } from "./catalog";
import type { GameId } from "./catalog";
import { el } from "./dom";

export const gameName = (game: string) => Object.hasOwn(catalog, game) ? catalog[game as GameId].name : game;
export const number = new Intl.NumberFormat("en-US");

export function insights(main: HTMLElement, title: string, label: string, introduction: string): HTMLElement {
  const root = el("section", "insights",
    el("header", "", el("p", "eyebrow", label), el("h1", "", title), el("p", "muted", introduction)));
  main.append(root);
  return root;
}

export function statusLine(): HTMLElement {
  const status = el("p", "insights-status");
  status.setAttribute("role", "status");
  return status;
}

export function dataTable(caption: string, columns: string[], rows: string[][]): HTMLElement {
  const headings = columns.map(label => {
    const th = el("th", "", label);
    th.scope = "col";
    return th;
  });
  const body = el("tbody", "", ...rows.map(row => el("tr", "", ...row.map(value => el("td", "", value)))));
  const scroll = el("div", "insights-scroll",
    el("table", "", el("caption", "", caption), el("thead", "", el("tr", "", ...headings)), body));
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", caption);
  return scroll;
}
