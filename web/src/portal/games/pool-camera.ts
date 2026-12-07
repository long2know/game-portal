import type { PoolPoint } from "./pool-types";

export type PoolCameraMode = "table" | "cue" | "overhead";
export type PoolCamera = { mode: PoolCameraMode; yaw: number; pitch: number; zoom: number };
export type PoolProjection = { x: number; y: number; scale: number };
export type PoolRenderAim = { cue: PoolPoint; angle: number; visible?: boolean };
export type Vec = [number, number, number];

export const ballRadius = .022;
export const viewWidth = 2.45;
export const viewHeight = 1.15;
export const defaultPoolCamera: PoolCamera = { mode: "table", yaw: -.36, pitch: .64, zoom: 1 };
export const keyPosition: Vec = [.57, .22, 2.1];

const near = .035, far = 22;
const tau = 2 * Math.PI;
const floor = -.76;
const head: PoolPoint = { x: .48, y: .5 };
const foot: PoolPoint = { x: 1.46, y: .5 };
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const finite = (n: number, fallback: number) => Number.isFinite(n) ? n : fallback;
const subtract = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function poolSight(aim: PoolRenderAim | undefined, cueBall: PoolPoint | undefined): PoolRenderAim {
  if (aim && Number.isFinite(aim.cue.x) && Number.isFinite(aim.cue.y) && Number.isFinite(aim.angle)) return aim;
  const cue = cueBall ?? head;
  const dx = foot.x - cue.x, dy = foot.y - cue.y;
  return { cue, angle: Math.hypot(dx, dy) < .02 ? Math.PI : Math.atan2(dy, dx), visible: false };
}

function basis(yaw: number, pitch: number) {
  const s = Math.sin(yaw), c = Math.cos(yaw), rise = Math.sin(pitch), run = Math.cos(pitch);
  // Game +Y is screen-down overhead. Keep all geometry in game axes and reflect
  // the Y axis in the camera basis rather than mirroring the rule coordinates.
  const right: Vec = [c, -s, 0];
  const up: Vec = [-s * rise, -c * rise, run];
  const forward: Vec = [-s * run, -c * run, -rise];
  return { right, up, forward };
}

function tableBounds(): Vec[] {
  const points: Vec[] = [];
  for (const x of [-.137, 2.137]) for (const y of [-.137, 1.137]) {
    points.push([x, y, .071], [x, y, -.207]);
  }
  for (const x of [.13, 1.87]) for (const y of [.10, .90]) points.push([x, y, floor]);
  return points;
}

const bounds = tableBounds();

export function makePoolView(camera: PoolCamera, aspectRatio: number, sight: PoolRenderAim) {
  const aspect = Math.max(.1, finite(aspectRatio, 1));
  const zoom = clamp(finite(camera.zoom, 1), .8, 1.8);
  let yaw = finite(camera.yaw, defaultPoolCamera.yaw) % tau;
  let pitch = clamp(finite(camera.pitch, defaultPoolCamera.pitch), .24, 1.48);
  let tangent = .49;
  let focus: Vec = [1, .5, -.245];
  let cueDistance = 0;
  // Pooltool's fixation-centered yaw, clamped elevation and dolly, adapted to
  // our table units. Cue mode lifts the eye behind the sight line to clear the butt.
  if (camera.mode === "cue") {
    const dx = Math.cos(sight.angle), dy = Math.sin(sight.angle);
    const ahead = .44, back = .86 / Math.pow(zoom, .78);
    const lift = .277 / Math.pow(zoom, .38);
    focus = [sight.cue.x + dx * ahead, sight.cue.y + dy * ahead, .013];
    yaw = Math.atan2(-dx, -dy);
    pitch = Math.atan2(lift, ahead + back);
    cueDistance = Math.hypot(lift, ahead + back);
    tangent = .49;
  } else if (camera.mode === "overhead") {
    yaw = 0;
    pitch = Math.PI / 2;
    focus = [1, .5, .012];
    tangent = .286;
  }
  const { right, up, forward } = basis(yaw, pitch);
  // A tall viewport should widen vertically, not back the camera through a room wall.
  const sx = 1 / (tangent * Math.max(1, aspect)), sy = sx * aspect;
  let fit = 0;
  if (!cueDistance) {
    const marginY = camera.mode === "overhead" ? .90 : .87;
    for (const p of bounds) {
      const q = subtract(p, focus);
      fit = Math.max(fit, Math.abs(dot(right, q)) * sx / .89 - dot(forward, q),
        Math.abs(dot(up, q)) * sy / marginY - dot(forward, q));
    }
  }
  const distance = cueDistance || fit / Math.pow(zoom, .84);
  const eye: Vec = [focus[0] - distance * forward[0], focus[1] - distance * forward[1], focus[2] - distance * forward[2]];
  const ex = -dot(right, eye), ey = -dot(up, eye), ez = -dot(forward, eye);
  const a = (far + near) / (far - near), b = -2 * near * far / (far - near);
  const matrix = new Float32Array([
    sx * right[0], sy * up[0], a * forward[0], forward[0],
    sx * right[1], sy * up[1], a * forward[1], forward[1],
    sx * right[2], sy * up[2], a * forward[2], forward[2],
    sx * ex, sy * ey, a * ez + b, ez,
  ]);
  return {
    matrix, eye,
    project(x: number, y: number, z: number): PoolProjection | null {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
      const v: Vec = [x - eye[0], y - eye[1], z - eye[2]];
      const depth = dot(forward, v);
      if (depth <= near || depth >= far) return null;
      const nx = sx * dot(right, v) / depth, ny = sy * dot(up, v) / depth;
      if (Math.abs(nx) > 1 || Math.abs(ny) > 1) return null;
      return { x: nx * viewWidth / 2, y: -ny * viewHeight / 2, scale: sx * viewWidth / (2 * depth) };
    },
    unproject(x: number, y: number, z: number): PoolPoint | null {
      const nx = x * 2 / viewWidth, ny = -y * 2 / viewHeight;
      if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(z) || Math.abs(nx) > 1 || Math.abs(ny) > 1) return null;
      // Reconstruct the camera ray at unit camera-space depth. Intersect the actual
      // game Z plane; its X/Y are never clamped or displaced to fit the artwork.
      const rx = nx / sx, ry = ny / sy;
      const dz = forward[2] + right[2] * rx + up[2] * ry;
      if (Math.abs(dz) < 1e-8) return null;
      const t = (z - eye[2]) / dz;
      if (t <= near || t >= far) return null;
      return {
        x: eye[0] + t * (forward[0] + right[0] * rx + up[0] * ry),
        y: eye[1] + t * (forward[1] + right[1] * rx + up[1] * ry),
      };
    },
  };
}

export function makePoolLightMatrix(): Float32Array {
  const focus: Vec = [1, .5, -.28];
  const ray = subtract(keyPosition, focus);
  const { right, up, forward } = basis(Math.atan2(ray[0], ray[1]), Math.atan2(ray[2], Math.hypot(ray[0], ray[1])));
  const sizeX = 1.84, sizeY = 1.63, depth = 4;
  return new Float32Array([
    right[0] / sizeX, up[0] / sizeY, forward[0] / depth, 0,
    right[1] / sizeX, up[1] / sizeY, forward[1] / depth, 0,
    right[2] / sizeX, up[2] / sizeY, forward[2] / depth, 0,
    -dot(right, focus) / sizeX, -dot(up, focus) / sizeY, -dot(forward, focus) / depth, 1,
  ]);
}
