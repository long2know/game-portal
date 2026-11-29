import { expect, test, type Page } from "@playwright/test";
import { createBoard, type Minefield, type SweepState } from "../src/portal/games/minesweeper-core";
import { blankField, fieldKey, recordsKey, type FieldSave } from "../src/portal/games/minesweeper-save";
import type { NoGuessRequest } from "../src/portal/games/minesweeper-worker";
import { fitsPhone } from "./portal-support";

type WorkerProbe = { worker: Worker; request: NoGuessRequest; release: () => void; stopped: boolean };
declare global {
  interface Window { sweepTestTime: number; sweepWorkerJobs: WorkerProbe[] }
}

const first = 40;
const classicSeed = 0;
const chordSite = { index: 5, mine: 13, safe: 4 } as const;
const tile = (page: Page, index: number) => page.locator(`.sweep-tile[data-cell="${index}"]`);
const status = (page: Page) => page.locator(".sweep-message");
const elapsed = (page: Page) => page.locator(".sweep-clock");
const selected = (page: Page) => page.locator('.sweep-tile[tabindex="0"]');
const newField = (page: Page) => page.getByRole("button", { name: "New field", exact: true });

function otherMount(mount: string): string {
  return mount === "/portal/" ? "/game-portal/" : "/portal/";
}

function nearby(index: number, width: number, height: number): number[] {
  return Array.from({ length: width * height }, (_, i) => i).filter(i =>
    i !== index && Math.abs(i % width - index % width) <= 1 && Math.abs(Math.floor(i / width) - Math.floor(index / width)) <= 1);
}

async function deterministic(page: Page, seed: number | readonly number[]): Promise<void> {
  await page.addInitScript(seeds => {
    const getRandom = crypto.getRandomValues.bind(crypto);
    let next = 0;
    crypto.getRandomValues = <T extends ArrayBufferView>(buffer: T): T => {
      if (buffer instanceof Uint32Array && buffer.length === 1) {
        buffer[0] = seeds[Math.min(next++, seeds.length - 1)];
        return buffer;
      }
      return getRandom(buffer);
    };
    window.sweepTestTime = 0;
    Object.defineProperty(performance, "now", { value: () => window.sweepTestTime });
  }, typeof seed === "number" ? [seed] : seed);
}

async function advance(page: Page, ms: number): Promise<void> {
  await page.evaluate(ms => { window.sweepTestTime += ms; }, ms);
}

async function saved(page: Page, mount: string): Promise<FieldSave> {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)!), fieldKey(mount));
}

async function win(page: Page, board: Minefield): Promise<void> {
  for (const [i, clue] of board.clues.entries()) {
    if (clue >= 0 && await tile(page, i).getAttribute("data-state") === "covered") await tile(page, i).click();
  }
  await expect(status(page)).toContainText("Field cleared");
  await expect(page.locator(".sweep-remaining")).toHaveText("0");
}

async function expectNoMineFaces(page: Page): Promise<void> {
  const faces = await page.locator(".sweep-tile").evaluateAll(tiles => tiles.flatMap(cell =>
    cell.matches('[data-state="covered"], [data-state="flag"]') ? [{
      label: cell.getAttribute("aria-label"),
      markup: cell.innerHTML,
      attributes: cell.getAttributeNames().sort(),
      flagged: cell.getAttribute("data-state") === "flag",
    }] : []));
  expect(faces.length).toBeGreaterThan(0);
  for (const face of faces) {
    expect(face.label).toMatch(face.flagged ? /^row \d+, column \d+: flagged$/ : /^row \d+, column \d+: covered$/);
    expect(face.markup).toBe(face.flagged ? '<span class="sweep-icon sweep-icon-flag" aria-hidden="true"></span>' : "");
    expect(face.attributes).toEqual(["aria-label", "class", "data-cell", "data-state", "tabindex", "type"]);
  }
  await expect(page.locator('[data-state="mine"], [data-state="found"], [data-state="exploded"], .sweep-icon-mine')).toHaveCount(0);
}

test.beforeEach(({ baseURL }) => {
  test.skip(!baseURL || !/^\/(?:game-)?portal\/$/.test(new URL(baseURL).pathname), "Requires the published portal.");
});

