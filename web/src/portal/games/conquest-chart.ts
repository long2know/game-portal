import { button, el, svg, text } from "../dom";
import type { ConquestPosition } from "./conquest";

type Point = { x: number; y: number };
type Territory = ConquestPosition["territories"][number];
type ChartSelection = { targets: ReadonlySet<number>; from?: number; to?: number };

const between = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const coords = ({ x, y }: Point) => `${Math.round(x)} ${Math.round(y)}`;

function frame(points: Point[], margin: number) {
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  const x = Math.min(...xs) - margin;
  const y = Math.min(...ys) - margin;
  return { x, y, width: Math.max(...xs) + margin - x, height: Math.max(...ys) + margin - y };
}

function hull(points: Point[]): Point[] {
  const sorted = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const side = (order: Point[]) => {
    const edge: Point[] = [];
    for (const point of order) {
      while (edge.length >= 2) {
        const [a, b] = edge.slice(-2);
        if ((b.x - a.x) * (point.y - a.y) > (b.y - a.y) * (point.x - a.x)) break;
        edge.pop();
      }
      edge.push(point);
    }
    return edge.slice(0, -1);
  };
  return [...side(sorted), ...side(sorted.reverse())];
}

const profile = [1, .84, 1.1, .78, 1, .91, 1.08, .73];

function coastline(sites: Territory[], region: number): string {
  const cloud = sites.flatMap(({ id, x, y }) => profile.map((r, i) => {
    const phi = (i + region * .22) * Math.PI / 4;
    const reach = 58 * profile[(i + id) % profile.length] * r;
    return { x: x + Math.cos(phi) * reach, y: y + Math.sin(phi) * reach };
  }));
  const corners = hull(cloud);
  const shore = corners.flatMap((a, i) => {
    const b = corners[(i + 1) % corners.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 32) return [a];
    const kink = between(a, b, (i + region) % 2 ? .39 : .66);
    const notch = Math.min(.13, 24 / len) * (i % 3 === 1 ? -.45 : 1);
    return [a, { x: kink.x - (b.y - a.y) * notch, y: kink.y + (b.x - a.x) * notch }];
  });
  const mid = (i: number) => coords(between(shore[i], shore[(i + 1) % shore.length], .5));
  return `M${mid(shore.length - 1)}${shore.map((p, i) => `Q${coords(p)} ${mid(i)}`).join("")}Z`;
}

const ridge = [
  "M-35 18l19-27 13 12 13-27 25 36M-22 8l7-1 6 6m14-20 6 4 5-4m-2 17 5 4",
  "M-40 12l18-20 12 7 11-13 12 2 22 24M-25 7l7-1m27-9 5 4 5 1M-29 17l24 2m12-2 16 1",
  "M-34 11l14-12 8 3 21-23 23 30M1-11l7 3 5-4m-26 19 6 2 8-1m11 10 23 2",
  "M-39 16l18-17 10 6 15-15 9 2 22 18m-64 4 13 5 10-1m8-15 6 3 7-2m4 10 7 5",
  "M-32 19l17-18 7 3 15-17 18 7 9 13M-18 13l6 1 5-2m13-13 6 4 4-2m9 12 11 4",
  "M-36 13l11-12 12 1 22-18 23 12 6 14m-66 1 12 4 9-5M4-5l7-2 10 8",
];

function land(region: ConquestPosition["regions"][number], sites: Territory[]) {
  const d = coastline(sites, region.id);
  const mark = svg("g", { class: "cq-land", "data-region": region.id });
  const bounds = frame(sites, 0);
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const clip = svg("clipPath", { id: `cq-coast-${region.id}` });
  clip.append(svg("path", { d }));
  const wash = svg("g", { "clip-path": `url(#cq-coast-${region.id})` });
  for (const [index, site] of sites.entries()) {
    const lift = index % 2 ? 34 : -36;
    wash.append(
      svg("path", { class: "cq-pigment-wash", d: "M-65 14q19-22 46-17 18 2 32-6l39 9-14 17-44 12-37 1Z",
        transform: `translate(${site.x} ${site.y + lift * .7}) rotate(${region.id * 11 - index * 9})` }),
      svg("path", { class: "cq-ridge", d: ridge[region.id % ridge.length],
        transform: `translate(${site.x + (index % 2 ? 29 : -25)} ${site.y + lift}) rotate(${(region.id - index) * 7})` }),
      svg("path", { class: "cq-dry-ink", d: "M-19 0l11-2m8 4 17-3m-10 9 12-1m-28 4 6-1",
        transform: `translate(${site.x - 20} ${site.y - lift})` }));
  }
  const heading = svg("text", { class: "cq-island-name", x: center.x, y: bounds.y - 63 });
  heading.textContent = region.name;
  mark.append(clip,
    svg("path", { class: "cq-shoal", d, transform: "translate(3 5)" }),
    svg("path", { class: "cq-shore", d }),
    svg("path", { class: "cq-shore-light", d, transform: `translate(${center.x * .08} ${center.y * .08}) scale(.92)` }),
    wash, heading);
  return mark;
}

