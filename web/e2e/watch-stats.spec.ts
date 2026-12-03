import { expect, test } from "@playwright/test";
import type { Locator, Page, Request, Response } from "@playwright/test";
import type { ClientMessage, ServerMessage, Snapshot } from "../src/protocol";
import { accountButton, accountDialog, recovered } from "./account-support";
import { fitsPhone, receive, tap, urls } from "./portal-support";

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
type MahjongWitness = Omit<Witness, "position"> & {
  position: { handNumber: number; paused: boolean; wallCount: number; seats: { concealedCount: number }[] } | null;
};

const shareDialog = (page: Page) => page.getByRole("dialog", { name: "Share a watch link" });
async function body<T>(response: Response): Promise<T> {
  expect(response.ok(), `${response.request().method()} ${new URL(response.url()).pathname}: ${response.status()}`).toBe(true);
  return response.json();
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

test.describe("mounted watch and stats", () => {
  test.beforeEach(({ baseURL }) => {
    test.skip(!baseURL || !/^\/(?:portal|game-portal)\/$/.test(new URL(baseURL).pathname),
      "Requires a mounted Jade Court server.");
  });

  test("a host shares live Hold’em with an anonymous watcher, then revokes access", async ({ page, browser, baseURL }) => {
    const url = urls(baseURL!);
    const tables = url("api/poker/tables");
    const observers = await browser.newContext({ viewport: { width: 320, height: 730 }, hasTouch: true });
    const players = await browser.newContext({ viewport: page.viewportSize()!, hasTouch: true });
    try {
      const viewer = await observers.newPage();
      const peer = await players.newPage();
      const calls: string[] = [];
      let sockets = 0;
      viewer.on("request", request => {
        const path = new URL(request.url()).pathname;
        if (path.includes("/api/")) calls.push(path);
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

      await peer.goto(url(`holdem/#invite=${waiting.invite}`));
      await peer.getByRole("textbox", { name: "Display name" }).fill("Plum Guest");
      const joined = receive(peer, url("api/poker/join"), "POST");
      await tap(peer, "Join table");
      const guest = await body<Poker>(await joined);
      expect(guest.position.ownCards).toHaveLength(2);
      await expect(peer.getByRole("button", { name: "Watch sharing" })).toHaveCount(0);
      const host = await (await page.request.get(`${tables}/${waiting.id}`)).json() as Poker;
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
      const latest = await body<Witness>(updated);
      expect(latest.revision).toBeGreaterThan(before.revision);
      expect(latest.position?.board).toEqual(final.position.board);
      expect(latest.position).not.toHaveProperty("ownCards");
      expect(latest.position).not.toHaveProperty("legalActions");
      expect(latest.position).not.toHaveProperty("result");
      await expect(viewer.getByRole("group", { name: "Community cards" }).getByRole("img")).toHaveCount(5);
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
      expect([...new Set(calls)]).toEqual([new URL(url("api/watch/read")).pathname]);
      expect(sockets).toBe(0);
      expect(await observers.cookies()).toEqual([]);
    } finally { await Promise.all([observers.close(), players.close()]); }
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
      const response = receive(viewer, url("api/watch/read"), "POST");
      await viewer.goto(href);
      const view = await body<Witness>(await response);
      expect(view).toMatchObject({ game: "reversi", status: "playing", position: { rows: 8, columns: 8 } });
      expect(view.position).not.toHaveProperty("moves");
      const board = viewer.getByRole("group", { name: "Reversi board" });
      await expect(board.getByRole("img", { name: /white disc|black disc/ })).toHaveCount(4);
      await expect(board.getByRole("button")).toHaveCount(0);
      await fitsPhone(viewer);
    } finally { await anonymous.close(); }
  });

  test("lobby Spectate opens mounted public Mahjong, follows committed play and clears a closed table", async ({
    page, browser, baseURL,
  }) => {
    const url = urls(baseURL!);
    const listing = url("api/watch/public");
    const host = mahjongWire(page);
    const hostName = `Reed ${crypto.randomUUID().slice(0, 8)}`;
    const observer = await browser.newContext({ viewport: { width: 320, height: 730 }, hasTouch: true });
    try {
      await page.goto(url("mahjong/"));
      await page.getByLabel("Display name").fill(hostName);
      await tap(page, "Play with friends");
      const create = page.getByRole("dialog", { name: "Create a table" });
      await create.getByLabel("Who can join?").selectOption("public");
      await create.getByRole("button", { name: "Create table" }).tap();
      await expect(page.getByRole("heading", { name: "Take a seat." })).toBeVisible();
      const { roomId } = host.state();
      const detail = `${listing}/${roomId}`;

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
      const spectate = viewer.getByRole("link", { name: "Spectate", exact: true });
      await expect(spectate).toHaveAttribute("href", new URL(url("watch/")).pathname);
      await spectate.tap();
      const directoryReply = await openDirectory;
      expect(await directoryReply.headerValue("set-cookie")).toBeNull();
      const { tables } = await body<{ tables: { roomId: string }[] }>(directoryReply);
      expect(tables.find(table => table.roomId === roomId)).toEqual({
        roomId, hostName, status: "waiting", occupiedSeats: 1, botSeats: 0, matchHands: 1,
      });
      await expect(viewer.getByRole("heading", { name: "Spectate", exact: true })).toBeVisible();
      await expect(viewer.getByText(/without an account or a seat/)).toBeVisible();
      const watch = viewer.getByRole("list", { name: "Public Mahjong tables" })
        .getByRole("link", { name: `Watch ${hostName}’s table` });
      const bookmark = url(`watch/#table=${roomId}`);
      await expect(watch).toHaveAttribute("href", bookmark);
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
      await tap(page, "Start match");
      await expect(page.getByRole("region", { name: "Mahjong table" })).toBeVisible();
      const activeRead = viewer.waitForResponse(async response => response.url() === detail && response.ok() &&
        (await response.json()).status === "playing");
      await viewer.bringToFront();
      const active = await body<MahjongWitness>(await activeRead);
      expect(active.position).toMatchObject({ handNumber: 1, paused: false });
      await expect(viewer.getByText(/^Hand 1 · .* tiles? in wall$/)).toBeVisible();
      await expect(claim).toHaveAttribute("href", url(`mahjong/#takeBot=${roomId}`));
      await expect(claim).toHaveAttribute("target", "_blank");
      await expect(claim).toHaveAttribute("rel", "noopener noreferrer");
      await expect(viewer.getByRole("button", { name: /account|music|online lobby|discard|pause/i })).toHaveCount(0);

      await page.bringToFront();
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
      await expect(viewer.getByText(`Hand 1 · Paused · ${committed.wallCount} tiles in wall`)).toBeVisible();
      await fitsPhone(viewer);

      const back = viewer.getByRole("link", { name: "Back to public tables" });
      await expect(back).toHaveAttribute("href", new URL(url("watch/")).pathname);
      await back.press("Enter");
      await expect(watch).toHaveAccessibleDescription("In progress · 4 / 4 seats · 3 bots · One hand");
      await watch.press("Enter");
      await expect(viewer.getByText(`Hand 1 · Paused · ${committed.wallCount} tiles in wall`)).toBeVisible();

      await page.bringToFront();
      await tap(page, "Table options");
      await page.getByRole("dialog", { name: "Table options", exact: true }).getByRole("button", { name: "Quit table" }).tap();
      const unavailable = viewer.waitForResponse(response => response.url() === detail && response.status() === 404);
      await page.getByRole("dialog", { name: "Quit table?", exact: true }).getByRole("button", { name: "Quit table" }).tap();
      await expect(page.getByRole("heading", { name: "Find your fourth." })).toBeVisible();
      await viewer.bringToFront();
      expect(await (await unavailable).json()).toEqual({ error: { code: "watch_unavailable" } });
      await expect(viewer.getByRole("status")).toHaveText("This public table is no longer available.");
      await expect(viewer.getByText(hostName, { exact: true })).toHaveCount(0);
      await expect(seats).toHaveCount(0);
      await expect(viewer.getByRole("heading", { name: "Public play" })).toHaveCount(0);
      await expect(claim).toHaveCount(0);
      const refreshed = receive(viewer, listing, "GET");
      await back.press("Enter");
      expect((await body<{ tables: { roomId: string }[] }>(await refreshed)).tables.some(table => table.roomId === roomId)).toBe(false);
      await expect(viewer.getByRole("heading", { name: "Spectate", exact: true })).toBeFocused();
      await expect(watch).toHaveCount(0);
      expect([...new Set(reads.map(read => `${read.method()} ${read.url()}`))]).toEqual([`GET ${listing}`, `GET ${detail}`]);
      expect((await Promise.all(reads.map(read => read.headerValue("cookie")))).every(cookie => cookie === null)).toBe(true);
      expect(sockets).toBe(0);
      expect(await observer.cookies()).toEqual(originalCookies);
    } finally { await observer.close(); }
  });

  test("fixture: the directory refreshes manually and ignores invalid watch selectors", async ({ page, baseURL }) => {
    const url = urls(baseURL!);
    const roomId = "r".repeat(22);
    const hostName = "<em>Ming</em>";
    let directoryState: "error" | "empty" | "full" = "error";
    let release!: () => void;
    const loading = new Promise<void>(resolve => { release = resolve; });
    await page.route(url("api/watch/public"), async route => {
      await loading;
      await route.fulfill(directoryState === "error" ? { status: 503 } : { json: { tables: directoryState === "empty" ? [] : [
        { roomId, hostName, status: "betweenHands", occupiedSeats: 4, botSeats: 0, matchHands: 4 },
      ] } });
    });
    await page.clock.install();
    const reads: string[] = [];
    const playBundles: string[] = [];
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (path.includes("/api/")) reads.push(request.url());
      if (/\/assets\/(?:watch-position|tile-suits|mahjong)-/.test(path)) playBundles.push(path);
    });
    await page.goto(url("watch/"));
    const refresh = page.getByRole("button", { name: "Refresh public tables" });
    const status = page.getByRole("status");
    await expect(status).toHaveText("Loading public tables…");
    await expect(refresh).toBeDisabled();
    release();
    await expect(status).toHaveText("Couldn’t load public tables. Use Refresh public tables to try again.");
    directoryState = "empty";
    await refresh.press("Enter");
    await expect(status).toHaveText("No public Mahjong tables to watch right now.");
    await expect(refresh).toBeFocused();
    directoryState = "full";
    await refresh.press("Enter");
    const full = page.getByRole("list", { name: "Public Mahjong tables" }).getByRole("listitem");
    await expect(full).toContainText(hostName);
    await expect(full.locator("em")).toHaveCount(0);
    await expect(full.getByRole("link", { name: `Watch ${hostName}’s table` }))
      .toHaveAccessibleDescription("Between hands · 4 / 4 seats · 0 bots · Four hands");
    await page.clock.fastForward(12_000);
    for (const selector of ["invite=abcdefghijklmnop", "table=too-short", "watch=not-hex",
      `table=${roomId}&watch=${"a".repeat(32)}`]) {
      await page.goto(url(`watch/#${selector}`));
      await expect(status).toContainText("This watch link is invalid.");
      await expect(page.getByRole("link", { name: "Back to public tables" })).toBeVisible();
      await expect(full).toHaveCount(0);
    }
    expect(reads).toEqual(Array(3).fill(url("api/watch/public")));
    expect(playBundles).toEqual([]);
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
      await expect(viewer.getByText(/^Hand 1 ·/)).toBeVisible();
      await expect(viewer.getByText(/concealed tiles? ·/)).toHaveCount(4);
      await expect(viewer.getByRole("group", { name: /rack/i })).toHaveCount(0);
    } finally { await spectator.close(); }
  });

  test("logged-out stats and the real public leaderboard do not open a guest session", async ({ page, context, baseURL }) => {
    const url = urls(baseURL!);
    const requested: string[] = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname.includes("/api/")) requested.push(request.url());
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
      json: { kind: signedIn ? "account" : "anonymous", signInAvailable: true, profile: signedIn ? recovered : null },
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
    await context.route(`${url("api/leaderboards")}?*`, route => {
      const query = new URL(route.request().url()).searchParams;
      const game = query.get("game"), metric = query.get("metric");
      const players = !published ? [] : metric === "elo" ? [
        { rank: 1, displayName: "Recovered Crane", elo: 1237, ratedGames: 3 },
        { rank: 1, displayName: "Jade Crane", elo: 1237, ratedGames: 5 },
      ] : [
        { rank: 1, displayName: "Recovered Crane", played: 2, completed: 1, wins: 1, losses: 0, draws: 0 },
      ];
      return route.fulfill({ json: { game, metric, players } });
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
    await publicPage.getByLabel("Game", { exact: true }).selectOption("sudoku");
    const sudoku = publicPage.getByRole("table", { name: "Sudoku win standings" });
    await expect(sudoku.getByRole("row", { name: /1 Recovered Crane 2 1 1 0 0/ })).toBeVisible();
    await expect(publicPage.getByLabel("Ranking", { exact: true })).toHaveValue("wins");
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