test("Minesweeper is canonical, guest-free and reveals only the safe opening", async ({ page, context, request, baseURL }, info) => {
  const base = new URL(baseURL!);
  const bare = new URL("minesweeper?from=bookmark%2Fgrid&keep=1", base);
  const response = await request.get(bare.href, { maxRedirects: 0 });
  expect(response.status()).toBe(308);
  expect(response.headers().location).toBe(`${base.pathname}minesweeper/?from=bookmark%2Fgrid&keep=1`);
  expect((await request.get(new URL("minesweeper/private-table/", base).href)).status()).toBe(404);
  expect((await request.get(new URL("api/minesweeper", base).href)).status()).toBe(404);
  await deterministic(page, classicSeed);
  await page.addInitScript(mount => localStorage.setItem(`${mount}court-music`, "pending-on"), base.pathname);
  const traffic: URL[] = [];
  const sockets: string[] = [];
  page.on("request", event => traffic.push(new URL(event.url())));
  page.on("websocket", socket => sockets.push(socket.url()));
  await page.goto(`${bare.href}#garden`);
  await expect(page).toHaveURL(new URL("minesweeper/?from=bookmark%2Fgrid&keep=1#garden", base).href);
  await expect(page.getByRole("heading", { name: "Minesweeper", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "‹ All games" })).toHaveAttribute("href", base.pathname);
  await expect(page.getByRole("button", { name: /Music|Online lobby/ })).toHaveCount(0);
  await expect(elapsed(page)).toHaveText("0:00");
  await tile(page, first).tap();
  await expect(tile(page, first)).toHaveAccessibleName("row 5, column 5: empty, no adjacent mines");
  for (const i of nearby(first, 9, 9)) await expect(tile(page, i)).toHaveAttribute("data-state", "open");
  await expect(page.locator(".sweep-progress")).toHaveText(/^[1-9]\d*\/71$/);
  await expectNoMineFaces(page);
  await fitsPhone(page);
  expect(traffic.every(url => url.origin === base.origin &&
    (url.pathname === bare.pathname || url.pathname === `${base.pathname}minesweeper/` || url.pathname.startsWith(`${base.pathname}assets/`)))).toBe(true);
  expect(traffic.some(url => /\/assets\/minesweeper-garden-[\w-]+\.svg$/.test(url.pathname))).toBe(true);
  expect(traffic.some(url => /\/assets\/(?:ambient|social|catalog-marks|minesweeper-worker)-/.test(url.pathname))).toBe(false);
  expect(sockets).toEqual([]);
  expect(await context.cookies()).toEqual([]);
  await page.screenshot({ path: info.outputPath("minesweeper-classic-portrait.png"), fullPage: true });
});

test("keyboard and touch flags count down; a wrong chord exposes the exploded mine and bad flag only on loss", async ({ page }) => {
  const { index, mine, safe } = chordSite;
  await deterministic(page, classicSeed);
  await page.goto("minesweeper/");
  await tile(page, first).focus();
  await page.keyboard.press("Enter");
  await expect(tile(page, index)).toHaveText("1");
  await expect(tile(page, index)).toHaveAccessibleName(/1 adjacent mine$/);
  await tile(page, index).focus();
  await page.keyboard.press("#");
  await expect(status(page)).toContainText("This 1 has 0 adjacent flags");
  await expect(tile(page, mine)).toHaveAttribute("data-state", "covered");

  await page.getByRole("button", { name: "Flag", exact: true }).tap();
  await expect(page.getByRole("button", { name: "Flag", exact: true })).toHaveAttribute("aria-pressed", "true");
  await tile(page, safe).tap();
  await expect(page.locator(".sweep-remaining")).toHaveText("9");
  await tile(page, safe).focus();
  await page.keyboard.press("f");
  await expect(tile(page, safe)).toHaveAccessibleName(/: covered$/);
  await tile(page, safe).click({ button: "right" });
  await expectNoMineFaces(page);
  await tile(page, index).focus();
  await page.keyboard.press("#");
  await expect(status(page)).toContainText("Mine hit");
  await expect(status(page)).toContainText("1 incorrect flag is marked ×.");
  await expect(tile(page, mine)).toHaveAccessibleName(/mine, exploded$/);
  await expect(tile(page, safe)).toHaveAccessibleName(/incorrect flag, safe tile$/);
  await expect(tile(page, safe)).toHaveText("×");
  await expect(page.locator('.sweep-tile[data-state="mine"]')).toHaveCount(9);
  await newField(page).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tile(page, first)).toHaveAttribute("data-state", "covered");
});

