import { expect, test } from "@playwright/test";
import type { Locator, Page, Response, TestInfo } from "@playwright/test";
import type { CrapsView } from "../src/portal/games/craps-table";
import type { MultiplayerTable } from "../src/portal/games/multiplayer";
import { ballRadius, defaultPoolCamera, makePoolView, viewHeight, viewWidth } from "../src/portal/games/pool-camera";
import type { PoolAction, PoolActionMotion, PoolVariant, PoolView } from "../src/portal/games/pool-types";
import { fitsPhone, poolMark, poolPixels, receive, withPoolTouches } from "./portal-support";

type DiceGame = "farkle" | "backgammon";
type Table<P> = MultiplayerTable<P> & { position: P };
type Farkle = {
  turn: number; phase: "roll" | "keep" | "finished"; dice: number[]; kept: number[];
  turnPoints: number; canRoll: boolean; canBank: boolean; choices: { mask: number; points: number }[];
  recentTurns: { seat: number; kind: "banked" | "farkle"; points: number; dice: number[] }[];
};
type Move = { from: number; to: number; die: number };
type Backgammon = {
  turn: number; points: number[]; bar: number[]; off: number[]; dice: number[]; remaining: number[];
  lastTurn: { seat: number; dice: number[] } | null;
  legalActions: { canRoll: boolean; canPass: boolean; moves: Move[] } | null;
};

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const point = (page: Page, index: number) => button(page, new RegExp(`^Point ${index}\\b`, "i"));
const die = (page: Page, index: number, face: number) => button(page, `Die ${index + 1}: ${face}`);
const api = (base: string, game: DiceGame | "pool" | "craps") => new URL(`api/${game}`, base).href;
const tableUrl = (base: string, game: Parameters<typeof api>[1], table: { id: string }) => `${api(base, game)}/tables/${table.id}`;
const status = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });

async function payload<T>(response: Response): Promise<T> {
  const raw = await response.text();
  expect(response.status(), `${new URL(response.url()).pathname}: ${raw}`).toBe(200);
  return JSON.parse(raw) as T;
}

async function create<P>(page: Page, base: string, game: DiceGame, bots: boolean) {
  await page.goto(new URL(`${game}/`, base).href);
  await page.getByRole("textbox", { name: "Display name" }).fill("Cedar");
  const response = receive(page, `${api(base, game)}/tables`, "POST");
  await button(page, bots ? "Play a bot" : "Invite a friend").tap();
  const table = await payload<Table<P>>(await response);
  expect(table).toMatchObject({ status: bots ? "playing" : "waiting", seat: 0 });
  expect(table.seats[1]).toMatchObject({ occupied: bots, bot: bots });
  return table;
}

async function invite<P>(pages: readonly [Page, Page], base: string, game: DiceGame) {
  const [host, friend] = pages;
  const waiting = await create<P>(host, base, game, false);
  await expect(status(host, "Waiting for players")).toBeVisible();
  const link = host.getByLabel("Invite link", { exact: true });
  await expect(link).not.toHaveValue("");
  const invitation = new URL(await link.inputValue());
  expect(invitation.href).toBe(new URL(`${game}/#invite=${waiting.invite}`, base).href);
  const bare = new URL(invitation.href);
  bare.pathname = bare.pathname.slice(0, -1);
  bare.search = "?from=invite";
  invitation.search = bare.search;
  await friend.goto(bare.href);
  await expect(friend).toHaveURL(invitation.href);
  await friend.getByRole("textbox", { name: "Display name" }).fill("Pine");
  const response = receive(friend, `${api(base, game)}/join`, "POST");
  await button(friend, "Join table").tap();
  const joined = await payload<Table<P>>(await response);
  expect(joined).toMatchObject({ id: waiting.id, seat: 1, status: "playing", invite: null });
  expect(joined.seats.map(seat => seat.name)).toEqual(["Cedar", "Pine"]);
  invitation.hash = "";
  await expect(friend).toHaveURL(invitation.href);
  await expect(status(host, "Waiting for players")).toBeHidden();
  return joined;
}

async function act<P>(table: Table<P>, url: string, page: Page, control: Locator, action: object) {
  const pending = receive(page, `${url}/actions`, "POST");
  await control.tap();
  const response = await pending;
  expect(response.request().postDataJSON()).toEqual({ revision: table.revision, action });
  const after = await payload<Table<P>>(response);
  expect(after).toMatchObject({ id: table.id, revision: table.revision + 1, seat: table.seat });
  return after;
}

async function reload<P>(page: Page, url: string, table: Table<P>) {
  const pending = receive(page, url, "GET");
  await page.reload();
  expect(await payload(await pending)).toEqual(table);
}

async function read<P>(page: Page, url: string): Promise<Table<P>> {
  const response = await page.request.get(url);
  expect(response.ok(), new URL(url).pathname).toBe(true);
  return response.json();
}

function validDice(dice: number[], count: number) {
  expect(dice).toHaveLength(count);
  for (const face of dice) expect([1, 2, 3, 4, 5, 6]).toContain(face);
}

type PoolReply = Table<PoolView> & { variant: PoolVariant; actionMotion?: PoolActionMotion };

async function setupFelt(page: Page, base: string, game: "pool" | "craps") {
  const bare = new URL(game, base);
  bare.search = "?from=catalog";
  await page.goto(bare.href);
  await expect(page).toHaveURL(new URL(`${game}/?from=catalog`, base).href);
  await expect(button(page, "Play solo")).toBeEnabled();
}

async function startFelt<P>(page: Page, base: string, game: "pool" | "craps", label: string, body: object) {
  const pending = receive(page, `${api(base, game)}/tables`, "POST");
  await button(page, label).tap();
  const response = await pending;
  expect(response.request().postDataJSON()).toEqual(body);
  return payload<P>(response);
}

function assertShot(trace: PoolActionMotion | undefined, before: PoolView) {
  expect(trace).toBeDefined();
  expect(trace?.fromShotNumber).toBe(before.shotNumber);
  expect(trace!.frameMs).toBeGreaterThan(0);
  expect(trace!.frameMs).toBeLessThanOrEqual(130);
  expect(trace!.frames.length).toBeGreaterThanOrEqual(2);
  expect(trace!.frames.length).toBeLessThanOrEqual(40);
  expect(trace!.frames.every(frame => frame.map(ball => ball.id).join() === before.balls.map(ball => ball.id).join())).toBe(true);
}

type ReplayProbe = Window & {
  poolReplayStarts?: number; poolReplayStart?: number; poolReplayElapsed?: number; poolSwitchedDuringReplay?: boolean;
};
async function observePoolReplay(page: Page, switchCamera: boolean) {
  await page.addInitScript(changeView => {
    new MutationObserver(records => {
      for (const { target, oldValue } of records) {
        const scene = target as HTMLElement;
        const report = window as ReplayProbe;
        if (oldValue !== null) {
          if (!scene.hasAttribute("data-replaying") && report.poolReplayStart !== undefined)
            report.poolReplayElapsed = performance.now() - report.poolReplayStart;
          continue;
        }
        if (!scene.hasAttribute("data-replaying")) continue;
        report.poolReplayStart = performance.now();
        report.poolReplayStarts = (report.poolReplayStarts ?? 0) + 1;
        if (!changeView || report.poolReplayStarts !== 1) continue;
        const cue = scene.querySelector('[data-ball-id="0"]')!;
        const before = cue.getAttribute("transform");
        const presets = scene.closest(".pool-presentation")!.querySelectorAll<HTMLButtonElement>(".pool-presets button");
        [...presets].find(button => button.textContent === "Cue view")!.click();
        report.poolSwitchedDuringReplay = scene.hasAttribute("data-replaying") && cue.getAttribute("transform") !== before;
      }
    }).observe(document, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ["data-replaying"] });
  }, switchCamera);
  return () => page.evaluate(() => (window as ReplayProbe).poolReplayStarts ?? 0);
}

async function useFlatPool(page: Page) {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value: function (this: HTMLCanvasElement, ...args: unknown[]) {
        return args[0] === "webgl2" ? null : Reflect.apply(getContext, this, args);
      },
    });
  });
}

async function assertPoolFullscreen(page: Page, stage: Locator, mode: "native" | "in-app") {
  const panel = page.locator(".pool-presentation");
  await expect(panel).toHaveAttribute("data-fullscreen", mode);
  expect(await panel.evaluate(panel => document.fullscreenElement === panel)).toBe(mode === "native");
  const exit = button(page, "Exit fullscreen");
  await expect(exit).toBeFocused();
  await expect(page.locator(".site-nav")).toBeHidden();
  await expect(page.getByRole("list", { name: "Pool seats", exact: true })).toBeHidden();
  await expect(button(page, "Leave table")).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Players", exact: true })).toBeHidden();
  await expect(stage.locator("canvas")).toHaveCount(1);
  const { width, height } = page.viewportSize()!;
  expect(await panel.boundingBox()).toEqual({ x: 0, y: 0, width, height });
  expect(await panel.evaluate(panel => panel.scrollHeight)).toBeLessThanOrEqual(height);
  expect((await stage.boundingBox())!.height).toBeGreaterThan(150);
  await fitsPhone(page);
}

async function dragPool(page: Page, stage: Locator, touch: boolean, dx: number, dy: number) {
  await stage.scrollIntoViewIfNeeded();
  const box = (await stage.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  if (!touch) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
    return;
  }
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let i = 1; i <= 4; i++)
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx * i / 4, y: y + dy * i / 4 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally { await session.detach(); }
}

const poolFrame = (stage: Locator, path?: string) => stage.screenshot({ path, scale: "css",
  style: ".pool-stage { outline: none !important } .pool-stage svg { visibility: hidden }" });

