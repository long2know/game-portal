export type Vec3 = [number, number, number];
type Vec2 = [number, number];
export const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export function unit(v: Vec3): Vec3 {
  const length = Math.hypot(...v) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

const up: Vec3 = [0, 1, 0];
const tau = Math.PI * 2;
const point = (r: number, y: number, angle: number): Vec3 => [r * Math.sin(angle), y, r * Math.cos(angle)];

export class Mesh {
  readonly vertices: number[] = [];

  vertex(p: Vec3, normal: Vec3, tone = 1): void { this.vertices.push(...p, ...normal, tone); }

  triangle(a: Vec3, b: Vec3, c: Vec3, tone = 1): void {
    const n = unit(cross(subtract(b, a), subtract(c, a)));
    this.vertex(a, n, tone);
    this.vertex(b, n, tone);
    this.vertex(c, n, tone);
  }

  panel(a: Vec3, b: Vec3, c: Vec3, d: Vec3, tone = 1): void {
    this.triangle(a, b, c, tone);
    this.triangle(a, c, d, tone);
  }

  rect(x: number, z: number, width: number, length: number, y = 0, tone = 1): void {
    this.panel([x, y, z], [x, y, z + length], [x + width, y, z + length], [x + width, y, z], tone);
  }

  rail(outer: number, bottom: number, inner: number, top: number, tone = 1): void {
    const corners = (r: number, y: number): Vec3[] => [[-r, y, -r], [r, y, -r], [r, y, r], [-r, y, r]];
    const a = corners(outer, bottom), b = corners(inner, top);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.panel(a[j], a[i], b[i], b[j], tone);
    }
  }

  disc(inner: number, outer: number, y: number, stretch = 1, dx = 0, dz = 0, fade = false): void {
    const position = (r: number, a: number): Vec3 => [dx + r * Math.sin(a) * stretch, y, dz + r * Math.cos(a)];
    for (let i = 0; i < 32; i++) {
      const a = tau * i / 32, b = tau * (i + 1) / 32;
      const p = position(inner, a), q = position(inner, b), r = position(outer, b), s = position(outer, a);
      this.vertex(p, up); this.vertex(q, up); this.vertex(r, up, fade ? 0 : 1);
      this.vertex(p, up); this.vertex(r, up, fade ? 0 : 1); this.vertex(s, up, fade ? 0 : 1);
    }
  }

  lathe(profile: Vec2[], sectors = 28, groove?: (angle: number, y: number) => number): void {
    const rings = profile.map(([y, radius], i) => {
      const [y0, r0] = profile[Math.max(0, i - 1)];
      const [y1, r1] = profile[Math.min(profile.length - 1, i + 1)];
      const slope = unit([y1 - y0, r0 - r1, 0]);
      return Array.from({ length: sectors }, (_, j) => {
        const angle = j * tau / sectors;
        const cut = groove?.(angle, y) ?? 0;
        return {
          p: point(radius * (1 - .30 * cut), y, angle),
          n: point(slope[0], slope[1], angle),
          tone: 1 - .48 * cut,
        };
      });
    });
    const put = ({ p, n, tone }: typeof rings[number][number]) => this.vertex(p, n, tone);
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < sectors; j++) {
        const k = (j + 1) % sectors;
        const [p, q, r, s] = [rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]];
        put(p); put(q); put(r); put(p); put(r); put(s);
      }
    }
  }

  bead(center: Vec3, size: Vec3, tone = 1): void {
    const vertex = (i: number, j: number) => {
      const h = Math.PI * i / 8, a = tau * j / 16;
      const p = point(Math.sin(h), Math.cos(h), a);
      this.vertex(p.map((d, k) => center[k] + size[k] * d) as Vec3,
        unit(p.map((d, k) => d / size[k]) as Vec3), tone);
    };
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 16; j++) {
        vertex(i, j); vertex(i + 1, j); vertex(i + 1, j + 1);
        vertex(i, j); vertex(i + 1, j + 1); vertex(i, j + 1);
      }
    }
  }

  carved(outline: Vec2[], depth: number, center: Vec2, inset = .1): void {
    const ring = (scale: number, z: number): Vec3[] =>
      outline.map(([x, y]) => [center[0] + (x - center[0]) * scale, center[1] + (y - center[1]) * scale, z]);
    const a = ring(1, depth * .73), b = ring(1 - inset, depth);
    const c = ring(1, -depth * .73), d = ring(1 - inset, -depth);
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      this.panel(a[i], a[j], b[j], b[i]);
      this.panel(c[i], c[j], a[j], a[i], .94);
      this.panel(d[i], d[j], c[j], c[i]);
    }
    for (const [i, j, k] of ears(outline)) {
      this.triangle(b[i], b[j], b[k]);
      this.triangle(d[k], d[j], d[i]);
    }
  }
}

