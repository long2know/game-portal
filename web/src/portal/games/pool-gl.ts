import {
  ballRadius, defaultPoolCamera, keyPosition, makePoolLightMatrix, makePoolView, poolSight,
  type PoolCamera, type PoolRenderAim,
} from "./pool-camera";
import { makePoolMeshes, paint, rgb } from "./pool-mesh";
import { upright, type PoolOrientations } from "./pool-roll";
import type { PoolBall, PoolPoint } from "./pool-types";

export { ballRadius, defaultPoolCamera, viewHeight, viewWidth } from "./pool-camera";
export type { PoolCamera, PoolCameraMode, PoolProjection } from "./pool-camera";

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
const ballColors = Array.from({ length: 16 }, (_, id) => rgb(ballColor(id)));
const size = 1024;
const capacity = 16;
const instanceStride = 10;
const markSize = 32;

// Original rounded numerals on a 4×6 stroke grid; "/" lifts the pen.
const digits = [
  "10 30 41 45 36 16 05 01 10", "02 20 26/06 46", "01 10 30 41 42 04 06 46",
  "01 10 30 41 42 33 23/33 44 45 36 16 05", "30 04 44/36 30", "40 00 03 33 44 45 36 16 05",
  "41 30 10 02 05 16 36 45 44 33 03", "00 40 16", "10 30 41 42 33 13 02 01 10/13 04 05 16 36 45 44 33",
  "43 13 02 01 10 30 41 44 36 16 05",
];

function numeralMasks(): Uint8Array {
  const layer = markSize * markSize;
  const pixels = new Uint8Array(layer * capacity);
  for (let id = 1; id < capacity; id++) {
    const label = String(id), pair = label.length > 1;
    const sx = pair ? 2.4 : 3.8, sy = pair ? 3.1 : 3.5, spacing = pair ? 12.5 : 0;
    const left = (markSize - (4 * sx + spacing)) / 2, top = (markSize - 6 * sy) / 2;
    [...label].forEach((digit, i) => {
      for (const stroke of digits[Number(digit)].split("/")) {
        const points = stroke.split(" ").map(p => [left + spacing * i + sx * Number(p[0]), top + sy * Number(p[1])]);
        for (let j = 1; j < points.length; j++) {
          const [x, y] = points[j - 1], dx = points[j][0] - x, dy = points[j][1] - y;
          const length2 = dx * dx + dy * dy, width = pair ? 1.96 : 2.16;
          for (let v = 0; v < markSize; v++) for (let u = 0; u < markSize; u++) {
            const a = u + .5 - x, b = v + .5 - y;
            const t = Math.max(0, Math.min(1, (a * dx + b * dy) / length2));
            const alpha = Math.max(0, Math.min(1, width - Math.hypot(a - t * dx, b - t * dy)));
            const index = id * layer + v * markSize + u;
            pixels[index] = Math.max(pixels[index], Math.round(255 * alpha));
          }
        }
      }
    });
  }
  return pixels;
}

