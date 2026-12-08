import { expect, test } from "@playwright/test";
import type { Locator, Page, Request, Response } from "@playwright/test";
import type { ClientMessage, ServerMessage, Snapshot } from "../src/protocol";
import type { Cell, Table } from "../src/portal/api";
import type { CrapsView } from "../src/portal/games/craps-table";
import type { HoldemPublicPosition } from "../src/portal/games/holdem-table";
import type { PoolView } from "../src/portal/games/pool-types";
import type { MahjongWatch } from "../src/portal/watch-mahjong";
import { accountButton, accountDialog, recovered } from "./account-support";
import { chess3DAsset, chessPixels, fitsPhone, poolMark, poolPixels, receive, tap, urls, withPoolTouches } from "./portal-support";

type Url = ReturnType<typeof urls>;
type Card = { rank: number; suit: number };
type Poker = {
  id: string; seat: number; revision: number; invite: string;
  position: { actingSeat: number; ownCards: Card[]; board: Card[]; legalActions: { raise: { maxTo: number } } };
};
type Witness = {
  game: string; status: string; revision: number; seats: { name: string; bot: boolean }[];
  position: { board?: Card[] } | null; takeBotRoomId?: string;
};
type HoldemWitness = Omit<Witness, "position" | "seats"> & {
  position: HoldemPublicPosition | null; turnSeat: number | null;
  seats: { seat: number; name: string; bot: boolean; occupied: boolean }[];
};
type MahjongWitness = MahjongWatch & { takeBotRoomId?: string };
type ChessWitness = Omit<Witness, "position"> & {
  position: { rows: number; columns: number; cells: Cell[]; scores: number[] | null; winners: number[] };
};
type Directory = { groups: { game: string; tables: { tableId: string; join?: "seat" | "bot" | "rated" | null }[] }[] };

const publicRow = (directory: Directory, game: string, tableId: string) =>
  directory.groups.find(group => group.game === game)?.tables.find(table => table.tableId === tableId);

const shareDialog = (page: Page) => page.getByRole("dialog", { name: "Share a watch link" });
const watchBoard = (page: Page) => page.getByRole("region", { name: "Mahjong spectator table", exact: true });
const hallAsset = /\/assets\/(?:watch-mahjong|tile-suits|hall-dragon|actors)-[\w-]+\.(?:js|css|svg)$/;
const pokerTableAsset = /\/assets\/holdem-(?:table|cast)-[\w-]+\.(?:js|css|svg)$/;
const pokerPlayerAsset = /\/assets\/holdem-(?!table-|cast-)[\w-]+\.(?:js|css)$/;
const pokerWatch = (page: Page) => page.getByRole("region", { name: "Hold’em spectator table", exact: true });
const places = ["near", "right", "far", "left"] as const;
async function body<T>(response: Response): Promise<T> {
  expect(response.ok(), `${response.request().method()} ${new URL(response.url()).pathname}: ${response.status()}`).toBe(true);
  return response.json();
}

test.describe("public felt tables", () => {
  for (const [game, name] of [["pool", "Pool"], ["craps", "Craps"]] as const) {
    test(`${name} joins through Public Tables and shows its shared table to an anonymous spectator`,
      async ({ page, browser, baseURL }, info) => {
        test.skip(!baseURL || !/^\/(?:game-)?portal\/$/.test(new URL(baseURL).pathname), "Requires the published portal.");
        const url = urls(baseURL!);
        const guest = await browser.newContext({ viewport: { width: 320, height: 760 }, isMobile: true, hasTouch: true });
        const anonymous = await browser.newContext({ viewport: { width: 320, height: 760 }, isMobile: true, hasTouch: true });
        const third = game === "pool" ? await browser.newContext({ hasTouch: true }) : undefined;
        try {
          const peer = await guest.newPage(), viewer = await anonymous.newPage();
          const hostName = `${name} Cedar`;
          await page.goto(url(`${game}/`));
          await page.getByRole("combobox", { name: "Players", exact: true }).selectOption(third ? "3" : "2");
          await page.getByRole("combobox", { name: "Table visibility", exact: true }).selectOption("public");
          await page.getByRole("textbox", { name: "Display name" }).fill(hostName);
          const created = receive(page, url(`api/${game}/tables`), "POST");
          await tap(page, third ? "Invite friends" : "Invite a friend");
          const waiting = await body<{ id: string; status: string }>(await created);
          expect(waiting.status).toBe("waiting");
          const routes: string[] = [];
          const writes: string[] = [];
          viewer.on("request", request => {
            const path = new URL(request.url()).pathname;
            routes.push(path);
            if (request.method() !== "GET" && path.includes("/api/")) writes.push(path);
          });
          await viewer.goto(url("watch/"));
          const row = viewer.getByRole("list", { name: `Public ${name} tables`, exact: true }).getByRole("listitem")
            .filter({ has: viewer.locator(`#watch-table-${game}-${waiting.id}`) });
          const join = row.getByRole("link", { name: `Join ${hostName}’s table`, exact: true });
          const href = await join.getAttribute("href");
          expect(new URL(href!, url()).href).toBe(url(`${game}/#join=${waiting.id}`));
          const read = url(`api/watch/public/${game}/${waiting.id}`);
          const watching = receive(viewer, read, "GET");
          await row.getByRole("link", { name: `Watch ${hostName}’s table`, exact: true }).tap();
          const first = await watching;
          expect(first.headers()["set-cookie"]).toBeUndefined();
          expect(await body<Witness>(first)).toMatchObject({ game, status: "waiting", position: null });
          await expect(viewer.getByText("Play will appear here when the game starts.", { exact: true })).toBeVisible();
          expect(routes.filter(path => /\/assets\/(?:pool|craps|felt)-/.test(path))).toEqual([]);
          await peer.goto(new URL(href!, url()).href);
          await peer.getByRole("textbox", { name: "Display name" }).fill(`${name} Pine`);
          const joined = receive(peer, url(`api/${game}/join`), "POST");
          await tap(peer, "Join table");
          const reply = await joined;
          expect(reply.request().postDataJSON()).toEqual({ tableId: waiting.id });
          type Joined = { id: string; seat: number; status: string; position: PoolView | CrapsView };
          let table = await body<Joined>(reply);
          expect(table).toMatchObject({ id: waiting.id, seat: 1, status: third ? "waiting" : "playing" });
          if (third) {
            const invited = await third.newPage();
            const invitation = await page.getByLabel("Invite link", { exact: true }).inputValue();
            const code = new URLSearchParams(new URL(invitation).hash.slice(1)).get("invite");
            expect(code).toBeTruthy();
            expect(new URL(invitation).pathname).toBe(new URL(url("pool/")).pathname);
            await invited.goto(invitation);
            const invitedJoin = receive(invited, url("api/pool/join"), "POST");
            await tap(invited, "Join table");
            const invitedReply = await invitedJoin;
            expect(invitedReply.request().postDataJSON()).toEqual({ invite: code });
            table = await body<Joined>(invitedReply);
            expect(table).toMatchObject({ id: waiting.id, seat: 2, status: "playing" });
          }
          await expect(viewer.getByRole("heading", { name: `Watch ${name}`, exact: true })).toBeVisible();
          const after = viewer.waitForResponse(async response => response.url() === read && response.ok() &&
            (await response.json()).position != null);
          if (game === "pool") {
            await viewer.emulateMedia({ reducedMotion: "no-preference" });
            await expect(page.getByRole("button", { name: "Shoot", exact: true })).toBeEnabled();
            await expect(peer.getByRole("button", { name: "Shoot", exact: true })).toBeHidden();
            const scene = viewer.locator(".pool-stage");
            await expect(scene).toHaveAttribute("data-shot", "0");
            await expect(scene).toHaveAttribute("data-renderer", "webgl2");
            const publicState = await body<{ revision: number; position: PoolView }>(await after);
            expect(publicState.position.balls).toEqual((table.position as PoolView).balls);
            await expect(scene.locator(".pool-ball-mark:not([data-off])")).toHaveCount(publicState.position.balls.length);
            const panel = viewer.locator(".pool-presentation");
            const canvas = await scene.locator("canvas").elementHandle();
            const orbit = viewer.getByRole("button", { name: "Orbit", exact: true });
            await expect(orbit).toHaveAttribute("aria-pressed", "true");
            await expect(scene).not.toBeFocused();
            await tap(viewer, "Fullscreen");
            await expect(panel).toHaveAttribute("data-fullscreen", /^(native|in-app)$/);
            await expect(viewer.getByRole("button", { name: "Exit fullscreen" })).toBeFocused();
            await expect(viewer.getByRole("heading", { name: "Watch Pool", exact: true })).toBeHidden();
            await expect(viewer.locator(".site-nav")).toBeHidden();
            await expect(viewer.getByRole("link", { name: "Back to public tables" })).toBeHidden();
            await fitsPhone(viewer);
            expect((await poolPixels(viewer, await scene.screenshot({ scale: "css" }))).felt,
              "The portrait watcher must see the actual felt, not just projected ball labels").toBeGreaterThan(.045);
            await viewer.screenshot({ path: info.outputPath("pool-watch-fullscreen-320.png") });
            await tap(viewer, "Exit fullscreen");
            await expect(viewer.getByRole("button", { name: "Fullscreen", exact: true })).toBeFocused();
            await viewer.setViewportSize({ width: 704, height: 320 });
            await tap(viewer, "Fullscreen");
            await expect.poll(() => panel.boundingBox()).toEqual({ x: 0, y: 0, width: 704, height: 320 });
            expect((await scene.boundingBox())!.height).toBeGreaterThan(150);
            await fitsPhone(viewer);
            const before = await scene.screenshot();
            await tap(viewer, "Cue view");
            expect((await scene.screenshot()).equals(before)).toBe(false);
            await viewer.screenshot({ path: info.outputPath("pool-watch-fullscreen-landscape.png") });
            await tap(viewer, "Orbit");
            await scene.press("ArrowLeft");
            await scene.press("ArrowUp");
            expect((await scene.screenshot()).equals(before)).toBe(false);
            await tap(viewer, "Orbit");
            await withPoolTouches(viewer, scene, async send => {
              const { x, y, width, height } = (await scene.boundingBox())!;
              const first = { id: 1, x: x + width / 2 - 35, y: y + height / 2 };
              const second = { id: 2, x: first.x + 70, y: first.y };
              const scale = (await poolMark(scene, 1)).scale;
              await send("touchStart", first, second);
              await send("touchMove", { ...first, x: first.x - 20 }, { ...second, x: second.x + 20 });
              await send("touchEnd");
              await expect.poll(async () => (await poolMark(scene, 1)).scale).toBeGreaterThan(scale);
            });
            await scene.tap();
            await expect(scene.locator(".pool-guide-line")).toBeHidden();
            await expect(viewer.getByRole("region", { name: "Shot controls" })).toHaveCount(0);
            await scene.evaluate(node => {
              new MutationObserver(records => records.forEach(record => {
                if (record.oldValue !== null || !node.hasAttribute("data-replaying")) return;
                const count = Number(node.getAttribute("data-test-replay-starts")) + 1;
                node.setAttribute("data-test-replay-starts", String(count));
                if (count === 1) node.closest(".pool-presentation")!.querySelector<HTMLButtonElement>(".pool-fullscreen-toggle")!.click();
              })).observe(node, { attributes: true, attributeOldValue: true, attributeFilter: ["data-replaying"] });
            });
            const shot = receive(page, url(`api/pool/tables/${waiting.id}/actions`), "POST");
            await tap(page, "Shoot");
            const { position: committed } = await body<{ position: PoolView }>(await shot);
            await expect(scene).toHaveAttribute("data-shot", String(committed.shotNumber));
            await expect(scene).toHaveAttribute("data-test-replay-starts", "1");
            await expect(viewer.getByRole("button", { name: "Fullscreen", exact: true })).toBeFocused();
            await expect(viewer.getByRole("heading", { name: "Watch Pool", exact: true })).toBeVisible();
            expect(await canvas.evaluate(node => node === document.querySelector(".pool-stage canvas"))).toBe(true);
            await expect(scene).not.toHaveAttribute("data-replaying");
            await viewer.route(read, route => route.fulfill({ json: publicState }), { times: 1 });
            const stale = receive(viewer, read, "GET");
            await viewer.evaluate(() => window.dispatchEvent(new Event("online")));
            expect(await body(await stale)).toMatchObject({ revision: publicState.revision, position: { shotNumber: 0 } });
            const current = receive(viewer, read, "GET");
            expect(await body(await current)).toMatchObject({ position: { shotNumber: committed.shotNumber } });
            await expect(scene).toHaveAttribute("data-shot", String(committed.shotNumber));
            await expect(scene).toHaveAttribute("data-test-replay-starts", "1");
            expect(writes).toEqual([]);
            await viewer.setViewportSize({ width: 320, height: 760 });
          } else {
            await expect(peer.getByRole("button", { name: "Roll dice", exact: true })).toBeHidden();
            await expect(peer.getByRole("button", { name: "Pass", exact: true })).toBeHidden();
            await tap(page, "Don’t Pass");
            await expect(peer.getByRole("button", { name: "Sit out", exact: true })).toBeEnabled();
            const skipping = receive(peer, url(`api/craps/tables/${waiting.id}/actions`), "POST");
            await tap(peer, "Sit out");
            expect(await body(await skipping)).toMatchObject({ position: { phase: "rolling" } });
            const rolling = receive(peer, url(`api/craps/tables/${waiting.id}/actions`), "POST");
            await tap(peer, "Roll dice");
            const roll = await rolling;
            expect(roll.request().postDataJSON().action).toEqual({ kind: "roll" });
            const { position } = await body<{ position: CrapsView }>(roll);
            await expect(viewer.getByRole("img", { name: `Dice: ${position.dice.join(" and ")}` })).toBeVisible({ timeout: 14_000 });
            expect((await after).headers()["set-cookie"]).toBeUndefined();
          }
          await expect(viewer.getByRole("button", { name: /Shoot|Roll dice|Sit out/ })).toHaveCount(0);
          expect(routes.filter(path => path.includes("/api/") && !path.includes("/api/watch/"))).toEqual([]);
          expect(await anonymous.cookies()).toEqual([]);
          expect(routes.some(path => new RegExp(`/assets/${game}-table-`).test(path))).toBe(true);
          expect(routes.filter(path => new RegExp(`/assets/${game}-(?!table-|types-)[\\w-]+\\.js$`).test(path))).toEqual([]);
          await fitsPhone(viewer);
          await viewer.screenshot({ path: info.outputPath(`${game}-watch-320.png`), fullPage: true });
        } finally {
          await Promise.all([guest.close(), anonymous.close(), third?.close()]);
        }
      });
  }
});

