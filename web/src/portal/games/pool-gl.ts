import { poolPockets, type PoolBall, type PoolPoint } from "./pool-types";

type Vec = [number, number, number];
export const ballRadius = .022;
export const viewWidth = 2.45;
export const viewHeight = 1.15;
const yaw = .075;
const c = Math.cos(yaw), s = Math.sin(yaw);
const tilt = .72, lift = Math.sqrt(1 - tilt * tilt);

export function project(x: number, y: number, z: number, flat: boolean): PoolPoint {
  const u = x - 1, v = y - .5;
  return flat ? { x: u, y: v * .86 } : { x: c * u + s * v, y: tilt * (c * v - s * u) - lift * z - .023 };
}

export function unproject(x: number, y: number, z: number, flat: boolean): PoolPoint {
  if (flat) return { x: 1 + x, y: .5 + y / .86 };
  const v = (y + lift * z + .023) / tilt;
  return { x: 1 + c * x - s * v, y: .5 + s * x + c * v };
}

const colors = ["#eee1c5", "#e7b749", "#3f77bd", "#c64d43", "#805aa2", "#db7841", "#429b73", "#9d3e4d", "#263031"];
export const ballColor = (id: number) => colors[id < 9 ? id : id - 8];
const rgb = (color: string): Vec => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255) as Vec;
const ballColors = Array.from({ length: 16 }, (_, id) => rgb(ballColor(id)));
const zUp: Vec = [0, 0, 1];

const vertex = `#version 300 es
layout(location=0) in vec3 p;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 color;
uniform vec3 move;
out vec3 local, point, n, tone;
void main() {
  local = p; point = p + move; n = normal; tone = color;
  vec3 q = point - vec3(1., .5, 0.);
  float v = ${c} * q.y - ${s} * q.x;
  gl_Position = vec4((${c} * q.x + ${s} * q.y) / ${viewWidth / 2},
    (${lift} * q.z - ${tilt} * v + .023) / ${viewHeight / 2}, -${lift} * v - ${tilt} * q.z, 1.);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 local, point, n, tone;
uniform vec3 tint;
uniform int material;
out vec4 outColor;
void main() {
  vec3 norm = normalize(n);
  vec3 light = normalize(vec3(-.5, -.43, 1.));
  float diffuse = max(dot(norm, light), 0.);
  if (material == 3) {
    float falloff = 1. - smoothstep(.16, 1., length(local.xy / vec2(.036, .029)));
    outColor = vec4(.022, .047, .035, .66 * falloff);
    return;
  }
  if (material > 0) {
    vec3 ivory = vec3(.94, .88, .75);
    float stripe = smoothstep(.40, .49, abs(dot(norm, vec3(.13, .80, -.32))));
    vec3 base = material == 2 ? mix(tint, ivory, stripe) : tint;
    vec3 eye = normalize(vec3(-.05, .69, .72));
    float sheen = pow(max(dot(norm, normalize(light + eye)), 0.), 25.);
    outColor = vec4(base * (.49 + .50 * diffuse) + vec3(.33, .29, .21) * sheen, 1.);
    return;
  }
  float grain = fract(sin(dot(floor(point.xy * 630.), vec2(12.9898, 78.233))) * 43758.5453) - .5;
  float wash = 1.04 - .27 * distance(point.xy, vec2(.8, .39));
  outColor = vec4(tone * ((.61 + .43 * diffuse) * wash + .12 * grain), 1.);
}`;

class Mesh {
  readonly data: number[] = [];

  triangle(a: Vec, b: Vec, c: Vec, color: Vec, normals?: [Vec, Vec, Vec]): void {
    if (!normals) {
      const u = b.map((n, i) => n - a[i]), v = c.map((n, i) => n - a[i]);
      const n: Vec = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      normals = [n, n, n];
    }
    [a, b, c].forEach((p, i) => this.data.push(...p, ...normals[i], ...color));
  }

