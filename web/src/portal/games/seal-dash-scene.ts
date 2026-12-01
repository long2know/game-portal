import { ceiling, courseHeight, flightEntry, floor, type SealRun } from "./seal-dash-course";

const palettes = {
  "ink-steps": { paper: "#d9c9a9", mist: "#ead7b3", sun: "#b46049", far: "#a99c77", near: "#738278", foot: "#4b695d" },
  "kite-pass": { paper: "#bfcfc1", mist: "#e6dac1", sun: "#a45c4c", far: "#9bac9b", near: "#668579", foot: "#405e57" },
};

function shape(ctx: CanvasRenderingContext2D, color: string, ...points: number[]): void {
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function washPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = document.createElement("canvas");
  tile.width = 191;
  tile.height = 151;
  const ink = tile.getContext("2d")!;
  for (let i = 0; i < 380; i++) {
    ink.fillStyle = i % 3 ? "#32271e18" : "#fff3d14a";
    ink.fillRect(i * 83 % 191, (i * 47 + i * i) % 151, i % 5 + 1, i % 13 ? 1 : 2);
  }
  return ctx.createPattern(tile, "repeat");
}

export class SealScene {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly paper: CanvasPattern | null;
  private width = 0;
  private scale = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Seal Dash needs Canvas 2D.");
    this.ctx = ctx;
    this.paper = washPattern(ctx);
  }

  resize(): void {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    this.canvas.height = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    this.scale = this.canvas.height / courseHeight;
    this.width = this.canvas.width / this.scale;
  }

  paint(run: SealRun, held: boolean, reduced: boolean): void {
    const ctx = this.ctx;
    const width = this.width;
    const palette = palettes[run.course.id];
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, width, courseHeight);
    ctx.fillStyle = palette.mist;
    ctx.fillRect(0, 69, width, 110);
    ctx.fillStyle = palette.sun;
    ctx.beginPath();
    ctx.arc(width * .78, 71, 33, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = palette.paper;
    ctx.fillRect(width * .78 - 38, 89, 84, 3);
    ctx.fillRect(width * .78 - 49, 99, 99, 2);
    const drift = reduced ? 0 : run.x;
    for (let x = -(drift * .15 % 246) - 246; x < width; x += 246) {
      shape(ctx, palette.far, x, 146, x + 24, 126, x + 51, 123, x + 77, 84, x + 112, 111,
        x + 136, 115, x + 179, 147, x + 212, 124, x + 246, 146, x + 246, floor, x, floor);
      shape(ctx, palette.mist, x + 58, 112, x + 77, 84, x + 111, 111, x + 82, 102, x + 79, 108);
    }
    for (let x = -(drift * .33 % 193) - 193; x < width; x += 193) {
      shape(ctx, palette.near, x, 185, x + 37, 159, x + 65, 160, x + 107, 133, x + 141, 147,
        x + 163, 149, x + 193, 185, x + 193, floor, x, floor);
      shape(ctx, palette.foot, x, 201, x + 27, 194, x + 56, 196, x + 91, 178, x + 123, 191,
        x + 161, 181, x + 193, 201, x + 193, floor, x, floor);
    }
    if (this.paper) {
      ctx.fillStyle = this.paper;
      ctx.fillRect(0, 0, width, floor);
    }

    const eye = Math.min(112, width * .19);
    const camera = run.x - eye;
    this.rail(width, camera);
    if (run.mode === "ship") {
      ctx.fillStyle = "#304239";
      ctx.fillRect(0, 0, width, ceiling);
      ctx.fillStyle = "#90664a";
      ctx.fillRect(0, ceiling - 2, width, 2);
    }
    for (const tooth of run.course.spikes) {
      const x = tooth.x - camera;
      if (x + tooth.width < 0 || x > width) continue;
      const top = floor - tooth.height;
      shape(ctx, "#682f29", x, floor, x + tooth.width / 2, top, x + tooth.width, floor);
      shape(ctx, "#da8860", x + 3, floor, x + tooth.width / 2, top + 4, x + tooth.width * .73, floor);
      shape(ctx, "#9f4f3e", x + tooth.width * .42, floor, x + tooth.width / 2, top + 4, x + tooth.width * .86, floor);
    }
    if (run.course.ring) {
      const { x, y } = run.course.ring;
      const screenX = x - camera;
      if (screenX > -24 && screenX < width + 24) this.ring(screenX, y, run.ringUsed);
    }
    const portal = run.course.portal === undefined ? -99 : run.course.portal - camera;
    if (portal > -30 && portal < width + 30) this.portal(portal);

    for (const gate of run.course.gates ?? []) {
      const x = gate.x - camera;
      if (x + gate.width < 0 || x > width) continue;
      this.column(x, gate.width, ceiling, gate.top, gate.top);
      this.column(x, gate.width, gate.bottom, floor, gate.bottom);
    }
    const finish = run.course.finish - camera;
    if (finish < width + 28) {
      this.column(finish - 12, 24, floor - 55, floor, floor - 55);
      shape(ctx, "#f5d894", finish, floor - 98, finish + 25, floor - 91, finish, floor - 77);
      ctx.fillStyle = "#414034";
      ctx.fillRect(finish - 2, floor - 99, 3, 45);
    }
    this.player(eye, run, held, reduced);
  }

  private rail(width: number, camera: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = "#293d34";
    ctx.fillRect(0, floor, width, courseHeight - floor);
    ctx.fillStyle = "#c1a477";
    ctx.fillRect(0, floor, width, 2);
    ctx.fillStyle = "#849077";
    for (let x = -((camera % 62 + 62) % 62); x < width; x += 62) {
      ctx.fillRect(x, floor + 5, 1, 13);
      ctx.fillRect(x + 5, floor + 7, 26, 1);
      ctx.fillRect(x + 17, floor + 14, 33, 1);
    }
  }

  private portal(x: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = "#1c625a35";
    ctx.fillRect(x - 15, flightEntry, 30, floor - flightEntry);
    ctx.strokeStyle = "#f4da9d";
    ctx.lineWidth = 2;
    ctx.fillStyle = "#356c60";
    ctx.beginPath();
    ctx.ellipse(x, flightEntry, 19, 34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    shape(ctx, "#f4da9d", x - 7, flightEntry + 8, x, flightEntry - 9, x + 8, flightEntry + 8, x, flightEntry + 3);
    ctx.fillStyle = "#233e38";
    ctx.fillRect(x - 27, 57, 54, 17);
    ctx.fillStyle = "#fff0ce";
    ctx.font = "700 10px system-ui";
    ctx.textAlign = "center";
    ctx.fillText("FLIGHT", x, 69);
  }

  private ring(x: number, y: number, used: boolean): void {
    const ctx = this.ctx;
    ctx.fillStyle = used ? "#6e7667" : "#7c4c33";
    ctx.strokeStyle = "#ffda99";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (used) return;
    shape(ctx, "#ffda99", x - 5, y + 3, x, y - 5, x + 5, y + 3);
    ctx.fillStyle = "#48392b";
    ctx.font = "700 10px system-ui";
    ctx.textAlign = "center";
    ctx.fillText("TAP", x, y - 20);
  }

  private column(x: number, width: number, top: number, bottom: number, edge: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = "#54372e";
    ctx.fillRect(x, top, width, bottom - top);
    ctx.fillStyle = "#8c5944";
    ctx.fillRect(x + 4, top, width - 8, bottom - top);
    ctx.fillStyle = "#b98258";
    for (let y = top + 8; y < bottom - 4; y += 14) ctx.fillRect(x + 6, y, width - 12, 1);
    ctx.fillStyle = "#ebba7a";
    ctx.fillRect(x, edge === bottom ? edge - 4 : edge, width, 4);
  }

  private player(x: number, run: SealRun, held: boolean, reduced: boolean): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, run.y);
    if (run.mode === "cube") {
      if (!reduced) ctx.rotate(run.turn);
      ctx.fillStyle = "#542f29";
      ctx.fillRect(-13, -13, 26, 26);
      ctx.fillStyle = "#ca7757";
      ctx.fillRect(-11, -11, 22, 21);
      ctx.strokeStyle = "#ffdfaa";
      ctx.lineWidth = 1.4;
      ctx.strokeRect(-8, -8, 16, 16);
      shape(ctx, "#ffdfaa", 0, -6, 6, 0, 0, 6, -6, 0);
      shape(ctx, "#75423b", 0, -3, 3, 0, 0, 3, -3, 0);
    } else {
      if (!reduced) ctx.rotate(run.vy / 730);
      if (held && !reduced) {
        shape(ctx, "#f7d596", -9, -3, -20, -1, -28, 4, -17, 4, -11, 2);
        shape(ctx, "#ce8e60", -24, 3, -36, 7, -27, 7);
      }
      shape(ctx, "#203830", -17, 7, -10, -6, 5, -12, 18, -1, 2, 11);
      shape(ctx, "#f1cf94", -14, 6, -7, -5, 5, -10, 15, -1, 1, 8);
      shape(ctx, "#63907a", -10, 5, 5, -7, 10, -2, 1, 6);
      ctx.fillStyle = "#243e35";
      ctx.fillRect(3, -2, 4, 3);
    }
    ctx.restore();
  }
}