async function assertPokerWatch(page: Page, witness: HoldemWitness) {
  const { position, turnSeat, seats } = witness;
  expect(position).not.toBeNull();
  const publicView = position!;
  expect(Object.keys(publicView).sort()).toEqual(["board", "buttonSeat", "handNumber", "matchWinnerSeat", "potChips", "seats", "street"]);
  const table = pokerWatch(page);
  const roster = table.getByRole("list", { name: "Seats and chip counts" });
  const community = table.getByRole("group", { name: "Community cards", exact: true });
  await expect(page.getByRole("list", { name: "Table seats", exact: true })).toHaveCount(0);
  await expect(roster.getByRole("listitem")).toHaveCount(publicView.seats.length);
  expect(await roster.getByRole("listitem").evaluateAll(rows => rows.map(row => Number((row as HTMLElement).dataset.seat))))
    .toEqual(publicView.seats.map(chair => chair.seat).sort((a, b) => a - b));
  await expect(table.locator(".poker-pot")).toHaveText(`${publicView.potChips} chips in the pot`);
  await expect(community.getByRole("img")).toHaveCount(publicView.board.length);
  await expect(community.locator(":scope > *")).toHaveCount(5);
  let backCount = 0;
  for (const chair of publicView.seats) {
    expect(Object.keys(chair).sort()).toEqual(["dealtIn", "folded", "handCommitted", "isAllIn", "seat", "stack", "streetCommitted"]);
    const row = roster.locator(`[data-seat="${chair.seat}"]`);
    const name = seats.find(item => item.seat === chair.seat)!.name;
    await expect(row.locator(".poker-seat-name")).toHaveText(name);
    await expect(row.locator(".poker-stack")).toHaveText(`${chair.stack} chips`);
    await expect(row.getByText("Dealer", { exact: true })).toHaveCount(chair.seat === publicView.buttonSeat ? 1 : 0);
    await expect(row.getByText("To act", { exact: true })).toHaveCount(chair.seat === turnSeat ? 1 : 0);
    backCount += chair.dealtIn ? 2 : 0;
    await expect(row.getByRole("img", { name: "Face-down card" })).toHaveCount(chair.dealtIn ? 2 : 0);
    await expect(row.locator(".poker-commitment")).toHaveCount(chair.streetCommitted ? 1 : 0);
    if (chair.streetCommitted) {
      await expect(row.getByRole("group", { name: `${name}: ${chair.streetCommitted} chips committed this street` }))
        .toHaveText(`In ${chair.streetCommitted}`);
    }
  }
  await expect(roster.getByRole("img")).toHaveCount(backCount);
  await expect(table.getByRole("button")).toHaveCount(0);
  await expect(table.getByRole("spinbutton")).toHaveCount(0);
  await expect(table.getByRole("group", { name: "Your cards" })).toHaveCount(0);
  expect(await table.evaluate(table => {
    const box = (selector: string) => table.querySelector(selector)!.getBoundingClientRect();
    const felt = box(".poker-felt"), slots = box(".poker-community");
    const plates = [...table.querySelectorAll(".poker-nameplate")].map(node => node.getBoundingClientRect());
    const center = (b: DOMRect) => b.top + b.height / 2;
    const chipsOnFelt = [...table.querySelectorAll(".poker-commitment")].every(chip => {
      const { left, right, top, bottom } = chip.getBoundingClientRect();
      return left >= felt.left && right <= felt.right && top >= felt.top && bottom <= felt.bottom;
    });
    return plates.slice(1).every(plate => center(plates[0]) > center(plate)) &&
      center(plates[0]) > center(slots) && plates.slice(1).some(plate => center(plate) < center(slots)) &&
      slots.left >= felt.left && slots.right <= felt.right && chipsOnFelt;
  })).toBe(true);
}

async function share(page: Page, url: Url, game: string, tableId: string,
  trigger: Locator = page.getByRole("button", { name: "Watch sharing", exact: true })) {
  await trigger.tap();
  await expect(shareDialog(page)).toBeVisible();
  await expect(shareDialog(page).getByText(/Watch links are off by default/)).toBeVisible();
  const saved = receive(page, url("api/watch/link"), "POST");
  await tap(page, "Enable watch link");
  const reply = await saved;
  expect(reply.request().postDataJSON()).toEqual({ game, tableId, enabled: true });
  const { code } = await body<{ code: string }>(reply);
  expect(/^[0-9a-f]{32}$/.test(code)).toBe(true);
  const link = shareDialog(page).getByRole("textbox", { name: "Watch link", exact: true });
  const href = url(`watch/#watch=${code}`);
  await expect(link).toHaveValue(href);
  await expect(shareDialog(page).getByRole("status")).toHaveText("Watch link is on.");
  await expect(shareDialog(page).getByRole("button", { name: "Copy watch link" })).toBeFocused();
  await tap(page, "Close");
  return { href, code };
}

function mahjongWire(page: Page) {
  const sent: ClientMessage[] = [];
  let state: Snapshot | undefined;
  page.on("websocket", socket => {
    socket.on("framesent", ({ payload }) => sent.push(JSON.parse(payload.toString()) as ClientMessage));
    socket.on("framereceived", ({ payload }) => {
      const message = JSON.parse(payload.toString()) as ServerMessage;
      if (message.type === "snapshot") state = message;
    });
  });
  return { sent, state: () => state! };
}

async function waitingPublicMahjong(page: Page, url: Url, hostName: string) {
  const host = mahjongWire(page);
  await page.goto(url("mahjong/"));
  await page.getByLabel("Display name").fill(hostName);
  await tap(page, "Play with friends");
  const create = page.getByRole("dialog", { name: "Create a table" });
  await create.getByLabel("Who can join?").selectOption("public");
  await create.getByRole("button", { name: "Create table" }).tap();
  await expect(page.getByRole("heading", { name: "Take a seat." })).toBeVisible();
  return host;
}

async function assertMahjongBoard(page: Page, view: MahjongWitness, url: Url) {
  const { position } = view;
  expect(position).not.toBeNull();
  const board = watchBoard(page);
  const stage = board.locator(".board-stage");
  await expect(board.locator(".board-well")).toBeVisible();
  await expect(board.locator(".hall-dial-plate")).toBeVisible();
  await expect(board.locator(".seat-actor")).toHaveCount(4);
  await expect(board.locator(".river")).toHaveCount(4);
  await expect(board.locator(".wall")).toHaveCount(4);
  await expect(board.locator(".wall-count")).toHaveText(String(position!.wallCount));
  await expect(board.locator(".table-caption")).toHaveText(`Hand ${position!.handNumber} / ${position!.matchHands}`);
  await expect(board.getByRole("button")).toHaveCount(0);
  await expect(board.locator("[data-tile-id], [data-option], .hand-grid, .table-actions, .kong-replacements")).toHaveCount(0);
  await Promise.all(position!.seats.map(async ({ seat, concealedCount, discards, melds, revealedTiles, tableTotal }) => {
    const place = places[seat];
    const panel = stage.locator(`.seat-label--${place}[data-seat="${seat}"]`);
    const name = view.seats.find(chair => chair.seat === seat)!.name;
    await expect(panel.locator(".seat-name")).toHaveText(name);
    await expect(panel.locator(".seat-score")).toHaveText(String(tableTotal));
    const backs = stage.getByRole("img", { name: `${name}’s rack: ${concealedCount} concealed tiles`, exact: true });
    await expect(backs).toHaveClass(`backs backs--${place}`);
    await expect(backs.locator(":scope > span:empty")).toHaveCount(concealedCount);
    await expect(backs.locator("svg, use, [data-key]")).toHaveCount(0);
    const faces = async (group: Locator, expected: readonly (string | null)[]) => {
      await expect(group.locator(".tile-back")).toHaveCount(expected.filter(face => face === null).length);
      const art = group.locator("use");
      await expect(art).toHaveCount(expected.filter(Boolean).length);
      const hrefs = await art.evaluateAll(nodes => nodes.map(node => new URL(node.getAttribute("href")!, node.baseURI).href));
      expect(hrefs.map(href => new URL(href).hash)).toEqual(expected.filter(Boolean).map(face => `#lt-${face}`));
      for (const href of hrefs) {
        expect(href.startsWith(url("assets/tile-suits-"))).toBe(true);
        expect(new URL(href).pathname).toMatch(/\/tile-suits-[\w-]+\.svg$/);
      }
    };
    await faces(stage.locator(`.river--${place}`), discards);
    const calls = panel.locator(".edge-melds .meld-group");
    await expect(calls).toHaveCount(melds.length);
    await faces(panel.locator(".edge-melds"), melds.flatMap(meld => meld.tiles));
    await faces(panel.locator(".edge-reveals"), revealedTiles);
  }));
}

