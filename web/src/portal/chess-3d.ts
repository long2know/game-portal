import type { ChessCell } from "./chess-presentation";
import { cross, dot, engraving, Mesh, pieceMesh, profiles, subtract, unit } from "./chess-mesh";
import type { Profile, Vec3 } from "./chess-mesh";

type Color = [number, number, number, number];
type Range = { first: number; count: number };
type Surface = { range: Range; color: Color; grain: number; gloss: number };
export type ChessScene = {
  draw(cells: readonly ChessCell[]): void;
  pick(clientX: number, clientY: number, cells: readonly ChessCell[]): string | undefined;
  destroy(): void;
};

const eye: Vec3 = [1.68, 13.3, 15.2];
const forward = unit(subtract([-.16, -.25, .04], eye));
const right = unit(cross(forward, [0, 1, 0]));
const up = cross(right, forward);
const lensY = .235;
const stride = 7;

const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in float tone;
uniform mat4 camera;
uniform vec3 offset;
uniform float turn;
out vec3 world;
out vec3 surfaceNormal;
out float tint;
void main() {
  vec3 axis = vec3(turn, 1.0, turn);
  world = position * axis + offset;
  surfaceNormal = normal * axis;
  tint = tone;
  gl_Position = camera * vec4(world, 1.0);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 world;
in vec3 surfaceNormal;
in float tint;
uniform vec3 eye;
uniform vec4 pigment;
uniform vec2 finish;
out vec4 color;
void main() {
  if (pigment.a < 1.0) {
    color = vec4(pigment.rgb, tint * tint * pigment.a);
    return;
  }
  vec3 n = normalize(surfaceNormal);
  vec3 light = normalize(vec3(-0.57, 0.82, 0.43));
  vec3 view = normalize(eye - world);
  float l = max(0.0, dot(n, light));
  float highlight = pow(max(0.0, dot(n, normalize(light + view))), 32.0) * finish.y;
  float bounce = pow(1.0 - clamp(dot(view, n), 0.0, 1.0), 3.0) * finish.y * 0.29;
  float fiber = world.z * 81.0 + world.y * 56.0 + 1.8 * sin(world.x * 2.1 + world.z * 3.4);
  float grain = 1.0 + finish.x * (sin(fiber) * 0.38 + sin(fiber * 0.31 + world.x * 0.8) * 0.62);
  vec3 base = pigment.rgb * tint * grain * (0.53 + 0.46 * l + 0.11 * max(0.0, n.y));
  color = vec4(base + (highlight + bounce) * vec3(1.0, 0.91, 0.72), 1.0);
}`;

const rgb = (ink: number, alpha = 1): Color => [(ink >> 16) / 255, ((ink >> 8) & 255) / 255, (ink & 255) / 255, alpha];
const bone = rgb(0xeed8ac);
const inkstone = rgb(0x374840);
const shadow = rgb(0x161b16, .64);

function makeGeometry() {
  const data: number[] = [];
  const add = (mesh: Mesh): Range => {
    const first = data.length / stride;
    data.push(...mesh.vertices);
    return { first, count: mesh.vertices.length / stride };
  };
  const surface = (mesh: Mesh, ink: number, grain = 0, gloss = 0): Surface =>
    ({ range: add(mesh), color: rgb(ink), grain, gloss });
  const build = (draw: (mesh: Mesh) => void) => {
    const mesh = new Mesh();
    draw(mesh);
    return mesh;
  };
  const rail = (outer: number, base: number, inner: number, top: number, ink: number, grain = .12) =>
    surface(build(mesh => mesh.rail(outer, base, inner, top)), ink, grain, .035);
  const timber = [
    rail(4.44, -.394, 4.52, -.342, 0x4f3022),
    rail(4.52, -.342, 4.55, -.292, 0x81573b),
    rail(4.55, -.292, 4.55, -.254, 0xb07c50),
    rail(4.55, -.254, 4.55, -.126, 0x694633),
    rail(4.55, -.126, 4.49, -.039, 0x9b6e4a),
    rail(4.49, -.039, 4.42, 0, 0xc49965),
    rail(4.42, 0, 4.10, 0, 0x795439),
    rail(4.10, 0, 4.065, 0, 0xc99d62, .02),
    rail(4.065, 0, 4.015, 0, 0x533c2a),
    rail(4.015, 0, 4, 0, 0xb68b58, .02),
    surface(engraving(), 0xe7d2a2),
  ];
  const tiles = [0xe2cca0, 0x829779].map((ink, parity) => surface(build(mesh => {
    for (let row = 0; row < 8; row++) {
      for (let column = 0; column < 8; column++) {
        if ((row + column) % 2 !== parity) continue;
        const x = column - 4, z = row - 4, tone = 1 - ((row * 13 + column * 7) % 5) * .014;
        mesh.rect(x, z, 1, 1, -.002, .79);
        mesh.rect(x + .012, z + .012, .976, .976, 0, tone);
      }
    }
  }), ink, .028, .022));
  const disc = (inside: number, outside: number, y: number, stretch = 1, dx = 0, dz = 0, fade = false) =>
    build(mesh => mesh.disc(inside, outside, y, stretch, dx, dz, fade));
  const corners = (inset: number, length: number, width: number, y: number, all: boolean) => build(mesh => {
    for (const [x, z] of [[-1, 1], [1, -1], ...(all ? [[1, 1], [-1, -1]] : [])]) {
      const a = x < 0 ? -inset : inset - width, b = z < 0 ? -inset : inset - width;
      mesh.rect(a, z < 0 ? b : b + width - length, width, length, y);
      mesh.rect(x < 0 ? a : a + width - length, b, length, width, y);
    }
  });
  const selected = [
    surface(build(mesh => mesh.rail(.484, .005, .391, .005)), 0x353224),
    surface(build(mesh => mesh.rail(.464, .008, .411, .008)), 0xffd686),
  ];
  const target = [
    surface(disc(0, .158, .005), 0x333227),
    surface(disc(0, .108, .008), 0xffdda1),
  ];
  const capture = [
    surface(disc(.37, .474, .005), 0x333227),
    surface(disc(.393, .451, .008), 0xffdda1),
  ];
  const last = [
    surface(corners(.393, .22, .070, .009, false), 0x3c382c),
    surface(corners(.380, .19, .035, .012, false), 0xf3c979),
  ];
  const focus = [
    surface(corners(.493, .20, .068, .013, true), 0x263e34),
    surface(corners(.480, .177, .038, .016, true), 0xf7ffdf),
  ];
  const floor = add(disc(2.4, 4.9, -.40, 1.17, .30, .32, true));
  const cast = add(disc(0, .42, .0024, 1.48, .25, -.15, true));
  const contact = add(disc(0, .44, .0026, 1, 0, 0, true));
  const pieces = Object.fromEntries(profiles.map(piece => [piece, add(pieceMesh(piece))])) as Record<Profile, Range>;
  return { data: new Float32Array(data), tiles, timber, selected, target, capture, last, focus, floor, cast, contact, pieces };
}

let geometry: ReturnType<typeof makeGeometry> | undefined;

function programFor(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram();
  if (!program) throw new Error("Missing chess shader program");
  try {
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind);
      if (!shader) throw new Error("Missing chess shader");
      try {
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "Chess shader failed");
        gl.attachShader(program, shader);
      } finally { gl.deleteShader(shader); }
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Chess shader link failed");
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  }
}

function camera(lensX: number): Float32Array {
  const x = right.map(v => v / lensX) as Vec3;
  const y = up.map(v => v / lensY) as Vec3;
  const z = forward.map(v => v * (60.5 / 59.5)) as Vec3;
  return new Float32Array([
    x[0], y[0], z[0], forward[0],
    x[1], y[1], z[1], forward[1],
    x[2], y[2], z[2], forward[2],
    -dot(x, eye), -dot(y, eye), -dot(z, eye) - 60 / 59.5, -dot(forward, eye),
  ]);
}

function direction(cell: ChessCell): number { return cell.owner === 1 && cell.piece === "knight" ? -1 : 1; }
function occupied(cell: ChessCell): cell is ChessCell & { piece: Profile; owner: number } {
  return cell.owner !== null && profiles.includes(cell.piece as Profile);
}

// Test the same model triangles the depth buffer sees, before the board plane.
function intersect(data: Float32Array, range: Range, from: Vec3, ray: Vec3, nearest: number): number {
  const top = (1.61 - from[1]) / ray[1];
  const bottom = Math.min(-from[1] / ray[1], nearest);
  if (bottom < top || [0, 2].some(axis => {
    const a = from[axis] + ray[axis] * top, b = from[axis] + ray[axis] * bottom;
    return Math.min(a, b) > .43 || Math.max(a, b) < -.43;
  })) return nearest;
  const position = (i: number): Vec3 => [data[i], data[i + 1], data[i + 2]];
  for (let i = range.first * stride; i < (range.first + range.count) * stride; i += stride * 3) {
    const a = position(i), ab = subtract(position(i + stride), a), ac = subtract(position(i + stride * 2), a);
    const p = cross(ray, ac), det = dot(ab, p);
    if (Math.abs(det) < 1e-8) continue;
    const s = subtract(from, a), u = dot(s, p) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(s, ab), v = dot(ray, q) / det;
    if (v < 0 || u + v > 1) continue;
    const depth = dot(ac, q) / det;
    if (depth > 0 && depth < nearest) nearest = depth;
  }
  return nearest;
}

export function createChess3D(canvas: HTMLCanvasElement): ChessScene {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
  if (!gl) throw new Error("WebGL2 is unavailable");
  let program: WebGLProgram | undefined;
  let buffer: WebGLBuffer | null = null;
  const destroy = () => {
    if (program) gl.deleteProgram(program);
    gl.deleteBuffer(buffer);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  try {
    const model = geometry ??= makeGeometry();
    program = programFor(gl);
    const uniform = (name: string) => gl.getUniformLocation(program!, name);
    const projection = uniform("camera"), offset = uniform("offset"), turn = uniform("turn");
    const pigment = uniform("pigment"), finish = uniform("finish");
    buffer = gl.createBuffer();
    if (!buffer) throw new Error("Missing chess geometry buffer");
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, model.data, gl.STATIC_DRAW);
    if (gl.getError() !== gl.NO_ERROR) throw new Error("Couldn’t load chess geometry");
    for (const [at, size, byte] of [[0, 3, 0], [1, 3, 12], [2, 1, 24]]) {
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride * 4, byte);
    }
    gl.useProgram(program);
    gl.uniform3fv(uniform("eye"), eye);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const paint = ({ first, count }: Range, color: Color, grain = 0, gloss = 0) => {
      gl.uniform4fv(pigment, color);
      gl.uniform2f(finish, grain, gloss);
      gl.drawArrays(gl.TRIANGLES, first, count);
    };
    const surface = ({ range, color, grain, gloss }: Surface) => paint(range, color, grain, gloss);
    const place = (cell: ChessCell) => gl.uniform3f(offset, cell.column - 3.5, 0, cell.row - 3.5);
    let lensX = lensY;
    return {
      draw(cells) {
        if (gl.isContextLost()) throw new Error("Chess context lost");
        const { width, height } = canvas.getBoundingClientRect();
        if (!width || !height) return;
        const dpr = Math.min(devicePixelRatio || 1, 2);
        const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        lensX = lensY * width / height;
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.uniformMatrix4fv(projection, false, camera(lensX));
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform3f(offset, 0, 0, 0);
        gl.uniform1f(turn, 1);
        gl.enable(gl.BLEND);
        gl.depthMask(false);
        paint(model.floor, shadow);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        model.timber.forEach(surface);
        model.tiles.forEach(surface);
        const pieces = cells.filter(occupied);
        gl.enable(gl.BLEND);
        gl.depthMask(false);
        for (const cell of pieces) {
          place(cell);
          paint(model.cast, shadow);
          paint(model.contact, shadow);
        }
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        for (const cell of cells) {
          place(cell);
          if (cell.selected) model.selected.forEach(surface);
          if (cell.last) model.last.forEach(surface);
          if (cell.target) (cell.owner === null ? model.target : model.capture).forEach(surface);
          if (cell.focused) model.focus.forEach(surface);
        }
        for (const cell of pieces) {
          place(cell);
          gl.uniform1f(turn, direction(cell));
          paint(model.pieces[cell.piece], cell.owner === 0 ? bone : inkstone, 0, cell.owner === 0 ? .14 : .27);
        }
      },
      pick(clientX, clientY, cells) {
        const { left, top, width, height } = canvas.getBoundingClientRect();
        const x = (2 * (clientX - left) / width - 1) * lensX;
        const y = (1 - 2 * (clientY - top) / height) * lensY;
        const ray = forward.map((v, i) => v + right[i] * x + up[i] * y) as Vec3;
        if (ray[1] >= 0 || !width || !height) return;
        const floor = -eye[1] / ray[1];
        let nearest = floor;
        let raised: string | undefined;
        for (const cell of cells) {
          if (!occupied(cell)) continue;
          const sign = direction(cell);
          const from: Vec3 = [(eye[0] - cell.column + 3.5) * sign, eye[1], (eye[2] - cell.row + 3.5) * sign];
          const depth = intersect(model.data, model.pieces[cell.piece], from, [ray[0] * sign, ray[1], ray[2] * sign], nearest);
          if (depth < nearest) { nearest = depth; raised = cell.id; }
        }
        if (raised !== undefined) return raised;
        const column = Math.floor(eye[0] + ray[0] * floor + 4), row = Math.floor(eye[2] + ray[2] * floor + 4);
        return cells.find(cell => cell.column === column && cell.row === row)?.id;
      },
      destroy,
    };
  } catch (error) {
    destroy();
    throw error;
  }
}