  prism(outline: PoolPoint[], low: number, high: number, top: string, side = top): void {
    const upper: Vec[] = outline.map(p => [p.x, p.y, high]);
    const lower: Vec[] = outline.map(p => [p.x, p.y, low]);
    const face = rgb(top), edge = rgb(side);
    for (let i = 1; i < upper.length - 1; i++) this.triangle(upper[0], upper[i], upper[i + 1], face);
    for (let i = 0; i < upper.length; i++) {
      const j = (i + 1) % upper.length;
      this.triangle(lower[i], lower[j], upper[j], edge);
      this.triangle(lower[i], upper[j], upper[i], edge);
    }
  }

  disk(x: number, y: number, z: number, rx: number, ry: number, tone: string): void {
    const face = rgb(tone);
    const rim = (i: number): Vec => [x + rx * Math.cos(i * Math.PI / 16), y + ry * Math.sin(i * Math.PI / 16), z];
    for (let i = 0; i < 32; i++) this.triangle([x, y, z], rim(i), rim(i + 1), face);
  }
}

function outline(x: number, y: number, w: number, h: number, cut: number): PoolPoint[] {
  return [
    { x: x + cut, y }, { x: x + w - cut, y }, { x: x + w, y: y + cut }, { x: x + w, y: y + h - cut },
    { x: x + w - cut, y: y + h }, { x: x + cut, y: y + h }, { x, y: y + h - cut }, { x, y: y + cut },
  ];
}

function tableMesh(): Mesh {
  const mesh = new Mesh();
  const cabinet = outline(-.115, -.116, 2.23, 1.232, .064);
  mesh.prism(cabinet, -.153, -.102, "#5e3827", "#502f23");
  mesh.prism(cabinet, -.101, -.094, "#c69b65");
  mesh.prism(cabinet, -.093, -.014, "#7e5138", "#70452f");
  mesh.prism(outline(-.024, -.023, 2.048, 1.046, .044), -.017, 0, "#38745c");
  mesh.prism(outline(.5, .012, .0028, .976, .001), 0, .0003, "#528f72");
  mesh.disk(1.48, .5, .0004, .0054, .0054, "#9aab79");

  for (const [a, b] of [[.073, .93], [1.07, 1.927]]) {
    for (const near of [0, 1]) {
      const m = near ? 1 : -1;
      const band = (v: number, inner: number, trim: number) => {
        const points = [{ x: a, y: near + m * v }, { x: b, y: near + m * v },
          { x: b - trim, y: near + m * inner }, { x: a + trim, y: near + m * inner }];
        return near ? points.reverse() : points;
      };
      mesh.prism(band(.116, .039, .015), -.015, .048, "#976540", "#634029");
      mesh.prism(band(.046, .006, .026), 0, .033, "#23553e", "#173e32");
      mesh.prism(band(.037, .017, .011), .032, .039, "#45795a", "#234b39");
      for (let i = 1; i < 4; i++) mesh.disk(a + (b - a) * i / 4, near + m * .079, .049, .008, .005, "#dbbd81");
    }
  }
  for (const side of [0, 2]) {
    const m = side === 0 ? -1 : 1;
    const band = (v: number, inner: number, trim: number) => {
      const points = [{ x: side + m * v, y: .075 }, { x: side + m * inner, y: .075 + trim },
        { x: side + m * inner, y: .925 - trim }, { x: side + m * v, y: .925 }];
      return m > 0 ? points.reverse() : points;
    };
    mesh.prism(band(.115, .039, .02), -.015, .048, "#8c5a39", "#634029");
    mesh.prism(band(.043, .006, .033), 0, .033, "#23553e", "#173e32");
    mesh.prism(band(.037, .017, .011), .032, .039, "#45795a", "#234b39");
    for (const y of [.25, .5, .75]) mesh.disk(side + m * .079, y, .049, .005, .008, "#dbbd81");
  }
  for (const { x, y } of poolPockets) {
    mesh.disk(x, y, .005, .065, .065, "#604a35");
    mesh.disk(x, y, .006, .055, .054, "#21342b");
    mesh.disk(x, y, .007, .045, .045, "#0e1a15");
  }
  return mesh;
}