test.describe("mounted watch and stats", () => {
  test.beforeEach(({ baseURL }) => {
    test.skip(!baseURL || !/^\/(?:portal|game-portal)\/$/.test(new URL(baseURL).pathname),
      "Requires a mounted Jade Court server.");
  });

  test("a host shares live Hold’em with an anonymous watcher, then revokes access", async ({ page, browser, baseURL }, info) => {
    const url = urls(baseURL!);
    const tables = url("api/poker/tables");
    const observers = await browser.newContext({ viewport: { width: 320, height: 730 }, hasTouch: true });
    const players = await browser.newContext({ viewport: page.viewportSize()!, hasTouch: true });
    try {
      const viewer = await observers.newPage();
      const peer = await players.newPage();
      const calls: string[] = [];
      const mahjongArt: string[] = [];
      const pokerArt: string[] = [];
      const playerJs: string[] = [];
      let sockets = 0;
      viewer.on("request", request => {
        const path = new URL(request.url()).pathname;
        if (path.includes("/api/")) calls.push(path);
        if (hallAsset.test(path)) mahjongArt.push(path);
        if (pokerTableAsset.test(path)) pokerArt.push(path);
        if (pokerPlayerAsset.test(path)) playerJs.push(path);
      });
      viewer.on("websocket", () => { sockets++; });
      const showWrites: string[] = [];
      page.on("request", request => { if (request.url() === url("api/watch/link")) showWrites.push(request.method()); });
      await page.goto(url("holdem/"));
      await page.getByRole("textbox", { name: "Display name" }).fill("Amber Dealer");
      const made = receive(page, tables, "POST");
      await tap(page, "Invite a friend");
      const waiting = await body<Poker>(await made);
      await tap(page, "Watch sharing");
      await expect(shareDialog(page).getByRole("button", { name: "Enable watch link" })).toBeVisible();
      expect(showWrites).toEqual([]);
      await tap(page, "Close");
      const { href, code } = await share(page, url, "holdem", waiting.id);
      const opened = receive(viewer, url("api/watch/read"), "POST");
      await viewer.goto(href);
      const initial = await opened;
      expect(initial.request().postDataJSON().code === code).toBe(true);
      expect(await initial.request().headerValue("cookie")).toBeNull();
      expect(await initial.headerValue("set-cookie")).toBeNull();
      const before = await body<Witness>(initial);
      expect(before).toMatchObject({ game: "holdem", status: "waiting", position: null });
      expect(before).not.toHaveProperty("invite");
      await expect(viewer.getByRole("heading", { name: "Watch Texas Hold’em" })).toBeVisible();
      await expect(viewer.getByRole("status").filter({ hasText: "Waiting for players" })).toBeVisible();
      await expect(viewer.getByRole("list", { name: "Table seats" })).toContainText("Amber Dealer");
      expect(pokerArt).toEqual([]);

      await peer.goto(url(`holdem/#invite=${waiting.invite}`));
      await peer.getByRole("textbox", { name: "Display name" }).fill("Plum Guest");
      const joined = receive(peer, url("api/poker/join"), "POST");
      await tap(peer, "Join table");
      const guest = await body<Poker>(await joined);
      expect(guest.position.ownCards).toHaveLength(2);
      await expect(peer.getByRole("button", { name: "Watch sharing" })).toHaveCount(0);
      const host = await (await page.request.get(`${tables}/${waiting.id}`)).json() as Poker;
      await viewer.bringToFront();
      const dealt = await body<HoldemWitness>(await receive(viewer, url("api/watch/read"), "POST"));
      expect(dealt.position?.board).toEqual([]);
      expect(dealt.turnSeat).toBe(host.position.actingSeat);
      await assertPokerWatch(viewer, dealt);
      expect(pokerArt.some(path => path.includes("/holdem-cast-"))).toBe(true);
      await viewer.screenshot({ path: info.outputPath("holdem-watch-320.png"), fullPage: true });

      await page.bringToFront();
      const [leader, other] = host.position.actingSeat === host.seat ? [page, peer] : [peer, page];
      const acting = leader === page ? host : guest;
      await leader.getByRole("spinbutton", { name: "Street total (chips)" }).fill(String(acting.position.legalActions.raise.maxTo));
      const raised = receive(leader, `${tables}/${waiting.id}/actions`, "POST");
      await tap(leader, "Raise");
      await body<Poker>(await raised);
      const called = receive(other, `${tables}/${waiting.id}/actions`, "POST");
      await tap(other, /^Call \d+$/);
      const final = await body<Poker>(await called);
      expect(final.position.board).toHaveLength(5);

      await viewer.bringToFront();
      const updated = await receive(viewer, url("api/watch/read"), "POST");
      const latest = await body<HoldemWitness>(updated);
      expect(latest.revision).toBeGreaterThan(before.revision);
      expect(latest.position?.board).toEqual(final.position.board);
      expect(latest.position).not.toHaveProperty("ownCards");
      expect(latest.position).not.toHaveProperty("legalActions");
      expect(latest.position).not.toHaveProperty("result");
      await assertPokerWatch(viewer, latest);
      const winner = latest.seats.find(seat => seat.seat === latest.position?.matchWinnerSeat);
      await expect(viewer.getByRole("status").filter({ hasText: winner ? `${winner.name} wins.` : "Hand complete" })).toBeVisible();
      await expect(viewer.getByRole("group", { name: "Your cards" })).toHaveCount(0);
      await expect(viewer.getByRole("button", { name: /call|raise|fold|next hand/i })).toHaveCount(0);
      await fitsPhone(viewer);

      await page.bringToFront();
      await tap(page, "Watch sharing");
      const stopped = receive(page, url("api/watch/link"), "POST");
      await tap(page, "Turn off watch link");
      const revoke = await stopped;
      expect(revoke.request().postDataJSON()).toEqual({ game: "holdem", tableId: waiting.id, enabled: false });
      expect(await body(revoke)).toEqual({ code: null });
      await expect(shareDialog(page).getByRole("status")).toHaveText("Watch link is off. The old link no longer works.");
      await viewer.bringToFront();
      await expect(viewer.getByRole("status").filter({ hasText: "This watch link is no longer available" })).toBeVisible();
      await expect(viewer.getByRole("group", { name: "Community cards" })).toHaveCount(0);
      await expect(viewer.getByRole("list", { name: "Table seats" })).toHaveCount(0);
      await expect(pokerWatch(viewer)).toHaveCount(0);
      expect([...new Set(calls)]).toEqual([new URL(url("api/watch/read")).pathname]);
      expect(sockets).toBe(0);
      expect(mahjongArt).toEqual([]);
      expect(playerJs).toEqual([]);
      expect(await observers.cookies()).toEqual([]);
    } finally { await Promise.all([observers.close(), players.close()]); }
  });

  test("public Hold’em paints eight seats without granting admission", async ({ page, request, baseURL }, info) => {
    const url = urls(baseURL!);
    const headers = { origin: new URL(baseURL!).origin };
    const tables = url("api/poker/tables");
    const hostName = "Chrysanthemum Moonkeeper";
    const guest = await request.post(url("api/guest"), { headers, data: { displayName: hostName } });
    expect(guest.ok()).toBe(true);
    const made = await request.post(tables, { headers, data: { players: 8, bots: true, visibility: "public" } });
    expect(made.ok()).toBe(true);
    const { id } = await made.json() as Poker;
    const publicPath = url(`api/watch/public/holdem/${id}`);
    const playerView = url(`api/poker/tables/${id}`);
    const pokerArt: string[] = [];
    const playerAssets: string[] = [];
    page.on("request", read => {
      if (pokerTableAsset.test(read.url())) pokerArt.push(read.url());
      if (pokerPlayerAsset.test(read.url())) playerAssets.push(read.url());
    });
    await page.setViewportSize({ width: 320, height: 730 });
    await page.goto(url("watch/"));
    const row = page.getByRole("listitem").filter({ has: page.locator(`#watch-table-holdem-${id}`) });
    const name = row.getByRole("link", { name: `Watch ${hostName}’s table`, exact: true });
    await expect(name).toBeVisible();
    await expect(row.getByRole("link", { name: `Join ${hostName}’s table`, exact: true })).toHaveCount(0);
    expect(pokerArt).toEqual([]);
    const read = receive(page, publicPath, "GET");
    await name.tap();
    const response = await read;
    expect(await response.request().headerValue("cookie")).toBeNull();
    expect(await response.headerValue("set-cookie")).toBeNull();
    const dealt = await body<HoldemWitness>(response);
    expect(dealt.position?.seats).toHaveLength(8);
    await assertPokerWatch(page, dealt);
    const arena = pokerWatch(page);
    await expect(arena.getByRole("img", { name: "Face-down card", exact: true })).toHaveCount(16);
    const hostLabel = arena.locator('[data-seat="0"] .poker-seat-name');
    await expect(hostLabel).toHaveText(hostName);
    expect(await hostLabel.evaluate(label => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const box = label.getBoundingClientRect();
      return [...range.getClientRects()].every(rect => rect.left >= box.left - 1 && rect.right <= box.right + 1 &&
        rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1);
    })).toBe(true);
    await fitsPhone(page);
    await page.screenshot({ path: info.outputPath("holdem-watch-eight-320.png"), fullPage: true });
    expect((await page.request.get(playerView)).status()).toBe(401);
    expect(await page.context().cookies()).toEqual([]);
    await page.getByRole("link", { name: "Back to public tables", exact: true }).tap();
    await expect(name).toBeVisible();
    await expect(pokerWatch(page)).toHaveCount(0);
    const { code } = await (await request.post(url("api/watch/link"), { headers, data: { game: "holdem", tableId: id, enabled: true } })).json();
    const bearer = receive(page, url("api/watch/read"), "POST");
    await page.goto(url(`watch/#watch=${code}`));
    await assertPokerWatch(page, await body<HoldemWitness>(await bearer));
    const off = await request.post(url("api/watch/link"), { headers, data: { game: "holdem", tableId: id, enabled: false } });
    expect(await off.json()).toEqual({ code: null });
    await expect(page.getByRole("status").filter({ hasText: "This watch link is no longer available" })).toBeVisible();
    await expect(pokerWatch(page)).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Community cards" })).toHaveCount(0);
    const stillPublic = await request.get(publicPath);
    expect(stillPublic.ok()).toBe(true);
    expect(playerAssets).toEqual([]);
    expect(await page.context().cookies()).toEqual([]);
  });

  test("board hosts can share a playable position without exposing move controls", async ({ page, browser, baseURL }) => {
    const url = urls(baseURL!);
    await page.goto(url("reversi/"));
    const created = receive(page, url("api/board/tables"), "POST");
    await tap(page, "Play a bot");
    const table = await body<{ id: string }>(await created);
    const { href } = await share(page, url, "reversi", table.id);
    const anonymous = await browser.newContext({ viewport: { width: 320, height: 730 }, hasTouch: true });
    try {
      const viewer = await anonymous.newPage();
      const pokerRequests: string[] = [];
      viewer.on("request", read => {
        const path = new URL(read.url()).pathname;
        if (pokerTableAsset.test(path) || chess3DAsset.test(path)) pokerRequests.push(read.url());
      });
      const response = receive(viewer, url("api/watch/read"), "POST");
      await viewer.goto(href);
      const view = await body<Witness>(await response);
      expect(view).toMatchObject({ game: "reversi", status: "playing", position: { rows: 8, columns: 8 } });
      expect(view.position).not.toHaveProperty("moves");
      const board = viewer.getByRole("group", { name: "Reversi board" });
      await expect(board.getByRole("img", { name: /white disc|black disc/ })).toHaveCount(4);
      expect(pokerRequests).toEqual([]);
      await expect(board.getByRole("button")).toHaveCount(0);
      await expect(viewer.getByRole("group", { name: "Chess board view" })).toHaveCount(0);
      await fitsPhone(viewer);
    } finally { await anonymous.close(); }
  });

  test("an anonymous Chess watcher keeps 3D through a real move and retires it on revocation", async ({
    page, browser, baseURL,
  }, info) => {
    const url = urls(baseURL!);
    await page.goto(url("chess/"));
    const created = receive(page, url("api/board/tables"), "POST");
    await tap(page, "Play a bot");
    const table = await body<Table>(await created);
    const { href } = await share(page, url, "chess", table.id);
    const anonymous = await browser.newContext({ viewport: { width: 320, height: 730 }, hasTouch: true });
    try {
      const viewer = await anonymous.newPage();
      const calls: string[] = [], assets: string[] = [];
      viewer.on("request", request => {
        const path = new URL(request.url()).pathname;
        if (path.includes("/api/")) calls.push(`${request.method()} ${path}`);
        if (chess3DAsset.test(path)) assets.push(path);
      });
      const watchPath = url("api/watch/read");
      const reading = receive(viewer, watchPath, "POST");
      await viewer.goto(href);
      const initial = await reading;
      expect(await initial.request().headerValue("cookie")).toBeNull();
      expect(await initial.headerValue("set-cookie")).toBeNull();
      const before = await body<ChessWitness>(initial);
      expect(Object.keys(before.position).sort()).toEqual(["cells", "columns", "rows", "scores", "winners"]);
      expect(before.position.cells).toHaveLength(64);
      const board = viewer.getByRole("group", { name: "Chess board", exact: true });
      const view = viewer.getByRole("group", { name: "Chess board view", exact: true });
      const canvas = viewer.locator("canvas.chess-scene");
      await expect(view.getByRole("button", { name: "2D" })).toHaveAttribute("aria-pressed", "true");
      await expect(board.getByRole("img", { name: "e2: white pawn", exact: true })).toBeVisible();
      expect(assets).toEqual([]);
      await view.getByRole("button", { name: "3D" }).tap();
      await expect(canvas).toBeVisible();
      expect(assets).toHaveLength(1);
      await expect(board.getByRole("img")).toHaveCount(64);
      await expect(board.getByRole("button")).toHaveCount(0);
      const landmarks = { e2Head: [.532, .606], e4Head: [.548, .457] } as const;
      const old = await chessPixels(viewer, await canvas.screenshot(), landmarks);
      const surface = await canvas.elementHandle();

      await page.bringToFront();
      const moving = receive(page, url(`api/board/tables/${table.id}/moves`), "POST");
      const player = page.getByRole("group", { name: "Chess board", exact: true });
      await player.locator('[data-cell="e2"]').tap();
      await player.locator('[data-cell="e4"]').tap();
      const committed = await body<Table>(await moving);
      expect(committed.revision).toBe(table.revision + 1);
      const refreshing = viewer.waitForResponse(async response => response.ok() && response.url() === watchPath &&
        (await response.json()).revision === committed.revision);
      await viewer.bringToFront();
      const after = await body<ChessWitness>(await refreshing);
      expect(after.position.cells).toEqual(committed.position!.cells);
      await expect(view.getByRole("button", { name: "3D" })).toHaveAttribute("aria-pressed", "true");
      await expect(board.getByRole("img", { name: "e2: empty", exact: true })).toHaveCount(1);
      await expect(board.getByRole("img", { name: "e4: white pawn", exact: true })).toHaveCount(1);
      expect(await surface!.evaluate(node => node === document.querySelector("canvas.chess-scene"))).toBe(true);
      const fresh = await chessPixels(viewer, await canvas.screenshot({ path: info.outputPath("chess-watch-320-committed.png") }), landmarks);
      expect(fresh.e4Head[0]).toBeGreaterThan(old.e4Head[0] + 45);
      expect(fresh.e2Head[0]).toBeLessThan(old.e2Head[0] - 25);
      expect(assets).toHaveLength(1);
      await expect(viewer.getByRole("link", { name: /Join|Take a bot seat/ })).toHaveCount(0);
      await fitsPhone(viewer);

      await page.bringToFront();
      await tap(page, "Watch sharing");
      const revoking = receive(page, url("api/watch/link"), "POST");
      await tap(page, "Turn off watch link");
      expect(await body(await revoking)).toEqual({ code: null });
      await viewer.bringToFront();
      await expect(viewer.getByText("This watch link is no longer available. Ask the host for a new link.")).toBeVisible();
      await expect(canvas).toHaveCount(0);
      await expect(board).toHaveCount(0);
      expect([...new Set(calls)]).toEqual([`POST ${new URL(watchPath).pathname}`]);
      expect(await anonymous.cookies()).toEqual([]);
    } finally { await anonymous.close(); }
  });

  test("lobby Public Tables opens mounted public Mahjong, follows committed play and clears a closed table", async ({
    page, browser, baseURL,
  }) => {
    const url = urls(baseURL!);
    const listing = url("api/watch/directory");
    const hostName = `Reed ${crypto.randomUUID().slice(0, 8)}`;
    const observer = await browser.newContext({ viewport: { width: 320, height: 730 }, hasTouch: true });
    try {
      const host = await waitingPublicMahjong(page, url, hostName);
      const { roomId } = host.state();
      const detail = url(`api/watch/public/${roomId}`);

      // An unrelated existing cookie makes a regression to fetch's default credentials observable.
      await observer.addCookies([{ name: "watch_probe", value: "non-identity", url: url() }]);
      const originalCookies = await observer.cookies();
      const viewer = await observer.newPage();
      const saves = receive(viewer, url("api/saves"), "GET");
      await viewer.goto(url());
      await saves;
      const reads: Request[] = [];
      let sockets = 0;
      viewer.on("request", request => { if (new URL(request.url()).pathname.includes("/api/")) reads.push(request); });
      viewer.on("websocket", () => { sockets++; });
      const openDirectory = receive(viewer, listing, "GET");
      const publicTables = viewer.getByRole("link", { name: "Public Tables", exact: true });
      await expect(publicTables).toHaveAttribute("href", new URL(url("watch/")).pathname);
      await publicTables.tap();
      const directoryReply = await openDirectory;
      expect(await directoryReply.headerValue("set-cookie")).toBeNull();
      expect(publicRow(await body<Directory>(directoryReply), "mahjong", roomId)).toEqual({
        tableId: roomId, hostName, status: "waiting", occupiedSeats: 1, totalSeats: 4, botSeats: 0, matchHands: 1, join: "seat",
      });
      await expect(viewer.getByRole("heading", { name: "Public Tables", exact: true })).toBeVisible();
      await expect(viewer.getByText(/without signing in/)).toBeVisible();
      const row = viewer.getByRole("list", { name: "Public Changsha Mahjong tables" }).getByRole("listitem").filter({ hasText: hostName });
      const watch = row.getByRole("link", { name: `Watch ${hostName}’s table` });
      const bookmark = url(`watch/#table=${roomId}`);
      await expect(watch).toHaveAttribute("href", bookmark);
      await expect(row.getByRole("link", { name: `Join ${hostName}’s table` })).toHaveAttribute("href", url(`mahjong/#join=${roomId}`));
      await expect(watch).toHaveAccessibleDescription("Waiting · 1 / 4 seats · 0 bots · One hand");
      await fitsPhone(viewer);

      const opening = receive(viewer, detail, "GET");
      await watch.press("Enter");
      const waiting = await opening;
      expect(await waiting.headerValue("set-cookie")).toBeNull();
      expect(await body<MahjongWitness>(waiting)).toMatchObject({ game: "mahjong", status: "waiting", position: null });
      await expect(viewer).toHaveURL(bookmark);
      const heading = viewer.getByRole("heading", { name: "Watch Changsha Mahjong", exact: true });
      await expect(heading).toBeFocused();
      const seats = viewer.getByRole("list", { name: "Table seats" });
      await expect(seats).toContainText(hostName);
      await expect(seats.getByText("Open seat", { exact: true })).toHaveCount(3);
      const claim = viewer.getByRole("link", { name: "Take a bot seat (opens in a new tab)", exact: true });
      await expect(claim).toHaveCount(0);
      await viewer.reload();
      await expect(seats).toContainText(hostName);
      await expect(claim).toHaveCount(0);

      await page.bringToFront();
      for (const seat of ["South", "West", "North"]) await tap(page, `Add bot to ${seat} seat`);
      await tap(page, "Mark ready");
      const start = page.getByRole("button", { name: "Start match", exact: true });
      await expect(start).toBeEnabled();
      await start.tap();
      await expect(page.getByRole("region", { name: "Mahjong table" })).toBeVisible();
      const activeRead = viewer.waitForResponse(async response => response.url() === detail && response.ok() &&
        (await response.json()).status === "playing");
      await viewer.bringToFront();
      const active = await body<MahjongWitness>(await activeRead);
      expect(active.position).toMatchObject({ handNumber: 1, paused: false });
      await expect(watchBoard(viewer).locator(".table-caption")).toHaveText("Hand 1 / 1");
      const stage = watchBoard(viewer).locator(".board-stage");
      const oldStage = (await stage.elementHandle())!;
      await expect(seats).toHaveCount(0);
      await expect(claim).toHaveAttribute("href", url(`mahjong/#takeBot=${roomId}`));
      await expect(claim).toHaveAttribute("target", "_blank");
      await expect(claim).toHaveAttribute("rel", "noopener noreferrer");
      await expect(viewer.getByRole("button", { name: /account|music|online lobby|discard|pause/i })).toHaveCount(0);

      await page.bringToFront();
      const hasDiscard = () => host.state().game!.seats.some(seat => seat.discards.length);
      await expect.poll(() => hasDiscard() || host.state().self.legalOptions.some(option =>
        option.kind === "reveal" || option.kind === "discard")).toBe(true);
      if (!hasDiscard() && host.state().self.legalOptions.some(option => option.kind === "reveal")) {
        await tap(page, /^Reveal(?::|$)/);
      }
      await expect.poll(() => hasDiscard() || host.state().self.legalOptions.some(option => option.kind === "discard")).toBe(true);
      if (!hasDiscard()) {
        await page.locator('.hand-tile[aria-disabled="false"]').first().tap();
        const discard = page.locator(".discard-confirm");
        await expect(discard).toBeEnabled();
        await discard.tap();
      }
      await expect.poll(hasDiscard).toBe(true);
      await tap(page, "Pause");
      await expect(page.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
      const committed = host.state().game!;
      const pauseRead = viewer.waitForResponse(async response => response.url() === detail && response.ok() &&
        (await response.json()).position?.paused === true);
      await viewer.bringToFront();
      const paused = await body<MahjongWitness>(await pauseRead);
      expect(paused.revision).toBeGreaterThan(active.revision);
      expect(paused.position).toMatchObject({ handNumber: committed.handNumber, paused: true, wallCount: committed.wallCount });
      expect(paused.position?.seats.map(seat => seat.concealedCount)).toEqual(committed.seats.map(seat => seat.concealedCount));
      expect(paused.position).not.toHaveProperty("window");
      expect(paused).not.toHaveProperty("self");
      expect(paused.position?.seats.map(seat => seat.discards)).toEqual(committed.seats.map(seat => seat.discards));
      expect(paused.position?.seats.map(seat => seat.melds)).toEqual(committed.seats.map(seat => seat.melds));
      expect(paused.position?.seats.map(seat => seat.revealedTiles)).toEqual(committed.seats.map(seat => seat.revealedTiles));
      await expect(watchBoard(viewer).getByRole("status").filter({ hasText: "Table paused" })).toBeVisible();
      await assertMahjongBoard(viewer, paused, url);
      expect(await stage.evaluate((node, old) => node === old, oldStage)).toBe(true);
      await fitsPhone(viewer);

      const back = viewer.getByRole("link", { name: "Back to public tables" });
      await expect(back).toHaveAttribute("href", new URL(url("watch/")).pathname);
      await back.press("Enter");
      await expect(watch).toHaveAccessibleDescription("In progress · 4 / 4 seats · 3 bots · One hand");
      await expect(row.getByRole("link", { name: `Take a bot seat at ${hostName}’s table` }))
        .toHaveAttribute("href", url(`mahjong/#takeBot=${roomId}`));
      await watch.press("Enter");
      await expect(watchBoard(viewer).locator(".wall-count")).toHaveText(String(committed.wallCount));

      await page.bringToFront();
      await tap(page, "Table options");
      await page.getByRole("dialog", { name: "Table options", exact: true }).getByRole("button", { name: "Quit table" }).tap();
      const unavailable = viewer.waitForResponse(response => response.url() === detail && response.status() === 404);
      await page.getByRole("dialog", { name: "Quit table?", exact: true }).getByRole("button", { name: "Quit table" }).tap();
      await expect(page.getByRole("heading", { name: "Find your fourth." })).toBeVisible();
      await viewer.bringToFront();
      expect(await (await unavailable).json()).toEqual({ error: { code: "watch_unavailable" } });
      await expect(viewer.getByRole("status").filter({ hasText: "This public table is no longer available." })).toBeVisible();
      await expect(viewer.getByText(hostName, { exact: true })).toHaveCount(0);
      await expect(seats).toHaveCount(0);
      await expect(watchBoard(viewer)).toHaveCount(0);
      await expect(viewer.getByRole("heading", { name: "Public play" })).toHaveCount(0);
      await expect(claim).toHaveCount(0);
      const refreshed = receive(viewer, listing, "GET");
      await back.press("Enter");
      expect(publicRow(await body<Directory>(await refreshed), "mahjong", roomId)).toBeUndefined();
      await expect(viewer.getByRole("heading", { name: "Public Tables", exact: true })).toBeFocused();
      await expect(watch).toHaveCount(0);
      expect([...new Set(reads.map(read => `${read.method()} ${read.url()}`))]).toEqual([`GET ${listing}`, `GET ${detail}`]);
      expect((await Promise.all(reads.map(read => read.headerValue("cookie")))).every(cookie => cookie === null)).toBe(true);
      expect(sockets).toBe(0);
      expect(await observer.cookies()).toEqual(originalCookies);
    } finally { await observer.close(); }
  });

  test("Public Tables groups real games and joins exact public seats without replacing saved games", async ({
    page, browser, baseURL,
  }) => {
    const url = urls(baseURL!);
    const listing = url("api/watch/directory");
    const hostName = `Plum ${crypto.randomUUID().slice(0, 8)}`;
    const phone = { viewport: { width: 320, height: 730 }, hasTouch: true };
    const observer = await browser.newContext(phone);
    const player = await browser.newContext(phone);
    const joinable = [
      { game: "chess", name: "Chess", path: "api/board", action: "Invite a friend" },
      { game: "holdem", name: "Texas Hold’em", path: "api/poker", action: "Invite a friend" },
    ] as const;
    const boardBot = { game: "reversi", name: "Reversi", path: "api/board", action: "Play a bot" } as const;
    const visibility = (client: Page) => client.getByRole("combobox", { name: "Table visibility", exact: true });
    const createTable = async (client: Page, { game, path, action }: typeof joinable[number] | typeof boardBot, publish: boolean) => {
      await client.goto(url(`${game}/`));
      await expect(visibility(client)).toHaveValue("invite");
      if (publish) await visibility(client).selectOption("public");
      const made = receive(client, url(`${path}/tables`), "POST");
      await tap(client, publish ? action : "Play a bot");
      const response = await made;
      if (publish) expect(response.request().postDataJSON()).toHaveProperty("visibility", "public");
      else expect(response.request().postDataJSON()).not.toHaveProperty("visibility");
      return body<{ id: string; status: string }>(response);
    };

    try {
      const host = await waitingPublicMahjong(page, url, hostName);
      const { roomId } = host.state();

      const publicTables = [];
      for (const game of [...joinable, boardBot]) {
        const table = await createTable(page, game, true);
        publicTables.push({ ...game, ...table });
      }
      const peer = await player.newPage();
      const saved = [];
      for (const game of joinable) saved.push({ ...game, ...await createTable(peer, game, false) });

      const viewer = await observer.newPage();
      const reads: Request[] = [];
      let sockets = 0;
      viewer.on("request", request => { if (new URL(request.url()).pathname.includes("/api/")) reads.push(request); });
      viewer.on("websocket", () => { sockets++; });
      const opened = receive(viewer, listing, "GET");
      await viewer.goto(url("watch/"));
      const response = await opened;
      expect(await response.headerValue("set-cookie")).toBeNull();
      const directory = await body<Directory>(response);
      for (const { game, id } of saved) expect(publicRow(directory, game, id)).toBeUndefined();
      const row = (name: string) => viewer.getByRole("region", { name, exact: true })
        .getByRole("listitem").filter({ hasText: hostName });
      const mahjong = row("Changsha Mahjong");
      await expect(mahjong.getByRole("link", { name: /^Watch / })).toBeVisible();
      const mahjongJoin = url(`mahjong/#join=${roomId}`);
      await expect(mahjong.getByRole("link", { name: /^Join / })).toHaveAttribute("href", mahjongJoin);
      const joins: string[] = [];
      const detailReads: string[] = [];
      for (const { game, name, id, status } of publicTables) {
        const table = row(name);
        await expect(viewer.getByRole("heading", { name, level: 2, exact: true })).toBeVisible();
        const bots = status === "playing" ? 1 : 0;
        const listed = publicRow(directory, game, id);
        expect(listed).toMatchObject({ tableId: id, hostName, status, occupiedSeats: 1 + bots, totalSeats: 2, botSeats: bots });
        expect(Object.keys(listed!).filter(field => field !== "join").sort())
          .toEqual(["botSeats", "hostName", "occupiedSeats", "status", "tableId", "totalSeats"]);
        const watch = table.getByRole("link", { name: /^Watch / });
        const selector = new URLSearchParams({ table: `${game}/${id}` });
        await expect(watch).toHaveAttribute("href", url(`watch/#${selector}`));
        const join = table.getByRole("link", { name: /^Join / });
        if (game === boardBot.game) {
          expect(listed?.join ?? null).toBeNull();
          await expect(join).toHaveCount(0);
        } else {
          expect(listed).toHaveProperty("join", "seat");
          const href = url(`${game}/#join=${id}`);
          await expect(join).toHaveAttribute("href", href);
          joins.push(href);
        }
        await fitsPhone(viewer);

        const detail = url(`api/watch/public/${game}/${id}`);
        detailReads.push(detail);
        const watched = receive(viewer, detail, "GET");
        await watch.press("Enter");
        const watchReply = await watched;
        expect(await watchReply.headerValue("set-cookie")).toBeNull();
        const view = await body<Witness>(watchReply);
        expect(view).toMatchObject({ game, status });
        expect(view).not.toHaveProperty("invite");
        expect(view).not.toHaveProperty("takeBotRoomId");
        await expect(viewer.getByRole("heading", { name: `Watch ${name}`, exact: true })).toBeFocused();
        await expect(viewer.getByRole("list", { name: "Table seats" })).toContainText(hostName);
        if (game === boardBot.game) {
          await expect(viewer.getByRole("group", { name: "Reversi board" })).toBeVisible();
          expect(view.position).not.toHaveProperty("moves");
        }
        await viewer.getByRole("link", { name: "Back to public tables" }).press("Enter");
        await expect(viewer.getByRole("heading", { name: "Public Tables", exact: true })).toBeFocused();
      }
      expect([...new Set(reads.map(read => read.url()))]).toEqual([listing, ...detailReads]);
      expect(reads.every(read => read.method() === "GET")).toBe(true);
      expect(await observer.cookies()).toEqual([]);
      expect(sockets).toBe(0);

      const admission: Request[] = [];
      peer.on("request", request => { if (/\/(?:resume|join|exit)(?:\?|$)/.test(request.url())) admission.push(request); });
      for (const [index, { game, id, path }] of publicTables.slice(0, joinable.length).entries()) {
        await peer.goto(joins[index]);
        const join = peer.getByRole("button", { name: "Join table", exact: true });
        await expect(join).toBeEnabled();
        expect(admission).toHaveLength(index);
        const joined = receive(peer, url(`${path}/join`), "POST");
        await join.tap();
        const reply = await joined;
        expect(reply.request().postDataJSON()).toEqual(game === "chess" ? { game, tableId: id } : { tableId: id });
        expect(await body(reply)).toMatchObject({ id, seat: 1, status: "playing" });
        await expect(peer).toHaveURL(url(`${game}/`));
        await expect(peer.getByRole("group", { name: game === "chess" ? "Chess board" : "Your cards", exact: true })).toBeVisible();
        const earlier = await player.request.get(url(`${path}/tables/${saved[index].id}`));
        expect(await earlier.json()).toMatchObject({ id: saved[index].id, seat: 0, status: saved[index].status });
      }

      const hidden = url(`api/watch/public/holdem/${saved[1].id}`);
      const hiddenReply = receive(viewer, hidden, "GET");
      await viewer.goto(url(`watch/#${new URLSearchParams({ table: `holdem/${saved[1].id}` })}`));
      const denied = await hiddenReply;
      expect(denied.status()).toBe(404);
      expect(await denied.json()).toEqual({ error: { code: "watch_unavailable" } });
      await expect(viewer.getByRole("status")).toHaveText("This public table is no longer available.");
      await expect(viewer.getByRole("list", { name: "Table seats" })).toHaveCount(0);

      await viewer.goto(joins[0]);
      await tap(viewer, "Join table");
      await expect(viewer.getByText(/This public table no longer has a seat you can join/)).toBeVisible();
      await expect(viewer).toHaveURL(joins[0]);
      await fitsPhone(viewer);
    } finally { await Promise.all([observer.close(), player.close()]); }
  });

  test("a public Mahjong seat needs explicit confirmation and never replaces a saved seat", async ({ page, browser, baseURL }) => {
    const url = urls(baseURL!);
    const host = await waitingPublicMahjong(page, url, "Open Willow");
    const { roomId } = host.state();
    const player = await browser.newContext({ viewport: { width: 320, height: 730 }, hasTouch: true });
    try {
      const peer = await player.newPage();
      const wire = mahjongWire(peer);
      await peer.goto(url(`mahjong/#join=${roomId}`));
      const joinTable = (client: Page) => client.getByRole("region", { name: "Join this table" })
        .getByRole("button", { name: "Join table", exact: true });
      await expect(joinTable(peer)).toBeEnabled();
      const joinFrames = (socket: ReturnType<typeof mahjongWire>) =>
        socket.sent.filter(message => message.type === "command" && message.op === "joinRoom");
      expect(joinFrames(wire)).toHaveLength(0);
      await joinTable(peer).tap();
      await expect(peer.getByRole("heading", { name: "Take a seat." })).toBeVisible();
      expect(joinFrames(wire).map(command => command.payload)).toEqual([{ roomId }]);
      expect(wire.state()).toMatchObject({ roomId, self: { seat: 1 } });
      await expect(peer).toHaveURL(url("mahjong/"));
      await fitsPhone(peer);
      const blocked = await player.newPage();
      const blockedWire = mahjongWire(blocked);
      await blocked.goto(url(`mahjong/#join=${"q".repeat(22)}`));
      await expect(blocked.getByRole("button", { name: "Resume your table" })).toBeEnabled();
      await expect(joinTable(blocked)).toBeDisabled();
      await expect(blocked.getByText("You already have a saved Mahjong seat. This link won’t replace it.")).toBeVisible();
      expect(blockedWire.sent.filter(message => message.type === "sync" || message.type === "command")).toEqual([]);
    } finally { await player.close(); }
  });

  test("fixture: the directory refreshes manually and ignores invalid watch selectors", async ({ page, baseURL }) => {
    const url = urls(baseURL!);
    const roomId = "r".repeat(22);
    const hostName = "<em>Ming</em>";
    let directoryState: "error" | "malformed" | "empty" | "full" = "error";
    let release!: () => void;
    const loading = new Promise<void>(resolve => { release = resolve; });
    await page.route(url("api/watch/directory"), async route => {
      await loading;
      const full = { tableId: roomId, hostName, status: "betweenHands", occupiedSeats: 4, totalSeats: 4, botSeats: 0, matchHands: 4 };
      await route.fulfill(directoryState === "error" ? { status: 503 } : { json: {
        groups: directoryState === "malformed" ? null : directoryState === "empty" ? [] : [
          { game: "mahjong", tables: [null, { ...full, tableId: "incorrect" }, full] },
          { game: "../chess", tables: [{ ...full, tableId: "a".repeat(32) }] },
        ],
      } });
    });
    await page.clock.install();
    const reads: string[] = [];
    const playBundles: string[] = [];
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (path.includes("/api/")) reads.push(request.url());
      if (hallAsset.test(path) || /\/assets\/(?:watch-position|mahjong)-/.test(path)) playBundles.push(path);
    });
    await page.goto(url("watch/"));
    const refresh = page.getByRole("button", { name: "Refresh public tables" });
    const status = page.getByRole("status");
    await expect(status).toHaveText("Loading public tables…");
    await expect(refresh).toBeDisabled();
    release();
    await expect(status).toHaveText("Couldn’t load public tables. Use Refresh public tables to try again.");
    directoryState = "malformed";
    await refresh.press("Enter");
    await expect(status).toHaveText("Couldn’t load public tables. Use Refresh public tables to try again.");
    directoryState = "empty";
    await refresh.press("Enter");
    await expect(status).toHaveText("No public tables right now. Refresh to check again.");
    await expect(refresh).toBeFocused();
    directoryState = "full";
    await refresh.press("Enter");
    const full = page.getByRole("list", { name: "Public Changsha Mahjong tables" }).getByRole("listitem");
    await expect(full).toContainText(hostName);
    await expect(full.locator("em")).toHaveCount(0);
    await expect(full.getByRole("link", { name: `Watch ${hostName}’s table` }))
      .toHaveAccessibleDescription("Between hands · 4 / 4 seats · 0 bots · Four hands");
    await expect(full.getByRole("link", { name: /join|take a bot seat/i })).toHaveCount(0);
    await page.clock.fastForward(12_000);
    for (const selector of ["invite=abcdefghijklmnop", "table=too-short", "watch=not-hex",
      `table=${roomId}&watch=${"a".repeat(32)}`, `table=holdem%2F${"A".repeat(32)}`,
      `table=chess%2F${"a".repeat(32)}%2Fextra`, `table=solitaire%2F${"a".repeat(32)}`]) {
      await page.goto(url(`watch/#${selector}`));
      await expect(status).toContainText("This watch link is invalid.");
      await expect(page.getByRole("link", { name: "Back to public tables" })).toBeVisible();
      await expect(full).toHaveCount(0);
    }
    expect(reads).toEqual(Array(4).fill(url("api/watch/directory")));
    expect(playBundles).toEqual([]);
  });

  test("an invite-only Mahjong watch link shows the live board without a seat and clears it on revocation", async ({
    page, browser, baseURL,
  }) => {
    const url = urls(baseURL!);
    const host = mahjongWire(page);
    await page.goto(url("mahjong/"));
    await page.getByLabel("Display name").fill("Private Willow");
    await tap(page, "Play with bots");
    await expect(page.getByRole("heading", { name: "Take a seat." })).toBeVisible();
    const roomId = host.state().roomId;
    const { href, code } = await share(page, url, "mahjong", roomId);
    await tap(page, "Mark ready");
    const start = page.getByRole("button", { name: "Start match", exact: true });
    await expect(start).toBeEnabled();
    await start.tap();
    await tap(page, "Pause");
    await expect(page.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
    const spectator = await browser.newContext({ viewport: { width: 320, height: 730 }, hasTouch: true });
    try {
      const viewer = await spectator.newPage();
      const readPath = url("api/watch/read");
      const requests: Request[] = [];
      let sockets = 0;
      viewer.on("request", request => { if (new URL(request.url()).pathname.includes("/api/")) requests.push(request); });
      viewer.on("websocket", () => { sockets++; });
      const opened = receive(viewer, readPath, "POST");
      await viewer.goto(href);
      const response = await opened;
      const view = await body<MahjongWitness>(response);
      expect(view).toMatchObject({ game: "mahjong", status: "playing", position: { paused: true } });
      expect(view).not.toHaveProperty("takeBotRoomId");
      expect(await response.headerValue("set-cookie")).toBeNull();
      expect(response.request().postDataJSON().code === code).toBe(true);
      await assertMahjongBoard(viewer, view, url);
      await expect(viewer.getByRole("link", { name: /Take a bot seat/ })).toHaveCount(0);
      const publicRead = await viewer.request.get(url(`api/watch/public/${roomId}`));
      expect(publicRead.status()).toBe(404);

      await page.bringToFront();
      await tap(page, "Table options");
      const options = page.getByRole("dialog", { name: "Table options", exact: true });
      await options.getByRole("button", { name: "Watch sharing", exact: true }).tap();
      const stopped = receive(page, url("api/watch/link"), "POST");
      await tap(page, "Turn off watch link");
      expect(await body(await stopped)).toEqual({ code: null });
      await viewer.bringToFront();
      await expect(viewer.getByRole("status").filter({ hasText: "This watch link is no longer available. Ask the host for a new link." }))
        .toBeVisible();
      await expect(watchBoard(viewer)).toHaveCount(0);
      await expect(viewer.getByText("Private Willow", { exact: true })).toHaveCount(0);
      expect([...new Set(requests.map(request => `${request.method()} ${request.url()}`))]).toEqual([`POST ${readPath}`]);
      expect((await Promise.all(requests.map(request => request.headerValue("cookie")))).every(cookie => cookie === null)).toBe(true);
      expect(sockets).toBe(0);
      expect(await spectator.cookies()).toEqual([]);
    } finally { await spectator.close(); }
  });

  test("fixture: the Mahjong Hall keeps the board through claims, poll gaps, settlement and denial", async ({
    page, baseURL,
  }, testInfo) => {
    const url = urls(baseURL!);
    const roomId = "r".repeat(22);
    const detail = url(`api/watch/public/${roomId}`);
    const initial: NonNullable<MahjongWitness["position"]> = {
      handNumber: 3, matchHands: 4, dealerSeat: 2, phase: "turn", wallCount: 18, paused: false,
      rulesVersion: "changsha-two-tile-kong-v2", kongRoll: { seat: 1, dice: [2, 5] }, trigger: null, settlement: null,
      seats: [
        { seat: 0, concealedCount: 13, discards: ["d5", "b8", "c3"], melds: [], total: -2, tableTotal: 7,
          revealedTiles: ["b1", "b1", "b3", "b4", "b6", "b7", "c1", "c1", "c2", "c3", "c4", "c6", "c9"] },
        { seat: 1, concealedCount: 7, discards: ["c2", "d3"], total: 3, tableTotal: 13,
          revealedTiles: ["b1", "b2", "b3", "b5", "b5", "b6", "b8"],
          melds: [{ kind: "peng", method: null, fromSeat: 3, tiles: ["d9", "d9", "d9"] },
            { kind: "gang", method: "concealed", fromSeat: null, tiles: [null, null, null, null] }] },
        { seat: 2, concealedCount: 13, discards: ["d2", "b6"], melds: [], total: -3, tableTotal: -2,
          revealedTiles: ["b2", "b2", "b3", "b4", "b7", "b9", "d1", "d1", "d3", "d5", "d6", "d6", "d8"] },
        { seat: 3, concealedCount: 10, discards: ["c5", "b5"], total: 2, tableTotal: 2,
          revealedTiles: ["c1", "c4", "c4", "c5", "c7", "d2", "d4", "d7", "d7", "d9"],
          melds: [{ kind: "chi", method: null, fromSeat: 2, tiles: ["c6", "c7", "c8"] }] },
      ],
    };
    const roster: MahjongWitness["seats"] = [
      { seat: 0, name: "Willow of the Mountain Court", bot: false, occupied: true },
      { seat: 1, name: "Pip", bot: true, occupied: true },
      { seat: 2, name: "Tallow", bot: true, occupied: true },
      { seat: 3, name: "Nori", bot: true, occupied: true },
    ];
    let response: MahjongWitness | null = {
      game: "mahjong", status: "playing", revision: 100, seats: roster, turnSeat: 1, position: initial,
    };
    const assets: string[] = [];
    const playerAssets: string[] = [];
    let reads = 0;
    page.on("response", reply => { if (hallAsset.test(new URL(reply.url()).pathname) && reply.ok()) assets.push(reply.url()); });
    page.on("request", event => {
      const path = new URL(event.url()).pathname;
      if (/\/assets\/(?:index|table|table-sounds|ambient|callouts|changsha-calls)-|\.mp3$/.test(path)) playerAssets.push(path);
    });
    await page.route(detail, route => {
      reads++;
      return route.fulfill(response ? { json: response } : { status: 404, json: { error: { code: "watch_unavailable" } } });
    });
    await page.setViewportSize({ width: 320, height: 730 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.install();
    await page.goto(url(`watch/#table=${roomId}`));
    const board = watchBoard(page);
    const stage = board.locator(".board-stage");
    const phase = board.locator(".turn-title");
    const cue = board.locator(".watch-play-cue");
    const dial = board.locator(".hall-dial-plate");
    await assertMahjongBoard(page, response, url);
    const oldStage = (await stage.elementHandle())!;
    await expect(phase).toHaveText("Pip’s turn");
    await expect(dial).toHaveAttribute("data-lit", "right");
    await expect(stage.locator(".seat-label.current")).toHaveAttribute("data-seat", "1");
    await expect(stage.locator(".hall-dial-die").first().locator("circle")).toHaveCount(2);
    await expect(stage.locator(".hall-dial-die").last().locator("circle")).toHaveCount(5);
    await expect(stage.locator(".seat-cast")).not.toHaveAttribute("data-idling", "");
    await expect(stage.locator(".seat-label").first()).toHaveCSS("transition-duration", "0s");
    await expect.poll(() => stage.locator(".river use").first().evaluate(node => (node as SVGGraphicsElement).getBBox().width))
      .toBeGreaterThan(0);
    expect(await board.locator(".board-well").evaluate(node => getComputedStyle(node, "::before").backgroundImage))
      .toContain(url("assets/hall-dragon-"));
    expect(assets.map(asset => new URL(asset).pathname)).toEqual(expect.arrayContaining([
      expect.stringMatching(/\/assets\/watch-mahjong-[\w-]+\.js$/),
      expect.stringMatching(/\/assets\/watch-mahjong-[\w-]+\.css$/),
      expect.stringMatching(/\/assets\/tile-suits-[\w-]+\.svg$/),
      expect.stringMatching(/\/assets\/hall-dragon-[\w-]+\.svg$/),
    ]));
    for (const [width, height] of [[320, 730], [740, 320], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await fitsPhone(page);
      expect(await stage.evaluate(node => {
        const stage = node.getBoundingClientRect();
        const tiles = [...node.querySelectorAll(".edge-reveals .tile-target, .edge-melds .tile-target")];
        return tiles.every(tile => {
          const box = tile.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && box.left >= stage.left - 1 && box.right <= stage.right + 1 &&
            box.top >= stage.top - 1 && box.bottom <= stage.bottom + 1;
        });
      }), `dense public proof fits ${width}×${height}`).toBe(true);
      expect(await stage.evaluate((node, positions) => positions.filter(place => {
        const rack = node.querySelector(`.backs--${place}`)!.getBoundingClientRect();
        const plate = node.querySelector(`.seat-label--${place}`)!.getBoundingClientRect();
        return rack.right > plate.left && rack.left < plate.right && rack.bottom > plate.top && rack.top < plate.bottom;
      }), places), `the nameplates leave the racks visible at ${width}×${height}`).toEqual([]);
      await board.screenshot({ path: testInfo.outputPath(`watch-${width}x${height}.png`), animations: "disabled" });
    }

    const summary = board.getByText("Read public tiles", { exact: true });
    await summary.press("Enter");
    await expect(summary).toBeFocused();
    const proof = board.getByRole("group", { name: "Opening evidence", exact: true }).filter({ has: page.getByRole("img", { name: "9 characters" }) });
    await expect(proof.getByRole("img")).toHaveCount(13);
    const concealed = board.getByRole("group", { name: "Concealed Kong", exact: true }).last();
    await expect(concealed.getByRole("img", { name: "Concealed tile" })).toHaveCount(4);
    await expect(concealed.locator("use")).toHaveCount(0);

    const update = async (value: MahjongWitness | null) => {
      response = value;
      const poll = page.waitForResponse(reply => reply.url() === detail);
      await page.clock.fastForward(4_000);
      return poll;
    };
    const latest = structuredClone(response);
    latest.revision++;
    latest.turnSeat = 2;
    latest.position!.kongRoll = null;
    latest.position!.seats[1].discards.push("c7", "d4");
    await update(latest);
    await expect(phase).toHaveText("Tallow’s turn");
    await expect(cue).toHaveText("Pip discarded 7 characters, 4 dots");
    await expect(stage.locator(".river--right .last-discard")).toHaveCount(2);
    await expect(summary).toBeFocused();

    const claim = structuredClone(latest);
    claim.revision += 4;
    claim.turnSeat = null;
    claim.position!.phase = "claim";
    claim.position!.trigger = { seat: 3, faces: ["b9"] };
    claim.position!.seats[3].discards.push("b9");
    await update(claim);
    await expect(cue).toHaveText("Claim from Nori · 9 bamboo");
    await expect(stage.locator(".center-trigger use")).toHaveAttribute("href", /#lt-b9$/);
    await expect(stage.locator(".river--left .last-discard")).toHaveCount(1);
    await expect(dial).toHaveAttribute("data-lit", "left");

    const called = structuredClone(claim);
    called.revision++;
    called.turnSeat = 1;
    called.position!.phase = "turn";
    called.position!.trigger = null;
    called.position!.seats[3].discards.pop();
    called.position!.seats[1].concealedCount -= 2;
    called.position!.seats[1].revealedTiles.length = 5;
    called.position!.seats[1].melds.push({ kind: "peng", fromSeat: 3, tiles: ["b9", "b9", "b9"] });
    await update(called);
    await expect(cue).toHaveText("Pip · Peng");
    const meld = stage.getByRole("group", { name: "Peng · from South", exact: true })
      .filter({ has: page.getByRole("img", { name: "9 bamboo", exact: true }) });
    await expect(meld.getByRole("img", { name: "9 bamboo" })).toHaveCount(3);
    await expect(stage.locator(".river--left [href$='#lt-b9']")).toHaveCount(0);

    const gap = structuredClone(called);
    gap.revision += 4;
    gap.turnSeat = 0;
    gap.position!.phase = "turn";
    gap.position!.trigger = null;
    gap.position!.seats[2].discards.push("d7");
    await update(gap);
    await expect(cue).toBeEmpty();
    await expect(stage.locator(".last-discard")).toHaveCount(0);
    await expect(stage.locator(".river--far use").last()).toHaveAttribute("href", /#lt-d7$/);

    const between = structuredClone(gap);
    between.revision++;
    between.turnSeat = null;
    between.position!.phase = "settled";
    between.position!.settlement = { reason: "win", winners: [1, 2], nextDealerSeat: 3 };
    await update(between);
    await expect(phase).toHaveText("Between hands");
    await expect(board.getByText("Pip and Tallow win the hand.")).toBeVisible();
    await expect(board.getByText("Waiting for the next hand. Nori will deal.")).toBeVisible();
    await expect(dial).toHaveAttribute("data-lit", "");

    const finished = structuredClone(between);
    finished.revision += 20;
    finished.status = "finished";
    finished.position!.handNumber = 4;
    finished.position!.settlement = { reason: "draw", winners: [], nextDealerSeat: 2 };
    await update(finished);
    await expect(phase).toHaveText("Match finished");
    await expect(board.getByText("This hand ended in a draw.")).toBeVisible();
    await expect(board.getByText("The final table remains on view.")).toBeVisible();
    await assertMahjongBoard(page, finished, url);
    expect(await stage.evaluate((node, old) => node === old, oldStage)).toBe(true);

    const whenHidden = reads;
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.clock.fastForward(12_000);
    expect(reads).toBe(whenHidden);
    response = null;
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.getByRole("status").filter({ hasText: "This public table is no longer available." })).toBeVisible();
    await expect(board).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Watch Changsha Mahjong" })).toBeFocused();
    expect(playerAssets).toEqual([]);
  });

  test("a Mahjong watch link opens a separate, explicit bot-seat claim", async ({ page, browser, baseURL }) => {
    const url = urls(baseURL!);
    const host = mahjongWire(page);
    const spectator = await browser.newContext({ viewport: { width: 320, height: 730 }, hasTouch: true });
    try {
      await page.setViewportSize({ width: 320, height: 730 });
      await page.goto(url("mahjong/"));
      await page.getByLabel("Display name").fill("Reed Host");
      await tap(page, "Play with friends");
      const create = page.getByRole("dialog", { name: "Create a table" });
      await create.getByLabel("Who can join?").selectOption("public");
      await create.getByLabel("Fill the other three seats with bots").check();
      await create.getByRole("button", { name: "Create table" }).tap();
      await expect(page.getByRole("heading", { name: "Take a seat." })).toBeVisible();
      const room = host.state().roomId;
      const { href } = await share(page, url, "mahjong", room);
      await fitsPhone(page);

      const viewer = await spectator.newPage();
      await viewer.goto(href);
      const claimLink = viewer.getByRole("link", { name: "Take a bot seat (opens in a new tab)" });
      await expect(claimLink).toHaveAttribute("href", url(`mahjong/#takeBot=${room}`));
      await expect(claimLink).toHaveAttribute("rel", "noopener noreferrer");
      const opened = spectator.waitForEvent("page");
      await claimLink.tap();
      const playing = await opened;
      const player = mahjongWire(playing);
      const handoff = playing.getByRole("region", { name: "Join this table" });
      const claim = handoff.getByRole("button", { name: "Take a bot seat", exact: true });
      await expect(claim).toBeEnabled();
      const commands = () => player.sent.filter(message => message.type === "command" && message.op === "joinRoom");
      expect(commands()).toHaveLength(0);
      await claim.tap();
      await expect(playing.getByRole("heading", { name: "Take a seat." })).toBeVisible();
      expect(commands().map(command => command.payload)).toEqual([{ roomId: room, takeBot: true }]);
      expect(player.state()).toMatchObject({ roomId: room, self: { seat: 1 } });
      await expect(playing).toHaveURL(url("mahjong/"));
      await expect(playing.getByRole("button", { name: "Watch sharing" })).toHaveCount(0);
      await expect(viewer.getByRole("heading", { name: "Watch Changsha Mahjong" })).toBeVisible();
      await expect(viewer.getByRole("status").filter({ hasText: "Waiting for players" })).toBeVisible();
      await fitsPhone(playing);
      await tap(playing, "Mark ready");
      await page.bringToFront();
      await expect(page.getByText("South · Online · Ready", { exact: true })).toBeVisible();
      await tap(page, "Mark ready");
      const start = page.getByRole("button", { name: "Start match", exact: true });
      await expect(start).toBeEnabled();
      await start.tap();
      await expect(page.getByRole("region", { name: "Mahjong table" })).toBeVisible();
      const tools = page.getByRole("button", { name: "Table options", exact: true });
      await tools.tap();
      const options = page.getByRole("dialog", { name: "Table options", exact: true });
      const watch = options.getByRole("button", { name: "Watch sharing", exact: true });
      const liveLink = await share(page, url, "mahjong", room, watch);
      expect(liveLink.href === href).toBe(true);
      await expect(watch).toBeFocused();
      await options.getByRole("button", { name: "Close dialog", exact: true }).tap();
      await expect(tools).toBeFocused();
      await tap(playing, "Table options");
      const peerOptions = playing.getByRole("dialog", { name: "Table options", exact: true });
      await expect(peerOptions.getByRole("button", { name: "Watch sharing" })).toHaveCount(0);
      await peerOptions.getByRole("button", { name: "Close dialog", exact: true }).tap();
      await viewer.bringToFront();
      await expect(watchBoard(viewer).locator(".table-caption")).toHaveText("Hand 1 / 1");
      await expect(watchBoard(viewer).getByRole("img", { name: /’s rack: \d+ concealed tiles$/ })).toHaveCount(4);
      await expect(watchBoard(viewer).locator(".backs use")).toHaveCount(0);
    } finally { await spectator.close(); }
  });

  test("logged-out stats and the real public leaderboard do not open a guest session", async ({ page, context, baseURL }) => {
    const url = urls(baseURL!);
    const requested: string[] = [];
    const leaderboardRequests: string[] = [];
    page.on("request", request => {
      if (!new URL(request.url()).pathname.includes("/api/")) return;
      requested.push(request.url());
      if (request.frame().url() === url("leaderboards/")) leaderboardRequests.push(`${request.method()} ${request.url()}`);
    });
    await page.goto(url("stats/"));
    await expect(page.getByRole("heading", { name: "Sign in to see your stats" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Leaderboard visibility" })).toHaveCount(0);
    await tap(page, "Sign in to see my stats");
    await expect(accountDialog(page)).toBeVisible();
    expect(await context.cookies()).toEqual([]);
    expect([...new Set(requested)]).toEqual([url("api/account/session")]);
    const denied = await page.request.get(url("api/account/stats"));
    expect(await denied.json()).toEqual({ error: { code: "not_authenticated" } });

    await page.goto(url());
    const destination = page.getByRole("link", { name: "Leaderboards", exact: true });
    await expect(destination).toHaveAttribute("href", new URL(url("leaderboards/")).pathname);
    const ranking = receive(page, url("api/leaderboards?game=chess&metric=elo"), "GET");
    await destination.tap();
    expect(await body(await ranking)).toMatchObject({ game: "chess", metric: "elo", players: expect.any(Array) });
    await expect(page.getByRole("heading", { name: "Chess · Elo" })).toBeVisible();
    await expect(page.getByLabel("Ranking")).toHaveValue("elo");
    await expect(page.getByText("No players are listed for this ranking yet.")).toBeVisible();

    const game = page.getByLabel("Game", { exact: true });
    const grouped = receive(page, url("api/leaderboards/all"), "GET");
    await game.selectOption({ label: "All games" });
    const all = await grouped;
    expect(await all.headerValue("cache-control")).toBe("no-store");
    expect(await all.headerValue("set-cookie")).toBeNull();
    expect(await body(all)).toEqual({ boards: expect.arrayContaining([
      { game: "chess", metric: "elo", players: [] }, { game: "chess", metric: "wins", players: [] },
      { game: "holdem", metric: "wins", players: [] }, { game: "word-tiles", metric: "wins", players: [] },
      { game: "pool", metric: "wins", players: [] }, { game: "craps", metric: "wins", players: [] },
    ]) });
    await expect(page.getByRole("heading", { name: "All games", exact: true })).toBeVisible();
    await expect(page.getByLabel("Ranking")).toBeHidden();
    await expect(page.getByText("No players are listed for any ranking yet.")).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await page.getByText(/^Rankings with no players/).tap();
    await expect(page.getByText("Texas Hold’em · Wins", { exact: true })).toBeVisible();
    await expect(page.getByText("Jade Letters · Wins", { exact: true })).toBeVisible();
    await expect(page.getByText("Pool · Wins", { exact: true })).toBeVisible();
    await expect(page.getByText("Craps · Wins", { exact: true })).toBeVisible();
    for (const [id, name] of [["pool", "Pool"], ["craps", "Craps"]]) {
      const selected = receive(page, url(`api/leaderboards?game=${id}&metric=wins`), "GET");
      await game.selectOption(id);
      expect(await body(await selected)).toEqual({ game: id, metric: "wins", players: [] });
      await expect(page.getByRole("heading", { name: `${name} · Wins`, exact: true })).toBeVisible();
    }

    await game.selectOption("sudoku");
    await expect(page.getByRole("heading", { name: "Sudoku · Wins" })).toBeVisible();
    await expect(page.getByText("No players are listed for this ranking yet.")).toBeVisible();
    expect(leaderboardRequests).toEqual([
      `GET ${url("api/leaderboards?game=chess&metric=elo")}`,
      `GET ${url("api/leaderboards/all")}`,
      `GET ${url("api/leaderboards?game=pool&metric=wins")}`,
      `GET ${url("api/leaderboards?game=craps&metric=wins")}`,
      `GET ${url("api/leaderboards?game=sudoku&metric=wins")}`,
    ]);
    expect(await context.cookies()).toEqual([]);
  });

  test("fixture: verified stats preview, confirmed publishing, errors and account change", async ({ page, context, baseURL }) => {
    const url = urls(baseURL!);
    let signedIn = true;
    let published = false;
    let fail = true;
    const writes: unknown[] = [];
    const games = [
      { game: "chess", played: 5, completed: 3, wins: 2, losses: 1, draws: 0, activeSeconds: 3780 },
      { game: "sudoku", played: 2, completed: 1, wins: 1, losses: 0, draws: 0, activeSeconds: 0 },
    ];
    await context.route(url("api/account/session"), route => route.fulfill({
      json: {
        kind: signedIn ? "account" : "anonymous", signInAvailable: true, profile: signedIn ? recovered : null,
        ...(signedIn ? { statsPublished: published } : {}),
      },
    }));
    await context.route(url("api/account/stats"), route => route.fulfill({
      json: { published, games, chess: { elo: 1237, ratedGames: 3, rank: published ? 1 : null } },
    }));
    await context.route(url("api/account/stats/visibility"), async route => {
      expect(route.request().method()).toBe("PATCH");
      expect(await route.request().headerValue("origin")).toBe(new URL(baseURL!).origin);
      const input = route.request().postDataJSON();
      writes.push(input);
      if (fail) await route.fulfill({ status: 429, json: { error: { code: "busy" } } });
      else {
        published = input.published;
        await route.fulfill({ json: { published } });
      }
    });
    await context.route(url("api/account/sign-out"), async route => {
      expect(route.request().method()).toBe("POST");
      signedIn = false;
      await route.fulfill({ json: { ok: true } });
    });
    const leaderboard = (game: string | null, metric: string | null) => {
      const players = !published || game === "go" ? [] : metric === "elo" ? [
        { rank: 1, displayName: "Recovered Crane", elo: 1237, ratedGames: 3 },
        { rank: 1, displayName: "Jade Crane", elo: 1237, ratedGames: 5 },
      ] : [
        { rank: 1, displayName: "Recovered Crane", played: 2, completed: 1, wins: 1, losses: 0, draws: 0 },
      ];
      return { game, metric, players };
    };
    await context.route(`${url("api/leaderboards")}?*`, route => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: leaderboard(query.get("game"), query.get("metric")) });
    });
    let failAll = true;
    let release!: () => void;
    const loading = new Promise<void>(resolve => { release = resolve; });
    await context.route(url("api/leaderboards/all"), async route => {
      if (failAll) {
        failAll = false;
        await loading;
        await route.fulfill({ status: 503 });
      } else {
        await route.fulfill({ json: { boards: [leaderboard("chess", "elo"), leaderboard("chess", "wins"),
          leaderboard("sudoku", "wins"), leaderboard("go", "wins")] } });
      }
    });

    await page.goto(url());
    await accountButton(page).tap();
    await accountDialog(page).getByRole("link", { name: "My stats", exact: true }).tap();
    await expect(page.getByRole("heading", { name: "My stats", exact: true })).toBeVisible();
    await expect(page.getByRole("table", { name: "Game history" }).getByRole("row", { name: /Chess 5 3 2 1 0 1 h 3 min/ })).toBeVisible();
    await expect(page.getByText(/Private · Not ranked/)).toBeVisible();
    await page.getByText("Preview what goes public", { exact: true }).tap();
    const preview = page.locator("details");
    await expect(preview.getByRole("table", { name: "Wins by game" }).getByRole("row", { name: /Sudoku 2 1 1 0 0/ })).toBeVisible();
    await expect(preview.getByText("Recovered Crane")).toBeVisible();
    await expect(preview.getByText("1 h 3 min")).toHaveCount(0);
    await fitsPhone(page);
    const publish = page.getByRole("button", { name: "Publish my stats" });
    await publish.focus();
    await publish.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "Couldn’t save your leaderboard choice." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish my stats" })).toBeFocused();
    expect(published).toBe(false);
    fail = false;
    await tap(page, "Publish my stats");
    await expect(page.getByText("Published rank: 1", { exact: true })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Your leaderboard results are published." })).toBeVisible();

    const publicPage = await context.newPage();
    await publicPage.goto(url("leaderboards/"));
    const chess = publicPage.getByRole("table", { name: "Chess Elo standings" });
    await expect(chess.getByRole("row", { name: /1 Recovered Crane 1,237 3/ })).toBeVisible();
    await expect(chess.getByRole("row", { name: /1 Jade Crane 1,237 5/ })).toBeVisible();
    const game = publicPage.getByLabel("Game", { exact: true });
    const ranking = publicPage.getByLabel("Ranking", { exact: true });
    const chessWins = publicPage.getByRole("table", { name: "Chess win standings" });
    const sudoku = publicPage.getByRole("table", { name: "Sudoku win standings" });
    await ranking.selectOption("wins");
    await expect(chessWins).toBeVisible();
    await game.selectOption("all");
    const status = publicPage.getByRole("status");
    try { await expect(status).toHaveText("Loading all game rankings…"); } finally { release(); }
    await expect(status).toHaveText("Couldn’t load all game rankings. Try again.");
    await expect(publicPage.getByRole("table")).toHaveCount(0);
    await publicPage.getByRole("button", { name: "Retry leaderboard" }).press("Enter");
    await expect(publicPage.getByRole("heading", { name: "All games", exact: true })).toBeFocused();
    await expect(chess.getByRole("row", { name: /1 Jade Crane 1,237 5/ })).toBeVisible();
    await expect(chessWins.getByRole("row", { name: /1 Recovered Crane 2 1 1 0 0/ })).toBeVisible();
    await expect(sudoku.getByRole("row", { name: /1 Recovered Crane 2 1 1 0 0/ })).toBeVisible();
    await expect(publicPage.getByText("Rankings with no players (1)")).toBeVisible();
    await game.selectOption("chess");
    await expect(ranking).toHaveValue("wins");
    await expect(chessWins).toBeVisible();
    await expect(chess).toHaveCount(0);
    await game.selectOption("sudoku");
    await expect(sudoku.getByRole("row", { name: /1 Recovered Crane 2 1 1 0 0/ })).toBeVisible();
    await expect(ranking).toHaveValue("wins");
    await expect(publicPage.getByText("Each solved game counts as a win.")).toBeVisible();

    await page.bringToFront();
    await tap(page, "Make my stats private");
    await expect(page.getByRole("status").filter({ hasText: "Your leaderboard results are private." })).toBeVisible();
    expect(writes).toEqual([{ published: true }, { published: true }, { published: false }]);
    await publicPage.goto(url("leaderboards/"));
    await expect(publicPage.getByText("No players are listed for this ranking yet.")).toBeVisible();
    await expect(publicPage.getByText("Recovered Crane")).toHaveCount(0);

    await publicPage.goto(url());
    await accountButton(publicPage).tap();
    await accountDialog(publicPage).getByRole("button", { name: "Sign out", exact: true }).tap();
    await page.bringToFront();
    await expect(page.getByRole("heading", { name: "Sign in to see your stats" })).toBeVisible();
    await expect(page.getByRole("table", { name: "Game history" })).toHaveCount(0);
  });
});