test("an outlined hint leaves marks intact and the exact assisted field and visible time survive reload", async ({ page, baseURL }) => {
  const mount = new URL(baseURL!).pathname;
  const target = 4;
  await deterministic(page, classicSeed);
  const foreign = { version: 1, ...blankField("expert", "no-guess", true) };
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)),
    { key: fieldKey(otherMount(mount)), value: foreign });
  await page.goto("minesweeper/");
  await expect(page.getByRole("combobox", { name: "Difficulty" })).toHaveValue("beginner");
  await tile(page, first).tap();
  const opening = (await saved(page, mount)).state;
  const hint = page.getByRole("button", { name: "Hint", exact: true });
  await hint.click();
  await expect(status(page)).toContainText("Flag row 2, column 5");
  await expect(tile(page, 13)).toHaveAttribute("data-state", "covered");
  expect(await saved(page, mount)).toMatchObject({ state: opening, assisted: true });
  for (const i of [13, 43]) await tile(page, i).click({ button: "right" });
  await tile(page, target).focus();
  await page.keyboard.press("f");
  const before = (await saved(page, mount)).state;
  await hint.click();
  await expect(status(page)).toContainText(/Remove the flag at row \d+, column \d+: .*prove/);
  await expect(tile(page, target)).toHaveAttribute("data-hint", "target");
  for (const index of [5, 23]) await expect(tile(page, index)).toHaveAttribute("data-hint", "clue");
  expect(await saved(page, mount)).toMatchObject({ state: before, assisted: true });
  await advance(page, 2400);
  await expect(elapsed(page)).toHaveText("0:02");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await advance(page, 10_000);
  await expect(elapsed(page)).toHaveText("0:02");
  expect((await saved(page, mount)).elapsedMs).toBe(2400);
  await page.reload();
  await expect(status(page)).toHaveText("Saved field resumed.");
  await expect(tile(page, target)).toHaveAccessibleName(/flagged$/);
  expect(await saved(page, mount)).toMatchObject({ state: before, elapsedMs: 2400, assisted: true });
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), fieldKey(otherMount(mount)))).toEqual(foreign);
  await advance(page, 1100);
  await expect(elapsed(page)).toHaveText("0:03");

  const change = page.getByRole("combobox", { name: "Difficulty" });
  await change.selectOption("expert");
  await expect(page.getByRole("dialog", { name: "Start new field?" })).toBeVisible();
  await advance(page, 5000);
  await expect(elapsed(page)).toHaveText("0:03");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(change).toBeFocused();
  await expect(change).toHaveValue("beginner");
  expect((await saved(page, mount)).state).toEqual(before);
  await tile(page, target).click({ button: "right" });
  await win(page, before!.board);
  await expect(status(page)).toContainText("Assisted (not a record)");
  expect(await page.evaluate(key => localStorage.getItem(key), recordsKey(mount))).toBeNull();
});