function sphereMesh(): Mesh {
  const mesh = new Mesh();
  const white = ballColors[0];
  const point = (r: number, c: number): Vec => {
    const latitude = r * Math.PI / 16, longitude = c * Math.PI / 14;
    return [Math.sin(latitude) * Math.cos(longitude), Math.sin(latitude) * Math.sin(longitude), Math.cos(latitude)];
  };
  const tri = (a: Vec, b: Vec, c: Vec) => {
    const scale = (p: Vec) => p.map(n => n * ballRadius) as Vec;
    mesh.triangle(scale(a), scale(b), scale(c), white, [a, b, c]);
  };
  for (let row = 0; row < 16; row++) for (let col = 0; col < 28; col++) {
    const a = point(row, col), b = point(row + 1, col), c = point(row + 1, col + 1), d = point(row, col + 1);
    if (row > 0) tri(a, b, d);
    if (row < 15) tri(b, c, d);
  }
  return mesh;
}

function programFor(gl: WebGL2RenderingContext): WebGLProgram | undefined {
  const program = gl.createProgram();
  if (!program) return;
  for (const [stage, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(stage);
    if (!shader) { gl.deleteProgram(program); return; }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    const ready = gl.getShaderParameter(shader, gl.COMPILE_STATUS);
    if (ready) gl.attachShader(program, shader);
    gl.deleteShader(shader);
    if (!ready) { gl.deleteProgram(program); return; }
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
}

export function poolRenderer(canvas: HTMLCanvasElement) {
  let gl: WebGL2RenderingContext | null;
  try { gl = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" }); }
  catch { return; }
  if (!gl) return;
  const ctx = gl;
  const program = programFor(ctx);
  if (!program) return;
  const shadowMesh = new Mesh();
  shadowMesh.disk(0, 0, 0, .036, .029, "#000000");
  const meshes = [tableMesh(), sphereMesh(), shadowMesh].map(({ data }) => {
    const vao = ctx.createVertexArray(), buffer = ctx.createBuffer();
    ctx.bindVertexArray(vao);
    ctx.bindBuffer(ctx.ARRAY_BUFFER, buffer);
    ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array(data), ctx.STATIC_DRAW);
    for (let i = 0; i < 3; i++) {
      ctx.enableVertexAttribArray(i);
      ctx.vertexAttribPointer(i, 3, ctx.FLOAT, false, 36, i * 12);
    }
    return { vao, buffer, length: data.length / 9 };
  });
  const [table, sphere, shadow] = meshes;
  const move = ctx.getUniformLocation(program, "move"), tint = ctx.getUniformLocation(program, "tint");
  const material = ctx.getUniformLocation(program, "material");
  ctx.useProgram(program);
  ctx.enable(ctx.DEPTH_TEST);
  ctx.enable(ctx.BLEND);
  ctx.blendFuncSeparate(ctx.SRC_ALPHA, ctx.ONE_MINUS_SRC_ALPHA, ctx.ONE, ctx.ONE_MINUS_SRC_ALPHA);
  return {
    draw(balls: PoolBall[]) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.round(canvas.clientWidth * dpr), height = Math.round(canvas.clientHeight * dpr);
      if (!width || !height) return;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width; canvas.height = height;
      }
      ctx.viewport(0, 0, width, height);
      ctx.clear(ctx.COLOR_BUFFER_BIT | ctx.DEPTH_BUFFER_BIT);
      ctx.uniform3f(move, 0, 0, 0);
      ctx.uniform1i(material, 0);
      ctx.bindVertexArray(table.vao);
      ctx.drawArrays(ctx.TRIANGLES, 0, table.length);
      ctx.depthMask(false);
      ctx.uniform1i(material, 3);
      ctx.bindVertexArray(shadow.vao);
      for (const ball of balls) {
        ctx.uniform3f(move, ball.x + .010, ball.y + .009, .001);
        ctx.drawArrays(ctx.TRIANGLES, 0, shadow.length);
      }
      ctx.depthMask(true);
      ctx.bindVertexArray(sphere.vao);
      for (const ball of balls) {
        ctx.uniform1i(material, ball.id > 8 ? 2 : 1);
        ctx.uniform3fv(tint, ballColors[ball.id]);
        ctx.uniform3f(move, ball.x, ball.y, ballRadius);
        ctx.drawArrays(ctx.TRIANGLES, 0, sphere.length);
      }
    },
    destroy() {
      for (const { vao, buffer } of meshes) { ctx.deleteVertexArray(vao); ctx.deleteBuffer(buffer); }
      ctx.deleteProgram(program);
    },
  };
}
