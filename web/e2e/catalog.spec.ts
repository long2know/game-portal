import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { accountButton, accountDialog, address, demoCode, postBody, recovered, sendCode } from "./account-support";
import { savedMahjong, savedSeats, savedSolo } from "./continue-support";
import { exerciseStack } from "./east-court-support";
import { fitsPhone, receive, urls } from "./portal-support";

test.beforeEach(({ baseURL }) => {
  test.skip(!baseURL || !/^\/(?:game-)?portal\/$/.test(new URL(baseURL).pathname), "Requires the published portal.");
});

test("lobby presents twenty-five real destinations with local, cold catalog art", async ({ page, baseURL, request }) => {
  const mount = new URL(baseURL!);
  const href = (path: string) => new URL(path, mount).href;
  await page.setViewportSize({ width: 320, height: 740 });
  const assets = new Set<string>();
  const reads: string[] = [];
  await page.route("**/*", route => new URL(route.request().url()).origin === mount.origin ? route.continue() : route.abort());
  page.on("request", event => {
    if (event.url() === href("api/saves")) reads.push(event.method());
    else if (!event.isNavigationRequest()) assets.add(event.url());
  });
  const saves = page.waitForResponse(response => response.url() === href("api/saves"));
  const heroStudy = page.waitForResponse(response => /\/assets\/court-study-[\w-]+\.svg$/.test(response.url()));
  const catalogArt = page.waitForResponse(response => /\/assets\/catalog-marks-[\w-]+\.svg$/.test(response.url()));
  const html = (await page.goto(mount.href))!;
  await expect(page).toHaveTitle("Jade Court · Board Games");
  await expect(page.locator("#app")).toHaveAttribute("data-base", mount.pathname);
  await expect(page.getByRole("heading", { name: "Find your next move." })).toBeVisible();
  await expect(accountButton(page)).toBeVisible();
  await expect(accountDialog(page)).toHaveCount(0);
  await expect(page.locator(".hero-copy .intro")).toHaveText("Play board games, cards, and puzzles solo, against bots, or with friends.");
  await expect(page.locator(".lobby")).not.toContainText(/quiet|room to breathe|whole crew|Table study 01/i);
  await expect(page.locator(".court-footer")).not.toContainText("A place for a good game.");
  await expect(page.getByRole("link", { name: "Mahjong table", exact: true })).not.toContainText("↗");
  const art = await catalogArt;
  expect(art.ok()).toBe(true);
  expect((await heroStudy).ok()).toBe(true);
  const anonymous = await saves;
  expect(await anonymous.json()).toEqual({ saves: [] });
  expect(anonymous.headers()["set-cookie"]).toBeUndefined();
  await expect(page.getByRole("region", { name: "Continue playing" })).toHaveCount(0);
  const games = ["mahjong", "chess", "go", "reversi", "checkers", "chinese-checkers", "holdem", "solitaire",
    "sudoku", "word-tiles", "farkle", "backgammon", "lantern-run", "seal-dash", "xiangqi", "gomoku", "mahjong-solitaire", "big-two", "koi-koi",
    "nonograms", "jade-harbors", "minesweeper", "conquest", "pool", "craps"];
  const cards = page.getByRole("region", { name: "Choose a game" }).getByRole("link");
  await expect(cards).toHaveCount(games.length);
  await expect(cards.filter({ has: page.getByRole("heading", { name: "Texas Hold’em", exact: true }) })).toContainText("2–8 players");
  await expect(cards.filter({ hasText: "↗" })).toHaveCount(0);
  const more = page.getByRole("region", { name: "More games", exact: true });
  await expect(more.getByRole("link")).toHaveCount(2);
  await expect(more.getByRole("link", { name: "NFL Blitz", exact: true }))
    .toHaveJSProperty("href", href("/nflblitz/"));
  await expect(more.getByRole("link", { name: "Poly Vector Racer", exact: true }))
    .toHaveJSProperty("href", href("/poly-vector-racer/"));
  const marks = await cards.locator(".catalog-mark use").evaluateAll(uses => uses.map(use => {
    const { width, height } = (use as SVGGraphicsElement).getBBox();
    return {
      motif: new URL(use.getAttribute("href")!, use.baseURI).href,
      link: use.closest("a")!.href,
      painted: width > 0 && height > 0,
    };
  }));
  expect(marks).toEqual(games.map(game => ({ motif: `${art.url()}#${game}`, link: href(`${game}/`), painted: true })));
  const artText = await art.text();
  expect(artText).not.toContain('id="windward-ledger"');
  const exactFaces = await page.evaluate(({ lobby, game }) => {
    const parse = (source: string) => new DOMParser().parseFromString(source, "image/svg+xml");
    const published = parse(lobby);
    const authoritative = parse(game);
    const artwork = [...published.querySelectorAll('[id^="lt-"]')];
    const faces = [...published.querySelectorAll("#mahjong use")].map(use => use.getAttribute("href"));
    return {
      faces,
      matched: artwork.filter(node => node.outerHTML === authoritative.getElementById(node.id)?.outerHTML).map(node => node.id),
    };
  }, { lobby: artText, game: readFileSync(new URL("../src/tile-suits.svg", import.meta.url), "utf8") });
  expect(exactFaces).toEqual({
    faces: ["#lt-b2", "#lt-d4"],
    matched: ["lt-ink0", "lt-ink1", "lt-ink2", "lt-ink3", "lt-ink4", "lt-ink10", "lt-b2", "lt-d4"],
  });
  const version = await request.get(href("api/version"));
  expect(version.ok()).toBe(true);
  expect(version.headers()["cache-control"]).toBe("no-store");
  const { appVersion, commitSha } = await version.json();
  const footer = page.getByRole("contentinfo");
  const images = footer.getByRole("link", { name: "Published images", exact: true });
  const label = footer.getByText(`Version ${appVersion} · ${commitSha.slice(0, 7)}`, { exact: true });
  await expect(label).toBeVisible();
  if (commitSha === "unknown") {
    await expect(images).toHaveCount(0);
  } else {
    await expect(label).toHaveAttribute("title", commitSha);
    await expect(images).toBeVisible();
    await expect(images).toHaveAttribute("href", "https://github.com/long2know/game-portal/pkgs/container/game-portal");
    await expect(images).toHaveAttribute("rel", "noreferrer");
  }
  await fitsPhone(page);

  assets.add(href((await page.locator('link[rel="icon"]').getAttribute("href"))!));
  const lobbyAssets = [...assets].map(asset => new URL(asset));
  expect(lobbyAssets.every(asset => asset.origin === mount.origin && asset.pathname.startsWith(`${mount.pathname}assets/`))).toBe(true);
  const coldAssets = [
    expect.stringMatching(/^catalog-marks-[\w-]+\.svg$/), expect.stringMatching(/^court-study-[\w-]+\.svg$/),
    expect.stringMatching(/^jade-court-[\w-]+\.svg$/), expect.stringMatching(/^portal-[\w-]+\.css$/),
    expect.stringMatching(/^portal-[\w-]+\.js$/),
  ];
  expect(lobbyAssets).toHaveLength(coldAssets.length);
  expect(lobbyAssets.map(asset => asset.pathname.split("/").pop())).toEqual(expect.arrayContaining(coldAssets));
  expect(lobbyAssets.filter(asset => /\/(?:rules-page|pool|craps|felt|art)-/.test(asset.pathname))).toEqual([]);
  expect(reads).toEqual(["GET"]);
  expect(assets.has(href("api/guest"))).toBe(false);
  expect(assets.has(href("api/account/session"))).toBe(false);
  const compressed = await Promise.all([...assets].map(async asset => {
    const response = await request.get(asset);
    expect(response.ok(), asset).toBe(true);
    return gzipSync(await response.body()).length;
  }));
  expect(gzipSync(await html.body()).length + compressed.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(24 * 1024);
});

test("Rules opens every native guide and filters it in place without game or session traffic", async ({ page, baseURL }) => {
  const mount = new URL(baseURL!);
  const destination = new URL("rules/", mount);
  const names = ["Changsha Mahjong", "Chess", "Go", "Reversi", "Checkers", "Chinese Checkers", "Texas Hold’em",
    "Solitaire", "Sudoku", "Jade Letters", "Farkle", "Backgammon", "Lantern Run", "Seal Dash", "Xiangqi", "Gomoku",
    "Mahjong Solitaire", "Big Two", "Koi-Koi", "Ink Grids", "Jade Harbors", "Minesweeper", "Conquest", "Pool", "Craps", "Daily Court"];
  await page.setViewportSize({ width: 320, height: 740 });
  const saves = receive(page, new URL("api/saves", mount).href, "GET");
  await page.goto(mount.href);
  await saves;
  const rules = page.getByRole("region", { name: "Welcome to Jade Court" }).getByRole("link", { name: "Rules", exact: true });
  await expect(rules).toHaveAttribute("href", destination.pathname);
  const musicKey = `${mount.pathname}court-music`;
  await page.evaluate(key => localStorage.setItem(key, "pending-on"), musicKey);

  const requests: URL[] = [];
  const sockets: string[] = [];
  page.on("request", request => requests.push(new URL(request.url())));
  page.on("websocket", socket => sockets.push(socket.url()));
  const shell = receive(page, destination.href, "GET");
  await rules.click();
  await expect(page).toHaveURL(destination.href);
  await expect(page).toHaveTitle("Rules · Jade Court");
  const { "cache-control": cache, "set-cookie": cookie } = (await shell).headers();
  expect(cache).toBe("no-cache");
  expect(cookie).toBeUndefined();
  await expect(page.getByRole("button", { name: /Account|Online lobby|Music/ })).toHaveCount(0);

  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Rules", exact: true, level: 1 })).toBeVisible();
  const game = main.getByLabel("Game", { exact: true });
  const headings = main.getByRole("heading", { level: 2 });
  await expect(game).toHaveValue("all");
  await expect(game.locator("option")).toHaveText(["All games", ...names]);
  await expect(headings).toHaveText(names);
  const articles = main.getByRole("article");
  await expect(articles).toHaveCount(names.length);
  const gaps = await articles.evaluateAll(guides => guides.filter(guide => {
    const goal = guide.querySelector(".rules-goal");
    const sections = [...guide.querySelectorAll("h3")];
    return !goal?.lastChild?.textContent?.trim() || !sections.length ||
      sections.some(heading => !heading.nextElementSibling?.textContent?.trim());
  }).map(guide => guide.querySelector("h2")?.textContent));
  expect(gaps).toEqual([]);
  const holdem = main.getByRole("article", { name: "Texas Hold’em", exact: true });
  await expect(holdem.getByText("2–8 players", { exact: true })).toBeVisible();
  await expect(holdem).toContainText(/Play with up to seven bots, invite friends, or open a public table/);
  await expect(main.getByRole("article", { name: "Jade Letters", exact: true })).toContainText(/Duel/);
  await expect(main.getByRole("article", { name: "Pool", exact: true })).toContainText(/call a pocket for the 8/);
  await expect(main.getByRole("article", { name: "Craps", exact: true })).toContainText(/pushes Don’t Pass/);
  await expect(main.getByRole("article", { name: "Daily Court", exact: true })).toContainText(/UTC/);
  for (const [name, caption] of [
    ["Changsha Mahjong", /four sets and a pair.*seven pairs/],
    ["Reversi", /bracket two white discs.*flip to black/],
    ["Ink Grids", /2, 1 clue.*one empty square/],
  ] as const) {
    const figure = main.getByRole("article", { name, exact: true }).getByRole("figure");
    await expect(figure.getByRole("img")).toBeVisible();
    await expect(figure.locator("figcaption")).toHaveText(caption);
  }
  await fitsPhone(page);
  const daily = main.getByRole("heading", { name: "Daily Court", level: 2 });
  await expect(daily).not.toBeInViewport();
  await daily.scrollIntoViewIfNeeded();
  await expect(daily).toBeInViewport();
  await expect(main.getByRole("link", { name: "Back to lobby", exact: true })).toHaveAttribute("href", mount.pathname);

  const isIcon = (url: URL) => /\/assets\/jade-court-[\w-]+\.svg$/.test(url.pathname);
  const beforeFiltering = requests.filter(url => !isIcon(url));
  expect(beforeFiltering.map(url => url.pathname)).toEqual(expect.arrayContaining([
    expect.stringMatching(/\/assets\/rules-page-[\w-]+\.js$/), expect.stringMatching(/\/assets\/rules-page-[\w-]+\.css$/),
  ]));
  const back = page.getByRole("link", { name: "‹ All games", exact: true });
  await expect(back).toHaveAttribute("href", mount.pathname);
  await back.focus();
  await page.keyboard.press("Tab");
  await expect(game).toBeFocused();
  await expect(game).toHaveCSS("outline-style", "solid");
  expect((await game.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await game.selectOption("nonograms");
  await expect(headings).toHaveText(["Ink Grids"]);
  await expect(game).toBeFocused();
  await fitsPhone(page);
  await page.keyboard.press("End");
  await expect(headings).toHaveText(["Daily Court"]);
  await page.keyboard.press("Home");
  await expect(headings).toHaveText(names);
  await expect(game).toBeFocused();
  await expect(page).toHaveURL(destination.href);
  expect(requests.filter(url => !isIcon(url))).toEqual(beforeFiltering);
  await page.keyboard.press("Shift+Tab");
  await expect(back).toBeFocused();

  const bookmark = new URL("rules?from=bookmark#reader", mount);
  await page.goto(bookmark.href);
  await expect(page).toHaveURL(new URL("rules/?from=bookmark#reader", mount).href);
  await expect(game).toHaveValue("all");
  await expect(headings).toHaveText(names);
  expect(requests.filter(url => url.origin !== mount.origin || !url.pathname.startsWith(mount.pathname) ||
    !/^(?:rules\/?|assets\/(?:(?:portal|insights|rules-page)-[\w-]+\.(?:js|css)|jade-court-[\w-]+\.svg))$/
      .test(url.pathname.slice(mount.pathname.length))).map(url => url.href)).toEqual([]);
  expect(sockets).toEqual([]);
  expect(await page.context().cookies()).toEqual([]);
  expect(await page.evaluate(key => localStorage.getItem(key), musicKey)).toBe("pending-on");
  await page.evaluate(key => localStorage.removeItem(key), musicKey);
  await back.press("Enter");
  await expect(page).toHaveURL(mount.href);
});

test("catalog links announce the game and player context without changing the invitations", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("link", { name: "Take a seat", exact: true })).toHaveAccessibleDescription(
    "Changsha Mahjong Flagship · 4 players Draw and discard, claim melds, and complete a winning hand.");
  await expect(page.getByRole("link", { name: "Set up Chess", exact: true })).toHaveAccessibleDescription(
    "2 players Control the center, develop your pieces, and trap the king.");
  await expect(page.getByRole("link", { name: "Play Solitaire", exact: true })).toHaveAccessibleDescription(
    "Solo · Draw one Build four suited piles from ace to king; alternate colors in the tableau.");
  await expect(page.getByRole("link", { name: "Play Mahjong Solitaire", exact: true })).toHaveAccessibleDescription(
    "Solo · Tile matching Match free pairs from a four-tier lantern stack. Play and save in this browser.");
  await expect(page.getByRole("link", { name: "Set up Koi-Koi", exact: true })).toHaveAccessibleDescription(
    "2 players · Flower cards Match cards by month, collect scoring sets, and bank your points or call Koi-Koi.");
  await expect(page.getByRole("link", { name: "Play Ink Grids", exact: true })).toHaveAccessibleDescription(
    "Solo · Picture logic Read the row and column clues to uncover a picture. Play and save in this browser.");
  await expect(page.getByRole("link", { name: "Set up Jade Harbors", exact: true })).toHaveAccessibleDescription(
    "3 players · Canal network Roll for supplies, lay routes between canalside sites, and raise warehouses.");
  await expect(page.getByRole("link", { name: "Play Minesweeper", exact: true })).toHaveAccessibleDescription(
    "Solo · Logic Clear every safe tile. Play Classic or No Guess.");
  await expect(page.getByRole("link", { name: "Play Seal Dash", exact: true })).toHaveAccessibleDescription(
    "Solo · Arcade Jump ink teeth and fly a kite through mountain shutters.");
  await expect(page.getByRole("link", { name: "Set up Conquest", exact: true })).toHaveAccessibleDescription(
    "2–6 players · Territory strategy Deploy troops, roll for contested borders, and capture the chart.");
  await expect(page.getByRole("link", { name: "Set up Pool", exact: true })).toHaveAccessibleDescription(
    "1–4 players · 8-ball or 9-ball Break the rack, aim your cue, and run the table.");
  await expect(page.getByRole("link", { name: "Set up Craps", exact: true })).toHaveAccessibleDescription(
    "1–12 players · Play chips Call Pass or Don’t Pass, then roll for the point.");
});

test("Ink Grids opens its canonical browser-only route without guest, music, or social traffic", async ({
  page, baseURL, request,
}) => {
  const mount = new URL(baseURL!);
  const bare = await request.get(new URL("nonograms?from=bookmark", mount).href, { maxRedirects: 0 });
  expect(bare.status()).toBe(308);
  expect(bare.headers().location).toBe(`${mount.pathname}nonograms/?from=bookmark`);
  expect((await request.get(new URL("nonograms/private-table/", mount).href)).status()).toBe(404);
  expect((await request.get(new URL("api/nonograms", mount).href)).status()).toBe(404);
  await page.addInitScript(mount => localStorage.setItem(`${mount}court-music`, "pending-on"), mount.pathname);
  const requests = new Set<string>();
  page.on("request", request => requests.add(new URL(request.url()).pathname));
  await page.setViewportSize({ width: 320, height: 730 });
  await page.goto(new URL("nonograms/", mount).href);
  await expect(page).toHaveTitle("Ink Grids · Jade Court");
  await expect(page.getByRole("heading", { name: "Ink Grids", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "‹ All games", exact: true })).toHaveAttribute("href", mount.pathname);
  await expect(page.getByRole("button", { name: /Online lobby|Music/ })).toHaveCount(0);
  await expect(page.getByRole("contentinfo")).not.toContainText(/Version |Published images/);
  await fitsPhone(page);
  expect([...requests].filter(path => /\/api\/|\/assets\/(?:ambient|social|koi-koi)-/.test(path))).toEqual([]);
  expect([...requests]).toEqual(expect.arrayContaining([expect.stringMatching(/\/assets\/nonograms-[\w-]+\.js$/)]));
});

test("the mounted Mahjong Solitaire route paints and plays the local stack without creating a guest", async ({ page, baseURL, request }, info) => {
  const mount = new URL(baseURL!);
  const canonical = await request.get(new URL("mahjong-solitaire?fresh=1", mount).href, { maxRedirects: 0 });
  expect(canonical.status()).toBe(308);
  expect(canonical.headers().location).toBe(`${mount.pathname}mahjong-solitaire/?fresh=1`);
  expect((await request.get(new URL("mahjong-solitaire/private-table/", mount).href)).status()).toBe(404);
  await exerciseStack(page, new URL("mahjong-solitaire/", mount), info);
});

test("Continue opens the listed seat, and a fresh bot table leaves prior and shared tables alone", async ({ page, baseURL }, info) => {
  await savedSeats(page, baseURL!, info);
});

test("Continue ignores retired saves, confirms solo replacement, and leaves local confirmation to Mahjong Solitaire", async ({ page, baseURL }) => {
  await savedSolo(page, baseURL!);
});

test("Continue restarts Mahjong only with an attached lease and waits for the redrawn snapshot", async ({ page, baseURL }) => {
  await savedMahjong(page, baseURL!);
});

test("the 320px and 390px landing header fits all controls in one row with room for wider fonts", async ({ page }) => {
  await page.goto("./");
  const header = page.getByRole("banner");
  const controls = [
    header.getByRole("link", { name: "Jade Court · All games", exact: true }),
    header.getByRole("button", { name: "Music off", exact: true }),
    header.getByRole("button", { name: "Online lobby", exact: true }),
    accountButton(page),
    header.getByRole("link", { name: "Mahjong table", exact: true }),
  ];
  for (const font of ["default", "wider"]) {
    if (font === "wider") {
      await page.addStyleTag({ content: `
        .header .brand-name { font-family: "DejaVu Serif", Georgia, serif; }
        .header .site-nav .button { font-family: "DejaVu Sans", system-ui, sans-serif; }
      ` });
      await page.evaluate(() => document.fonts.ready);
    }
    for (const width of [390, 320]) {
      await test.step(`${width}px, ${font} font metrics`, async () => {
        await page.setViewportSize({ width, height: 780 });
        const [brand, ...buttons] = await Promise.all(controls.map(async control => (await control.boundingBox())!));
        const headerTable = buttons.at(-1)!;
        expect(headerTable.y).toBeLessThan(brand.y + brand.height);
        let lastRight = 0;
        for (const box of [brand, ...buttons]) {
          expect(box.y).toBeLessThan(brand.y + brand.height);
          expect(box.x).toBeGreaterThanOrEqual(lastRight);
          expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
          lastRight = box.x + box.width;
        }
        expect(lastRight).toBeLessThanOrEqual(width);
        await fitsPhone(page);
        await controls[2].focus();
        await page.keyboard.press("Tab");
        await expect(controls[3]).toBeFocused();
        await expect(controls[3]).toHaveCSS("outline-style", "solid");
        await page.keyboard.press("Tab");
        await expect(controls[4]).toBeFocused();
      });
    }
  }
});

test("the 320px game header keeps Account in the first touch row", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 730 });
  for (const game of ["word-tiles/", "chess/"]) {
    await test.step(game, async () => {
      await page.goto(game);
      await page.addStyleTag({ content: `.site-nav .button { font-family: "DejaVu Sans", system-ui, sans-serif; }` });
      const header = page.getByRole("banner");
      const brand = (await header.getByRole("link", { name: "Jade Court · All games" }).boundingBox())!;
      const account = header.getByRole("button", { name: "Account", exact: true });
      const back = header.getByRole("link", { name: "‹ All games", exact: true });
      for (const control of [account, back]) {
        const box = (await control.boundingBox())!;
        expect(box.y).toBeLessThan(brand.y + brand.height);
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      }
      await fitsPhone(page);
      await header.getByRole("button", { name: "Online lobby" }).focus();
      await page.keyboard.press("Tab");
      await expect(account).toBeFocused();
      if (game === "chess/") await page.keyboard.press("Enter");
      else await account.tap();
      const dialog = accountDialog(page);
      await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeEnabled();
      await page.keyboard.press("Escape");
      await expect(account).toBeFocused();
    });
  }
});

