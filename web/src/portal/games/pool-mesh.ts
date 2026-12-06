import { ballRadius, type Vec } from "./pool-camera";
import { poolPockets, type PoolPoint } from "./pool-types";

export const paint = {
  woodX: 0, woodY: 1, woodZ: 2, felt: 3, leather: 4, brass: 5, plaster: 6,
  floor: 7, rug: 8, lamp: 9, ball: 10, stripe: 11,
} as const;
type Finish = keyof typeof paint;
type Surface = [string, Finish];

const tau = 2 * Math.PI;
const up: Vec = [0, 0, 1], down: Vec = [0, 0, -1];
const floor = -.767;
const rim = .134;
const corner = .089;
const clothCut = .0645;

export function rgb(color: string): Vec {
  const n = parseInt(color.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function normal(a: Vec, b: Vec, c: Vec): Vec {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

class Mesh {
  private readonly data: number[] = [];

  triangle(a: Vec, b: Vec, c: Vec, surface: Surface, na?: Vec, nb = na, nc = na) {
    const n = normal(a, b, c);
    if (Math.hypot(...n) < 1e-11) return;
    const tone = rgb(surface[0]), material = paint[surface[1]];
    this.data.push(...a, ...(na ?? n), ...tone, material, ...b, ...(nb ?? n), ...tone, material, ...c, ...(nc ?? n), ...tone, material);
  }

  quad(a: Vec, b: Vec, c: Vec, d: Vec, s: Surface, na?: Vec, nb = na, nc = na, nd = na) {
    this.triangle(a, b, c, s, na, nb, nc);
    this.triangle(a, c, d, s, na, nc, nd);
  }

  disk(x: number, y: number, z: number, radius: number, s: Surface, sides = 24) {
    const p = (i: number): Vec => [x + radius * Math.cos(i * tau / sides), y + radius * Math.sin(i * tau / sides), z];
    for (let i = 0; i < sides; i++) this.triangle([x, y, z], p(i), p(i + 1), s, up);
  }

  rectangle(x0: number, y0: number, x1: number, y1: number, z: number, s: Surface) {
    this.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], s, up);
  }

  box(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, s: Surface) {
    this.rectangle(x0, y0, x1, y1, z1, s);
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0], s, down);
    const ps = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    for (let i = 0; i < 4; i++) {
      const [x, y] = ps[i], [u, v] = ps[(i + 1) % 4];
      this.quad([x, y, z0], [u, v, z0], [u, v, z1], [x, y, z1], s);
    }
  }

  finish() { return new Float32Array(this.data); }
}

type Edge = { p: Vec; x: number; y: number };
function roundedRect(cx: number, cy: number, w: number, h: number, r: number, z: number): Edge[] {
  const contour: Edge[] = [];
  for (let i = 0; i < 4; i++) {
    const mid = (i + .5) * Math.PI / 2;
    const u = cx + Math.sign(Math.cos(mid)) * (w / 2 - r);
    const v = cy + Math.sign(Math.sin(mid)) * (h / 2 - r);
    for (let j = 0; j <= 5; j++) {
      const a = (i + j / 5) * Math.PI / 2;
      const x = Math.cos(a), y = Math.sin(a);
      contour.push({ p: [u + x * r, v + y * r, z], x, y });
    }
  }
  return contour;
}

