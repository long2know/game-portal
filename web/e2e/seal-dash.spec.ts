import { expect, test, type Page } from "@playwright/test";
import { dashCourses, SealRun } from "../src/portal/games/seal-dash-course";
import { expectCatalogCaption } from "./portal-support";

type Hold = readonly [from: number, until: number];
const inkJumps: Hold[] = [1270, 2500, 3750, 5230, 6590, 8110, 9520, 10890].map(t => [t, t + 80]);
const kiteJumps: Hold[] = [[1040, 1120], [2020, 2100]];
const kiteHolds: Hold[] = [
  ...kiteJumps, [3325, 3675], [4200, 4550], [5250, 5775], [5950, 6300], [6825, 7000],
  [7525, 8050], [8225, 8575], [8925, 9100], [9450, 9625], [10150, 10675], [11025, 11375],
  [11725, 11900], [12075, 12350],
];

function advance(run: SealRun, ms: number, held: boolean, hz: number): void {
  for (let left = ms; left > 1e-8 && !run.end;) {
    const elapsed = Math.min(left, 1000 / hz);
    run.advance(elapsed / 1000, held);
    left -= elapsed;
  }
}

function replay(run: SealRun, holds: readonly Hold[], hz: number, offset = 0): number {
  let time = 0;
  for (const [from, until] of holds) {
    advance(run, from + offset - time, false, hz);
    advance(run, until - from, true, hz);
    time = until + offset;
  }
  return time;
}

test("both original courses clear with repeatable human-length inputs across display rates", () => {
  for (const [index, holds] of [inkJumps, kiteHolds].entries()) {
    for (const hz of [30, 60, 144]) {
      for (const offset of [-35, 0, 35]) {
        const run = new SealRun(dashCourses[index]);
        const time = replay(run, holds, hz, offset);
        advance(run, 12600 - time, false, hz);
        expect(run.end, `${run.course.name} at ${hz} Hz, input ${offset} ms late`).toBe("clear");
        expect(run.progress).toBe(100);
        expect(run.mode).toBe(index === 0 ? "cube" : "ship");
        expect(run.ringUsed).toBe(false);
      }
    }
  }
});

test("the optional airborne ring boosts a fresh press but not a carried hold", () => {
  const carried = new SealRun(dashCourses[0]);
  const tapped = new SealRun(dashCourses[0]);
  const opening = inkJumps.slice(0, 6);
  for (const run of [carried, tapped]) {
    const time = replay(run, opening, 60);
    advance(run, 9520 - time, false, 60);
    advance(run, 80, true, 60);
    advance(run, 190, run === carried, 60);
    expect(run.ringUsed).toBe(false);
    advance(run, 40, true, 60);
  }
  expect(carried.ringUsed).toBe(false);
  expect(tapped.ringUsed).toBe(true);
  expect(tapped.y).toBeLessThan(carried.y - 5);
  advance(tapped, 10890 - 9830, false, 60);
  advance(tapped, 80, true, 60);
  advance(tapped, 1200, false, 60);
  expect(tapped.end).toBe("clear");
});

test("holding jump starts another jump on landing instead of lifting continuously", () => {
  const run = new SealRun(dashCourses[0]);
  const standing = run.y;
  advance(run, 310, true, 60);
  expect(run.y).toBeLessThan(standing - 45);
  advance(run, 290, true, 60);
  expect(run.y).toBeGreaterThan(standing - 15);
  advance(run, 240, true, 60);
  expect(run.y).toBeLessThan(standing - 45);
});

const game = (page: Page) => page.getByRole("region", { name: "Seal Dash", exact: true });
const action = (page: Page, name: string) => game(page).getByRole("button", { name, exact: true });
const progress = (page: Page) => game(page).getByRole("progressbar", { name: "Course progress" });
const state = (page: Page, value: string) => expect(game(page)).toHaveAttribute("data-state", value);
const clock = async (page: Page) => {
  const epoch = Date.UTC(2026, 10, 30, 20);
  await page.clock.install({ time: epoch });
  await page.clock.pauseAt(epoch + 60_000);
};
async function playKeys(page: Page, holds: readonly Hold[], key: string, elapsed = 0): Promise<number> {
  for (const [from, until] of holds) {
    await page.clock.runFor(from - elapsed);
    await page.keyboard.down(key);
    await page.clock.runFor(until - from);
    await page.keyboard.up(key);
    elapsed = until;
  }
  return elapsed;
}

