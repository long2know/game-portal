import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { fitsPhone, tap } from "./portal-support";

test.beforeEach(async ({ baseURL }) => {
  test.skip(!baseURL || !/^\/(?:game-)?portal\/$/.test(new URL(baseURL).pathname), "Requires the mounted portal.");
});

async function freezeShowcaseClock(page: Page) {
  const time = Date.now();
  await page.clock.install({ time });
  await page.clock.pauseAt(time + 60_000);
}

function textLines(locator: Locator): Promise<number> {
  return locator.evaluate(node => {
    const text = document.createRange();
    text.selectNodeContents(node);
    return new Set([...text.getClientRects()].map(rect => rect.top)).size;
  });
}

async function wrapShowcaseLabel(page: Page) {
  await page.addStyleTag({ content: ".hero-plate button:only-child { font-family: monospace; letter-spacing: 3px; }" });
  const browse = page.getByRole("button", { name: "Browse scenes", exact: true });
  expect(await textLines(browse)).toBe(2);
  return browse;
}

test.describe("desktop showcase", () => {
  test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } });

  test("the lobby showcase waits for its first dwell and suspends rotation without moving the hero", async ({ page, baseURL }) => {
    const mount = new URL(baseURL!);
    const requests: URL[] = [];
    page.on("request", route => { if (!route.isNavigationRequest()) requests.push(new URL(route.url())); });
    const loadedShowcase = () => requests.filter(url => /\/hero-showcase-[\w-]+\.js$/.test(url.pathname));
    const saves = page.waitForResponse(response => response.url() === new URL("api/saves", mount).href);
    await freezeShowcaseClock(page);
    await page.goto("./");
    await saves;
    const plate = page.locator(".hero-plate");
    const caption = plate.locator("figcaption");
    const study = plate.locator(".hero-study");
    const pos = () => page.locator(".hero-copy, .hero-actions, .hero-plate, .hero-study, .daily-shelf, .catalog-grid").evaluateAll(nodes =>
      nodes.map(node => node.getBoundingClientRect().toJSON()));
    const go = "Go · slate and shell on kaya", mahjong = "Changsha Mahjong · ivory on jade", chess = "Chess · ink and ivory";
    await expect(plate).toBeInViewport({ ratio: .5 });
    await expect(caption).toHaveText(go);
    await expect(study).toHaveCSS("background-image", /\/assets\/court-study-[\w-]+\.svg/);
    await wrapShowcaseLabel(page);
    const baseline = await pos();
    await page.clock.fastForward(7000);
    await expect(caption).toHaveText(go);
    expect(loadedShowcase()).toHaveLength(0);
    await page.clock.fastForward(2300);
    await expect(caption).toHaveText(mahjong);
    const sameSheet = await page.locator('.game-card .tableau[data-game="mahjong"] use').getAttribute("href");
    await expect(study.locator("use")).toHaveAttribute("href", sameSheet!);
    await expect(plate.getByRole("status")).toBeEmpty();
    expect(await pos()).toEqual(baseline);

    await study.hover();
    await page.clock.fastForward(30_000);
    await expect(caption).toHaveText(mahjong);
    await page.mouse.move(0, 0);
    const next = plate.getByRole("button", { name: "Next showcase scene" });
    await next.focus();
    await page.clock.fastForward(30_000);
    await expect(caption).toHaveText(mahjong);
    const choose = page.getByRole("link", { name: "Choose a game ↓" });
    await choose.focus();
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await expect(plate).not.toBeInViewport();
    await page.clock.fastForward(30_000);
    await expect(caption).toHaveText(mahjong);
    await page.evaluate(() => scrollTo(0, 0));
    await expect(plate).toBeInViewport({ ratio: .5 });
    const hide = (hidden: boolean) => page.evaluate(hidden => {
      if (hidden) Object.defineProperty(document, "hidden", { configurable: true, value: true });
      else Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    await hide(true);
    await page.clock.fastForward(30_000);
    await expect(caption).toHaveText(mahjong);
    await hide(false);
    await page.clock.fastForward(8000);
    await expect(caption).toHaveText(mahjong);
    await page.clock.fastForward(2500);
    await expect(caption).toHaveText(chess);
    await expect(study.locator("use")).toHaveAttribute("href", /#chess$/);
    await expect(plate.getByRole("status")).toBeEmpty();

    await plate.getByRole("button", { name: "Pause showcase" }).click();
    await page.mouse.move(0, 0);
    await choose.focus();
    await page.clock.fastForward(30_000);
    await expect(caption).toHaveText(chess);
    await next.press("Enter");
    await expect(caption).toHaveText("Minesweeper · ceramic garden");
    await expect(plate.getByRole("status")).toHaveText("Minesweeper · ceramic garden");
    await expect(study.locator("use")).toHaveAttribute("href", /#minesweeper$/);
    await plate.getByRole("button", { name: "Resume showcase" }).press("Enter");
    await choose.focus();
    await page.clock.fastForward(10_500);
    await expect(caption).toHaveText("Big Two · cards on baize");
    await expect(plate.getByRole("status")).toHaveText("Minesweeper · ceramic garden");
    await expect(study.locator("use")).toHaveAttribute("href", /#big-two$/);
    expect(await pos()).toEqual(baseline);

    expect(loadedShowcase().map(url => url.pathname)).toEqual([
      expect.stringMatching(new RegExp(`^${mount.pathname}assets/hero-showcase-[\\w-]+\\.js$`)),
    ]);
    expect(requests.every(url => url.origin === mount.origin && url.pathname.startsWith(mount.pathname))).toBe(true);
    expect(requests.filter(url => url.pathname.includes("/api/")).map(url => url.pathname)).toEqual([`${mount.pathname}api/saves`]);
    const assets = new Set(requests.filter(url => url.pathname.includes("/assets/")).map(url => url.pathname.split("/").pop()));
    assets.add((await page.locator('link[rel="icon"]').getAttribute("href"))!.split("/").pop());
    expect(assets.size).toBe(6);
    expect([...assets]).toEqual(expect.arrayContaining([
      expect.stringMatching(/^catalog-marks-[\w-]+\.svg$/), expect.stringMatching(/^court-study-[\w-]+\.svg$/),
      expect.stringMatching(/^jade-court-[\w-]+\.svg$/), expect.stringMatching(/^portal-[\w-]+\.css$/),
      expect.stringMatching(/^portal-[\w-]+\.js$/), expect.stringMatching(/^hero-showcase-[\w-]+\.js$/),
    ]));
  });
});

test("the showcase reports an unavailable download and leaves Go and the catalog working", async ({ page, baseURL }) => {
  const mount = new URL(baseURL!);
  const bundle = new RegExp(`^${mount.pathname}assets/hero-showcase-[\\w-]+\\.js$`);
  const blocked: string[] = [];
  await page.route(url => url.origin === mount.origin && bundle.test(url.pathname), route => {
    blocked.push(route.request().url());
    return route.abort("failed");
  });
  await page.setViewportSize({ width: 320, height: 740 });
  await freezeShowcaseClock(page);
  const goArt = page.waitForResponse(response => /\/assets\/court-study-[\w-]+\.svg$/.test(new URL(response.url()).pathname));
  await page.goto(mount.href);
  expect((await goArt).ok()).toBe(true);
  const plate = page.locator(".hero-plate");
  const study = plate.locator(".hero-study");
  const paint = await study.evaluate(node => getComputedStyle(node).backgroundImage);
  expect(paint).toMatch(/\/assets\/court-study-[\w-]+\.svg/);
  const browse = await wrapShowcaseLabel(page);
  const bounds = await Promise.all([plate.boundingBox(), study.boundingBox()]);
  await browse.tap();
  const unavailable = plate.getByRole("button", { name: "Scenes unavailable", exact: true });
  await expect(unavailable).toBeVisible();
  await expect(unavailable).toHaveText("Scenes unavailable");
  await expect(unavailable).toBeDisabled();
  expect(blocked).toHaveLength(1);
  await expect(plate.locator("figcaption")).toHaveText("Go · slate and shell on kaya");
  await expect(study).toHaveCSS("background-image", paint);
  await expect(study.locator("svg")).toHaveCount(0);
  expect(await Promise.all([plate.boundingBox(), study.boundingBox()])).toEqual(bounds);
  await fitsPhone(page);

  await page.clock.resume();
  await expect(page.getByRole("link", { name: "Play Mahjong", exact: true })).toHaveAttribute("href", `${mount.pathname}mahjong/`);
  await page.getByRole("link", { name: "Choose a game ↓" }).tap();
  await expect(page).toHaveURL(new URL("#games", mount).href);
  const catalog = page.getByRole("region", { name: "Choose a game" });
  await catalog.getByRole("link", { name: "Play Minesweeper" }).tap();
  await expect(page).toHaveURL(new URL("minesweeper/", mount).href);
  await expect(page.getByRole("heading", { name: "Minesweeper", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "row 1, column 1: covered" })).toBeEnabled();
});

for (const preference of ["system", "saved"] as const) {
  test(`the showcase still accepts touch and keyboard scene changes with ${preference} reduced motion`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    if (preference === "system") await page.emulateMedia({ reducedMotion: "reduce" });
    else {
      const mount = new URL(baseURL!);
      const headers = { Origin: mount.origin };
      await expect(await page.request.post(new URL("api/guest", mount).href, { headers, data: {} })).toBeOK();
      await expect(await page.request.patch(new URL("api/profile", mount).href, {
        headers, data: { preferences: { music: true, sound: false, reducedMotion: true, volume: 0 } },
      })).toBeOK();
      // Remembered music already reads the profile on landing. The showcase doesn't fetch it.
      await page.addInitScript(path => localStorage.setItem(`${path}court-music`, "on"), mount.pathname);
    }
    await freezeShowcaseClock(page);
    const saves = page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/api/saves"));
    await page.goto("./");
    await saves;
    const plate = page.locator(".hero-plate");
    const caption = plate.locator("figcaption");
    const go = "Go · slate and shell on kaya";
    await expect(caption).toHaveText(go);
    await page.addStyleTag({ content: ".hero-plate figcaption { font-family: monospace; letter-spacing: 2.5px; }" });
    const bounds = await plate.boundingBox();
    if (preference === "saved") await expect(page.locator("html")).toHaveAttribute("data-reduced-motion", "true");
    const previous = plate.getByRole("button", { name: "Previous showcase scene" });
    const next = plate.getByRole("button", { name: "Next showcase scene" });
    const firstUse = page.waitForResponse(response => /\/hero-showcase-[\w-]+\.js$/.test(new URL(response.url()).pathname));
    await plate.getByRole("button", { name: "Browse scenes" }).press("Enter");
    expect((await firstUse).ok()).toBe(true);
    await expect(caption).toHaveText("Changsha Mahjong · ivory on jade");
    expect(await textLines(caption)).toBe(3);
    expect(await plate.boundingBox()).toEqual(bounds);
    await expect(next).toBeFocused();
    await previous.tap();
    await expect(caption).toHaveText(go);
    await previous.tap();
    await expect(caption).toHaveText("Big Two · cards on baize");
    const toggle = plate.getByRole("button", { name: "Showcase rotation off with reduced motion" });
    await expect(toggle).toBeDisabled();
    for (const control of [previous, toggle, next]) {
      const { width, height } = (await control.boundingBox())!;
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
    }
    const card = plate.locator(".hero-study svg");
    const art = await card.evaluate(svg => {
      const { height, width } = svg.getBoundingClientRect();
      const mark = (svg.querySelector("use") as SVGGraphicsElement).getBBox();
      return { ratio: width / height, area: mark.width * mark.height, height };
    });
    expect(art.ratio).toBeCloseTo(72 / 60, 2);
    expect(art.height).toBeGreaterThan(110);
    expect(art.area).toBeGreaterThan(0);
    await next.press("Enter");
    await expect(caption).toHaveText(go);
    await expect(card).toHaveCount(0);
    await page.getByRole("link", { name: "Choose a game ↓" }).focus();
    await page.clock.fastForward(30_000);
    await expect(caption).toHaveText(go);
    await fitsPhone(page);
  });
}

test("Go marks the latest stone without covering the unplayed intersections", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(new URL("go/", baseURL).href);
  await tap(page, "Play a bot");
  const board = page.locator(".board-grid");
  await board.locator(".square[data-target]").first().tap();
  const latest = board.locator(".square[data-last] .token");
  const previous = board.locator(".square:not([data-last]) .token");
  const legal = board.locator(".square[data-target]").first();
  await expect(latest).toHaveCount(1);
  await expect(previous).toHaveCount(1); // The bot has replied, so the original move is no longer marked.
  expect(await latest.evaluate(stone => {
    const ring = getComputedStyle(stone, "::before");
    return ring.content !== "none" && ring.borderStyle === "solid" && parseFloat(ring.borderWidth) > 0;
  })).toBe(true);
  expect(await previous.evaluate(stone => getComputedStyle(stone, "::before").content)).toBe("none");
  const aimOpacity = () => legal.evaluate(square => Number(getComputedStyle(square, "::after").opacity));
  expect(await aimOpacity()).toBe(0);
  await page.keyboard.press("Tab");
  await legal.focus();
  await expect(legal).toBeFocused();
  expect(await aimOpacity()).toBeGreaterThan(0);
  await page.addStyleTag({ content: `
    .board-frame[data-unframed]::before { display: none; }
    .board-frame[data-unframed], .board-frame[data-unframed] .board-scroll { box-shadow: none; }
  ` });
  const rail = await page.locator(".board-frame").evaluate(frame => {
    const target = frame.querySelector(".square[data-target]:focus")!;
    const inspect = () => {
      const square = target.getBoundingClientRect();
      const field = frame.querySelector(".board-grid")!.getBoundingClientRect();
      const mark = getComputedStyle(frame, "::before");
      return {
        finish: { rail: getComputedStyle(frame).boxShadow, mark: mark.clipPath, display: mark.display },
        markGap: field.top - frame.getBoundingClientRect().top - parseFloat(getComputedStyle(frame).borderTopWidth)
          - parseFloat(mark.top) - parseFloat(mark.height),
        field: field.toJSON(),
        square: square.toJSON(),
        hit: document.elementFromPoint(square.x + square.width / 2, square.y + square.height / 2)?.closest(".square") === target,
        focus: getComputedStyle(target).outlineStyle,
        aim: getComputedStyle(target, "::after").opacity,
      };
    };
    const { finish, markGap, ...play } = inspect();
    frame.setAttribute("data-unframed", "");
    const { finish: bare, markGap: _, ...barePlay } = inspect();
    frame.removeAttribute("data-unframed");
    return { finish, bare, markGap, play, barePlay };
  });
  expect(rail.finish.rail).not.toBe(rail.bare.rail);
  expect(rail.finish.mark).not.toBe("none");
  expect(rail.finish.display).not.toBe(rail.bare.display);
  expect(rail.markGap).toBeGreaterThan(0);
  expect(rail.play).toEqual(rail.barePlay);
  expect(rail.play).toMatchObject({ hit: true, focus: "dashed", aim: "1" });
  await fitsPhone(page);
});

test("Sudoku's printed guide follows tap and keyboard selection without moving the cells", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(new URL("sudoku/", baseURL).href);
  await tap(page, "Start puzzle");
  const cell = (index: number) => page.locator(`.sudoku-cell[data-index="${index}"]`);
  const center = cell(40);
  await cell(0).tap();
  await expect(cell(0)).toHaveAttribute("aria-pressed", "true");
  const bounds = await center.boundingBox();
  const paint = (index: number) => cell(index).evaluate(node => getComputedStyle(node).backgroundColor);
  const [above, left, diagonal] = await Promise.all([paint(31), paint(39), paint(30)]);
  await center.tap();
  await expect(center).toHaveAttribute("aria-pressed", "true");
  expect(await paint(31)).not.toBe(above);
  expect(await paint(39)).not.toBe(left);
  expect(await paint(30)).toBe(diagonal);
  expect(await center.boundingBox()).toEqual(bounds);
  await center.focus();
  await page.keyboard.press("ArrowRight");
  await expect(cell(41)).toBeFocused();
  await expect(cell(41)).toHaveAttribute("aria-pressed", "true");
  expect(await paint(31)).toBe(above);
  expect(await paint(39)).not.toBe(left);
  await fitsPhone(page);
});