type Row = [number, number, number, number, Surface];
function contourLoft(mesh: Mesh, x: number, y: number, rows: Row[], boxed = true) {
  const contours = rows.map(([z, w, h, r]) => roundedRect(x, y, w, h, r, z));
  const profileNormal = (row: number, i: number): Vec => {
    const { x, y } = contours[row][i];
    const a = contours[Math.max(0, row - 1)][i].p, b = contours[Math.min(row + 1, rows.length - 1)][i].p;
    const dz = b[2] - a[2];
    return [x * dz, y * dz, -((b[0] - a[0]) * x + (b[1] - a[1]) * y)];
  };
  for (let r = 0; r < rows.length - 1; r++) {
    const low = contours[r], high = contours[r + 1], surface = rows[r][4];
    for (let i = 0; i < low.length; i++) {
      const j = (i + 1) % low.length;
      const finish = surface[1] === "woodX" && Math.abs(low[i].x + low[j].x) > 1.45 ? "woodY" : surface[1];
      mesh.quad(low[i].p, low[j].p, high[j].p, high[i].p, [surface[0], finish],
        profileNormal(r, i), profileNormal(r, j), profileNormal(r + 1, j), profileNormal(r + 1, i));
    }
  }
  for (const [index, n] of [[0, down], [rows.length - 1, up]] as const) {
    if (index && !boxed) continue;
    const contour = contours[index], center: Vec = [x, y, rows[index][0]];
    for (let i = 0; i < contour.length; i++) {
      mesh.triangle(center, contour[i].p, contour[(i + 1) % contour.length].p, rows[index][4], n);
    }
  }
}

function makeCloth(mesh: Mesh) {
  const outline: Vec[] = [];
  const curve = (x: number, y: number, from: number, to: number, pieces: number) => {
    for (let i = 0; i <= pieces; i++) {
      const a = from + (to - from) * i / pieces;
      outline.push([x + clothCut * Math.cos(a), y + clothCut * Math.sin(a), 0]);
    }
  };
  curve(0, 0, tau / 4, 0, 10); curve(1, 0, tau / 2, 0, 20); curve(2, 0, tau / 2, tau / 4, 10);
  curve(2, 1, -tau / 4, -tau / 2, 10); curve(1, 1, 0, -tau / 2, 20); curve(0, 1, 0, -tau / 4, 10);
  const area = (a: Vec, b: Vec, c: Vec) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  // Ear-clip the concave cloth contour rather than masking painted discs onto a plane.
  const active = [...outline];
  while (active.length > 2) {
    const ear = active.findIndex((b, i) => {
      const a = active[(i + active.length - 1) % active.length], c = active[(i + 1) % active.length];
      return area(a, b, c) > 1e-10 && !active.some(p => p !== a && p !== b && p !== c &&
        area(a, b, p) >= -1e-10 && area(b, c, p) >= -1e-10 && area(c, a, p) >= -1e-10);
    });
    if (ear < 0) break;
    mesh.triangle(active[(ear + active.length - 1) % active.length], active[ear], active[(ear + 1) % active.length],
      ["#318369", "felt"], up);
    active.splice(ear, 1);
  }
  for (let i = 0; i < outline.length; i++) {
    const [x, y] = outline[i], [u, v] = outline[(i + 1) % outline.length];
    mesh.quad([x, y, -.038], [u, v, -.038], [u, v, 0], [x, y, 0], ["#264738", "felt"]);
  }
  mesh.rectangle(.4791, .069, .4809, .931, .00035, ["#579b7a", "felt"]);
  for (const x of [.48, 1.46]) {
    mesh.disk(x, .5, .00045, .0057, ["#90ad82", "felt"], 16);
    mesh.disk(x, .5, .00055, .0034, ["#3c7c60", "felt"], 12);
  }
}