const vertices = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 color;
layout(location=3) in float finish;
layout(location=4) in vec2 ballCenter;
layout(location=5) in vec4 ballPaint;
layout(location=6) in vec4 ballOrientation;
uniform int model;
uniform vec3 move;
uniform vec4 turn;
vec3 cueTurn(vec3 p) {
  vec3 q = vec3(turn.z * p.x + turn.w * p.z, p.y, turn.z * p.z - turn.w * p.x);
  return vec3(turn.x * q.x - turn.y * q.y, turn.y * q.x + turn.x * q.y, q.z);
}
vec3 worldPosition() {
  if (model == 1) return position + vec3(ballCenter, ${ballRadius});
  if (model == 2) return cueTurn(position) + move;
  return position;
}`;

const vertex = `${vertices}
uniform mat4 viewSpace, lightSpace;
out vec3 local, point, n;
out vec4 lightClip;
flat out vec3 tone;
flat out int surface;
flat out int ballId;
flat out vec4 orientation;
void main() {
  local = position;
  point = worldPosition();
  n = model == 2 ? cueTurn(normal) : normal;
  tone = model == 1 ? ballPaint.rgb : color;
  ballId = int(ballPaint.w);
  surface = model == 1 ? (ballId > 8 ? ${paint.stripe} : ${paint.ball}) : int(finish);
  orientation = ballOrientation;
  lightClip = lightSpace * vec4(point, 1.);
  gl_Position = viewSpace * vec4(point, 1.);
}`;

const depthVertex = `${vertices}
uniform mat4 lightSpace;
void main() { gl_Position = lightSpace * vec4(worldPosition(), 1.); }`;

const depthFragment = `#version 300 es
precision mediump float;
void main() {}`;

const fragment = `#version 300 es
precision highp float;
precision highp int;
in vec3 local, point, n;
in vec4 lightClip;
flat in vec3 tone;
flat in int surface;
flat in int ballId;
flat in vec4 orientation;
uniform vec3 eye;
uniform highp sampler2DShadow shadowMap;
uniform highp sampler2DArray numerals;
out vec4 outColor;
const vec3 key = vec3(${keyPosition.join(",")});
const vec3 warm = vec3(1., .93, .77);
const vec3 fill = vec3(.50, .69, .66);
const vec3 rimLight = vec3(.34, .82, .46);
const vec3 room = vec3(.119, .151, .136);

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise2(vec2 uv) {
  vec2 i = floor(uv), f = fract(uv);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x),
    mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
}
float visibility(float lambert) {
  vec3 uvz = lightClip.xyz * .5 + .5;
  if (any(lessThan(uvz, vec3(.002))) || any(greaterThan(uvz, vec3(.998)))) return 1.;
  const float tap = 1.25 / ${size}.;
  uvz.z -= mix(.00055, .00025, lambert);
  float v = texture(shadowMap, uvz) * .32;
  v += texture(shadowMap, uvz + vec3(tap, tap, 0.)) * .17;
  v += texture(shadowMap, uvz + vec3(-tap, tap, 0.)) * .17;
  v += texture(shadowMap, uvz + vec3(tap, -tap, 0.)) * .17;
  v += texture(shadowMap, uvz + vec3(-tap, -tap, 0.)) * .17;
  return v;
}
float wood(vec2 st) {
  float cloud = noise2(st * vec2(2.4, 10.1));
  float bend = noise2(st * vec2(3.2, 4.7));
  float chain = st.y * 166. + bend * 4.9 + cloud * 2.4;
  float bands = sin(chain) * (1. - smoothstep(.3, 2.7, fwidth(chain)));
  float fibers = noise2(st * vec2(18., 580.));
  return .84 + cloud * .22 + bands * .07 + fibers * .12;
}
float fabric(vec2 st, float density) {
  vec2 fibers = vec2(st.x + st.y, st.y - st.x) * density;
  float fine = (1. - smoothstep(.35, 2.2, max(fwidth(fibers.x), fwidth(fibers.y)))) *
    (cos(fibers.x) * sin(fibers.y) * .031 + (noise2(st * 390.) - .5) * .075);
  return .983 + .039 * noise2(st * 46.) + fine;
}
float floorboard(vec2 uv) {
  float row = floor(uv.y * 5.2);
  vec2 board = vec2(uv.x * .91 + hash(vec2(row, 2.)), uv.y * 5.2);
  vec2 f = fract(board), d = min(f, 1. - f);
  vec2 aa = fwidth(board);
  float joint = min(smoothstep(.003, .008 + aa.x, d.x), smoothstep(.007, .012 + aa.y, d.y));
  return (.84 + hash(floor(board)) * .18) * mix(.81, 1., joint) * wood(uv);
}
float cap(float facing, float edge) {
  float aa = max(.003, .63 * fwidth(facing));
  return smoothstep(edge - aa, edge + aa, facing);
}
vec3 ballSurface(vec3 base) {
  // Only the material rotates. Geometry, shadows and the lighting normal stay in world space.
  vec3 v = normalize(local), q = -orientation.xyz;
  vec3 p = v + 2. * cross(q, cross(q, v) + orientation.w * v);
  if (ballId == 0) {
    float spot = max(cap(p.z, .965), cap(dot(p, vec3(-.808, .575, .129)), .979));
    spot = max(spot, cap(dot(p, vec3(.263, -.617, -.742)), .972));
    return mix(base, vec3(.62, .258, .169), spot);
  }
  if (surface == ${paint.stripe}) {
    float band = abs(dot(p, normalize(vec3(.12, .95, .29))));
    base = mix(base, vec3(.944, .910, .800), cap(band, .465));
  }
  float facing = abs(p.z);
  vec2 face = vec2(p.x * (p.z < 0. ? -1. : 1.), p.y) / 1.24 + .5;
  float ink = texture(numerals, vec3(face, float(ballId))).r;
  vec3 label = mix(vec3(.967, .923, .803), vec3(.110, .084, .062), ink);
  return mix(mix(base, vec3(.819, .744, .589), cap(facing, .782)), label, cap(facing, .820));
}
void main() {
  vec3 norm = normalize(n);
  vec3 toKey = normalize(key - point);
  vec3 toEye = normalize(eye - point);
  float lambert = max(0., dot(norm, toKey));
  float side = max(0., dot(norm, rimLight));
  float visible = visibility(lambert);
  vec3 base = tone;
  vec3 color;
  if (surface >= ${paint.ball}) {
    base = ballSurface(base);
    float reflection = max(0., dot(norm, normalize(toKey + toEye)));
    float softbox = pow(reflection, 21.);
    float polished = pow(reflection, 105.);
    float kicker = pow(max(0., dot(norm, normalize(rimLight + toEye))), 49.);
    float fresnel = pow(1. - max(0., dot(norm, toEye)), 3.);
    color = base * (.53 + .40 * lambert * (.49 + .51 * visible)) +
      warm * (.095 * softbox + .58 * polished) * (.44 + .56 * visible) + fill * (.21 * kicker + .13 * fresnel);
  } else {
    float rough = 30., glint = .035;
    float ambient = .62;
    if (surface <= ${paint.woodZ}) {
      vec2 grain = surface == ${paint.woodX} ? vec2(local.x, local.y + local.z * .73) :
        surface == ${paint.woodY} ? vec2(local.y, local.x + local.z * .73) : vec2(local.z, local.x + local.y * .76);
      base *= wood(grain);
      glint = .071;
    } else if (surface == ${paint.felt}) {
      base *= fabric(point.xy + vec2(point.z * .37), 670.);
      float edge = min(min(point.x, 2. - point.x), min(point.y, 1. - point.y));
      if (point.z < .004) base *= .82 + .18 * smoothstep(.0, .079, edge);
      ambient = .67;
      glint = .010;
    } else if (surface == ${paint.leather}) {
      base *= .91 + .14 * noise2(point.xy * 237. + point.z * 41.);
      rough = 18.;
    } else if (surface == ${paint.brass}) {
      rough = 53.;
      glint = .17;
      base *= .91 + .09 * noise2(local.xy * 158.);
    } else if (surface == ${paint.floor}) {
      base *= floorboard(point.xy);
      ambient = .51;
      glint = .020;
    } else if (surface == ${paint.rug}) {
      base *= fabric(point.xy, 510.);
      ambient = .57;
      glint = .008;
    } else if (surface == ${paint.plaster}) {
      base *= .90 + .16 * noise2(point.xy * 11. + point.z * 21.);
      glint = 0.;
    }
    float studio = exp(-.131 * dot(point.xy - vec2(.85, .44), point.xy - vec2(.85, .44)));
    float diffuse = (.24 + .19 * studio) * lambert * visible;
    float specular = glint * pow(max(0., dot(norm, normalize(toKey + toEye))), rough) * mix(.25, 1., visible);
    color = base * (ambient + diffuse) + tone * fill * side * .11 + specular * warm;
    if (surface == ${paint.lamp}) color = base * 1.21;
  }
  float fog = smoothstep(3., 9.5, length(eye - point));
  outColor = vec4(mix(color, room, .68 * fog), 1.);
}`;

function programFor(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const program = gl.createProgram();
  if (!program) throw new Error("Cannot allocate WebGL program");
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("Cannot allocate WebGL shader");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      const ready = gl.getShaderParameter(shader, gl.COMPILE_STATUS);
      const message = ready ? undefined : gl.getShaderInfoLog(shader);
      if (ready) gl.attachShader(program, shader);
      gl.deleteShader(shader);
      if (!ready) throw new Error(message || "Cannot compile Pool shaders");
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "Cannot link Pool shaders");
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  }
}

export function poolRenderer(canvas: HTMLCanvasElement) {
  let context: WebGL2RenderingContext | null;
  try { context = canvas.getContext("webgl2", { alpha: false, antialias: true, powerPreference: "low-power" }); }
  catch (error) { console.warn("Pool 3D rendering unavailable:", error); return; }
  if (!context || context.isContextLost()) return;
  const gl = context;
  const resources: (() => void)[] = [];
  const free = () => { for (const dispose of resources.splice(0).reverse()) dispose(); };
  const keep = <T>(item: T | null, dispose: (item: T) => void): T => {
    if (!item) throw new Error("Cannot allocate Pool WebGL resources");
    resources.push(() => dispose(item));
    return item;
  };
  try {
    const colorProgram = keep(programFor(gl, vertex, fragment), p => gl.deleteProgram(p));
    const shadowProgram = keep(programFor(gl, depthVertex, depthFragment), p => gl.deleteProgram(p));
    const uniforms = (p: WebGLProgram) => ({
      model: gl.getUniformLocation(p, "model"), move: gl.getUniformLocation(p, "move"), turn: gl.getUniformLocation(p, "turn"),
      view: gl.getUniformLocation(p, "viewSpace"), light: gl.getUniformLocation(p, "lightSpace"),
      eye: gl.getUniformLocation(p, "eye"), shadow: gl.getUniformLocation(p, "shadowMap"),
      numerals: gl.getUniformLocation(p, "numerals"),
    });
    const colorPass = uniforms(colorProgram), shadowPass = uniforms(shadowProgram);
    const mesh = (data: Float32Array) => {
      const vao = keep(gl.createVertexArray(), v => gl.deleteVertexArray(v));
      const buffer = keep(gl.createBuffer(), b => gl.deleteBuffer(b));
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      for (let i = 0; i < 4; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, i === 3 ? 1 : 3, gl.FLOAT, false, 40, i * 12);
      }
      return { vao, count: data.length / 10 };
    };
    const scene = makePoolMeshes();
    const room = mesh(scene.room), table = mesh(scene.table), cue = mesh(scene.cue), sphere = mesh(scene.sphere);
    const instances = keep(gl.createBuffer(), b => gl.deleteBuffer(b));
    const ballData = new Float32Array(capacity * instanceStride);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    gl.bufferData(gl.ARRAY_BUFFER, ballData.byteLength, gl.DYNAMIC_DRAW);
    for (const [i, width, offset] of [[4, 2, 0], [5, 4, 2], [6, 4, 6]]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, width, gl.FLOAT, false, instanceStride * 4, offset * 4);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);

    const atlas = keep(gl.createTexture(), t => gl.deleteTexture(t));
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, atlas);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1 + Math.log2(markSize), gl.R8, markSize, markSize, capacity);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, markSize, markSize, capacity, gl.RED, gl.UNSIGNED_BYTE, numeralMasks());
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const depth = keep(gl.createTexture(), t => gl.deleteTexture(t));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, depth);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const shadowSurface = keep(gl.createFramebuffer(), f => gl.deleteFramebuffer(f));
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowSurface);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE || gl.getError() !== gl.NO_ERROR) throw new Error("Cannot initialize Pool WebGL resources");

    const lightSpace = makePoolLightMatrix();
    gl.useProgram(colorProgram);
    gl.uniformMatrix4fv(colorPass.light, false, lightSpace);
    gl.uniform1i(colorPass.shadow, 0);
    gl.uniform1i(colorPass.numerals, 1);
    gl.useProgram(shadowProgram);
    gl.uniformMatrix4fv(shadowPass.light, false, lightSpace);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(.119, .151, .136, 1);
    gl.polygonOffset(.65, .60);

    let active = true;
    let view: ReturnType<typeof makePoolView> | undefined;
    let last: { aspect: number; camera: PoolCamera; x: number; y: number; angle: number } | undefined;
    let ballCount = 0, shadowDirty = true, cueVisible = false;
    let cueX = 0, cueY = 0, headingX = 1, headingY = 0, cuePitch = 0;
    const drawMesh = ({ vao, count }: typeof table) => {
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, count);
    };
    const drawScene = (pass: typeof colorPass, backdrop: boolean) => {
      gl.uniform1i(pass.model, 0);
      if (backdrop) drawMesh(room);
      drawMesh(table);
      if (ballCount) {
        gl.uniform1i(pass.model, 1);
        gl.bindVertexArray(sphere.vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, sphere.count, ballCount);
      }
      if (cueVisible) {
        gl.uniform1i(pass.model, 2);
        gl.uniform3f(pass.move, cueX, cueY, ballRadius + .002);
        gl.uniform4f(pass.turn, headingX, headingY, Math.cos(cuePitch), Math.sin(cuePitch));
        drawMesh(cue);
      }
    };
    const updateBalls = (balls: PoolBall[], orientations: PoolOrientations) => {
      let n = 0, dirty = false;
      for (const ball of balls) {
        const tint = ballColors[ball.id];
        if (ball.pocketed || !tint || !Number.isFinite(ball.x) || !Number.isFinite(ball.y)) continue;
        const i = n * instanceStride, x = Math.fround(ball.x), y = Math.fround(ball.y);
        const q = orientations[ball.id] ?? upright;
        const moved = ballData[i] !== x || ballData[i + 1] !== y;
        if (moved || ballData[i + 5] !== ball.id || q.some((value, j) => ballData[i + 6 + j] !== Math.fround(value))) {
          shadowDirty ||= moved;
          dirty = true;
          ballData[i] = x; ballData[i + 1] = y;
          ballData.set(tint, i + 2); ballData[i + 5] = ball.id;
          ballData.set(q, i + 6);
        }
        if (++n === capacity) break;
      }
      if (n && dirty) {
        gl.bindBuffer(gl.ARRAY_BUFFER, instances);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, ballData, 0, n * instanceStride);
      }
      shadowDirty ||= ballCount !== n;
      ballCount = n;
    };
    const updateCue = (sight: PoolRenderAim) => {
      const show = sight.visible !== false;
      shadowDirty ||= show !== cueVisible;
      cueVisible = show;
      if (!show) return;
      const dx = Math.cos(sight.angle), dy = Math.sin(sight.angle);
      const x = sight.cue.x - .027 * dx, y = sight.cue.y - .027 * dy;
      const travelX = dx > 0 ? x / dx : dx < 0 ? (x - 2) / dx : Infinity;
      const travelY = dy > 0 ? y / dy : dy < 0 ? (y - 1) / dy : Infinity;
      const pitch = Math.min(.38, Math.max(.062, Math.atan2(.043, Math.max(.06, Math.min(travelX, travelY) + .043))));
      shadowDirty ||= cueX !== x || cueY !== y || headingX !== dx || headingY !== dy || cuePitch !== pitch;
      cueX = x; cueY = y; headingX = dx; headingY = dy; cuePitch = pitch;
    };
    return {
      draw(balls: PoolBall[], orientations: PoolOrientations, camera: PoolCamera = defaultPoolCamera, aim?: PoolRenderAim) {
        if (!active || gl.isContextLost()) { view = undefined; return; }
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (!w || !h) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2, 1600 / w, 1120 / h, Math.sqrt(1380000 / (w * h)));
        const width = Math.max(1, Math.round(w * dpr)), height = Math.max(1, Math.round(h * dpr));
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
        const sight = poolSight(aim, balls.find(ball => ball.id === 0 && !ball.pocketed));
        const aspect = width / height;
        if (!view || !last || last.aspect !== aspect || last.camera.mode !== camera.mode || last.camera.yaw !== camera.yaw ||
          last.camera.pitch !== camera.pitch || last.camera.zoom !== camera.zoom || camera.mode === "cue" &&
          (last.x !== sight.cue.x || last.y !== sight.cue.y || last.angle !== sight.angle)) {
          view = makePoolView(camera, aspect, sight);
          last = { aspect, camera: { ...camera }, x: sight.cue.x, y: sight.cue.y, angle: sight.angle };
        }
        updateBalls(balls, orientations);
        updateCue(sight);
        if (shadowDirty) {
          gl.bindTexture(gl.TEXTURE_2D, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, shadowSurface);
          gl.viewport(0, 0, size, size);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.useProgram(shadowProgram);
          gl.enable(gl.POLYGON_OFFSET_FILL);
          drawScene(shadowPass, false);
          gl.disable(gl.POLYGON_OFFSET_FILL);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.bindTexture(gl.TEXTURE_2D, depth);
          shadowDirty = false;
        }
        gl.viewport(0, 0, width, height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(colorProgram);
        gl.uniformMatrix4fv(colorPass.view, false, view.matrix);
        gl.uniform3fv(colorPass.eye, view.eye);
        drawScene(colorPass, true);
      },
      project(x: number, y: number, z: number) { return view?.project(x, y, z) ?? null; },
      pick() { return view?.unproject; },
      cuePoints() {
        if (!cueVisible || !view) return [];
        return [.776, .62, .46, .30, .14, .02].map(back => view!.project(
          cueX - back * headingX * Math.cos(cuePitch), cueY - back * headingY * Math.cos(cuePitch),
          ballRadius + .002 + back * Math.sin(cuePitch)));
      },
      destroy() {
        active = false;
        view = undefined;
        free();
      },
    };
  } catch (error) {
    free();
    if (!gl.isContextLost()) console.warn("Pool 3D rendering unavailable:", error);
    return;
  }
}
