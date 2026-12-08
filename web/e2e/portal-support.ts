import { expect } from "@playwright/test";
import type { Locator, Page, Response } from "@playwright/test";
import type { Table } from "../src/portal/api";
import { catalog } from "../src/portal/catalog";

export const urls = (baseURL: string) => {
  const base = new URL(baseURL);
  const mount = new URL(/^\/game-portal\/?$/.test(base.pathname) ? "/game-portal/" : "/portal/", base);
  return (path = "") => new URL(path, mount).href;
};
export const projected = (response: Response) => response.json() as Promise<Table>;
export const state = (page: Page) => page.locator(".turn-text");
export const tap = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true }).tap();

export function receive(page: Page, url: string, method: string) {
  return page.waitForResponse(response => response.url() === url && response.request().method() === method);
}

export async function fitsPhone(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

export const chess3DAsset = /\/assets\/chess-3d-[\w-]+\.js$/;

export async function chessPixels(page: Page, png: Buffer, points: Record<string, readonly [number, number]>) {
  return page.evaluate(async ({ bytes, points }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${bytes}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    return Object.fromEntries(Object.entries(points).map(([name, [x, y]]) => [
      name, Array.from(ctx.getImageData(Math.round(x * image.width), Math.round(y * image.height), 1, 1).data).slice(0, 3),
    ]));
  }, { bytes: png.toString("base64"), points });
}

export function poolMark(stage: Locator, id: number) {
  return stage.locator(`[data-ball-id="${id}"]`).evaluate((mark: SVGGElement) => {
    const matrix = mark.getScreenCTM()!;
    const origin = mark.closest(".pool-stage")!.getBoundingClientRect();
    return { x: matrix.e - origin.x, y: matrix.f - origin.y, scale: Math.hypot(matrix.a, matrix.b) };
  });
}

type Contact = { id: number; x: number; y: number };
type TouchType = "touchStart" | "touchMove" | "touchEnd" | "touchCancel";
type SendTouches = (type: TouchType, ...contacts: Contact[]) => Promise<void>;

export async function withPoolTouches(page: Page, stage: Locator, run: (send: SendTouches) => Promise<void>) {
  if (page.context().browser()?.browserType().name() === "chromium") {
    const session = await page.context().newCDPSession(page);
    try { await run(async (type, ...touchPoints) => { await session.send("Input.dispatchTouchEvent", { type, touchPoints }); }); }
    finally {
      await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] }).catch(() => {});
      await session.detach();
    }
    return;
  }
  // WebKit exposes tap but not native multi-touch dispatch here. Exercise the Pointer Events contract.
  await stage.evaluate(node => Object.defineProperty(node, "setPointerCapture", { configurable: true, value: () => {} }));
  const active = new Map<number, Contact>();
  let primary: number | undefined;
  try {
    await run(async (type, ...points) => {
      const ending = type === "touchEnd" || type === "touchCancel";
      const updates = ending && !points.length ? [...active.values()] : points;
      const event = { touchStart: "pointerdown", touchMove: "pointermove", touchEnd: "pointerup", touchCancel: "pointercancel" }[type];
      for (const point of updates) {
        if (type === "touchStart" && active.has(point.id) || type === "touchMove" && !active.has(point.id)) continue;
        if (!active.size) primary = point.id;
        if (ending) active.delete(point.id);
        else active.set(point.id, point);
        await stage.dispatchEvent(event, { pointerType: "touch", pointerId: point.id, isPrimary: primary === point.id,
          clientX: point.x, clientY: point.y, button: 0 });
      }
    });
  } finally {
    for (const { id } of active.values()) await stage.dispatchEvent("pointercancel", { pointerType: "touch", pointerId: id });
    await stage.evaluate(node => Reflect.deleteProperty(node, "setPointerCapture"));
  }
}

export async function poolPixels(page: Page, image: Buffer, ball?: { x: number; y: number }) {
  return page.evaluate(async ({ png, ball }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let felt = 0;
    for (let p = 0; p < data.length; p += 4) {
      const [r, g, b] = [data[p], data[p + 1], data[p + 2]];
      if (g > 65 && g > r * 1.25 && g > b * 1.12) felt++;
    }
    const center = ball && Array.from(context.getImageData(Math.round(ball.x), Math.round(ball.y), 1, 1).data).slice(0, 3);
    return { felt: felt / (canvas.width * canvas.height), center };
  }, { png: image.toString("base64"), ball });
}

export async function expectCatalogCaption(page: Page) {
  const games = page.getByRole("region", { name: "Choose a game", exact: true });
  await expect(games.getByText(`${Object.keys(catalog).length} games · No account required`, { exact: true })).toBeVisible();
}

export type Point = [number, number];
type MotionTrace = {
  effect: string; side: string; piece: string; start: Point; path: Point[]; delay: number;
  flipTilt?: number[];
  started?: boolean; landing?: { center: Point; opacity: number };
  sample?: { center: Point; height: number; opacity: number }; finished?: boolean; cancelled?: boolean;
};
export type MotionPage = Window & { motion: MotionTrace[]; holdMotion: boolean };

export async function observeMotion(page: Page, sampleAt: "in-flight" | "landing" = "in-flight") {
  await page.addInitScript(sampleAt => {
    const probe = window as unknown as MotionPage;
    probe.motion = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const layer = this.closest<HTMLElement>(".motion-layer");
      if (!layer) return animate.call(this, frames, options);
      const origin = layer.getBoundingClientRect();
      const center = ({ x, y, width, height }: DOMRect): Point =>
        [x + width / 2 - origin.x, y + height / 2 - origin.y];
      const start = center(this.getBoundingClientRect());
      const art = this.querySelector<HTMLElement>(".token")!;
      const animation = animate.call(this, frames, options);
      const effect = (animation.effect as KeyframeEffect);
      const transforms = effect.getKeyframes().map(frame => new DOMMatrix(frame.transform as string | undefined));
      const entry: MotionTrace = {
        effect: [...this.classList].find(name => name !== "motion-piece")!.slice("motion-".length),
        side: art.dataset.side!, piece: art.dataset.piece!, start,
        path: transforms.map(transform => [start[0] + transform.m41, start[1] + transform.m42]),
        delay: effect.getTiming().delay!,
      };
      if (entry.effect === "flip") entry.flipTilt = transforms.map(transform => transform.m22);
      probe.motion.push(entry);
      const sample = () => {
        if (!this.isConnected || animation.playState === "idle" || animation.playState === "finished") return;
        const progress = effect.getComputedTiming().progress ?? 0;
        if (progress < .16 || progress > .85) {
          requestAnimationFrame(sample);
          return;
        }
        const rect = this.getBoundingClientRect();
        entry.sample = { center: center(rect), height: rect.height, opacity: Number(getComputedStyle(this).opacity) };
        if (probe.holdMotion) animation.pause();
      };
      if (sampleAt === "landing") {
        void animation.ready.then(() => {
          entry.started = animation.startTime !== null && Number(effect.getComputedTiming().activeDuration) > 0;
        }, () => {});
      } else requestAnimationFrame(sample);
      void animation.finished.then(() => {
        entry.finished = true;
        // The game's cleanup awaits the same promise. Read the attached, filled effect first.
        if (sampleAt === "landing" && this.isConnected) {
          entry.landing = { center: center(this.getBoundingClientRect()), opacity: Number(getComputedStyle(this).opacity) };
        }
      }, () => { entry.cancelled = true; });
      return animation;
    };
  }, sampleAt);
  return () => page.evaluate(() => (window as unknown as MotionPage).motion);
}