test("the portal Mahjong finish is fetched with the Hall and leaves the landscape hand playable", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const hallStyles: number[] = [];
  page.on("response", response => {
    if (/\/assets\/actors-[\w-]+\.css$/.test(new URL(response.url()).pathname)) hallStyles.push(response.status());
  });
  await page.goto(new URL("mahjong/", baseURL).href);
  await expect(page.locator('.connection[data-status="online"]')).toBeVisible();
  expect(hallStyles).toEqual([]);
  await tap(page, "Play with bots");
  const botCards = page.locator(".seat-card").filter({ hasText: "Bot · Ready" });
  await expect(botCards.getByRole("heading", { level: 2 })).toHaveText(["Pip", "Tallow", "Nori"]);
  await tap(page, "Mark ready");
  await tap(page, "Start match");
  await expect(page.locator(".hall-dial-plate")).toBeVisible();
  expect(hallStyles).toEqual([200]);
  for (const seat of [1, 2, 3]) {
    const actor = page.locator(`[data-actor-seat="${seat}"]`);
    const label = page.locator(`.seat-label[data-seat="${seat}"] .seat-name`);
    await expect(actor).toHaveAttribute("data-character", /.+/);
    await expect(label).toHaveText((await actor.getAttribute("data-character"))!);
  }
  const paint = await page.locator(".board-plane").evaluate(node => {
    const app = node.closest("#app")!;
    const well = node.querySelector(".board-well")!;
    const inspect = () => ({
      baize: getComputedStyle(well).backgroundImage,
      rail: getComputedStyle(node, "::before").borderColor,
      register: getComputedStyle(node, "::after").content,
      wellLip: getComputedStyle(well).boxShadow,
      projection: [node, well, ...node.querySelectorAll(".plane-corner")].map(part => part.getBoundingClientRect().toJSON()),
      cast: [...app.querySelectorAll<SVGSVGElement>(".seat-actor")].map(actor =>
        ["[data-joint=head] > g > path", "[data-joint=body] > g > path"].map(selector => {
          const fill = getComputedStyle(actor.querySelector(selector)!).fill;
          const id = fill.match(/#([^"')]+)/)?.[1];
          return id ? document.getElementById(id)?.localName : undefined;
        })),
      roomHasHalo: getComputedStyle(document.body, "::before").backgroundImage.includes("radial-gradient("),
    });
    const portal = inspect();
    app.removeAttribute("data-portal-mahjong");
    try { return { portal, standalone: inspect() }; }
    finally { app.setAttribute("data-portal-mahjong", ""); }
  });
  expect(paint.portal.baize).toMatch(/^url\(/);
  expect(paint.portal.baize).not.toContain("gradient(");
  expect(paint.portal.roomHasHalo).toBe(false);
  expect(paint.portal.cast).toEqual(Array.from({ length: 4 }, () => ["pattern", "pattern"]));
  expect(paint.portal.register).not.toBe("none");
  expect(paint.portal.rail).not.toBe(paint.standalone.rail);
  expect(paint.portal.wellLip).not.toBe(paint.standalone.wellLip);
  expect(paint.portal.projection).toEqual(paint.standalone.projection);
  expect(paint.standalone.register).toBe("none");
  expect(paint.standalone.baize).toContain("radial-gradient(");
  expect(paint.standalone.cast).toEqual(Array.from({ length: 4 }, () => ["linearGradient", "linearGradient"]));
  const tile = page.locator('.hand-tile[aria-disabled="false"]').first();
  const hit = (await tile.boundingBox())!;
  expect(hit.width).toBeGreaterThanOrEqual(44);
  expect(hit.height).toBeGreaterThanOrEqual(44);
  const face = tile.locator(".tile-face");
  const grain = await face.evaluate(node => getComputedStyle(node).backgroundImage);
  expect(grain).toMatch(/^url\(/);
  await tile.tap();
  await expect(tile).toHaveAttribute("aria-pressed", "true");
  await expect(face).toHaveCSS("background-image", grain);
  await expect(face).not.toHaveCSS("transform", "none");
  const confirm = page.getByRole("button", { name: /^Discard (?!tile$)/ });
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await confirm.tap();
  await expect(page.locator(".river--near .river-tile").first()).toBeVisible();
  await fitsPhone(page);

  await page.setViewportSize({ width: 320, height: 740 });
  const status = await page.locator(".connection").boundingBox();
  const subtitle = await page.locator(".brand-kicker").boundingBox();
  const rules = await page.getByRole("button", { name: "Changsha rules", exact: true }).boundingBox();
  expect(subtitle!.x + subtitle!.width).toBeLessThan(rules!.x);
  expect(rules!.y + rules!.height).toBeLessThanOrEqual(status!.y);
  await fitsPhone(page);
});