function sea(bounds: ReturnType<typeof frame>) {
  const texture = svg("pattern", { id: "cq-tide", width: 137, height: 97, patternUnits: "userSpaceOnUse" });
  texture.append(
    svg("path", { class: "cq-water-brush", d: "M-11 20q16-10 36-3m6 0 17 1m32 47q17-7 32-1m11 1 9-1M15 87l22-3m15-42q19-7 36-2m20-29 13-2" }),
    svg("path", { class: "cq-water-light", d: "M18 25l12-1m69 48 22-4M2 91l7-1m70-46 17-1m-1-26 16-2" }));
  const compass = svg("g", { class: "cq-compass", transform: `translate(${bounds.x + 47} ${bounds.y + 48})` });
  const north = svg("text", { y: -27 });
  north.textContent = "N";
  compass.append(svg("circle", { r: 17 }), svg("path", { d: "M0-23 4-4 23 0 4 4 0 23-4 4-23 0-4-4Z" }), north);
  const { x, y, width, height } = bounds;
  return [texture,
    svg("rect", { x: x - width, y: y - height, width: width * 3, height: height * 3, class: "cq-water" }),
    svg("rect", { x: x - width, y: y - height, width: width * 3, height: height * 3, fill: "url(#cq-tide)" }), compass];
}

export function conquestChart(pick: (id: number) => void) {
  const ink = svg("svg", { class: "cq-atlas-ink", "aria-hidden": "true", preserveAspectRatio: "none" });
  const marks = el("div", "cq-atlas-marks");
  const atlas = el("div", "cq-atlas", ink, marks);
  const lens = el("select");
  const scope = el("label", "cq-lens", "Chart view", lens);
  const hint = el("p", "cq-paper-hint", "Outlined sites are selectable. Tap one or use the Orders list. Dashed lines cross water.");
  const title = el("figcaption", "cq-paper-head", el("div", "",
    el("p", "cq-kicker", "Field atlas"), el("h2", "", "Campaign chart")), scope, hint);
  const regions = el("div", "cq-regions");
  const root = el("figure", "cq-paper", title, atlas, regions);
  let territories: Territory[] = [];
  let pins = new Map<number, { control: HTMLButtonElement; flag: HTMLElement; troops: HTMLElement }>();
  let links: { from: number; to: number; line: SVGLineElement }[] = [];
  let built = false;

  function showScope() {
    const detail = lens.value !== "";
    const visible = detail ? territories.filter(site => site.region === Number(lens.value)) : territories;
    const { x, y, width, height } = frame(visible, detail ? 80 : 95);
    atlas.style.setProperty("--cq-aspect", `${width} / ${height}`);
    atlas.toggleAttribute("data-detail", detail);
    ink.setAttribute("viewBox", `${x} ${y} ${width} ${height}`);
    const shown = new Set(visible.map(site => site.id));
    for (const site of territories) {
      const { control } = pins.get(site.id)!;
      control.hidden = !shown.has(site.id);
      control.style.left = `${100 * (site.x - x) / width}%`;
      control.style.top = `${100 * (site.y - y) / height}%`;
    }
  }
  lens.addEventListener("change", showScope);

  function draw(position: ConquestPosition, owner: (seat: number) => string, newTable: boolean) {
    territories = position.territories;
    if (!built || newTable) {
      built = true;
      const sites = new Map(territories.map(site => [site.id, site]));
      const used = new Set<string>();
      links = territories.flatMap(a => a.neighbors.flatMap(id => {
        const b = sites.get(id);
        if (!b) return [];
        const from = Math.min(a.id, b.id);
        const to = Math.max(a.id, b.id);
        const key = `${from}:${to}`;
        if (used.has(key)) return [];
        used.add(key);
        const line = svg("line", { class: "cq-route", x1: a.x, y1: a.y, x2: b.x, y2: b.y,
          "data-from": from, "data-to": to, "data-sea": String(a.region !== b.region) });
        return [{ from, to, line }];
      }));
      ink.replaceChildren(...sea(frame(territories, 95)), ...position.regions.map(region =>
        land(region, territories.filter(site => site.region === region.id))), ...links.map(({ line }) => line));
      lens.replaceChildren(new Option("Whole chart", ""), ...position.regions.map(({ id, name }) => new Option(name, String(id))));
      regions.replaceChildren(...position.regions.map(region => {
        const badge = el("span", "cq-region-chip", `${region.name} +${region.bonus}`);
        badge.dataset.region = String(region.id);
        return badge;
      }));
      pins = new Map(territories.map(({ id, name }) => {
        const control = button("", "cq-site", () => pick(id));
        const flag = el("span", "cq-site-owner");
        const troops = el("strong", "cq-site-troops");
        control.append(el("span", "cq-site-seal", flag, troops), el("span", "cq-site-name", name));
        control.dataset.site = String(id);
        control.tabIndex = -1;
        return [id, { control, troops, flag }];
      }));
      marks.replaceChildren(...[...pins.values()].map(({ control }) => control));
      showScope();
    }
    for (const site of territories) {
      const { control, flag, troops } = pins.get(site.id)!;
      control.dataset.owner = String(site.seat);
      text(flag, `S${site.seat + 1}`);
      text(troops, String(site.troops));
      control.setAttribute("aria-label", `${site.name}, ${owner(site.seat)}, ${site.troops} ${site.troops === 1 ? "troop" : "troops"}`);
    }
  }

  function highlight({ targets, from, to }: ChartSelection) {
    for (const [id, { control }] of pins) {
      control.disabled = !targets.has(id);
      control.toggleAttribute("data-from", id === from);
      control.toggleAttribute("data-to", id === to);
    }
    for (const edge of links) edge.line.toggleAttribute("data-selected",
      edge.from === from && edge.to === to || edge.to === from && edge.from === to);
  }

  return { root, draw, highlight };
}