test("the real Account read stays anonymous and can clear an expired session for guest play", async ({ page, baseURL, context }) => {
  const url = urls(baseURL!);
  const guestRequests: string[] = [];
  page.on("request", event => { if (event.url() === url("api/guest")) guestRequests.push(event.method()); });
  await page.goto(url());
  const sessionRead = receive(page, url("api/account/session"), "GET");
  await accountButton(page).click();
  const session = await sessionRead;
  const result = await session.json();
  expect(result).toEqual({ kind: "anonymous", profile: null, signInAvailable: expect.any(Boolean) });
  expect(session.headers()["set-cookie"]).toBeUndefined();
  expect(guestRequests).toEqual([]);
  const dialog = accountDialog(page);
  await expect(dialog.getByText("You can play as a guest without an account.")).toBeVisible();
  await expect(dialog.getByLabel("Email address")).toHaveCount(result.signInAvailable ? 1 : 0);
  if (!result.signInAvailable) await expect(dialog.getByText("Email sign-in is unavailable. You can still play as a guest.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(accountButton(page)).toBeFocused();

  const { hostname, pathname } = new URL(url());
  await context.addCookies([{
    name: "jade_account", value: "invalid-test-value", domain: hostname, path: pathname.slice(0, -1), httpOnly: true, sameSite: "Lax",
  }]);
  const expiredRead = receive(page, url("api/account/session"), "GET");
  await accountButton(page).click();
  expect(await (await expiredRead).json()).toEqual({ kind: "expired", profile: null, signInAvailable: result.signInAvailable });
  await expect(dialog.getByText(/start fresh as a guest; your account’s score and saves stay with it/)).toBeVisible();
  const signedOut = receive(page, url("api/account/sign-out"), "POST");
  await dialog.getByRole("button", { name: "Continue as guest" }).click();
  const response = await signedOut;
  expect(response.request().postDataJSON()).toEqual({});
  expect(response.ok()).toBe(true);
  await expect(dialog.getByText("You can play as a guest without an account.")).toBeVisible();
  expect(await (await page.request.get(url("api/account/session"))).json()).toEqual(result);
  expect((await context.cookies(url())).find(cookie => cookie.name === "jade_account")).toBeUndefined();
  expect(guestRequests).toEqual([]);
  await page.keyboard.press("Escape");
  const guestSession = receive(page, url("api/guest"), "POST");
  await page.getByRole("link", { name: "Set up Chess", exact: true }).click();
  expect(await (await guestSession).json()).toMatchObject({ displayName: "Guest" });
  await expect(page.getByRole("button", { name: "Play a bot" })).toBeEnabled();
});

test("the real rated Chess API requires an account but the UI keeps both casual modes available", async ({ page, baseURL, request }) => {
  const url = urls(baseURL!);
  const anonymousRating = await request.get(url("api/board/chess/rating"));
  expect(anonymousRating.status()).toBe(401);
  const guestRating = receive(page, url("api/board/chess/rating"), "GET");
  await page.goto(url("chess/"));
  const rating = await guestRating;
  expect(rating.status()).toBe(403);
  expect(await rating.json()).toEqual({ error: { code: "account_required" } });
  await expect(page.getByRole("button", { name: "Play a bot" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Invite a friend" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Create rated table" })).toHaveCount(0);
});

test.describe("Account browser interactions with synthetic mail responses", () => {
  test("Account handles code errors, recovery, profile edits and sign-out without storing credentials", async ({
    page, baseURL,
  }) => {
    const url = urls(baseURL!);
    const mount = new URL(url()).pathname;
    let profile = { ...recovered };
    let kind = "expired";
    let statsPublished = false;
    let sends = 0, checks = 0;
    let releaseDelivery!: () => void;
    const delivery = new Promise<void>(resolve => { releaseDelivery = resolve; });
    const requests: string[] = [], console: string[] = [];
    page.on("request", event => { requests.push(event.url()); });
    page.on("console", event => { console.push(event.text()); });
    await page.route(url("api/account/session"), route => route.fulfill({
      json: kind === "account" ? { kind, signInAvailable: false, profile, statsPublished }
        : { kind, signInAvailable: kind === "expired", profile: null },
    }));
    await page.route(url("api/account/code"), async route => {
      expect(await postBody(route)).toEqual({ email: address });
      if (++sends === 1) {
        await delivery;
        return route.fulfill({ status: 503, json: { error: { code: "delivery_unavailable" } } });
      }
      return route.fulfill({ status: 202, json: { expiresAtUtc: new Date(Date.now() - 10_000).toISOString() } });
    });
    await page.route(url("api/account/verify"), async route => {
      expect(await postBody(route)).toEqual({ code: demoCode, remember: ++checks === 2, publishStats: false });
      if (checks === 1) return route.fulfill({ status: 400, json: { error: { code: "invalid_code" } } });
      kind = "account";
      return route.fulfill({ json: { kind, signInAvailable: false, profile, statsPublished } });
    });
    await page.route(url("api/account/sign-out"), async route => {
      expect(await postBody(route)).toEqual({});
      kind = "anonymous";
      return route.fulfill({ json: { ok: true } });
    });
    const profileWrites: unknown[] = [];
    await page.route(url("api/profile"), async route => {
      expect(route.request().method()).toBe("PATCH");
      const body = route.request().postDataJSON();
      profileWrites.push(body);
      profile = { ...profile, ...body };
      return route.fulfill({ json: profile });
    });
    const visibilityWrites: unknown[] = [];
    let releaseVisibility!: () => void;
    const visibilityReply = new Promise<void>(resolve => { releaseVisibility = resolve; });
    await page.route(url("api/account/stats/visibility"), async route => {
      expect(route.request().method()).toBe("PATCH");
      expect(await route.request().headerValue("origin")).toBe(new URL(baseURL!).origin);
      const body = route.request().postDataJSON();
      visibilityWrites.push(body);
      if (visibilityWrites.length === 2) {
        await visibilityReply;
        return route.fulfill({ status: 503, json: { error: { code: "unavailable" } } });
      }
      statsPublished = body.published;
      return route.fulfill({ json: { published: statsPublished } });
    });
    await page.setViewportSize({ width: 320, height: 730 });
    const landing = url("?from=fixture#games");
    await page.goto(landing);
    expect(requests.some(url => url.includes("/api/account/"))).toBe(false);
    await accountButton(page).focus();
    await page.keyboard.press("Enter");
    const dialog = accountDialog(page);
    await expect(dialog.getByText(/session expired/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Continue as guest" })).toBeVisible();
    await expect(dialog.getByText(/the two profiles aren’t merged/)).toBeVisible();
    await sendCode(dialog);
    await expect(dialog.getByRole("status")).toHaveText("Sending the code…");
    releaseDelivery();
    await expect(dialog.getByRole("alert")).toHaveText(/Couldn’t send a code/);
    const code = await sendCode(dialog);
    await expect(code).toBeFocused();
    await expect(code).toHaveAttribute("inputmode", "numeric");
    await expect(dialog.getByRole("status")).toContainText("may have expired");
    const leaderboard = dialog.getByLabel("Show me on leaderboards", { exact: true });
    await expect(leaderboard).toBeChecked();
    await expect(leaderboard).toHaveAccessibleDescription(
      /For new accounts only.*display name, eligible results and Chess rating.*public leaderboards.*email and activity time stay private.*Returning accounts keep their existing choice/);
    await leaderboard.press("Space");
    await expect(leaderboard).not.toBeChecked();
    await dialog.getByRole("button", { name: "Request a new code" }).click();
    await sendCode(dialog);
    await expect(leaderboard).not.toBeChecked();
    const remember = dialog.getByLabel(/Remember this browser/);
    await expect(remember).not.toBeChecked();
    await code.fill("12x");
    await code.press("Enter");
    expect(checks).toBe(0);
    await code.fill(demoCode);
    await code.press("Enter");
    await expect(dialog.getByRole("alert")).toHaveText(/incorrect or expired/);
    await expect(code).toHaveValue("");
    await expect(leaderboard).not.toBeChecked();
    await page.evaluate(mount => {
      history.replaceState({ courtTable: { mount, game: "chess", tableId: "stale" }, retained: "route" }, "");
      sessionStorage.setItem(`${mount}court-accepted-table`, "stale handoff");
      localStorage.setItem(`${mount}court-music`, "pending-on");
      localStorage.setItem("/other/court-music", "off");
    }, mount);
    await code.fill(demoCode);
    await remember.check();
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(landing);
    await expect(dialog.getByText("Signed in as Recovered Crane.")).toBeVisible();
    expect(await page.evaluate(mount => ({
      entry: history.state.courtTable, retained: history.state.retained,
      handoff: sessionStorage.getItem(`${mount}court-accepted-table`),
      cache: localStorage.getItem(`${mount}court-music`), other: localStorage.getItem("/other/court-music"),
    }), mount)).toEqual({ entry: null, retained: "route", handoff: null, cache: null, other: "off" });

    await expect(leaderboard).not.toBeChecked();
    const name = dialog.getByLabel("Display name");
    await name.fill("Blue Crane");
    await leaderboard.press("Space");
    await expect(dialog.getByRole("status")).toHaveText("Your eligible results can appear on leaderboards.");
    await expect(leaderboard).toBeChecked();
    await expect(leaderboard).toBeFocused();
    await expect(name).toHaveValue("Blue Crane");
    expect(profileWrites).toEqual([]);
    await dialog.getByRole("button", { name: "Save profile" }).click();
    await expect(dialog.getByText("Signed in as Blue Crane.")).toBeVisible();
    await expect(leaderboard).toBeChecked();
    await dialog.getByText("Play preferences", { exact: true }).click();
    await expect(dialog.getByLabel("Volume")).toHaveValue("0.4");
    await dialog.getByLabel("Reduce motion").uncheck();
    await dialog.getByRole("button", { name: "Save profile" }).click();
    await expect.poll(() => profileWrites).toEqual([
      { displayName: "Blue Crane" }, { displayName: "Blue Crane", preferences: { ...recovered.preferences, reducedMotion: false } },
    ]);
    await expect(dialog.getByRole("status")).toHaveText("Profile saved.");

    await leaderboard.press("Space");
    await expect(dialog.getByRole("status")).toHaveText("Saving leaderboard visibility…");
    await expect(leaderboard).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    releaseVisibility();
    await expect(dialog.getByRole("alert")).toHaveText("Couldn’t save leaderboard visibility. Try again.");
    await expect(leaderboard).toBeChecked();
    await expect(leaderboard).toBeFocused();
    await leaderboard.press("Space");
    await expect(dialog.getByRole("status")).toHaveText("You’re hidden from public leaderboards.");
    await expect(leaderboard).not.toBeChecked();
    expect(visibilityWrites).toEqual([{ published: true }, { published: false }, { published: false }]);
    await page.keyboard.press("Escape");
    await expect(accountButton(page)).toBeFocused();
    await accountButton(page).click();
    await expect(dialog.getByText("Signed in as Blue Crane.")).toBeVisible();
    await expect(leaderboard).not.toBeChecked();
    await expect(dialog.getByText(/Your account’s score and saves stay with it/)).toBeVisible();
    await dialog.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(dialog.getByText(/Email sign-in is unavailable/)).toBeVisible();
    await expect(dialog.getByLabel("Email address")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(accountButton(page)).toBeFocused();
    await fitsPhone(page);
    expect(requests.filter(url => url.includes("/api/guest"))).toEqual([]);
    expect(requests.filter(url => url.includes("/api/account/")).every(url => url.startsWith(new URL("api/account/", landing).href))).toBe(true);
    const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state]));
    for (const value of [address, demoCode]) {
      expect(storage).not.toContain(value);
      expect(page.url()).not.toContain(value);
      expect(console.every(line => !line.includes(value))).toBe(true);
    }
  });
});

test("320px catalog keeps previews, copy and all hero actions usable in tab order", async ({ page, baseURL }) => {
  const href = (path: string) => new URL(path, baseURL).href;
  await page.setViewportSize({ width: 320, height: 740 });
  // Keep the showcase cold throughout the responsive sweep and tab-order check.
  const time = Date.now();
  await page.clock.install({ time });
  await page.clock.pauseAt(time + 60_000);
  await page.goto(href(""));

  const choose = page.getByRole("link", { name: "Choose a game ↓", exact: true });
  const play = page.getByRole("link", { name: "Play Mahjong", exact: true });
  const rules = page.getByRole("link", { name: "Rules", exact: true });
  const publicTables = page.getByRole("link", { name: "Public Tables", exact: true });
  const leaderboards = page.getByRole("link", { name: "Leaderboards", exact: true });
  const browse = page.getByRole("button", { name: "Browse scenes", exact: true });
  const daily = page.getByRole("link", { name: "Open Daily Court", exact: true });
  const nfl = page.getByRole("link", { name: "NFL Blitz", exact: true });
  const racer = page.getByRole("link", { name: "Poly Vector Racer", exact: true });
  const featured = page.getByRole("link", { name: "Take a seat", exact: true });
  const chess = page.getByRole("link", { name: "Set up Chess", exact: true });
  for (const control of [choose, play, rules, publicTables, leaderboards, browse, daily, nfl, racer, featured, chess]) {
    const { width, height } = (await control.boundingBox())!;
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
  }
  await expect(choose).toBeInViewport({ ratio: 1 });
  await expect(play).toBeInViewport({ ratio: 1 });
  await expect(rules).toBeInViewport({ ratio: 1 });
  await expect(rules).toHaveJSProperty("href", href("rules/"));
  await expect(publicTables).toBeInViewport({ ratio: 1 });
  await expect(publicTables).toHaveJSProperty("href", href("watch/"));
  await expect(leaderboards).toBeInViewport({ ratio: 1 });
  await expect(leaderboards).toHaveJSProperty("href", href("leaderboards/"));
  const introInkBottom = await page.locator(".hero-copy .intro").evaluate(intro => {
    const copy = document.createRange();
    copy.selectNodeContents(intro);
    return copy.getBoundingClientRect().bottom;
  });
  const primary = (await choose.boundingBox())!;
  expect(primary.y - introInkBottom).toBeLessThan(primary.height / 2);

  const [chessCard, chessPreview, chessCopy, flagshipPreview, flagshipAction] = await Promise.all([
    chess.boundingBox(), chess.locator(".tableau").boundingBox(), chess.locator(".game-card-body").boundingBox(),
    featured.locator(".tableau").boundingBox(), featured.locator(".card-action").boundingBox(),
  ]);
  expect(chessPreview!.width).toBeGreaterThan(chessCard!.width / 5);
  expect(chessCopy!.width).toBeGreaterThan(chessPreview!.width * 2);
  const endGutter = chessCard!.x + chessCard!.width - chessCopy!.x - chessCopy!.width;
  const between = chessCopy!.x - chessPreview!.x - chessPreview!.width;
  expect(endGutter).toBeLessThanOrEqual(between + 1);
  expect(flagshipPreview!.width).toBeGreaterThan(chessPreview!.width);
  expect(flagshipPreview!.y + flagshipPreview!.height + 1).toBeGreaterThanOrEqual(flagshipAction!.y + flagshipAction!.height);

  for (const width of [320, 390, 480, 481, 639, 640, 719, 720, 999, 1000, 1440]) {
    await page.setViewportSize({ width, height: 740 });
    await fitsPhone(page);
  }
  await page.setViewportSize({ width: 320, height: 740 });
  await choose.focus();
  for (const control of [play, rules, publicTables, leaderboards, browse, daily, nfl, racer, featured, chess]) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
    await expect(control).toHaveCSS("outline-style", "solid");
    if (control === rules || control === publicTables || control === leaderboards || control === browse || control === daily) {
      // Native focus scrolling can leave the bottom edge less than one pixel outside the viewport.
      if (control === daily) await daily.evaluate(link => {
        const clipped = link.getBoundingClientRect().bottom - window.innerHeight;
        if (clipped > 0 && clipped < 1) window.scrollBy(0, 1);
      });
      await expect(control).toBeInViewport({ ratio: 1 });
      await expect(control).toHaveCSS("outline-width", "3px");
    }
  }
  await page.clock.resume();
  await choose.tap();
  await expect(page).toHaveURL(href("#games"));
  await expect(page.getByRole("heading", { name: "Choose a game", exact: true })).toBeInViewport();
  await chess.tap();
  await expect(page).toHaveURL(href("chess/"));
  await expect(page.getByRole("heading", { name: "Chess", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play a bot", exact: true })).toBeEnabled();
  await page.getByRole("link", { name: "‹ All games", exact: true }).tap();
  await play.tap();
  await expect(page).toHaveURL(href("mahjong/"));
  await expect(page.locator(".connection")).toHaveAttribute("data-status", "online");
});

test.describe("desktop catalog artwork", () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

  test("the feature rails and index edges paint without reframing the artwork or taking input", async ({ page }) => {
    await page.goto("./");
    const feature = page.getByRole("link", { name: "Take a seat", exact: true });
    const chess = page.getByRole("link", { name: "Set up Chess", exact: true });
    const studies = [page.locator(".hero-study"), feature.locator(".tableau"), chess.locator(".tableau")];
    await page.addStyleTag({ content: `
      [data-unframed]::before, [data-unframed]::after { display: none !important; }
    ` });
    for (const [index, study] of studies.entries()) {
      await study.scrollIntoViewIfNeeded();
      const inspect = () => study.evaluate(node => ({
        bounds: node.getBoundingClientRect().toJSON(),
        svgBounds: node.querySelector("use")?.getBoundingClientRect().toJSON(),
        crop: getComputedStyle(node).backgroundSize,
        registration: getComputedStyle(node, "::before").clipPath,
      }));
      const { registration, ...framed } = await inspect();
      expect(registration !== "none", "only the Go study and featured preview get a registration mark").toBe(index < 2);
      const painted = await study.screenshot();
      await study.evaluate(node => node.setAttribute("data-unframed", ""));
      const { registration: _, ...bare } = await inspect();
      expect(bare).toEqual(framed);
      expect((await study.screenshot()).equals(painted), "the rail must visibly paint").toBe(false);
      await study.evaluate(node => node.removeAttribute("data-unframed"));
    }

    await expect.poll(() => page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches)).toBe(true);
    await feature.locator(".tableau").hover({ position: { x: 2, y: 2 } });
    await expect(feature.and(page.locator(":hover"))).toHaveCount(1);
    await feature.focus();
    await page.keyboard.press("Tab");
    await expect(chess).toBeFocused();
    await expect(chess).toHaveCSS("outline-style", "solid");
  });
});