// The concave horse and cross outlines need caps that leave their silhouettes intact.
function ears(outline: Vec2[]): number[][] {
  const turn = ([ax, ay]: Vec2, [bx, by]: Vec2, [cx, cy]: Vec2) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const ring = outline.map((_, i) => i);
  const triangles: number[][] = [];
  while (ring.length > 3) {
    const ear = ring.findIndex((j, at) => {
      const i = ring[(at + ring.length - 1) % ring.length], k = ring[(at + 1) % ring.length];
      const [a, b, c] = [outline[i], outline[j], outline[k]];
      return turn(a, b, c) > 0 && !ring.some(n => n !== i && n !== j && n !== k &&
        turn(a, b, outline[n]) >= 0 && turn(b, c, outline[n]) >= 0 && turn(c, a, outline[n]) >= 0);
    });
    if (ear < 0) throw new Error("Invalid chess carving");
    triangles.push([ring[(ear + ring.length - 1) % ring.length], ring[ear], ring[(ear + 1) % ring.length]]);
    ring.splice(ear, 1);
  }
  triangles.push(ring);
  return triangles;
}

const base: Vec2[] = [[0, 0], [0, .30], [.026, .337], [.063, .342], [.093, .321],
  [.119, .276], [.137, .273], [.158, .29], [.182, .283], [.211, .241]];
const foot = (radius: number): Vec2[] => base.map(([y, r]) => [y, r * radius]);
export const profiles = ["pawn", "rook", "knight", "bishop", "queen", "king"] as const;
export type Profile = typeof profiles[number];