test.describe("mounted Seal Dash", () => {
  test.beforeEach(({ baseURL }) => {
    test.skip(!baseURL || !/^\/(?:game-)?portal\/$/.test(new URL(baseURL).pathname), "Requires either real portal mount.");
  });

  test("opens from the catalog and requests only mounted, deferred assets", async ({ page, context, baseURL, request }) => {
    const base = new URL(baseURL!);
    const route = new URL("seal-dash/", base);
    const bare = new URL("seal-dash?from=bookmark%2Fgate&keep=1", base);
    for (const method of ["GET", "HEAD"]) {
      const redirect = await request.fetch(bare.href, { method, maxRedirects: 0 });
      expect(redirect.status()).toBe(308);
      expect(redirect.headers().location).toBe(`${route.pathname}${bare.search}`);
    }
    for (const missing of ["seal-dash/private-table/", "api/seal-dash"]) {
      expect((await request.get(new URL(missing, base).href)).status()).toBe(404);
    }
    await page.addInitScript(mount => {
      if (!location.pathname.endsWith("/seal-dash/")) return;
      localStorage.setItem(`${mount}court-music`, "pending-on");
      sessionStorage.setItem(`${mount}court-session-return`, "account");
    }, base.pathname);
    await page.setViewportSize({ width: 320, height: 700 });
    const traffic: URL[] = [];
    const errors: string[] = [];
    page.on("request", event => traffic.push(new URL(event.url())));
    page.on("pageerror", error => errors.push(error.message));
    const saves = page.waitForResponse(response => response.url() === new URL("api/saves", base).href);
    await page.goto(base.href);
    const card = page.getByRole("link", { name: "Play Seal Dash" });
    await expect(card).toHaveAttribute("href", route.pathname);
    await expect(card.locator("use")).toHaveAttribute("href", /\/assets\/catalog-marks-[\w-]+\.svg#seal-dash$/);
    expect(traffic.filter(url => /\/assets\/seal-dash-/.test(url.pathname))).toEqual([]);
    await expectCatalogCaption(page);
    await saves;
    traffic.length = 0;
    await card.click();
    await expect(page).toHaveURL(route.href);
    await expect(page).toHaveTitle("Seal Dash · Jade Court");
    await state(page, "ready");
    await expect(page.getByRole("navigation").getByRole("link", { name: "All games" })).toHaveAttribute("href", base.pathname);
    await expect(page.getByRole("button", { name: /Online lobby|Music/ })).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(progress(page)).toHaveAttribute("value", "0");
    await expect(game(page).locator("canvas")).toBeInViewport();
    await expect(action(page, "Start course")).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const { height } = (await action(page, "Start course").boundingBox())!;
    expect(height).toBeGreaterThanOrEqual(44);
    await page.goto(`${bare.href}#kite`);
    await expect(page).toHaveURL(`${route.href}${bare.search}#kite`);
    await state(page, "ready");
    expect(traffic.every(url => url.origin === base.origin &&
      (url.pathname === route.pathname || url.pathname === bare.pathname || url.pathname.startsWith(`${base.pathname}assets/`)))).toBe(true);
    const assets = [...new Set(traffic.filter(url => /\/assets\/seal-dash-/.test(url.pathname)).map(url => url.pathname))];
    expect(assets).toHaveLength(2);
    expect(assets).toEqual(expect.arrayContaining([
      expect.stringMatching(/\/seal-dash-[\w-]+\.js$/), expect.stringMatching(/\/seal-dash-[\w-]+\.css$/),
    ]));
    expect(traffic.filter(url => /\/assets\/(?:ambient|account|social|catalog-marks)-/.test(url.pathname))).toEqual([]);
    expect(await context.cookies(base.href)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("a missed jump can be retried, a keyboard clear persists, and next waits for Start", async ({ page, baseURL }) => {
    const mount = new URL(baseURL!).pathname;
    const storage = `${mount}court-seal-dash-v1`;
    await page.addInitScript(({ current, other }) => {
      if (!localStorage.getItem(current)) localStorage.setItem(current, '{"ink-steps":"100","kite-pass":101}');
      localStorage.setItem(other, '{"ink-steps":100,"kite-pass":100}');
    }, { current: storage, other: `${mount === "/portal/" ? "/game-portal/" : "/portal/"}court-seal-dash-v1` });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await clock(page);
    await page.goto("seal-dash/");
    await expect(game(page).getByText("Local best · 0%")).toBeVisible();
    await action(page, "Start course").click();
    await expect(action(page, "Hold to jump")).toBeFocused();
    await page.clock.runFor(600);
    await page.keyboard.press("Escape");
    await state(page, "paused");
    const stopped = await progress(page).getAttribute("value");
    expect(Number(stopped)).toBeGreaterThan(0);
    await page.clock.runFor(2200);
    await expect(progress(page)).toHaveAttribute("value", stopped!);
    await action(page, "Continue").click();
    await page.clock.runFor(1200);
    await state(page, "crashed");
    await expect(game(page).getByText("The seal hit an ink tooth.")).toBeVisible();
    await expect(game(page).getByText("Attempt 1")).toBeVisible();
    await expect(action(page, "Retry")).toBeFocused();
    await action(page, "Retry").click();
    await expect(progress(page)).toHaveAttribute("value", "0");
    await expect(game(page).getByText("Attempt 2")).toBeVisible();
    const elapsed = await playKeys(page, inkJumps, "Space");
    await page.clock.runFor(12100 - elapsed);
    await state(page, "cleared");
    await expect(progress(page)).toHaveAttribute("value", "100");
    await expect(action(page, "Replay course")).toBeFocused();
    await expect(game(page).getByText("Local best · Cleared")).toBeVisible();
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), storage)).toEqual({ "ink-steps": 100 });
    await action(page, "Replay course").click();
    await expect(progress(page)).toHaveAttribute("value", "0");
    await expect(game(page).getByText("Attempt 3")).toBeVisible();
    await expect(game(page).getByText("Local best · Cleared")).toBeVisible();
    const ringElapsed = await playKeys(page, [...inkJumps.slice(0, -1), [9790, 9860]], "w");
    await expect(game(page).getByText("Ring bounce! Jump the next ink tooth.")).toBeVisible();
    const replayElapsed = await playKeys(page, inkJumps.slice(-1), "w", ringElapsed);
    await page.clock.runFor(12100 - replayElapsed);
    await state(page, "cleared");
    await action(page, "Next course").click();
    await expect(game(page).getByRole("combobox", { name: "Course", exact: true })).toHaveValue("kite-pass");
    await expect(action(page, "Start course")).toBeFocused();
    await page.clock.runFor(2300);
    await state(page, "ready");
    await expect(progress(page)).toHaveAttribute("value", "0");
    await expect(game(page).getByText("Local best · 0%")).toBeVisible();
    await page.reload();
    await expect(game(page).getByText("Local best · Cleared")).toBeVisible();
    await state(page, "ready");
  });

  test("pointer hold flies through the portal, release dives, and blocked storage does not stop play", async ({
    page, browserName, baseURL,
  }) => {
    const key = `${new URL(baseURL!).pathname}court-seal-dash-v1`;
    await page.addInitScript(key => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === key) throw new DOMException("Storage full", "QuotaExceededError");
        return original.call(this, name, value);
      };
    }, key);
    await page.setViewportSize({ width: 320, height: 650 });
    await clock(page);
    await page.goto("seal-dash/");
    await game(page).getByRole("combobox", { name: "Course", exact: true }).selectOption("kite-pass");
    await action(page, "Start course").click();
    await page.clock.runFor(600);
    const hide = (hidden: boolean) => page.evaluate(hidden => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    await hide(true);
    await state(page, "paused");
    const heldProgress = await progress(page).getAttribute("value");
    await page.clock.runFor(3600);
    await hide(false);
    await state(page, "paused");
    await expect(progress(page)).toHaveAttribute("value", heldProgress!);
    await action(page, "Continue").click();
    const elapsed = await playKeys(page, kiteJumps, "ArrowUp", 600);
    await page.clock.runFor(3370 - elapsed);
    await expect(game(page)).toHaveAttribute("data-mode", "ship");
    await expect(game(page).getByText("Flight · Hold to climb, release to dive.")).toBeVisible();
    const pad = action(page, "Hold to climb");
    await expect(pad).toBeInViewport();
    const stage = game(page).locator("canvas");
    const bounds = (await stage.boundingBox())!;
    const x = Math.round(bounds.x + bounds.width / 2);
    const y = Math.round(bounds.y + 24);
    const cdp = browserName === "chromium" ? await page.context().newCDPSession(page) : undefined;
    const scroll = await page.evaluate(() => scrollY);
    try {
      if (cdp) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + 100 }] });
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + 100);
      }
      await expect(pad).toHaveAttribute("data-held", "");
      // Aim through the middle of the first shutter despite RAF sampling at either edge of the hold.
      await page.clock.runFor(384);
      if (cdp) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      else await page.mouse.up();
    } finally {
      await cdp?.detach();
    }
    await expect(pad).not.toHaveAttribute("data-held");
    expect(await page.evaluate(() => scrollY)).toBe(scroll);
    await page.clock.runFor(1650);
    await state(page, "crashed");
    await expect(game(page).getByText("The kite hit the floor.")).toBeVisible();
    const finished = Number(await progress(page).getAttribute("value"));
    expect(finished).toBeGreaterThan(36);
    await expect(game(page).getByText(`Local best · ${finished}%`)).toBeVisible();
    await expect(game(page).getByText("Browser storage is unavailable.", { exact: false })).toBeVisible();
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
  });
});