async function poolSurface(page: Page, stage: Locator, ids: number[], path?: string) {
  const png = await poolFrame(stage, path);
  const balls = await stage.evaluate((node, { ids, viewWidth, viewHeight, ballRadius }) => {
    const { width, height } = node.getBoundingClientRect();
    return ids.map(id => {
      const mark = node.querySelector<SVGGElement>(`[data-ball-id="${id}"]`)!;
      const { e, f } = mark.transform.baseVal.getItem(0).matrix;
      const { a } = mark.transform.baseVal.getItem(1).matrix;
      // Use the WebGL overlay's viewBox in stage-local pixels, independent of page scrolling.
      return { x: width * (.5 + e / viewWidth), y: height * (.5 + f / viewHeight), radius: a * width / viewWidth * ballRadius };
    });
  }, { ids, viewWidth, viewHeight, ballRadius });
  return page.evaluate(async ({ bytes, balls }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${bytes}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.ceil(2 * Math.max(...balls.map(ball => ball.radius))) + 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const points = balls.map(({ x, y, radius }) => {
      const left = Math.floor(x - radius), top = Math.floor(y - radius), side = Math.ceil(2 * radius) + 1;
      ctx.clearRect(0, 0, side, side);
      ctx.drawImage(image, left, top, side, side, 0, 0, side, side);
      const { data } = ctx.getImageData(0, 0, side, side);
      if (!data[3]) throw new Error("Cannot read the opaque Pool scene from its screenshot");
      let red = 0, redX = 0, redY = 0, ink = 0, inkX = 0, inkY = 0, cap = 0, capArea = 0;
      for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
        const u = (left + i + .5 - x) / radius, v = (top + j + .5 - y) / radius;
        if (u * u + v * v > .91 * .91) continue;
        const [r, g, b] = data.subarray(4 * (j * side + i), 4 * (j * side + i) + 3);
        const oxide = Math.max(0, r - 1.3 * g - 12);
        red += oxide; redX += u * oxide; redY += v * oxide;
        if (r < 94 && r > g * 1.06 && g > b) { ink++; inkX += u; inkY += v; }
        if (Math.hypot(u - .67, v - .50) < .15) { cap += r - g; capArea++; }
      }
      return { x, y, radius, red, redX: redX / Math.max(1, red), redY: redY / Math.max(1, red),
        ink, inkX: inkX / Math.max(1, ink), inkY: inkY / Math.max(1, ink), cap: cap / Math.max(1, capArea) };
    });
    canvas.width = 0;
    return points;
  }, { bytes: png.toString("base64"), balls });
}

async function freezePoolClock(page: Page) {
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 500));
}

async function capturePoolViews(page: Page, stage: Locator, size: number, info: TestInfo, browserName: string) {
  const orbit = button(page, "Orbit");
  const save = (view: string) => stage.screenshot({ path: info.outputPath(`pool-${size}-${view}.png`) });
  await expect(button(page, "Table view")).toHaveAttribute("aria-pressed", "true");
  await save("table");
  const table = await poolFrame(stage);
  expect((await poolPixels(page, table)).felt, "The original baize needs to occupy the stage, not just an avatar-sized canvas")
    .toBeGreaterThan(.12);
  await button(page, "Cue view").click();
  await expect(button(page, "Cue view")).toHaveAttribute("aria-pressed", "true");
  await save("cue");
  const cue = await poolFrame(stage);
  expect(cue.equals(table)).toBe(false);
  expect((await poolMark(stage, 0)).scale / (await poolMark(stage, 1)).scale).toBeGreaterThan(1.25);
  await button(page, "Overhead view").click();
  await save("overhead");
  const overhead = await poolFrame(stage);
  expect(overhead.equals(cue) || overhead.equals(table)).toBe(false);
  expect((await poolMark(stage, 0)).scale / (await poolMark(stage, 1)).scale).toBeCloseTo(1, 2);
  await orbit.press("Enter");
  await expect(stage).toBeFocused();
  await expect(orbit).toHaveAttribute("aria-pressed", "true");
  await dragPool(page, stage, size === 320 && browserName === "chromium", 38, 21);
  await save("orbit");
  const orbited = await poolFrame(stage);
  expect(orbited.equals(table)).toBe(false);
  await stage.press("ArrowRight");
  const turned = await poolFrame(stage);
  expect(turned.equals(orbited)).toBe(false);
  const scale = (await poolMark(stage, 1)).scale;
  await button(page, "Zoom in").press("Enter");
  expect((await poolFrame(stage)).equals(turned)).toBe(false);
  expect((await poolMark(stage, 1)).scale).toBeGreaterThan(scale);
  await button(page, "Zoom out").press("Enter");
  expect((await poolMark(stage, 1)).scale).toBeCloseTo(scale, 3);
  if (size !== 320 || browserName !== "webkit") {
    const box = (await stage.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -40);
    await expect.poll(async () => (await poolMark(stage, 1)).scale).toBeGreaterThan(scale);
    await button(page, "Zoom out").press("Enter");
  }
  await stage.press("Escape");
  await expect(orbit).toBeFocused();
  await expect(orbit).toHaveAttribute("aria-pressed", "false");
  return table;
}

async function losePoolContext(page: Page, stage: Locator) {
  await stage.locator("canvas").evaluate(canvas => {
    const extension = (canvas as HTMLCanvasElement).getContext("webgl2")!.getExtension("WEBGL_lose_context");
    if (!extension) throw new Error("Cannot exercise real WebGL context loss");
    canvas.addEventListener("test-restore-pool", () => extension.restoreContext(), { once: true });
    extension.loseContext();
  });
  await expect(stage).toHaveAttribute("data-renderer", "2d");
  await expect(button(page, "Table view")).toBeHidden();
  await expect(stage.locator(".pool-flat-table")).toBeVisible();
  await expect(page.getByText("Showing the 2D overhead table.", { exact: false })).toBeVisible();
}

async function assertCrapsDice(page: Page, { dice, rollNumber }: CrapsView) {
  const [a, b] = dice;
  const tray = page.getByRole("img", { name: `Dice: ${a} and ${b}` });
  validDice(dice, 2);
  await expect(tray).toBeVisible();
  await expect(tray.locator(".craps-die").first()).toHaveAttribute("data-face", String(a));
  await expect(tray.locator(".craps-die").last()).toHaveAttribute("data-face", String(b));
  for (const [i, face] of dice.entries()) {
    const die = tray.locator(".craps-die").nth(i);
    await expect(die.locator(`[data-up][data-value="${face}"] .craps-pip`)).toHaveCount(face);
    const planes = await die.locator(".craps-face").evaluateAll(nodes => nodes.map(node => {
      const plane = node as SVGGElement;
      const { a, b, c, d } = plane.getCTM()!;
      return { size: Math.abs(a * d - b * c), value: Number(plane.dataset.value) };
    }).sort((a, b) => b.size - a.size));
    expect(planes).toHaveLength(3);
    expect(planes[0].value).toBe(face);
    expect(planes[2].size).toBeGreaterThan(0);
  }
  await expect(page.locator(".craps-roll-value")).toHaveText(`Roll ${rollNumber} · ${a} + ${b} = ${a + b}`);
}

async function keep(page: Page, url: string, table: Table<Farkle>) {
  const { choices, dice, turnPoints } = table.position;
  const choice = [...choices].sort((a, b) => b.points - a.points)[0];
  expect(choice.points).toBeGreaterThan(0);
  const indices = [...dice.keys()].filter(index => choice.mask & (1 << index));
  for (const index of indices) await die(page, index, dice[index]).tap();
  const kept = await act(table, url, page, button(page, "Keep"), { kind: "keep", dice: indices });
  expect(kept.position.turnPoints).toBe(turnPoints + choice.points);
  expect(kept.position.kept).toEqual(indices);
  await expect(page.getByLabel("Unbanked points", { exact: true })).toHaveText(kept.position.turnPoints.toLocaleString("en-US"));
  await expect(button(page, "Roll")).toBeEnabled();
  return kept;
}

async function moveChecker(page: Page, url: string, table: Table<Backgammon>) {
  const move = table.position.legalActions?.moves[0];
  expect(move, "The seated player should have a legal checker move").toBeDefined();
  const side = table.seat === 0 ? "Ivory" : "Umber";
  await (move!.from === 0 ? button(page, new RegExp(`^${side} bar:`)) : point(page, move!.from)).tap();
  await expect(status(page, /Choose a highlighted destination/)).toBeVisible();
  return act(table, url, page, point(page, move!.to), { kind: "move", ...move });
}

