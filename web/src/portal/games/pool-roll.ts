import { ballRadius } from "./pool-camera";
import type { PoolBall } from "./pool-types";

type Rotation = readonly [number, number, number, number];
export type PoolOrientations = readonly Rotation[];
export const upright: Rotation = [0, 0, 0, 1];

function roll([x, y, z, w]: Rotation, axisX: number, axisY: number, halfAngle: number): Rotation {
  const s = Math.sin(halfAngle), a = axisX * s, b = axisY * s, c = Math.cos(halfAngle);
  // Left-multiply: the new segment's axis is in table space, not ball space.
  const nx = c * x + a * w + b * z, ny = c * y + b * w - a * z;
  const nz = c * z + a * y - b * x, nw = c * w - a * x - b * y;
  const norm = Math.hypot(nx, ny, nz, nw);
  return [nx / norm, ny / norm, nz / norm, nw / norm];
}

export function poolRoll(frames: PoolBall[][], initial: PoolOrientations) {
  let settled = initial;
  const segments = frames.slice(0, -1).map((balls, i) => {
    const start = settled, end = start.slice();
    const travel = balls.map(ball => {
      const next = frames[i + 1].find(next => next.id === ball.id);
      // Drops and respots are discrete; neither center jump rolls the surface.
      if (!next || next.pocketed || ball.pocketed) return;
      const dx = next.x - ball.x, dy = next.y - ball.y;
      const distance = Math.hypot(dx, dy);
      if (!distance) return;
      const axisX = -dy / distance, axisY = dx / distance; // world up × travel
      const halfAngle = distance / (2 * ballRadius);
      end[ball.id] = roll(start[ball.id] ?? upright, axisX, axisY, halfAngle);
      return { dx, dy, axisX, axisY, halfAngle };
    });
    settled = end;
    return { balls, start, travel };
  });
  return {
    settled,
    sample(i: number, t: number) {
      const { balls, start, travel } = segments[i];
      if (!t) return { balls, orientations: start };
      const orientations = start.slice();
      const at = balls.map((ball, index) => {
        const segment = travel[index];
        if (!segment) return ball;
        const { dx, dy, axisX, axisY, halfAngle } = segment;
        // A segment can exceed half a revolution: use traveled distance, not endpoint slerp.
        orientations[ball.id] = roll(start[ball.id] ?? upright, axisX, axisY, t * halfAngle);
        return { ...ball, x: ball.x + dx * t, y: ball.y + dy * t };
      });
      return { balls: at, orientations };
    },
  };
}