function makeCabinet(mesh: Mesh) {
  contourLoft(mesh, 1, .5, [
    [-.234, 2.150, 1.150, .075, ["#412b24", "woodX"]],
    [-.223, 2.182, 1.182, .082, ["#5d3d2c", "woodX"]],
    [-.211, 2.212, 1.212, .086, ["#825537", "woodX"]],
    [-.199, 2.216, 1.216, .087, ["#493027", "woodX"]],
    [-.191, 2.195, 1.195, .084, ["#61402e", "woodX"]],
    [-.108, 2.240, 1.240, .091, ["#794e36", "woodX"]],
    [-.098, 2.249, 1.249, .091, ["#b08752", "brass"]],
    [-.095, 2.252, 1.252, .091, ["#574032", "woodX"]],
    [-.084, 2.263, 1.263, .090, ["#7d5338", "woodX"]],
    [-.066, 2.269, 1.269, .090, ["#855b3d", "woodX"]],
    [-.042, 2.268, 1.268, .089, ["#754e33", "woodX"]],
    [.052, 2.266, 1.266, .089, ["#795237", "woodX"]],
  ], false);
  for (const y of [-.114, 1.114]) {
    const outward = y > 0 ? 1 : -1;
    const v = y + outward * .004;
    mesh.quad([.244, v, -.178], [1.756, v, -.178], [1.777, v + outward * .011, -.124],
      [.223, v + outward * .011, -.124], ["#593a2c", "woodX"], [0, outward, .12]);
    const inlay: Surface = ["#ba925f", "brass"];
    const diamond = (x: number, r: number, s: Surface, dy: number) =>
      mesh.quad([x - r, v + outward * dy, -.145], [x, v + outward * dy, -.145 + r * .53],
        [x + r, v + outward * dy, -.145], [x, v + outward * dy, -.145 - r * .53], s, [0, outward, 0]);
    diamond(1, .035, inlay, .013);
    diamond(1, .023, ["#355b4f", "leather"], .014);
    for (const x of [.922, 1.078]) diamond(x, .009, inlay, .013);
  }
  for (const x of [.245, 1.755]) for (const y of [.205, .795]) contourLoft(mesh, x, y, [
    [floor, .156, .154, .019, ["#2f2922", "leather"]],
    [-.747, .155, .153, .022, ["#62432f", "woodZ"]],
    [-.728, .144, .141, .022, ["#946743", "woodZ"]],
    [-.716, .137, .133, .020, ["#a17a4f", "brass"]],
    [-.708, .133, .129, .020, ["#65402e", "woodZ"]],
    [-.691, .124, .122, .019, ["#674631", "woodZ"]],
    [-.456, .139, .144, .018, ["#775035", "woodZ"]],
    [-.333, .179, .183, .022, ["#846044", "woodZ"]],
    [-.313, .190, .197, .026, ["#523629", "woodZ"]],
    [-.294, .188, .194, .024, ["#695139", "woodZ"]],
    [-.278, .205, .207, .025, ["#8a6546", "woodZ"]],
    [-.221, .211, .213, .026, ["#694431", "woodZ"]],
  ]);
  for (const y of [.205, .795]) mesh.box(.26, y - .045, 1.74, y + .045, -.319, -.247, ["#583b2b", "woodX"]);
  for (const x of [.245, 1.755]) mesh.box(x - .048, .23, x + .048, .77, -.355, -.303, ["#624232", "woodY"]);
}