export function pieceMesh(piece: Profile): Mesh {
  const mesh = new Mesh();
  switch (piece) {
    case "pawn":
      mesh.lathe([...foot(.80), [.29, .146], [.43, .112], [.489, .118], [.515, .163], [.550, .158],
        [.569, .113], [.598, .087]]);
      mesh.bead([0, .681, 0], [.149, .151, .149]);
      break;
    case "rook":
      mesh.lathe([...foot(1), [.27, .216], [.70, .178], [.78, .193], [.81, .251], [.85, .270],
        [.971, .270], [.989, .257], [.989, .184], [.963, .160], [.902, .155], [.899, 0]]);
      for (let i = 0; i < 6; i++) {
        const a = tau * i / 6, b = a + .63;
        const tooth = (y: number, inner: number, outer: number, inset: number) =>
          [point(inner, y, a + inset), point(outer, y, a + inset), point(outer, y, b - inset),
            point(inner, y, b - inset)] as const;
        const lower = tooth(.964, .165, .273, 0);
        const upper = tooth(1.119, .169, .266, 0);
        const top = tooth(1.141, .186, .252, .045);
        mesh.panel(...top);
        for (let j = 0; j < 4; j++) {
          const k = (j + 1) % 4;
          mesh.panel(lower[k], lower[j], upper[j], upper[k]);
          mesh.panel(upper[k], upper[j], top[j], top[k]);
        }
      }
      break;
    case "knight":
      mesh.lathe([...foot(.98), [.231, .224], [.265, .235], [.303, .227], [.328, .206], [.33, 0]]);
      mesh.carved([[-.22, .29], [.21, .29], [.276, .46], [.255, .76], [.204, .97], [.107, 1.125],
        [.043, 1.294], [-.043, 1.159], [-.16, 1.137], [-.223, 1.034], [-.366, .909],
        [-.409, .808], [-.365, .729], [-.254, .713], [-.107, .777], [-.056, .677],
        [-.112, .534], [-.207, .418]], .151, [-.04, .75]);
      for (const side of [-1, 1]) {
        mesh.bead([-.141, 1.012, side * .15], [.034, .026, .012], .44);
        mesh.bead([-.329, .815, side * .14], [.029, .021, .011], .55);
      }
      break;
    case "bishop":
      mesh.lathe([...foot(.96), [.269, .187], [.412, .111], [.64, .095], [.724, .133], [.757, .188],
        [.800, .202], [.826, .144], [.857, .121], [.893, .168], [.931, .180], [.965, .181],
        [1.01, .173], [1.05, .159], [1.09, .140], [1.13, .116], [1.174, .081], [1.214, .040],
        [1.23, .024]], 48, (angle, y) => {
        const a = angle > Math.PI ? angle - tau : angle;
        return Math.max(0, 1 - Math.abs(a - (y - 1.03) * 7 - .09) / .31) *
          Math.max(0, 1 - Math.abs(y - 1.045) / .127);
      });
      mesh.bead([0, 1.245, 0], [.061, .061, .061]);
      break;
    case "queen":
      mesh.lathe([...foot(1.03), [.27, .193], [.43, .117], [.69, .100], [.823, .133], [.85, .192],
        [.889, .204], [.917, .164], [.96, .143], [1.01, .151], [1.125, .235], [1.146, .239],
        [1.163, .210], [1.15, .16], [1.076, .105], [1.084, .083], [1.316, .063]]);
      for (let i = 0; i < 8; i++) {
        const a = tau * i / 8;
        const l = point(.230, 1.133, a - .36), r = point(.230, 1.133, a + .36);
        const peak = point(.252, 1.314, a), inside = point(.177, 1.152, a);
        mesh.triangle(l, r, peak);
        mesh.triangle(r, inside, peak, .88);
        mesh.triangle(inside, l, peak, .88);
        mesh.bead(peak, [.035, .043, .035], .96);
      }
      mesh.bead([0, 1.355, 0], [.089, .087, .089]);
      break;
    case "king":
      mesh.lathe([...foot(1.09), [.258, .21], [.38, .151], [.67, .112], [.823, .143], [.862, .197],
        [.905, .224], [.937, .214], [.964, .162], [1.003, .168], [1.071, .218],
        [1.127, .213], [1.173, .157], [1.214, .083], [1.242, .053], [1.251, 0]]);
      mesh.carved([[-.062, 1.18], [.062, 1.18], [.062, 1.35], [.207, 1.35], [.207, 1.466],
        [.062, 1.466], [.062, 1.597], [-.062, 1.597], [-.062, 1.466], [-.207, 1.466],
        [-.207, 1.35], [-.062, 1.35]], .068, [0, 1.40], .07);
      break;
  }
  return mesh;
}

export function engraving(): Mesh {
  const mesh = new Mesh();
  const lines = [
    ["15 12 21 41 52 55", "13 53"], ["10 15 45 53 41 11"], ["51 21 12 14 25 55"], ["50 55", "54 45 25 14 12 21 51"],
    ["55 25 14 12 21 42 53 13"], ["50 30 21 25", "11 45"], ["51 21 12 14 25 55 57 47 17"], ["10 15", "12 31 42 45"],
    ["20 31 35", "15 55"], ["11 20 40 51 52 15 55"], ["10 50 53 33", "52 54 45 15"], ["40 14 54", "40 45"],
    ["50 10 12 42 53 54 45 15"], ["50 20 11 14 25 45 54 53 42 12"], ["10 50 25"], ["21 40 51 52 14 15 55 54 12 11 21"],
  ];
  lines.forEach((paths, i) => {
    const x = i < 8 ? i - 3.5 : -4.25;
    const z = i < 8 ? 4.24 : 11.5 - i;
    for (const path of paths) {
      const points = path.split(" ").map(p => [x + (Number(p[0]) - 3) * .045, z + (Number(p[1]) - 2.5) * .055] as Vec2);
      for (let j = 1; j < points.length; j++) {
        const [ax, az] = points[j - 1], [bx, bz] = points[j];
        const n = unit([az - bz, 0, bx - ax]);
        const dx = n[0] * .012, dz = n[2] * .012;
        mesh.panel([ax - dx, .008, az - dz], [ax + dx, .008, az + dz],
          [bx + dx, .008, bz + dz], [bx - dx, .008, bz - dz]);
      }
    }
  });
  return mesh;
}