test("an unassisted chord clears neighbors; records keep the shortest time by difficulty and mode after a damaged save", async ({ page, context, baseURL }) => {
  const mount = new URL(baseURL!).pathname;
  const { index, mine, safe } = chordSite;
  const board = createBoard("beginner", classicSeed, first);
  const times = { "beginner:classic": 8000, "beginner:no-guess": 18_000, "intermediate:classic": 31_000, "expert:classic": -1 };
  const fixture = {
    [fieldKey(mount)]: "{bad",
    [recordsKey(mount)]: JSON.stringify({ version: 1, times }),
    [recordsKey(otherMount(mount))]: JSON.stringify({ version: 1, times: { "beginner:classic": 600 } }),
  };
  await page.addInitScript(values => {
    for (const [key, value] of Object.entries(values)) if (!localStorage.getItem(key)) localStorage.setItem(key, value);
  }, fixture);
  await deterministic(page, classicSeed);
  await page.goto("minesweeper/");
  const best = page.getByRole("table", { name: "Best times" });
  await expect(page.locator(".sweep-storage")).toContainText("The saved field couldn’t be read");
  await expect(page.locator(".sweep-storage")).toContainText("Some best times couldn’t be read");
  const beginnerTimes = best.getByRole("row", { name: /Beginner/ }).getByRole("cell");
  await expect(beginnerTimes).toHaveText(["0:08.0", "0:18.0"]);
  await expect(tile(page, first)).toHaveAttribute("data-state", "covered");
  await tile(page, first).tap();
  await tile(page, mine).click({ button: "right" });
  await tile(page, index).tap();
  await expect(tile(page, safe)).toHaveAttribute("data-state", "open");
  await advance(page, 2600);
  await win(page, board);
  await expect(status(page)).toContainText("New local best");
  await expect(beginnerTimes).toHaveText(["0:02.6", "0:18.0"]);
  await expect(best.getByRole("row", { name: /Intermediate/ })).toContainText("0:31.0");
  await expect(page.locator(".sweep-storage")).toBeHidden();

  await page.reload();
  await expect(status(page)).toContainText("Field cleared in 0:02.6");
  await newField(page).click();
  await tile(page, first).tap();
  await advance(page, 7000);
  await win(page, board);
  await expect(status(page)).not.toContainText("New local best");
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), recordsKey(mount))).toEqual({
    version: 1, times: { "beginner:classic": 2600, "beginner:no-guess": 18_000, "intermediate:classic": 31_000 },
  });
  expect(await page.evaluate(key => localStorage.getItem(key), recordsKey(otherMount(mount))))
    .toBe(fixture[recordsKey(otherMount(mount))]);

  const unavailable = await context.newPage();
  await unavailable.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Blocked", "SecurityError"); } });
  });
  await unavailable.goto("minesweeper/");
  await expect(unavailable.locator(".sweep-storage")).toContainText("Browser storage is unavailable");
  await tile(unavailable, first).tap();
  await expect(tile(unavailable, first)).toHaveAttribute("data-state", "open");
  await unavailable.close();
});