function makeRail(mesh: Mesh, a: number, b: number, side: number, long: boolean, sign: number) {
  const wood = long ? "woodX" : "woodY";
  const rail: [number, number, number, Surface][] = [
    [.005, -.014, .069, ["#285842", "felt"]],
    [0, .021, .068, ["#327857", "felt"]],
    [.003, .027, .067, ["#3d9371", "felt"]],
    [.013, .040, .064, ["#429974", "felt"]],
    [.029, .050, .058, ["#347f5c", "felt"]],
    [.043, .052, .050, ["#245740", "felt"]],
    [.047, .055, .048, ["#523a2d", wood]],
    [.054, .063, .040, ["#976a46", wood]],
    [.062, .068, .030, ["#986a46", wood]],
    [.066, .068, .021, ["#986a46", wood]],
    [.069, .068, .009, ["#986a46", wood]],
    [.072, .068, 0, ["#986a46", wood]],
    [.109, .068, 0, ["#7d573c", wood]],
    [.120, .066, 0, ["#9c724c", wood]],
    [.130, .059, 0, ["#8d603d", wood]],
    [rim, .051, 0, ["#775035", wood]],
  ];
  const p = (t: number, v: number, z: number): Vec => long ? [t, side + sign * v, z] : [side + sign * v, t, z];
  const positions = rail.map(([v, z, trim]) => {
    const cut = Math.max(trim, Math.sqrt(Math.max(0, .069 ** 2 - v * v)));
    return [p(a + cut, v, z), p(b - cut, v, z)] as const;
  });
  const n = (i: number): Vec => {
    const [u, l] = rail[Math.max(0, i - 1)], [v, h] = rail[Math.min(i + 1, rail.length - 1)];
    const away = sign * (l - h);
    return long ? [0, away, v - u] : [away, 0, v - u];
  };
  for (let i = 0; i < rail.length - 1; i++) {
    mesh.quad(...positions[i], positions[i + 1][1], positions[i + 1][0], rail[i][3], n(i), n(i), n(i + 1), n(i + 1));
  }
  for (const end of [0, 1]) for (let i = 0; i < rail.length - 1; i++) {
    const p0 = positions[i][end], p1 = positions[i + 1][end];
    const face: Vec = long ? [end ? 1 : -1, 0, 0] : [0, end ? 1 : -1, 0];
    mesh.quad([p0[0], p0[1], -.045], [p1[0], p1[1], -.045], p1, p0, ["#493428", "leather"], face);
  }
  for (let i = 1; i < 4; i++) {
    const t = a + (b - a) * i / 4;
    mesh.quad(p(t - .010, .087, .0684), p(t, .079, .0684), p(t + .010, .087, .0684), p(t, .095, .0684),
      ["#ddbd85", "brass"], up);
  }
  mesh.quad(p(a + .102, .1038, .0684), p(b - .102, .1038, .0684), p(b - .102, .1052, .0684),
    p(a + .102, .1052, .0684), ["#c59a62", "brass"], up);
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function makePocket(mesh: Mesh, { x, y }: PoolPoint) {
  const xOut = x === 0 ? -1 : x === 2 ? 1 : 0, yOut = y === 0 ? -1 : 1;
  const sides = 48;
  const p = (i: number, radius: number, low: number, high: number): Vec => {
    const a = i * tau / sides, u = radius * Math.cos(a), v = radius * Math.sin(a);
    const away = xOut ? Math.max(xOut * u, yOut * v) : yOut * v;
    return [x + u, y + v, low + (high - low) * smooth(-.006, .047, away)];
  };
  const rows: [number, number, number, Surface][] = [
    [.076, -.002, .060, ["#3d332a", "leather"]],
    [.072, .002, .0655, ["#ab8256", "brass"]],
    [.068, .003, .065, ["#66503b", "leather"]],
    [.0635, .001, .061, ["#4c4031", "leather"]],
    [.059, -.004, .055, ["#332c24", "leather"]],
    [.057, -.017, .037, ["#26251e", "leather"]],
    [.056, -.059, -.025, ["#1b211a", "leather"]],
    [.048, -.125, -.125, ["#151d16", "leather"]],
    [.042, -.146, -.146, ["#121a14", "leather"]],
  ];
  for (let j = 0; j < rows.length - 1; j++) {
    const [r, l, h, s] = rows[j], [r1, l1, h1] = rows[j + 1];
    for (let i = 0; i < sides; i++) mesh.quad(p(i, r, l, h), p(i + 1, r, l, h), p(i + 1, r1, l1, h1), p(i, r1, l1, h1), s);
  }
  mesh.disk(x, y, -.146, .042, ["#141a14", "leather"], sides);
  if (!xOut) return;
  const at = (i: number, ring: number): Vec => {
    const a = i * Math.PI / 40, u = Math.cos(a), v = Math.sin(a);
    const trim = rim - corner;
    const boundary = (radius: number) => Math.hypot(Math.max(0, u * radius - trim), Math.max(0, v * radius - trim)) - corner;
    let l = .07, h = .2;
    for (let j = 0; j < 11; j++) {
      const center = (l + h) / 2;
      if (boundary(center) > 0) h = center; else l = center;
    }
    const radius = [.072, .080, l - .017, l - .006, l][ring];
    return [x + u * radius * xOut, y + v * radius * yOut, [.060, .067, .068, .062, .051][ring]];
  };
  for (let j = 0; j < 4; j++) for (let i = 0; i < 20; i++) {
    const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
    if (xOut * yOut < 0) mesh.quad(a, b, c, d, ["#8f6341", "woodX"]);
    else mesh.quad(a, d, c, b, ["#8f6341", "woodX"]);
  }
}

function tableMesh() {
  const mesh = new Mesh();
  makeCabinet(mesh);
  makeCloth(mesh);
  for (const side of [0, 1]) for (const a of [0, 1]) makeRail(mesh, a, a + 1, side, true, side ? 1 : -1);
  for (const side of [0, 2]) makeRail(mesh, 0, 1, side, false, side ? 1 : -1);
  for (const p of poolPockets) makePocket(mesh, p);
  return mesh.finish();
}

function roomMesh() {
  const mesh = new Mesh();
  mesh.rectangle(-9, -9, 11, 10, floor - .008, ["#534a3b", "floor"]);
  contourLoft(mesh, 1, .5, [
    [floor - .008, 3.02, 2.04, .085, ["#293d34", "rug"]],
    [floor, 3.00, 2.02, .079, ["#526557", "rug"]],
  ]);
  contourLoft(mesh, 1, .5, [
    [floor + .0002, 2.962, 1.982, .075, ["#637467", "rug"]],
    [floor + .0005, 2.924, 1.944, .068, ["#6e7460", "rug"]],
  ]);
  contourLoft(mesh, 1, .5, [
    [floor + .0007, 2.888, 1.908, .065, ["#40544c", "rug"]],
    [floor + .001, 2.864, 1.884, .060, ["#3d5148", "rug"]],
  ]);

  const roomWall = (length: number, side: number, long: boolean, sign: number) => {
    const p = (u: number, z: number, inset = 0): Vec => long ? [u, side + inset * sign, z] : [side + inset * sign, u, z];
    const n: Vec = long ? [0, sign, 0] : [sign, 0, 0];
    const start = long ? 1 - length / 2 : .5 - length / 2, end = start + length;
    const panel = (a: number, b: number, low: number, high: number, s: Surface, protrusion = 0) =>
      mesh.quad(p(a, low, protrusion), p(b, low, protrusion), p(b, high, protrusion), p(a, high, protrusion), s, n);
    const timber = long ? "woodX" : "woodY";
    panel(start, end, floor - .015, 3.7, ["#38483e", "plaster"]);
    panel(start, end, floor, -.079, ["#3d392e", timber], .020);
    panel(start, end, floor, floor + .092, ["#342f27", timber], .042);
    panel(start, end, -.11, -.072, ["#625140", timber], .046);
    panel(start, end, -.071, -.058, ["#414436", timber], .047);
    for (let u = start + .4; u < end - .4; u += .9) {
      panel(u, u + .027, floor + .09, -.113, ["#594738", "woodZ"], .032);
      panel(u + .10, u + .81, .18, 2.1, ["#4a5547", "plaster"], .009);
      panel(u + .103, u + .807, 2.095, 2.105, ["#6b6b55", timber], .012);
    }
    for (const center of [start + length * .31, start + length * .69]) {
      panel(center - .213, center + .213, .745, .900, ["#4f4938", timber], .07);
      panel(center - .184, center + .184, .769, .852, ["#a99569", "lamp"], .072);
      for (let u = center - .16; u <= center + .17; u += .064) {
        panel(u, u + .010, .759, .865, ["#6e5c43", timber], .078);
      }
    }
  };
  roomWall(8.7, -3.6, true, 1); roomWall(8.7, 4.6, true, -1);
  roomWall(8.2, -3.35, false, 1); roomWall(8.2, 5.35, false, -1);
  for (const y of [-2.57, 3.57]) {
    contourLoft(mesh, 1, y, [
      [-.412, 1.50, .33, .058, ["#544233", "woodX"]],
      [-.385, 1.54, .38, .060, ["#70553e", "woodX"]],
      [-.348, 1.53, .37, .061, ["#435549", "leather"]],
      [-.331, 1.50, .34, .058, ["#57675a", "leather"]],
    ]);
    for (const x of [.40, 1.60]) mesh.box(x - .052, y - .104, x + .052, y + .104, floor, -.411, ["#584332", "woodZ"]);
  }
  return mesh.finish();
}

function sphereMesh() {
  const mesh = new Mesh(), s: Surface = ["#ffffff", "ball"];
  const rows = 22, sides = 40;
  const direction = (i: number, j: number): Vec => {
    const a = i * Math.PI / rows, b = j * tau / sides;
    return [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)];
  };
  const p = (n: Vec): Vec => [n[0] * ballRadius, n[1] * ballRadius, n[2] * ballRadius];
  for (let i = 0; i < rows; i++) for (let j = 0; j < sides; j++) {
    const a = direction(i, j), b = direction(i + 1, j), c = direction(i + 1, j + 1), d = direction(i, j + 1);
    mesh.quad(p(a), p(b), p(c), p(d), s, a, b, c, d);
  }
  return mesh.finish();
}

