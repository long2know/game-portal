import { svg } from "../dom";

type Vec = [number, number, number];
const faces: { normal: Vec; across: Vec; down: Vec; pips: number[] }[] = [
  { normal: [0, 0, 1], across: [1, 0, 0], down: [0, 1, 0], pips: [5] },
  { normal: [0, -1, 0], across: [1, 0, 0], down: [0, 0, 1], pips: [1, 9] },
  { normal: [1, 0, 0], across: [0, 0, -1], down: [0, 1, 0], pips: [1, 5, 9] },
  { normal: [-1, 0, 0], across: [0, 0, 1], down: [0, 1, 0], pips: [1, 3, 7, 9] },
  { normal: [0, 1, 0], across: [1, 0, 0], down: [0, 0, -1], pips: [1, 3, 5, 7, 9] },
  { normal: [0, 0, -1], across: [-1, 0, 0], down: [0, 1, 0], pips: [1, 3, 4, 6, 7, 9] },
];

const turnX = ([x, y, z]: Vec, a: number): Vec => [x, y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
const turnY = ([x, y, z]: Vec, a: number): Vec => [x * Math.cos(a) + z * Math.sin(a), y, z * Math.cos(a) - x * Math.sin(a)];
const quarter = Math.PI / 2;
const heading = [[0, 0], [-quarter, 0], [0, -quarter], [0, quarter], [quarter, 0], [0, Math.PI]];

export function drawDie(value: number, mirror: boolean): SVGSVGElement {
  const [pitch, yaw] = heading[value - 1];
  const root = svg("svg", { viewBox: "-1.53 -1.53 3.06 3.06", "aria-hidden": "true" });
  const camera = (p: Vec) => turnX(turnY(turnX(turnY(p, yaw), pitch), mirror ? .44 : -.48), -.40);
  const visible = faces.map((face, i) => ({ ...face, i, normal: camera(face.normal) }))
    .filter(({ normal }) => normal[2] > 0).sort((a, b) => a.normal[2] - b.normal[2]);
  // Orthographic face planes are culled in 3D before painting; no CSS compositor sorts the pips.
  for (const { i, normal: [x, y, z], across, down, pips } of visible) {
    const [a, b] = camera(across), [c, d] = camera(down);
    const side = svg("g", { class: "craps-face", "data-value": i + 1, transform: `matrix(${a} ${b} ${c} ${d} ${x} ${y})` });
    side.toggleAttribute("data-up", i + 1 === value);
    side.style.setProperty("--die-light", `${Math.round(45 + 53 * z + 9 * Math.max(0, -y))}%`);
    side.append(svg("rect", { x: -1, y: -1, width: 2, height: 2, rx: .09 }));
    for (const pip of pips) side.append(svg("circle", {
      class: "craps-pip", r: .162, cx: ((pip - 1) % 3 - 1) * .55, cy: (Math.floor((pip - 1) / 3) - 1) * .55,
    }));
    root.append(side);
  }
  return root;
}