test("No Guess worker search is cancelable, retries exhaustion with fresh seeds and plays a real certified field", async ({ page, baseURL }) => {
  const mount = new URL(baseURL!).pathname;
  const exhaustedExpertSeed = 1822935481; // The independently verified 192-candidate case in the Rules spec.
  await deterministic(page, [3, exhaustedExpertSeed, 17]);
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    const terminate = Worker.prototype.terminate;
    window.sweepWorkerJobs = [];
    Worker.prototype.postMessage = function(this: Worker, request: NoGuessRequest) {
      window.sweepWorkerJobs.push({ worker: this, request, release: () => post.call(this, request), stopped: false });
    };
    Worker.prototype.terminate = function(this: Worker) {
      const probe = window.sweepWorkerJobs.find(entry => entry.worker === this);
      if (probe) probe.stopped = true;
      terminate.call(this);
    };
  });
  const workerUrls: string[] = [];
  const requests: string[] = [];
  page.on("worker", worker => workerUrls.push(worker.url()));
  page.on("request", event => requests.push(new URL(event.url()).pathname));
  await page.goto("minesweeper/");
  const difficulty = page.getByRole("combobox", { name: "Difficulty" });
  await difficulty.selectOption("expert");
  await page.getByRole("combobox", { name: "Mode" }).selectOption("no-guess");
  const cancel = page.getByRole("button", { name: "Cancel search" });
  await tile(page, 1).tap();
  await expect(cancel).toBeVisible();
  await cancel.click();
  await expect(status(page)).toContainText("Search canceled");
  await expect(tile(page, 1)).toBeFocused();
  await tile(page, 0).tap();
  await expect(cancel).toBeVisible();
  await page.evaluate(() => {
    const [old, current] = window.sweepWorkerJobs;
    for (const worker of [old.worker, current.worker]) {
      worker.dispatchEvent(new MessageEvent("message", { data: { id: old.request.id, board: null } }));
    }
  });
  await expect(cancel).toBeVisible();
  await expect(elapsed(page)).toHaveText("0:00");
  await page.evaluate(() => window.sweepWorkerJobs[1].release());
  await expect(status(page)).toContainText("No certified field was opened");
  await expect(page.locator('.sweep-tile[data-state="covered"]')).toHaveCount(480);
  expect(await saved(page, mount)).toMatchObject({ difficulty: "expert", mode: "no-guess", state: null, elapsedMs: 0 });
  await page.getByRole("button", { name: "Retry search" }).click();
  const posted = await page.evaluate(() => window.sweepWorkerJobs.map(({ request, stopped }) => ({ request, stopped })));
  expect(posted.map(job => job.stopped)).toEqual([true, true, false]);
  expect(posted[1].request).toMatchObject({ first: 0, difficulty: "expert", seed: exhaustedExpertSeed });
  expect(posted[2].request).toMatchObject({ first: 0, difficulty: "expert" });
  expect(posted[2].request.id).not.toBe(posted[1].request.id);
  expect(posted[2].request.seed).not.toBe(posted[1].request.seed);

  await page.evaluate(() => window.sweepWorkerJobs[2].release());
  await expect(tile(page, 0)).toHaveAccessibleName(/empty, no adjacent mines$/);
  await expect(cancel).toBeHidden();
  expect(await page.evaluate(() => window.sweepWorkerJobs[2].stopped)).toBe(true);
  const state = (await saved(page, mount)).state as SweepState;
  expect(state.board.first).toBe(0);
  expect(state.board.clues.filter(clue => clue === -1)).toHaveLength(99);
  await expectNoMineFaces(page);
  await page.reload();
  await expect(page.getByRole("grid")).toHaveAccessibleName("Expert No Guess field");
  expect((await saved(page, mount)).state).toEqual(state);
  await difficulty.selectOption("beginner");
  await page.getByRole("button", { name: "Start new field", exact: true }).click();
  await tile(page, first).tap();
  await page.evaluate(() => window.sweepWorkerJobs[0].release());
  await expect(tile(page, first)).toHaveAccessibleName(/empty, no adjacent mines$/);
  await advance(page, 1900);
  await win(page, (await saved(page, mount)).state!.board);
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), recordsKey(mount)))
    .toEqual({ version: 1, times: { "beginner:no-guess": 1900 } });
  expect(workerUrls.some(url => new URL(url).pathname.startsWith(`${mount}assets/minesweeper-worker-`))).toBe(true);
  expect(requests.filter(path => /\/api\/|\/assets\/(?:ambient|social)-/.test(path))).toEqual([]);
});