function cueMesh() {
  const mesh = new Mesh(), sides = 24;
  const rows: [number, number, Surface][] = [
    [-.844, .0127, ["#312d24", "leather"]],
    [-.836, .0142, ["#514238", "leather"]],
    [-.830, .0144, ["#a88354", "brass"]],
    [-.822, .0144, ["#694837", "woodX"]],
    [-.782, .0138, ["#a9804d", "woodX"]],
    [-.774, .0137, ["#393e31", "leather"]],
    [-.607, .0115, ["#353c31", "leather"]],
    [-.600, .0114, ["#c2a472", "brass"]],
    [-.594, .01135, ["#694431", "woodX"]],
    [-.468, .00925, ["#c39d64", "brass"]],
    [-.460, .00914, ["#d0a473", "woodX"]],
    [-.244, .0069, ["#e1ba86", "woodX"]],
    [-.031, .0056, ["#ddd1a9", "brass"]],
    [-.008, .0052, ["#657166", "leather"]],
    [0, .0047, ["#73887e", "leather"]],
  ];
  const at = (x: number, radius: number, i: number): Vec => [x, radius * Math.cos(i * tau / sides), radius * Math.sin(i * tau / sides)];
  for (let r = 0; r < rows.length - 1; r++) {
    const [x, radius, s] = rows[r], [u, radius1] = rows[r + 1];
    const slope = (radius - radius1) / (u - x);
    for (let i = 0; i < sides; i++) {
      const a = at(x, radius, i), b = at(x, radius, i + 1), c = at(u, radius1, i + 1), d = at(u, radius1, i);
      const n: Vec = [slope, a[1] / radius, a[2] / radius], m: Vec = [slope, b[1] / radius, b[2] / radius];
      mesh.quad(a, b, c, d, s, n, m, m, n);
    }
  }
  for (const [r, n] of [[0, [-1, 0, 0]], [rows.length - 1, [1, 0, 0]]] as [number, Vec][]) {
    const [x, radius, s] = rows[r];
    for (let i = 0; i < sides; i++) mesh.triangle([x, 0, 0], at(x, radius, i), at(x, radius, i + 1), s, n);
  }
  return mesh.finish();
}

export function makePoolMeshes() {
  return { table: tableMesh(), room: roomMesh(), sphere: sphereMesh(), cue: cueMesh() };
}