test.describe("mounted felt tables", () => {
  test.beforeEach(({ baseURL }) => {
    test.skip(!baseURL || !/^\/(?:game-)?portal\/$/.test(new URL(baseURL).pathname), "Requires the published portal.");
  });

  for (const variant of ["eight-ball", "nine-ball"] as const) {
    test(`Pool plays and resumes a ${variant} solo rack with an authoritative shot trace`, async ({ page, browser, browserName, baseURL }, info) => {
      const base = baseURL!;
      await page.setViewportSize({ width: 320, height: 760 });
      const flat = variant === "nine-ball";
      await page.emulateMedia({ reducedMotion: flat ? "reduce" : "no-preference" });
      if (flat) await useFlatPool(page);
      const staged = await observePoolReplay(page, !flat);
      await setupFelt(page, base, "pool");
      const game = page.getByRole("combobox", { name: "Game variant", exact: true });
      await expect(game.locator("option")).toHaveText(["8-ball", "9-ball"]);
      await expect(page.getByRole("combobox", { name: "Players", exact: true }).locator("option"))
        .toHaveText(["1 player (solo)", "2 players", "3 players", "4 players"]);
      await expect(page.getByRole("combobox", { name: "Table visibility", exact: true })).toBeHidden();
      await expect(button(page, "Invite a friend")).toBeHidden();
      await game.selectOption(variant);
      const table = await startFelt<PoolReply>(page, base, "pool", "Play solo", { players: 1, bots: false, variant });
      expect(table).toMatchObject({ variant, position: { variant, shotNumber: 0, motion: null, turnSeat: 0 }, invite: null, status: "playing" });
      expect(table.position.balls.map(ball => ball.id)).toEqual(Array.from({ length: flat ? 10 : 16 }, (_, id) => id));
      const stage = page.locator(".pool-stage");
      const url = tableUrl(base, "pool", table);
      const camera = page.getByRole("group", { name: "Camera controls" });
      await expect(stage).toHaveAttribute("data-shot", "0");
      if (flat) {
        await expect(stage).toHaveAttribute("data-renderer", "2d");
        await expect(page.getByText("WebGL2 unavailable.", { exact: false })).toBeVisible();
        await expect(camera).toBeHidden();
      } else {
        await expect(stage).toHaveAttribute("data-renderer", "webgl2");
        await expect(stage.locator("canvas")).toBeVisible();
        await expect(button(page, "Orbit")).toHaveAttribute("aria-pressed", "true");
        await expect(camera.getByText("Turn off Orbit to aim.", { exact: false })).toBeVisible();
        await expect(stage).not.toBeFocused();
        await button(page, "Orbit").tap();
        await expect(stage).not.toHaveAttribute("data-orbiting");
      }
      expect(await staged()).toBe(0);
      const aim = page.getByRole("slider", { name: /^Aim angle/ });
      const aimAt = page.getByRole("combobox", { name: "Aim at ball", exact: true });
      if (flat) {
        await button(page, "Fullscreen").tap();
        await expect(button(page, "Exit fullscreen")).toBeFocused();
        await expect(camera).toBeHidden();
        const [cue, ...rack] = table.position.balls;
        const target = rack.reduce((outer, ball) => Math.abs(ball.y - cue.y) > Math.abs(outer.y - cue.y) ? ball : outer);
        const { x, y } = await poolMark(stage, target.id);
        await stage.tap({ position: { x, y } });
        await expect(aimAt).toHaveValue("");
        const entered = Number(await aim.inputValue()) * Math.PI / 180;
        const expected = Math.atan2(target.y - cue.y, target.x - cue.x);
        expect(Math.abs(Math.atan2(Math.sin(entered - expected), Math.cos(entered - expected)))).toBeLessThan(.02);
        await button(page, "Exit fullscreen").tap();
        await expect(button(page, "Fullscreen")).toBeFocused();
        await aim.press("ArrowRight");
        await expect(aimAt).toHaveValue("");
      } else {
        const openingAngle = await aim.inputValue(), openingTarget = await aimAt.inputValue();
        const commands: unknown[] = [];
        page.on("request", request => { if (request.url() === `${url}/actions`) commands.push(request.postDataJSON()); });
        const board = (await stage.boundingBox())!;
        expect(board.height).toBeGreaterThan(215);
        for (const control of await camera.getByRole("button").all()) {
          expect((await control.boundingBox())!.width).toBeGreaterThanOrEqual(44);
          expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        await capturePoolViews(page, stage, 320, info, browserName);
        if (browserName === "chromium") {
          await page.setViewportSize({ width: 320, height: 610 });
          await page.evaluate(() => window.scrollTo(0, 0));
          await dragPool(page, page.locator(".pool-feature .felt-header"), true, 0, -90);
          await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(10);
          await page.setViewportSize({ width: 320, height: 760 });
        }
        await stage.tap({ position: { x: 3, y: 3 } }); // Room, not felt.
        await expect(aim).toHaveValue(openingAngle);
        await expect(aimAt).toHaveValue(openingTarget);
        expect(commands).toEqual([]);
        const ball = await poolMark(stage, 1);
        const rendered = await poolPixels(page, await poolFrame(stage), ball);
        const [r, g, b] = rendered.center!;
        expect(r).toBeGreaterThan(g);
        expect(g).toBeGreaterThan(b);
        await stage.tap({ position: { x: ball.x, y: ball.y } });
        await expect(aimAt).toHaveValue("");
        const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false,
          deviceScaleFactor: 1, storageState: await page.context().storageState() });
        try {
          const wide = await desktop.newPage();
          await wide.goto(new URL("pool/", base).href);
          const wideStage = wide.locator(".pool-stage");
          await expect(wideStage).toHaveAttribute("data-renderer", "webgl2");
          await expect(button(wide, "Orbit")).toHaveAttribute("aria-pressed", "false");
          await fitsPhone(wide);
          await wide.screenshot({ path: info.outputPath("pool-eight-ball-1440.png"), fullPage: true });
          const initial = await capturePoolViews(wide, wideStage, 1440, info, browserName);
          await button(wide, "Reset view").press("Enter");
          expect((await poolFrame(wideStage)).equals(initial)).toBe(true);
        } finally { await desktop.close(); }
        expect(commands).toEqual([]);
      }
      await page.getByRole("slider", { name: /^Power/ }).press(flat ? "Home" : "End");
      await fitsPhone(page);
      await page.screenshot({ path: info.outputPath(`pool-${variant}-320.png`), fullPage: true });
      const pending = receive(page, `${url}/actions`, "POST");
      if (flat) await button(page, "Shoot").press("Enter");
      else await button(page, "Shoot").tap();
      const response = await pending;
      const { action, revision } = response.request().postDataJSON() as { action: PoolAction; revision: number };
      expect(revision).toBe(table.revision);
      expect(action).toEqual({ kind: "shoot", power: flat ? .01 : 1, angle: expect.any(Number) });
      expect(action.angle).toBeGreaterThanOrEqual(0);
      expect(action.angle).toBeLessThan(2 * Math.PI);
      if (!flat) {
        const [cue, ball] = table.position.balls;
        const expected = Math.atan2(ball.y - cue.y, ball.x - cue.x);
        expect(Math.abs(Math.atan2(Math.sin(action.angle - expected), Math.cos(action.angle - expected)))).toBeLessThan(.02);
      }
      const reply = await payload<PoolReply>(response);
      assertShot(reply.actionMotion, table.position);
      expect(reply.actionMotion!.frames.at(-1)).toEqual(reply.position.balls);
      await expect(stage).toHaveAttribute("data-shot", "1");
      if (!flat) {
        await expect.poll(staged).toBe(1);
        expect(await page.evaluate(() => (window as ReplayProbe).poolSwitchedDuringReplay)).toBe(true);
      } else expect(await staged()).toBe(0);
      await expect(stage).not.toHaveAttribute("data-replaying");
      if (!flat) {
        const expected = reply.actionMotion!.frameMs * (reply.actionMotion!.frames.length - 1);
        const elapsed = await page.evaluate(() => (window as ReplayProbe).poolReplayElapsed!);
        expect(expected).toBeGreaterThan(850);
        expect(elapsed, `Playback of the real ${expected} ms break`).toBeGreaterThanOrEqual(expected - 70);
        expect(elapsed).toBeLessThan(expected + 700);
        await info.attach("Pool break cadence", { body: JSON.stringify({ expected, elapsed }), contentType: "application/json" });
        await button(page, "Reset view").press("Enter");
      }
      expect(await staged()).toBe(flat ? 0 : 1);
      await expect(stage.locator(".pool-ball-mark:not([data-off])")).toHaveCount(
        reply.position.balls.filter(ball => !ball.pocketed).length + Number(reply.position.ballInHand && reply.position.balls[0].pocketed));
      const { actionMotion: unused, ...saved } = reply;
      await reload(page, url, saved);
      await expect(stage).toHaveAttribute("data-shot", "1");
      expect(await staged()).toBe(0);
      if (!flat) {
        await expect(button(page, "Orbit")).toHaveAttribute("aria-pressed", "true");
        await button(page, "Orbit").press("Enter");
        await losePoolContext(page, stage);
        await expect(stage).not.toHaveAttribute("data-orbiting");
        await stage.locator("canvas").dispatchEvent("test-restore-pool");
        await expect(camera).toBeVisible();
        await expect(button(page, "Orbit")).toHaveAttribute("aria-pressed", "false");
        expect(await staged()).toBe(0);
      }
      if (flat) {
        await page.goto(base);
        const shelf = page.getByRole("region", { name: "Continue playing", exact: true });
        const save = shelf.getByRole("button", { name: "Continue Pool", exact: true });
        const resumed = receive(page, url, "GET");
        await save.tap();
        expect(await payload(await resumed)).toMatchObject({ id: table.id, variant: "nine-ball", revision: saved.revision });
        await page.goto(base);
        await shelf.getByRole("button", { name: "Start fresh: Pool", exact: true }).tap();
        const confirm = page.getByRole("dialog", { name: "Start fresh?" });
        const fresh = receive(page, `${api(base, "pool")}/tables`, "POST");
        const reopened = page.waitForResponse(response => response.request().method() === "GET" && response.url() !== url &&
          response.url().startsWith(`${api(base, "pool")}/tables/`));
        await confirm.getByRole("button", { name: "Start fresh", exact: true }).tap();
        const response = await fresh;
        expect(response.request().postDataJSON()).toEqual({ players: 1, bots: false, variant: "nine-ball" });
        expect(response.ok()).toBe(true);
        const newTable = await payload<PoolReply>(await reopened);
        expect(newTable.id).not.toBe(table.id);
        expect(newTable.position).toMatchObject({ variant: "nine-ball", shotNumber: 0 });
        expect(await (await page.request.get(url)).json()).toMatchObject({ revision: saved.revision });
      }
    });
  }

  test("Pool fullscreen targets the running table and restores it on browser exit", async ({ page, baseURL }, info) => {
    const base = baseURL!;
    await page.setViewportSize({ width: 704, height: 320 });
    await setupFelt(page, base, "pool");
    await startFelt<PoolReply>(page, base, "pool", "Play solo", { players: 1, bots: false, variant: "eight-ball" });
    const stage = page.locator(".pool-stage");
    const canvas = await stage.locator("canvas").elementHandle();
    const orbit = button(page, "Orbit");
    await expect(orbit).toHaveAttribute("aria-pressed", "true");
    const supportsNative = await page.locator(".pool-presentation").evaluate(panel => document.fullscreenEnabled &&
      typeof panel.requestFullscreen === "function" && typeof document.exitFullscreen === "function");
    await button(page, "Fullscreen").tap();
    await assertPoolFullscreen(page, stage, supportsNative ? "native" : "in-app");
    await expect(orbit).toHaveAttribute("aria-pressed", "true");
    await expect(button(page, "Shoot")).toBeInViewport();
    await expect(page.getByRole("slider", { name: /^Power/ })).toBeInViewport();
    const mark = await poolMark(stage, 1);
    await stage.press("ArrowRight");
    expect(await poolMark(stage, 1)).not.toEqual(mark);
    await button(page, "Cue view").tap();
    await expect(stage).toHaveAttribute("data-camera", "cue");
    await expect(orbit).toHaveAttribute("aria-pressed", "false");
    await page.screenshot({ path: info.outputPath("pool-fullscreen-landscape.png") });
    if (supportsNative) {
      await page.evaluate(() => {
        const exit = document.exitFullscreen.bind(document);
        document.exitFullscreen = () => {
          document.exitFullscreen = exit;
          return Promise.reject(new Error("Native exit rejected for test"));
        };
      });
      const warned = page.waitForEvent("console", { predicate: msg =>
        msg.type() === "warning" && msg.text().includes("Could not exit Pool fullscreen.") });
      await button(page, "Exit fullscreen").tap();
      expect((await warned).text()).toContain("Native exit rejected for test");
      await expect(button(page, "Exit fullscreen")).toBeVisible();
      expect(await page.evaluate(() => document.fullscreenElement?.className)).toBe("pool-presentation");
      await page.evaluate(() => document.exitFullscreen());
    } else await button(page, "Exit fullscreen").tap();
    await expect(button(page, "Fullscreen")).toBeFocused();
    await expect(page.locator(".site-nav")).toBeVisible();
    await expect(button(page, "Leave table")).toBeVisible();
    await expect(stage).toHaveAttribute("data-camera", "cue");
    expect(await canvas.evaluate(node => node === document.querySelector(".pool-stage canvas"))).toBe(true);
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
  });

  test("Pool viewport fallback keeps mobile aim and Skip replay on the real table", async ({ page, baseURL }, info) => {
    const base = baseURL!;
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => Object.defineProperty(Element.prototype, "requestFullscreen", { value: undefined }));
    const replayStarts = await observePoolReplay(page, false);
    await setupFelt(page, base, "pool");
    const table = await startFelt<PoolReply>(page, base, "pool", "Play solo", { players: 1, bots: false, variant: "eight-ball" });
    const stage = page.locator(".pool-stage");
    const orbit = button(page, "Orbit");
    const entry = button(page, "Fullscreen"), exit = button(page, "Exit fullscreen");
    const url = tableUrl(base, "pool", table);
    const writes: unknown[] = [];
    page.on("request", request => { if (request.url() === `${url}/actions`) writes.push(request.postDataJSON()); });
    await expect(orbit).toHaveAttribute("aria-pressed", "true");
    await page.evaluate(() => window.scrollTo(0, 130));
    await entry.scrollIntoViewIfNeeded();
    const scroll = await page.evaluate(() => scrollY);
    expect(scroll).toBeGreaterThan(0);
    await entry.tap();
    await assertPoolFullscreen(page, stage, "in-app");
    await expect(page.getByRole("dialog", { name: "Pool fullscreen" })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(stage).toBeFocused();
    const ball = await poolMark(stage, 1);
    await stage.press("ArrowLeft");
    expect(await poolMark(stage, 1)).not.toEqual(ball);
    await page.keyboard.press("Escape");
    await expect(entry).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(scroll);
    await expect(orbit).toHaveAttribute("aria-pressed", "true");

    await entry.press("Enter");
    await expect(exit).toBeFocused();
    await page.screenshot({ path: info.outputPath("pool-viewport-320.png") });
    await orbit.tap();
    await expect(orbit).toHaveAttribute("aria-pressed", "false");
    await expect(button(page, "Shoot")).toBeInViewport();
    const cue = table.position.balls[0], target = table.position.balls[1];
    const targetAngle = Math.atan2(target.y - cue.y, target.x - cue.x);
    const { x, y } = await poolMark(stage, target.id);
    await stage.tap({ position: { x, y } });
    await expect(page.getByRole("combobox", { name: "Aim at ball" })).toHaveValue("");
    await page.setViewportSize({ width: 704, height: 320 });
    const poll = await receive(page, url, "GET");
    expect(await payload(poll)).toMatchObject({ revision: table.revision });
    await expect(orbit).toHaveAttribute("aria-pressed", "false");
    await expect(button(page, "Shoot")).toBeInViewport();
    await fitsPhone(page);

    await page.getByRole("slider", { name: /^Power/ }).press("End");
    const action = receive(page, `${url}/actions`, "POST");
    await button(page, "Shoot").tap();
    const response = await action;
    const shot = response.request().postDataJSON().action as PoolAction;
    expect(shot).toEqual({ kind: "shoot", power: 1, angle: expect.any(Number) });
    expect(Math.abs(Math.atan2(Math.sin(shot.angle - targetAngle), Math.cos(shot.angle - targetAngle)))).toBeLessThan(.04);
    const { actionMotion, ...committed } = await payload<PoolReply>(response);
    assertShot(actionMotion, table.position);
    const skip = button(page, "Skip replay");
    await expect(skip).toBeInViewport();
    await skip.press("Enter");
    await expect(page.locator(".pool-presentation h2")).toBeFocused();
    await expect(stage).not.toHaveAttribute("data-replaying");
    await expect(stage).toHaveAttribute("data-shot", String(committed.position.shotNumber));
    expect(await read(page, url)).toEqual(committed);
    expect(await replayStarts()).toBe(1);
    expect(writes).toEqual([{ revision: table.revision, action: shot }]);
    await exit.tap();
    await expect(entry).toBeFocused();
    await expect(orbit).toHaveAttribute("aria-pressed", "false");
  });

  test("Pool touch drag, cue pull and pinch change only their intended controls", async ({ page, baseURL }, info) => {
    const base = baseURL!;
    await page.setViewportSize({ width: 320, height: 670 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setupFelt(page, base, "pool");
    const table = await startFelt<PoolReply>(page, base, "pool", "Play solo", { players: 1, bots: false, variant: "eight-ball" });
    const stage = page.locator(".pool-stage");
    const actionUrl = `${tableUrl(base, "pool", table)}/actions`;
    const writes: unknown[] = [];
    page.on("request", request => { if (request.url() === actionUrl) writes.push(request.postDataJSON()); });
    const orbit = button(page, "Orbit");
    const aim = page.getByRole("slider", { name: /^Aim angle/ });
    const power = page.getByRole("slider", { name: /^Power/ });
    const guide = stage.locator(".pool-guide-line");
    const guideEnd = () => guide.evaluate(line => [line.getAttribute("x2"), line.getAttribute("y2")]);
    const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(orbit).toHaveAttribute("aria-pressed", "true");
    await button(page, "Fullscreen").tap();
    await expect(button(page, "Exit fullscreen")).toBeFocused();
    const rack = table.position.balls.slice(1).sort((a, b) => a.y - b.y);
    const target = rack.at(-1)!;
    const cue = table.position.balls[0];
    const expectedAngle = Math.atan2(target.y - cue.y, target.x - cue.x);
    await withPoolTouches(page, stage, async send => {
      const box = (await stage.boundingBox())!;
      const mid = box.x + box.width / 2, y = box.y + box.height * .45;
      const left = { id: 1, x: mid - 32, y }, right = { id: 2, x: mid + 32, y };
      const wideLeft = { ...left, x: mid - 66 }, wideRight = { ...right, x: mid + 66 };
      const before = await poolMark(stage, 1);
      await send("touchStart", left);
      await send("touchStart", left, right);
      await send("touchMove", wideLeft, wideRight);
      await expect.poll(async () => (await poolMark(stage, 1)).scale).toBeGreaterThan(before.scale * 1.15);
      await send("touchEnd", wideRight);
      const zoomed = await poolMark(stage, 1);
      await send("touchMove", { ...wideLeft, x: mid - 15, y: y + 22 });
      await frames();
      expect(await poolMark(stage, 1)).toEqual(zoomed);
      await send("touchEnd");
      await expect(orbit).toHaveAttribute("aria-pressed", "true");
      await orbit.tap();
      await button(page, "Reset view").tap();

      const dragBox = (await stage.boundingBox())!;
      const ballContact = async (id: number) => {
        const { x, y } = await poolMark(stage, id);
        return { id: 1, x: dragBox.x + x, y: dragBox.y + y };
      };
      const previousGuide = await guideEnd();
      await send("touchStart", await ballContact(rack[0].id));
      await send("touchMove", await ballContact(target.id));
      await expect.poll(guideEnd).not.toEqual(previousGuide);
      const aimed = Number(await aim.inputValue()) * Math.PI / 180;
      expect(Math.abs(Math.atan2(Math.sin(aimed - expectedAngle), Math.cos(aimed - expectedAngle)))).toBeLessThan(.04);
      await send("touchEnd");
      const heldAim = await aim.inputValue();
      const grip = stage.locator(".pool-power-grip");
      await expect(grip).toBeVisible();
      const handle = (await grip.boundingBox())!;
      const cueMark = await poolMark(stage, 0);
      const origin = { id: 1, x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
      const dx = origin.x - dragBox.x - cueMark.x, dy = origin.y - dragBox.y - cueMark.y;
      const span = Math.hypot(dx, dy);
      const pull = (pixels: number) => ({ id: 1, x: origin.x + pixels * dx / span, y: origin.y + pixels * dy / span });
      await send("touchStart", origin);
      await send("touchMove", pull(19));
      await expect.poll(async () => Number(await power.inputValue())).toBeGreaterThan(60);
      await send("touchMove", pull(-15));
      await expect.poll(async () => Number(await power.inputValue())).toBeLessThan(60);
      await send("touchMove", pull(20));
      await expect.poll(async () => Number(await power.inputValue())).toBeGreaterThan(60);
      await send("touchEnd");
      const heldPower = await power.inputValue();
      await expect(power).toHaveAttribute("aria-valuetext", `${heldPower} percent`);
      await expect(aim).toHaveValue(heldAim);
      await page.screenshot({ path: info.outputPath("pool-touch-aim-fullscreen-320.png") });

      const ready = await poolMark(stage, 1);
      await send("touchStart", left);
      await send("touchStart", left, right);
      await send("touchMove", wideLeft, wideRight);
      await expect.poll(async () => (await poolMark(stage, 1)).scale).toBeGreaterThan(ready.scale * 1.15);
      const closeLeft = { ...left, x: mid - 13 }, closeRight = { ...right, x: mid + 13 };
      await send("touchMove", closeLeft, closeRight);
      await expect.poll(async () => (await poolMark(stage, 1)).scale).toBeLessThan(ready.scale);
      await expect(button(page, "Zoom out")).toHaveAttribute("aria-disabled", "true");
      await send("touchEnd", closeRight);
      await send("touchMove", { ...closeLeft, x: mid + 50, y: y + 22 });
      await frames();
      await expect(aim).toHaveValue(heldAim);
      await expect(power).toHaveValue(heldPower);
      await button(page, "Shoot").press("Enter");
      expect(writes).toEqual([]);
      await send("touchCancel");
      await button(page, "Exit fullscreen").tap();
      await expect(button(page, "Fullscreen")).toBeFocused();
      await expect(orbit).toHaveAttribute("aria-pressed", "false");
      await expect(aim).toHaveValue(heldAim);
      await expect(power).toHaveValue(heldPower);
      expect(writes).toEqual([]);

      const pending = receive(page, actionUrl, "POST");
      await button(page, "Shoot").tap();
      const response = await pending;
      expect(response.request().postDataJSON()).toEqual({ revision: table.revision,
        action: { kind: "shoot", power: Number(heldPower) / 100, angle: expect.any(Number) } });
      const shot = response.request().postDataJSON().action as PoolAction;
      expect(Math.abs(Math.atan2(Math.sin(shot.angle - expectedAngle), Math.cos(shot.angle - expectedAngle)))).toBeLessThan(.04);
      await payload<PoolReply>(response);
      expect(writes).toHaveLength(1);
    });
  });

  test("Pool Cue-view touch drag keeps the initial picking basis through a stationary lift", async ({ page, baseURL }) => {
    const base = baseURL!;
    await page.setViewportSize({ width: 320, height: 760 });
    await setupFelt(page, base, "pool");
    const table = await startFelt<PoolReply>(page, base, "pool", "Play solo", { players: 1, bots: false, variant: "eight-ball" });
    const url = tableUrl(base, "pool", table);
    const shots: unknown[] = [];
    page.on("request", request => { if (request.url() === `${url}/actions`) shots.push(request.postDataJSON()); });
    const stage = page.locator(".pool-stage");
    const aim = page.getByRole("slider", { name: /^Aim angle/ });
    await button(page, "Cue view").tap();
    await stage.scrollIntoViewIfNeeded();
    await expect(stage).toHaveAttribute("data-camera", "cue");
    const openingTarget = await page.getByRole("combobox", { name: "Aim at ball", exact: true }).inputValue();
    const { x, y, width, height, aspect } = await stage.evaluate((node: HTMLElement) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      const canvas = node.querySelector("canvas")!;
      node.addEventListener("pointermove", event => node.setAttribute("data-test-finger", JSON.stringify([event.clientX, event.clientY])));
      return { x, y, width, height, aspect: canvas.width / canvas.height };
    });
    const [cue, ...rack] = table.position.balls;
    const target = rack.find(ball => String(ball.id) === openingTarget)!;
    const pick = makePoolView({ ...defaultPoolCamera, mode: "cue" }, aspect,
      { cue, angle: Math.atan2(target.y - cue.y, target.x - cue.x) }).unproject;
    const edges = [...rack].sort((a, b) => a.y - b.y);
    const contacts = await Promise.all([edges[0], edges.at(-1)!].map(async ball => {
      const mark = await poolMark(stage, ball.id);
      return { id: 1, x: x + mark.x, y: y + mark.y };
    }));
    await withPoolTouches(page, stage, async send => {
      await send("touchStart", { ...contacts[0], x: contacts[0].x - 12 });
      for (const contact of contacts) {
        await send("touchMove", contact);
        const [px, py] = JSON.parse((await stage.getAttribute("data-test-finger"))!) as [number, number];
        const point = pick(viewWidth * ((px - x) / width - .5), viewHeight * ((py - y) / height - .5), ballRadius)!;
        const degrees = Math.atan2(point.y - cue.y, point.x - cue.x) * 180 / Math.PI;
        const expected = String(Math.round((degrees + 360) * 10) / 10 % 360);
        await expect(aim).toHaveValue(expected);
      }
      const lastAngle = await aim.inputValue();
      const guide = stage.locator(".pool-guide-line");
      await guide.evaluate(line => new MutationObserver(() => line.setAttribute("data-test-redrawn", ""))
        .observe(line, { attributeFilter: ["x2", "y2"] }));
      await send("touchEnd");
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(aim).toHaveValue(lastAngle);
      await expect(guide).not.toHaveAttribute("data-test-redrawn");
    });
    expect(shots).toEqual([]);
    expect(await read<PoolView>(page, url)).toMatchObject({ revision: table.revision, position: { shotNumber: 0 } });
  });

  test("Pool uses sample time for linear replay, discrete drops and the final committed layout", async ({ page, baseURL }) => {
    const base = baseURL!;
    await useFlatPool(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.clock.install();
    await setupFelt(page, base, "pool");
    const table = await startFelt<PoolReply>(page, base, "pool", "Play solo", { players: 1, bots: false, variant: "eight-ball" });
    const url = tableUrl(base, "pool", table);
    const [opening, drop] = [table.position.balls[1], table.position.balls[8]];
    let committed: PoolReply | undefined;
    await page.route(`${url}/actions`, async route => {
      const response = await route.fetch();
      committed = await response.json() as PoolReply;
      const frames = Array.from({ length: 11 }, (_, i) => table.position.balls.map(ball => ball.id === opening.id ?
        { ...ball, x: ball.x - .2 * Math.min(i, 2) } : ball.id === drop.id && i >= 2 ?
          { ...ball, x: 0, y: 0, pocketed: true } : ball));
      frames.push(committed.position.balls);
      await route.fulfill({ response, json: { ...committed,
        actionMotion: { fromShotNumber: table.position.shotNumber, frameMs: 130, frames } } });
    });
    await page.getByRole("slider", { name: /^Power/ }).press("Home");
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 1000));
    const stage = page.locator(".pool-stage");
    const ball = (id: number) => stage.locator(`[data-ball-id="${id}"]`);
    const location = (id: number) => ball(id).evaluate((mark: SVGGElement) => {
      const { e, f } = mark.transform.baseVal.getItem(0).matrix;
      return { x: 1 + e, y: .5 + f / .86 };
    });
    await button(page, "Shoot").press("Enter");
    await expect(stage).toHaveAttribute("data-replaying");
    expect((await location(opening.id)).x).toBeCloseTo(opening.x, 5);
    await page.clock.runFor(64);
    const travel = opening.x - (await location(opening.id)).x;
    expect(travel).toBeGreaterThan(.07);
    expect(travel).toBeLessThan(.105);
    await page.clock.runFor(125);
    expect((await location(opening.id)).x).toBeCloseTo(opening.x - .28, 1);
    expect((await location(drop.id)).x).toBeCloseTo(drop.x, 5);
    await expect(ball(drop.id)).toBeVisible();
    await page.clock.runFor(761);
    await expect(stage).toHaveAttribute("data-replaying");
    await expect(ball(drop.id)).toBeHidden();
    await page.clock.runFor(525);
    await expect(stage).not.toHaveAttribute("data-replaying");
    await expect(ball(drop.id)).toBeVisible();
    const saved = await read<PoolView>(page, url);
    expect(saved.position.balls).toEqual(committed!.position.balls);
    for (const point of saved.position.balls.filter(ball => ball.id !== 0 && !ball.pocketed)) {
      const rendered = await location(point.id);
      expect(rendered.x).toBeCloseTo(point.x, 5);
      expect(rendered.y).toBeCloseTo(point.y, 5);
    }
  });

  test("Pool rolls the cue spots in the authoritative shot for the player and anonymous watcher", async ({ page, browser, baseURL }, info) => {
    const base = baseURL!;
    const viewport = { width: 1440, height: 900 };
    const peer = await browser.newPage();
    const viewer = await browser.newPage({ viewport, reducedMotion: "no-preference" });
    try {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await Promise.all([page.clock.install(), viewer.clock.install()]);
      await setupFelt(page, base, "pool");
      await page.getByRole("combobox", { name: "Players", exact: true }).selectOption("2");
      await page.getByRole("combobox", { name: "Table visibility", exact: true }).selectOption("public");
      const waiting = await startFelt<PoolReply>(page, base, "pool", "Invite a friend",
        { players: 2, bots: false, visibility: "public", variant: "eight-ball" });
      await peer.goto(new URL(`pool/#join=${waiting.id}`, base).href);
      const join = receive(peer, `${api(base, "pool")}/join`, "POST");
      await button(peer, "Join table").click();
      const opened = await payload<PoolReply>(await join);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(button(page, "Shoot")).toBeEnabled();

      const watchUrl = new URL(`api/watch/public/pool/${waiting.id}`, base).href;
      const watched = receive(viewer, watchUrl, "GET");
      await viewer.goto(new URL(`watch/#table=pool/${waiting.id}`, base).href);
      expect(await payload<{ position: PoolView }>(await watched)).toMatchObject({ position: opened.position });
      await expect(viewer.getByRole("region", { name: "Shot controls" })).toHaveCount(0);
      await page.getByRole("slider", { name: /^Aim angle/ }).press("Home");
      await page.getByRole("slider", { name: /^Power/ }).evaluate((input: HTMLInputElement) => {
        input.value = "14";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const scenes = await Promise.all([page, viewer].map(async (client, i) => {
        const role = i === 0 ? "player" : "watch";
        const stage = client.locator(".pool-stage");
        await expect(stage).toHaveAttribute("data-renderer", "webgl2");
        await button(client, "Overhead view").press("Enter");
        await button(client, "Zoom in").press("Enter");
        await expect(stage.locator(".pool-number:visible")).toHaveCount(0);
        await freezePoolClock(client);
        const capture = async (label: string) => (await poolSurface(client, stage, [0],
          info.outputPath(`pool-real-${role}-${label}.png`)))[0];
        return { stage, role, client, capture, before: await capture("before") };
      }));

      const posted = receive(page, `${tableUrl(base, "pool", opened)}/actions`, "POST");
      await button(page, "Shoot").press("Enter");
      const response = await posted;
      expect(response.request().postDataJSON()).toEqual({ revision: opened.revision, action: { kind: "shoot", angle: 0, power: .14 } });
      const committed = await payload<PoolReply>(response);
      assertShot(committed.actionMotion, opened.position);
      const current = receive(viewer, watchUrl, "GET");
      await viewer.evaluate(() => window.dispatchEvent(new Event("online")));
      const publicReply = await payload<{ position: PoolView }>(await current);
      expect(publicReply.position.motion).toEqual(committed.position.motion);
      expect(publicReply).not.toHaveProperty("actionMotion");

      for (const { stage, role, client, capture, before } of scenes) {
        await expect(stage).toHaveAttribute("data-replaying");
        await client.clock.fastForward(24);
        const moving = await capture("rolling");
        const offset = moving.redX - before.redX;
        const centerTravel = (moving.x - before.x) / moving.radius;
        const predicted = Math.sin(centerTravel);
        await info.attach(`Pool ${role} cue travel`, {
          body: JSON.stringify({ before, moving, centerTravel, offset, predicted }),
          contentType: "application/json",
        });
        expect(moving.x).toBeGreaterThan(before.x + .26 * before.radius);
        expect(moving.red).toBeGreaterThan(30);
        expect(offset, `${role}: the oxide mark rolls forward relative to the cue center`).toBeGreaterThan(.28);
        expect(Math.abs(offset - predicted)).toBeLessThan(.20);
        await client.clock.fastForward(committed.position.motion!.frameMs * committed.position.motion!.frames.length);
        await expect(stage).not.toHaveAttribute("data-replaying");
        const settled = await capture("settled");
        expect(settled.redX - before.redX, `${role}: finishing the shot must not restore the opening marks`).toBeGreaterThan(.15);
        await button(client, "Table view").press("Enter");
        await button(client, "Overhead view").press("Enter");
        expect((await poolSurface(client, stage, [0]))[0]).toEqual(settled);
      }
      expect(await viewer.context().cookies()).toEqual([]);
    } finally { await Promise.all([peer.close(), viewer.close()]); }
  });

  test("Pool surface marks follow long segments, reversals and the settled pose at fixed replay times", async ({ page, baseURL }, info) => {
    const base = baseURL!;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.clock.install();
    await setupFelt(page, base, "pool");
    const table = await startFelt<PoolReply>(page, base, "pool", "Play solo", { players: 1, bots: false, variant: "eight-ball" });
    const url = tableUrl(base, "pool", table);
    const distance = (2 * Math.PI + Math.PI / 6) * ballRadius, reverse = Math.PI / 3 * ballRadius;
    const pose = (dx: number, cueDY: number, stripeDY: number) => table.position.balls.map(ball => {
      if (ball.id === 0) return { ...ball, x: .72 + dx, y: .32 + cueDY };
      if (ball.id === 3) return { ...ball, x: .76 + dx, y: .58 };
      if (ball.id === 11) return { ...ball, x: 1.12, y: .35 + stripeDY };
      return ball;
    });
    const end = pose(distance - reverse, reverse / 2, distance);
    const frames = [pose(0, 0, 0), pose(distance, 0, distance), pose(distance - reverse, 0, distance), end, end];
    await page.route(`${url}/actions`, async route => {
      const response = await route.fetch();
      const committed = await response.json() as PoolReply;
      await route.fulfill({ response, json: { ...committed,
        position: { ...committed.position, balls: end, ballInHand: false },
        actionMotion: { fromShotNumber: table.position.shotNumber, frameMs: 120, frames } } });
    }, { times: 1 });
    const stage = page.locator(".pool-stage");
    await expect(stage).toHaveAttribute("data-renderer", "webgl2");
    await button(page, "Overhead view").press("Enter");
    for (let i = 0; i < 3; i++) await button(page, "Zoom in").press("Enter");
    await page.getByRole("slider", { name: /^Power/ }).press("Home");
    await freezePoolClock(page);
    const capture = (name?: string) => poolSurface(page, stage, [0, 3, 11], name && info.outputPath(`pool-controlled-${name}.png`));
    await button(page, "Shoot").press("Enter");
    await expect(stage).toHaveAttribute("data-replaying");
    const opening = await capture("before");
    await page.clock.fastForward(16);
    const early = await capture("rolling");
    expect(early[0].redX - opening[0].redX, "the long segment must roll forward (not take the shortest arc)").toBeGreaterThan(.40);
    expect(early[1].ink).toBeGreaterThan(2);
    expect(early[1].inkX - opening[1].inkX, "solid numerals foreshorten and move with the sphere").toBeGreaterThan(.25);
    expect(early[2].inkY - opening[2].inkY, "the stripe's numeral follows cross-table travel").toBeGreaterThan(.35);
    expect(early[2].cap - opening[2].cap, "the cream cap gives way to the red stripe").toBeGreaterThan(25);
    await button(page, "Table view").press("Enter");
    await button(page, "Overhead view").press("Enter");
    expect(await capture(), "redrawing the same sample cannot add roll").toEqual(early);

    await page.clock.fastForward(224);
    const reversed = await capture("reversed");
    expect(reversed[0].redX - opening[0].redX).toBeLessThan(-.25);
    await page.clock.runFor(142);
    const held = await capture("stationary");
    expect(held[0].redX - opening[0].redX).toBeLessThan(-.25);
    expect(held[0].redY - opening[0].redY, "the next segment rotates about a new table axis").toBeGreaterThan(.20);
    await page.clock.runFor(64);
    expect(await capture(), "repeated stationary samples do not move the markings").toEqual(held);
    await button(page, "Skip replay").press("Enter");
    await expect(stage).not.toHaveAttribute("data-replaying");
    expect(await capture("settled"), "skipping to the committed layout keeps the terminal marks").toEqual(held);
    await info.attach("Pool controlled surface measurements", {
      body: JSON.stringify({ opening, early, reversed, held }), contentType: "application/json",
    });
  });

  for (const players of [3, 4]) {
    test(`Pool fills ${players} seats with alternating bot sides without replaying a bot batch`, async ({ page, baseURL }) => {
      const base = baseURL!;
      await setupFelt(page, base, "pool");
      await page.getByRole("combobox", { name: "Players", exact: true }).selectOption(String(players));
      const table = await startFelt<PoolReply>(page, base, "pool", "Play with bots", { players, bots: true, variant: "eight-ball" });
      expect(table.seats.map(seat => seat.bot)).toEqual([false, ...Array(players - 1).fill(true)]);
      expect(table.position.seats.map(seat => seat.side)).toEqual(Array.from({ length: players }, (_, seat) => seat % 2));
      const roster = page.getByRole("list", { name: "Pool seats", exact: true });
      await expect(roster.getByRole("listitem")).toHaveCount(players);
      // Intentionally shoot away from the rack so the bots receive the next innings.
      const aim = page.getByRole("slider", { name: /^Aim angle/ });
      await aim.evaluate((input: HTMLInputElement) => {
        input.value = "180";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.getByRole("slider", { name: /^Power/ }).press("Home");
      const pending = receive(page, `${tableUrl(base, "pool", table)}/actions`, "POST");
      await button(page, "Shoot").tap();
      const reply = await payload<PoolReply>(await pending);
      assertShot(reply.actionMotion, table.position);
      expect(reply.position.shotNumber).toBeGreaterThan(1);
      expect(reply.position.motion?.frames.at(-1)).toEqual(reply.position.balls);
      await expect(page.locator(".pool-stage")).toHaveAttribute("data-shot", String(reply.position.shotNumber));
      await expect(page.locator(".pool-stage")).not.toHaveAttribute("data-replaying");
      await expect(roster.getByRole("listitem")).toHaveCount(players);
    });
  }

  test("Pool controlled position uses keyboard ball-in-hand placement and requires the called 8-ball pocket", async ({ page, baseURL }) => {
    const base = baseURL!;
    await page.setViewportSize({ width: 704, height: 320 });
    const id = "1".repeat(32);
    const url = `${api(base, "pool")}/tables/${id}`;
    const balls = Array.from({ length: 16 }, (_, id) => id === 8 ? { id, x: 1.47, y: .5, pocketed: false } :
      { id, x: 0, y: 0, pocketed: true });
    const placed = { id, revision: 23, status: "playing", seat: 0, hostSeat: 0, invite: null, variant: "eight-ball",
      seats: [{ seat: 0, name: "Guest", occupied: true, bot: false }],
      position: { variant: "eight-ball", turnSeat: 0, seats: [{ seat: 0, side: 0, group: "solids" }],
        ballInHand: true, balls, targetBall: 8, winners: [], finished: false, shotNumber: 23, foul: "scratch", motion: null } };
    await page.route(`${api(base, "pool")}/resume`, route => route.fulfill({ json: { tableId: id } }));
    await page.route(url, route => route.fulfill({ json: placed }));
    await page.route(`${url}/actions`, route => route.fulfill({ json: {
      ...placed, revision: 24, status: "finished", position: { ...placed.position, turnSeat: null, ballInHand: false,
        targetBall: null, winners: [0], finished: true, foul: null, shotNumber: 24,
        balls: balls.map(ball => ball.id === 8 ? { ...ball, x: 1, y: 1, pocketed: true } : ball) },
    } }));
    await page.goto(new URL("pool/", base).href);
    await expect(page.getByText("Last shot foul: Scratch", { exact: true })).toBeVisible();
    const panel = page.locator(".pool-presentation");
    await panel.evaluate(panel => {
      Object.defineProperty(document, "fullscreenEnabled", { value: true });
      Object.defineProperty(document, "exitFullscreen", { value: () => { throw new Error("Native fullscreen was denied"); } });
      Object.defineProperty(panel, "requestFullscreen", { value() {
        panel.setAttribute("data-test-native-denied", "");
        return Promise.reject(new DOMException("Fullscreen denied", "NotAllowedError"));
      } });
    });
    await button(page, "Fullscreen").press("Enter");
    await expect(panel).toHaveAttribute("data-test-native-denied");
    await expect(panel).toHaveAttribute("data-fullscreen", "in-app");
    const x = page.getByRole("slider", { name: "Cue along table", exact: true });
    const y = page.getByRole("slider", { name: "Cue across table", exact: true });
    await x.press("ArrowRight");
    const cueX = Number(await x.inputValue()), cueY = Number(await y.inputValue());
    expect(cueX).toBeCloseTo(.421, 3);
    const stage = page.locator(".pool-stage");
    const orbit = button(page, "Orbit");
    await expect(orbit).toHaveAttribute("aria-pressed", "true");
    await stage.tap();
    await stage.press("ArrowLeft");
    await expect(x).toHaveValue(String(cueX));
    await expect(y).toHaveValue(String(cueY));
    await orbit.tap();
    await button(page, "Overhead view").tap();
    await stage.tap();
    expect(Number(await x.inputValue())).toBeCloseTo(1, 1);
    expect(Number(await y.inputValue())).toBeCloseTo(.5, 1);
    await withPoolTouches(page, stage, async send => {
      const rect = (await stage.boundingBox())!;
      const start = { id: 1, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      await send("touchStart", start);
      await send("touchMove", { id: 1, x: start.x + 25, y: start.y - 14 });
      await expect.poll(async () => Number(await x.inputValue())).toBeGreaterThan(1.05);
      expect(Number(await y.inputValue())).toBeLessThan(.46);
      const moved = await x.inputValue();
      const ball = await poolMark(stage, 8);
      await send("touchMove", { id: 1, x: rect.x + ball.x, y: rect.y + ball.y });
      await send("touchEnd");
      await expect(x).toHaveValue(moved);
      await expect(button(page, "Confirm cue position")).toBeEnabled();
    });
    for (const [slider, value] of [[x, cueX], [y, cueY]] as const) {
      await slider.evaluate((node: HTMLInputElement, value) => {
        node.value = String(value);
        node.dispatchEvent(new Event("input", { bubbles: true }));
      }, value);
    }
    await button(page, "Confirm cue position").press("Enter");
    await expect(page.getByRole("combobox", { name: "Aim at ball", exact: true })).toBeFocused();
    await expect(button(page, "Shoot")).toBeDisabled();
    await page.getByRole("combobox", { name: "Call pocket", exact: true }).selectOption({ label: "Near middle" });
    const pending = receive(page, `${url}/actions`, "POST");
    await button(page, "Shoot").press("Enter");
    expect((await pending).request().postDataJSON()).toEqual({
      revision: 23, action: { kind: "shoot", angle: 0, power: .6, cueX, cueY, pocket: 4 },
    });
    await expect(page.getByRole("heading", { name: "You win the rack" })).toBeVisible();
    await expect(button(page, "Shoot")).toBeHidden();
    await expect(button(page, "Exit fullscreen")).toBeInViewport();
  });

  test("Craps fills 12 seats, commits a line, and shows only the authoritative dice and point", async ({ page, baseURL }, info) => {
    const base = baseURL!;
    await page.setViewportSize({ width: 320, height: 780 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setupFelt(page, base, "craps");
    const count = page.getByRole("combobox", { name: "Players", exact: true });
    await expect(count.locator("option")).toHaveCount(12);
    await expect(page.getByRole("combobox", { name: "Game variant", exact: true })).toHaveCount(0);
    await count.selectOption("12");
    let table = await startFelt<Table<CrapsView>>(page, base, "craps", "Play with bots", { players: 12, bots: true });
    expect(table.position).toMatchObject({ phase: "betting", round: 1, totalRounds: 12, shooter: 0, turnSeat: 0, dice: [], rollNumber: 0 });
    expect(table.position.seats.map(seat => seat.stack)).toEqual(Array(12).fill(100));
    const stacks = page.getByRole("list", { name: "Play-chip stacks", exact: true });
    await expect(stacks.getByRole("listitem")).toHaveCount(12);
    await expect(button(page, "Roll dice")).toBeHidden();
    const amount = page.getByRole("spinbutton", { name: "Play chips to commit" });
    await amount.fill("101");
    await expect(button(page, "Pass")).toBeDisabled();
    await amount.fill("9");
    const url = tableUrl(base, "craps", table);
    table = await act(table, url, page, button(page, "Pass"), { kind: "pass", amount: 9 });
    expect(table.position.seats[0]).toMatchObject({ stack: 91, bet: "pass", stake: 9, decided: true });
    expect(table.position.seats.every(seat => seat.decided)).toBe(true);
    await expect(stacks.getByText("Pass · 9 chips in play · Shooter", { exact: true })).toBeVisible();
    for (let i = 0; i < 7; i++) {
      const before = table.position;
      table = await act(table, url, page, button(page, "Roll dice"), { kind: "roll" });
      expect(table.position.rollNumber).toBe(before.rollNumber + 1);
      await assertCrapsDice(page, table.position);
      const total = table.position.dice.reduce((a, b) => a + b);
      if ([4, 5, 6, 8, 9, 10].includes(total)) {
        expect(table.position).toMatchObject({ phase: "rolling", point: total, round: before.round });
        await expect(page.getByText(`Point ${total}`, { exact: true })).toBeVisible();
        await expect(page.locator(".craps-points [data-point]")).toHaveText(String(total));
        break;
      }
      expect(table.position.lastResult).toMatchObject({ total, dice: table.position.dice, round: before.round });
      await expect(page.locator(".craps-result")).toContainText(`${table.position.dice.join(" + ")} = ${total}`);
      if (i < 6) table = await act(table, url, page, button(page, "Sit out"), { kind: "skip" });
    }
    expect(await page.locator(".craps-die").first().evaluate(node => node.getAnimations().length)).toBe(0);
    await fitsPhone(page);
    await page.screenshot({ path: info.outputPath("craps-12-320.png"), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: info.outputPath("craps-12-1440.png"), fullPage: true });
    await reload(page, url, table);
    await assertCrapsDice(page, table.position);
  });

  test("Craps controlled dice render all six face orientations and retain the prior payout separately", async ({ page, baseURL }, info) => {
    const base = baseURL!;
    const id = "2".repeat(32);
    const roster = [{ seat: 0, name: "Guest", occupied: true, bot: false }];
    const position: CrapsView = {
      phase: "rolling", round: 3, totalRounds: 12, shooter: 0, turnSeat: null, point: 8, dice: [1, 5], rollNumber: 5,
      seats: [{ seat: 0, stack: 90, bet: "pass", stake: 5, decided: true }], winners: [],
      lastResult: { round: 2, shooter: 0, rollNumber: 3, dice: [6, 1], total: 7, point: 10, outcome: "dont-pass",
        reason: "seven-out", seats: [{ seat: 0, bet: "pass", stake: 5, outcome: "loss", returned: 0, net: -5, stack: 95 }] },
    };
    await page.setViewportSize({ width: 320, height: 760 });
    await page.route(`${api(base, "craps")}/resume`, route => route.fulfill({ json: { tableId: id } }));
    await page.route(`${api(base, "craps")}/tables/${id}`, route => route.fulfill({ json: {
      id, revision: position.rollNumber, status: "playing", seat: 0, hostSeat: 0, invite: null, seats: roster, position,
    } }));
    await page.goto(new URL("craps/", base).href);
    for (const [i, dice] of [[1, 5], [6, 4], [2, 3]].entries()) {
      if (i) {
        position.dice = dice;
        position.rollNumber++;
        await page.reload();
      }
      await assertCrapsDice(page, position);
      await expect(page.locator(".craps-result")).toContainText("6 + 1 = 7. Don’t Pass wins. You: Pass · Lost · −5 net · 0 chips returned.");
      expect(await page.locator(".craps-die").first().evaluate(node => node.getAnimations().length)).toBe(0);
      if (i === 0) await page.screenshot({ path: info.outputPath("craps-projected-1-and-5-320.png"), fullPage: true });
    }
  });
});

test.describe("mounted dice tables", () => {
  test.beforeEach(({ baseURL }) => {
    test.skip(!baseURL || !/^\/(?:game-)?portal\/$/.test(new URL(baseURL).pathname),
      "Requires the published portal at /portal/ or /game-portal/.");
  });

  test("Farkle rolls and scores real dice against a bot and reloads the pending keep", async ({ page, baseURL }) => {
    let table = await create<Farkle>(page, baseURL!, "farkle", true);
    const url = tableUrl(baseURL!, "farkle", table);
    let scored = false;
    for (let step = 0; step < 24 && !(scored && table.position.recentTurns.some(turn => turn.seat === 1)); step++) {
      const { canBank, canRoll, dice } = table.position;
      expect(table.position.turn).toBe(table.seat);
      if (canBank) {
        table = await act(table, url, page, button(page, "Bank"), { kind: "bank" });
      } else if (canRoll) {
        table = await act(table, url, page, button(page, "Roll"), { kind: "roll" });
      } else {
        if (!scored) {
          validDice(dice, 6);
          await expect(die(page, 0, dice[0])).toBeVisible();
          await reload(page, url, table);
          for (const [index, face] of dice.entries()) await expect(die(page, index, face)).toBeVisible();
          await fitsPhone(page);
        }
        table = await keep(page, url, table);
        scored = true;
      }
    }
    expect(scored).toBe(true);
    const bot = table.position.recentTurns.find(turn => turn.seat === 1);
    expect(bot, "The bot should have a committed turn result").toBeDefined();
    if (bot!.kind === "banked") expect(bot!.points).toBeGreaterThan(0);
    else expect(bot!.dice.length).toBeGreaterThan(0);
    await expect(page.getByRole("list", { name: "Recent turns" }).getByText(/Bot 1/)).toBeVisible();
    await expect(button(page, "Roll")).toBeEnabled();
  });

  test("Farkle invited guests see the same roll and commit a scoring keep", async ({ page, browser, baseURL }) => {
    const context = await browser.newContext({ viewport: page.viewportSize()!, isMobile: true, hasTouch: true });
    try {
      const pages = [page, await context.newPage()] as const;
      const joined = await invite<Farkle>(pages, baseURL!, "farkle");
      const url = tableUrl(baseURL!, "farkle", joined);
      let turn = joined.position.turn;
      for (let attempt = 0; attempt < 8; attempt++) {
        const actor = pages[turn];
        const rival = pages[1 - turn];
        await expect(actor.getByRole("heading", { name: "Your turn", exact: true })).toBeVisible();
        const before = await read<Farkle>(actor, url);
        const rolled = await act(before, url, actor, button(actor, "Roll"), { kind: "roll" });
        if (rolled.position.phase === "keep") {
          validDice(rolled.position.dice, 6);
          for (const [index, face] of rolled.position.dice.entries()) await expect(die(rival, index, face)).toBeVisible();
          await expect(button(rival, "Keep")).toBeDisabled();
          const kept = await keep(actor, url, rolled);
          expect((await read<Farkle>(rival, url)).position).toMatchObject({
            turnPoints: kept.position.turnPoints, kept: kept.position.kept, choices: [],
          });
          return;
        }
        expect(rolled.position.turn).toBe(1 - turn);
        turn = rolled.position.turn;
      }
      throw new Error("Eight server-rolled Farkle turns did not offer a scoring keep.");
    } finally {
      await context.close();
    }
  });

  test("Farkle explicit leave replaces the host with a bot and clears only the confirmed seat", async ({ page, browser, baseURL }) => {
    const base = baseURL!;
    await page.setViewportSize({ width: 320, height: 730 });
    const context = await browser.newContext({ viewport: page.viewportSize()!, isMobile: true, hasTouch: true });
    try {
      const peer = await context.newPage();
      const joined = await invite<Farkle>([page, peer], base, "farkle");
      const url = tableUrl(base, "farkle", joined);
      const heading = page.getByRole("heading", { name: "Farkle", exact: true });
      const leave = button(page, "Leave table");
      const dialog = page.getByRole("dialog", { name: "Leave table?" });
      const exits: unknown[] = [];
      page.on("request", request => { if (request.url() === `${url}/exit`) exits.push(request.postDataJSON()); });
      await page.getByRole("link", { name: "‹ All games", exact: true }).tap();
      const continued = receive(page, url, "GET");
      await button(page, "Continue Farkle").tap();
      const opening = await payload<Table<Farkle>>(await continued);
      expect(opening).toMatchObject({ id: joined.id, revision: joined.revision, position: { turn: 0 } });
      expect(await page.evaluate(() => history.state.courtTable.tableId)).toBe(joined.id);
      await expect(leave).toBeInViewport();
      await fitsPhone(page);

      await leave.focus();
      await page.keyboard.press("Enter");
      await expect(dialog).toHaveAccessibleDescription(/A bot will take your seat.*keep playing/);
      await expect(dialog).toHaveAccessibleDescription(/Pine will become the host/);
      await expect(dialog.getByRole("combobox", { name: "Next host" })).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(leave).toBeFocused();
      expect(exits).toEqual([]);

      await page.route(`${url}/exit`, async route => {
        await expect(await page.request.post(`${url}/actions`, {
          headers: { Origin: new URL(base).origin }, data: { revision: opening.revision, action: { kind: "roll" } },
        })).toBeOK();
        await route.continue();
      }, { times: 1 });
      await leave.tap();
      const stale = receive(page, `${url}/exit`, "POST");
      await dialog.getByRole("button", { name: "Leave table", exact: true }).tap();
      const conflict = await stale;
      expect(conflict.status()).toBe(409);
      expect(await conflict.json()).toEqual({ error: { code: "stale_room" } });
      await expect(status(page, /table is up to date/)).toBeVisible();
      expect(await page.evaluate(() => history.state.courtTable.tableId)).toBe(joined.id);
      const latest = await read<Farkle>(page, url);
      expect(latest.revision).toBe(opening.revision + 1);

      await leave.tap();
      const pending = receive(page, `${url}/exit`, "POST");
      await dialog.getByRole("button", { name: "Leave table", exact: true }).tap();
      expect(await payload(await pending)).toEqual({ revision: latest.revision + 1 });
      expect(exits).toEqual([{ revision: joined.revision }, { revision: latest.revision }]);
      await expect(status(page, "You left the table.")).toBeVisible();
      await expect(heading).toBeFocused();
      await expect(page).toHaveURL(new URL("farkle/", base).href);
      expect(await page.evaluate(() => history.state.courtTable)).toBeNull();
      expect((await page.request.get(url)).status()).toBe(404);

      await expect(button(peer, "Roll")).toBeEnabled();
      await expect(peer.getByRole("list", { name: "Recent turns" }).getByText(/Bot 0/)).toBeVisible();
      const playing = await read<Farkle>(peer, url);
      expect(playing).toMatchObject({
        id: joined.id, revision: latest.revision + 1, hostSeat: 1, seat: 1, status: "playing", position: { turn: 1 },
      });
      expect(playing.seats[0]).toMatchObject({ bot: true, occupied: true });
      await reload(peer, url, playing);
      await button(peer, "Leave table").tap();
      const last = peer.getByRole("dialog", { name: "Leave table?" });
      await expect(last).toHaveAccessibleDescription(/last player.*closes this table/);
      await expect(last.getByRole("combobox", { name: "Next host" })).toHaveCount(0);
      const lastExit = receive(peer, `${url}/exit`, "POST");
      await last.getByRole("button", { name: "Leave table", exact: true }).tap();
      expect(await payload(await lastExit)).toEqual({ revision: playing.revision + 1 });
      await expect(status(peer, "You left the table.")).toBeVisible();
      await expect(button(peer, "Set up another game")).toBeEnabled();
    } finally {
      await context.close();
    }
  });

  test("a waiting Farkle host can pick another successor without breaking the invitation", async ({ page, browser, baseURL }) => {
    const base = baseURL!;
    const game = api(base, "farkle");
    await page.setViewportSize({ width: 320, height: 730 });
    const peers = await Promise.all([0, 1].map(() => browser.newContext({
      viewport: page.viewportSize()!, isMobile: true, hasTouch: true,
    })));
    try {
      await page.goto(new URL("farkle/", base).href);
      await page.getByRole("textbox", { name: "Display name" }).fill("Cedar");
      await page.getByRole("combobox", { name: "Players" }).selectOption("4");
      const made = receive(page, `${game}/tables`, "POST");
      await button(page, "Invite friends").tap();
      const table = await payload<Table<Farkle>>(await made);
      const url = tableUrl(base, "farkle", table);
      const link = await page.getByLabel("Invite link", { exact: true }).inputValue();
      const [oldest, chosen] = await Promise.all(peers.map(peer => peer.newPage()));
      const join = async (peer: Page, seat: number) => {
        await peer.goto(link);
        await peer.getByRole("textbox", { name: "Display name" }).fill("Pine");
        const taking = receive(peer, `${game}/join`, "POST");
        await button(peer, "Join table").tap();
        const joined = await payload<Table<Farkle>>(await taking);
        expect(joined).toMatchObject({ status: "waiting", hostSeat: 0, seat });
        expect(joined).not.toHaveProperty("defaultNextHostSeat");
        return joined;
      };
      await join(oldest, 1);
      const joined = await join(chosen, 2);
      await expect(page.getByText("Cedar · You · Host", { exact: true })).toBeVisible();
      await expect(page.getByText("Pine", { exact: true })).toHaveCount(2);
      const leave = button(page, "Leave table");
      const dialog = page.getByRole("dialog", { name: "Leave table?" });
      const next = dialog.getByRole("combobox", { name: "Next host", exact: true });
      const exits: unknown[] = [];
      page.on("request", request => { if (request.url() === `${url}/exit`) exits.push(request.postDataJSON()); });
      await leave.tap();
      await expect(dialog).toHaveAccessibleDescription(/seat will open.*invitation will still work.*Pine \(seat 2\) will become the host/);
      await expect(next.locator("option")).toHaveText(["Pine (seat 2)", "Pine (seat 3)"]);
      await expect(next).toHaveValue("1");
      expect((await next.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await fitsPhone(page);
      await next.selectOption("2");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).tap();
      await expect(leave).toBeFocused();
      expect(exits).toEqual([]);
      await leave.tap();
      await expect(next).toHaveValue("1");
      await next.selectOption("2");
      const pending = receive(page, `${url}/exit`, "POST");
      await dialog.getByRole("button", { name: "Leave table", exact: true }).tap();
      expect(await payload(await pending)).toEqual({ revision: joined.revision + 1 });
      expect(exits).toEqual([{ revision: joined.revision, nextHostSeat: 2 }]);
      await expect(chosen.getByText("Pine · You · Host", { exact: true })).toBeVisible();
      await expect(chosen.getByText("Open seat 1", { exact: true })).toBeVisible();
      await expect(chosen.getByLabel("Invite link", { exact: true })).toHaveValue(link);
      expect(await read<Farkle>(oldest, url)).toMatchObject({ id: table.id, hostSeat: 2, status: "waiting" });
      expect((await page.request.get(url)).status()).toBe(404);
    } finally {
      await Promise.all(peers.map(peer => peer.close()));
    }
  });

  test("Backgammon moves real checkers against a bot and restores the board on reload", async ({ page, baseURL }) => {
    let table = await create<Backgammon>(page, baseURL!, "backgammon", true);
    const url = tableUrl(baseURL!, "backgammon", table);
    const start = table.position.points;
    let moved = false;
    const botReplied = () => moved && table.position.lastTurn?.seat === 1 && table.position.legalActions?.canRoll;
    for (let step = 0; step < 12 && !botReplied(); step++) {
      expect(table.position.turn).toBe(table.seat);
      const legal = table.position.legalActions!;
      if (legal.canRoll) {
        table = await act(table, url, page, button(page, "Roll dice"), { kind: "roll" });
      } else if (legal.canPass) {
        table = await act(table, url, page, button(page, "Pass turn"), { kind: "pass" });
      } else {
        table = await moveChecker(page, url, table);
        moved = true;
      }
    }
    expect(moved).toBe(true);
    expect(table.position.points).not.toEqual(start);
    expect(table.position.lastTurn?.seat).toBe(1);
    expect(table.position.turn).toBe(table.seat);
    await expect(page.getByText(/^Bot 1 rolled /)).toBeVisible();
    for (const [seat, sign] of [1, -1].entries()) {
      const onBoard = table.position.points.reduce((sum, count) => sum + Math.max(0, count * sign), 0);
      expect(onBoard + table.position.bar[seat] + table.position.off[seat]).toBe(15);
    }
    await expect(button(page, "Roll dice")).toBeEnabled();
    const changed = start.findIndex((count, index) => count !== table.position.points[index]) + 1;
    await expect(point(page, changed)).toBeVisible();
    const label = await point(page, changed).getAttribute("aria-label");
    await reload(page, url, table);
    await expect(point(page, changed)).toHaveAccessibleName(label!);
    await expect(button(page, "Roll dice")).toBeEnabled();
    await fitsPhone(page);
  });

  test("Backgammon invited guests share a checker move and keep the unused die on reload", async ({ page, browser, baseURL }) => {
    const context = await browser.newContext({ viewport: page.viewportSize()!, isMobile: true, hasTouch: true });
    try {
      const pages = [page, await context.newPage()] as const;
      const joined = await invite<Backgammon>(pages, baseURL!, "backgammon");
      const url = tableUrl(baseURL!, "backgammon", joined);
      const actor = pages[joined.position.turn];
      const rival = pages[1 - joined.position.turn];
      const before = await read<Backgammon>(actor, url);
      validDice(before.position.dice, 2);
      const move = before.position.legalActions!.moves[0];
      const destination = point(rival, move.to);
      await expect(destination).toBeVisible();
      const beforeLabel = await destination.getAttribute("aria-label");
      const after = await moveChecker(actor, url, before);
      const sign = before.seat === 0 ? 1 : -1;
      const points = [...before.position.points];
      points[move.from - 1] -= sign;
      points[move.to - 1] += sign;
      expect(after.position.points).toEqual(points);
      expect(after.position.remaining).toEqual(before.position.remaining.filter(face => face !== move.die));
      await expect(destination).not.toHaveAccessibleName(beforeLabel!);
      expect((await read<Backgammon>(rival, url)).position).toMatchObject({
        points: after.position.points, dice: after.position.dice, remaining: after.position.remaining, legalActions: null,
      });
      await reload(actor, url, after);
      await expect(actor.getByRole("group", { name: `Rolled dice: ${after.position.dice.join(" and ")}` })).toBeVisible();
      await expect(actor.getByText(`To play: ${after.position.remaining[0]}`, { exact: true })).toBeVisible();
      await expect(point(actor, move.to)).toBeVisible();
      await expect(point(actor, after.position.legalActions!.moves[0].from)).toBeEnabled();
    } finally {
      await context.close();
    }
  });
});