test("the enlarged Expert field pans inside the rim and keeps one keyboard tab stop in portrait and landscape", async ({ page, browserName, context }, info) => {
  await page.setViewportSize({ width: 320, height: 730 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("minesweeper/");
  await page.getByRole("combobox", { name: "Difficulty" }).selectOption("intermediate");
  await expect(page.getByRole("grid")).toHaveAttribute("aria-colcount", "16");
  await expect(page.locator(".sweep-remaining")).toHaveText("40");
  await page.getByRole("combobox", { name: "Difficulty" }).selectOption("expert");
  await expect(page.locator(".sweep-tile")).toHaveCount(30 * 16);
  await expect(page.locator(".sweep-remaining")).toHaveText("99");
  await page.getByRole("button", { name: "Enlarge grid" }).tap();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Difficulty" })).toHaveValue("expert");
  await expect(page.getByRole("button", { name: "Fit grid" })).toHaveAttribute("aria-pressed", "true");
  const scroll = page.locator(".sweep-scroll");
  const dimensions = () => scroll.evaluate(node => ({ left: node.scrollLeft, width: node.clientWidth, all: node.scrollWidth }));
  await expect.poll(async () => (await dimensions()).left).toBe(0);
  expect((await dimensions()).all).toBeGreaterThan(1500);
  expect((await tile(page, 0).boundingBox())!.width).toBe(52);
  await scroll.scrollIntoViewIfNeeded();
  const box = (await scroll.boundingBox())!;
  if (browserName === "chromium") {
    const session = await context.newCDPSession(page);
    const y = box.y + 35;
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + 235, y }] });
    for (let x = box.x + 210; x > box.x + 30; x -= 30) {
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  } else {
    // Mobile WebKit cannot emit a drag or wheel through Playwright.
    await scroll.evaluate(node => node.scrollBy(230, 0));
  }
  await expect.poll(async () => (await dimensions()).left).toBeGreaterThan(50);
  await expect(page.locator('.sweep-tile[data-state="covered"]')).toHaveCount(480);
  await fitsPhone(page);

  await tile(page, 0).focus();
  await page.keyboard.press("Control+End");
  await expect(tile(page, 479)).toBeFocused();
  await expect(selected(page)).toHaveCount(1);
  await expect(selected(page)).toHaveAttribute("data-cell", "479");
  await page.keyboard.press("Home");
  await expect(tile(page, 450)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(tile(page, 420)).toBeFocused();
  await page.keyboard.press("End");
  await expect(tile(page, 449)).toBeFocused();
  await page.setViewportSize({ width: 740, height: 340 });
  await expect(tile(page, 449)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(tile(page, 448)).toBeFocused();
  await fitsPhone(page);
  const [tileBox, scrollBox] = await Promise.all([tile(page, 448).boundingBox(), scroll.boundingBox()]);
  expect(tileBox!.x).toBeGreaterThanOrEqual(scrollBox!.x);
  expect(tileBox!.x + tileBox!.width).toBeLessThanOrEqual(scrollBox!.x + scrollBox!.width);
  await page.keyboard.press(" ");
  await expect(tile(page, 448)).toHaveAccessibleName(/empty, no adjacent mines$/);
  await page.screenshot({ path: info.outputPath("minesweeper-expert-landscape.png") });
});

async function openExpert(page: Page) {
  await page.goto("minesweeper/");
  await page.getByRole("combobox", { name: "Difficulty" }).selectOption("expert");
  await expect(page.getByRole("grid")).toHaveAttribute("aria-colcount", "30");
  await expect(page.getByRole("grid")).toHaveAttribute("aria-rowcount", "16");
  await expect(page.locator(".sweep-tile")).toHaveCount(480);
}

function expertGeometry(page: Page) {
  return page.locator(".shell .sweep-scroll").evaluate(scroll => {
    const rim = scroll.getBoundingClientRect();
    const left = rim.left + scroll.clientLeft, top = rim.top + scroll.clientTop;
    const right = left + scroll.clientWidth, bottom = top + scroll.clientHeight;
    const cell = (index: number) => scroll.querySelector(`.sweep-tile[data-cell="${index}"]`)!.getBoundingClientRect();
    const start = cell(0), end = cell(479);
    const contains = (rect: DOMRect) => rect.left >= left - 1 && rect.right <= right + 1
      && rect.top >= top - 1 && rect.bottom <= bottom + 1;
    const { overflowX, overflowY } = getComputedStyle(scroll);
    const root = document.documentElement;
    return {
      viewport: [scroll.clientWidth, scroll.clientHeight],
      content: [scroll.scrollWidth, scroll.scrollHeight],
      pan: [scroll.scrollLeft, scroll.scrollTop],
      overflow: [overflowX, overflowY],
      pageOverflow: root.scrollWidth - root.clientWidth,
      firstInside: contains(start),
      lastInside: contains(end),
      lastBelowFold: end.bottom > root.clientHeight,
      tileSize: Math.min(start.width, start.height, end.width, end.height),
    };
  });
}

async function expectExpertFit(page: Page) {
  const view = await expertGeometry(page);
  expect(view.content, "Expert Fit content must not exceed the inner scrollport on either axis").toEqual(view.viewport);
  expect(view).toMatchObject({
    pan: [0, 0], overflow: [expect.stringMatching(/^(auto|visible)$/), expect.stringMatching(/^(auto|visible)$/)],
    pageOverflow: 0, firstInside: true, lastInside: true,
  });
  expect(view.tileSize).toBeGreaterThanOrEqual(28);
  await expect(page.locator(".sweep-pan")).toBeHidden();
  return view;
}

test.describe("desktop Minesweeper", () => {
  test.use({ isMobile: false, hasTouch: false });

  for (const viewport of [{ width: 1523, height: 843 }, { width: 1280, height: 800 }, { width: 1024, height: 768 }]) {
    test(`Expert Fit shows the full field at ${viewport.width}×${viewport.height}`, async ({ page, baseURL }) => {
      const mount = new URL(baseURL!).pathname;
      await page.setViewportSize(viewport);
      await deterministic(page, classicSeed);
      await openExpert(page);
      const fit = await expectExpertFit(page);
      if (viewport.width === 1024) {
        const ledger = page.getByRole("table", { name: "Best times" });
        await expect(ledger).toBeVisible();
        const [board, records] = await Promise.all([page.locator(".sweep-board").boundingBox(), ledger.boundingBox()]);
        expect(records!.y).toBeGreaterThanOrEqual(board!.y + board!.height);
      }
      if (viewport.width !== 1280) return;

      const firstCell = tile(page, 0), lastCell = tile(page, 479);
      const enlarge = page.getByRole("button", { name: "Enlarge grid" });
      await firstCell.click();
      await expect(firstCell).toHaveAttribute("data-state", "open");
      const originalState = (await saved(page, mount)).state;
      await enlarge.click();
      await expect(page.locator(".sweep-pan")).toBeVisible();
      const enlarged = await expertGeometry(page);
      expect(enlarged.tileSize).toBe(52);
      expect(enlarged.content[0]).toBeGreaterThan(enlarged.viewport[0]);
      expect(enlarged.content[1]).toBeGreaterThan(enlarged.viewport[1]);
      await firstCell.focus();
      await page.keyboard.press("Control+End");
      await expect(lastCell).toBeFocused();
      const panned = await expertGeometry(page);
      expect(panned.lastInside).toBe(true);
      expect(panned.pan[0]).toBeGreaterThan(0);
      expect(panned.pan[1]).toBeGreaterThan(0);
      await page.getByRole("button", { name: "Fit grid" }).click();
      expect((await expectExpertFit(page)).tileSize).toBe(fit.tileSize);
      expect((await saved(page, mount)).state).toEqual(originalState);
      await expect(firstCell).toHaveAttribute("data-state", "open");

      await page.setViewportSize({ width: viewport.width, height: 560 });
      await page.evaluate(() => window.scrollTo(0, 0));
      expect((await expectExpertFit(page)).lastBelowFold).toBe(true);
      await firstCell.focus();
      await page.keyboard.press("Control+End");
      await expect(lastCell).toBeFocused();
      await expect(lastCell).toBeInViewport({ ratio: 0.99 });
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      await expectExpertFit(page);
    });
  }
});

test("Expert Fit on touch pans to the last tile without losing the field on resize", async ({ page, baseURL }) => {
  const mount = new URL(baseURL!).pathname;
  const portrait = { width: 320, height: 730 }, landscape = { width: 740, height: 340 };
  await page.setViewportSize(portrait);
  await deterministic(page, classicSeed);
  await openExpert(page);
  const firstCell = tile(page, 0), lastCell = tile(page, 479);
  await firstCell.tap();
  await expect(firstCell).toHaveAttribute("data-state", "open");
  const originalState = (await saved(page, mount)).state;

  // Fractional layout offsets vary with the platform's font metrics.
  for (const [viewport, padding] of [[portrait, 0], [portrait, 0.5], [landscape, 0]] as const) {
    await page.setViewportSize(viewport);
    await page.locator(".sweep-mast").evaluate((mast, padding) => { mast.style.paddingBlockEnd = `${padding}px`; }, padding);
    await expect(page.locator(".sweep-pan")).toBeVisible();
    const view = await expertGeometry(page);
    expect(view.tileSize).toBeGreaterThanOrEqual(28);
    expect(view.content[0]).toBeGreaterThan(view.viewport[0]);
    expect(view.overflow[0]).toMatch(/^(auto|scroll)$/);
    await fitsPhone(page);

    await firstCell.focus();
    await page.keyboard.press("Control+End");
    await expect(lastCell).toBeFocused();
    await expect(lastCell).toBeInViewport({ ratio: 0.99 });
    if (padding) {
      const inset = await lastCell.evaluate(cell => document.documentElement.clientHeight - cell.getBoundingClientRect().bottom);
      expect(inset, "keyboard scrolling leaves room at the document edge").toBeGreaterThanOrEqual(2);
    }
    const panned = await expertGeometry(page);
    expect(panned.lastInside).toBe(true);
    expect(panned.pan[0]).toBeGreaterThan(0);
    expect(panned.pageOverflow).toBe(0);
    expect((await saved(page, mount)).state).toEqual(originalState);
    await expect(firstCell).toHaveAttribute("data-state", "open");
  }
});
