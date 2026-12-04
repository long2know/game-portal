import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { BoardCatalog, MoveReply, Table } from "../src/portal/api";
import { accountDialog, fixtureSignIn, mockSignIn, postBody, ratedBoard, ratedTableId, recovered, shareCode } from "./account-support";
import { fitsPhone, observeMotion, projected, receive, state, tap, urls } from "./portal-support";

const boardOnPage = (page: Page, name: string) => page.getByRole("group", { name: `${name} board`, exact: true });

test.describe("mounted Jade Court table controls", () => {
  test.beforeEach(({ baseURL }) => {
    test.skip(!baseURL || !/^\/(?:game-)?portal\/?$/.test(new URL(baseURL).pathname), "Requires the mounted portal runtime.");
  });

  test("Chess shows supported Stockfish targets and uses the selected preset against a real bot", async ({ page, baseURL }) => {
    const url = urls(baseURL!);
    const choices = [
      ["easy", "Easy", "Easy — 1,320–1,499 Elo"],
      ["standard", "Standard", "Standard — 1,500–1,799 Elo"],
      ["hard", "Hard", "Hard — 1,800–2,200 Elo"],
    ] as const;
    const reads: string[] = [];
    page.on("request", event => {
      if (new URL(event.url()).pathname === new URL(url("api/board/games")).pathname) reads.push(event.url());
    });
    const path = url("api/board/games?game=chess");
    const fetched = receive(page, path, "GET");
    await page.setViewportSize({ width: 320, height: 730 });
    await page.goto(url("chess/"));
    const catalog: BoardCatalog = await (await fetched).json();
    expect(catalog.chessBotLevels).toBeDefined();
    const supported = new Set(catalog.chessBotLevels?.map(({ id }) => id));
    if (process.env.JADECOURT_STOCKFISH_TEST_PATH) expect([...supported]).toEqual(choices.map(([id]) => id));

    const difficulty = page.getByRole("combobox", { name: "Bot difficulty", exact: true });
    await expect(difficulty).toBeEnabled();
    await expect(difficulty).toHaveValue("standard");
    await expect(difficulty.locator("option")).toHaveText(choices.map(([id, plain, range]) => supported.has(id) ? range : plain));
    await expect(difficulty).toHaveAccessibleDescription(
      supported.size ? /Stockfish targets, not measured strength.*built-in fallback has no Elo target.*Bot matches are unrated/ :
        /No Stockfish Elo targets are shown.*built-in fallback has no Elo target.*Bot matches are unrated/);
    await fitsPhone(page);

    await difficulty.selectOption("hard");
    const created = receive(page, url("api/board/tables"), "POST");
    await tap(page, "Play a bot");
    const result = await created;
    expect(result.request().postDataJSON()).toEqual({ game: "chess", variant: "standard", players: 2, bots: true, botDifficulty: "hard" });
    const table = await projected(result);
    expect(table).toMatchObject({ status: "playing", botDifficulty: "hard", position: { turn: 0 } });
    const replied = receive(page, url(`api/board/tables/${table.id}/moves`), "POST");
    const board = boardOnPage(page, "Chess");
    await board.locator('[data-cell="e2"]').tap();
    await board.locator('[data-cell="e4"]').tap();
    const committed: MoveReply = await (await replied).json();
    expect(committed).toMatchObject({ revision: table.revision + 1, botDifficulty: "hard", position: { turn: 0 } });
    const steps = committed.turnMotion?.steps;
    expect(steps).toHaveLength(2);
    expect(steps?.[0].move.id).toBe("e2e4");
    expect(committed.position?.lastMove?.id).toBe(steps?.[1].move.id);
    await expect(state(page)).toHaveText("Your turn");
    expect(reads).toEqual([path]);
  });

  test("Chess keeps its plain presets when an older catalog has no Elo metadata", async ({ page, baseURL }) => {
    const url = urls(baseURL!);
    await page.route(url("api/board/games?game=chess"), async route => {
      const response = await route.fetch();
      const { games }: BoardCatalog = await response.json();
      await route.fulfill({ response, json: { games } });
    });
    await page.goto(url("chess/"));
    const difficulty = page.getByRole("combobox", { name: "Bot difficulty", exact: true });
    await expect(difficulty).toBeEnabled();
    await expect(difficulty).toHaveValue("standard");
    await expect(difficulty.locator("option")).toHaveText(["Easy", "Standard", "Hard"]);
    await expect(page.getByRole("button", { name: "Play a bot" })).toBeEnabled();
  });

  test.describe("Rated Chess browser contract with synthetic responses", () => {
    test("rated Chess creates a human-only table, confirms resignation and reloads the committed Elo result", async ({ page, baseURL }) => {
      const url = urls(baseURL!);
      const path = url(`api/board/tables/${ratedTableId}`);
      const playing = ratedBoard();
      const waiting: Table = {
        ...playing, status: "waiting", revision: 0, invite: shareCode, position: null,
        seats: [playing.seats[0], { seat: 1, name: null, bot: false, occupied: false }],
      };
      let table = waiting;
      const writes: unknown[] = [];
      await page.route(url("api/board/chess/rating"), route => route.fulfill({ json: { elo: 1507, ratedGames: 3 } }));
      await page.route(url("api/board/tables"), async route => {
        expect(await postBody(route)).toEqual({ game: "chess", variant: "standard", players: 2, bots: false, rated: true });
        return route.fulfill({ json: waiting });
      });
      await page.route(path, route => route.fulfill({ json: table }));
      await page.route(`${path}/exit`, async route => {
        writes.push({ wrong: "exit" });
        await route.abort();
      });
      await page.route(`${path}/resign`, async route => {
        writes.push(await postBody(route));
        if (writes.length === 1) {
          table = {
            ...playing, revision: 2,
            position: { ...playing.position!, turn: 1, lastMove: playing.position!.moves[0] },
          };
          return route.fulfill({ status: 409, json: { error: { code: "stale_room" } } });
        }
        table = {
          ...table, revision: 3, status: "finished",
          position: { ...table.position!, turn: null, moves: [], winners: [1], status: "finished" },
          result: { cause: "resignation", loserSeat: 0, winnerSeat: 1 },
          ratingResult: { cause: "resignation", winnerSeat: 1, changes: [
            { seat: 0, before: 1507, after: 1496, delta: -11 }, { seat: 1, before: 1512, after: 1523, delta: 11 },
          ] },
        };
        return route.fulfill({ json: table });
      });
      await page.setViewportSize({ width: 320, height: 730 });
      await page.goto(url("chess/"));
      await expect(page.getByText("Human Elo: 1,507 · 3 rated games")).toBeVisible();
      const difficulty = page.getByLabel("Bot difficulty");
      await expect(difficulty).toHaveValue("standard");
      await difficulty.selectOption("hard");
      await tap(page, "Create rated table");
      await expect(page.getByText("Standard · 2 players · Rated Chess")).toBeVisible();
      await expect(page.getByText("Share this link with another signed-in player who wants to play rated Chess.")).toBeVisible();
      table = playing;
      await expect(state(page)).toHaveText("Your turn");
      const leave = page.getByRole("button", { name: "Leave table", exact: true });
      const resign = page.getByRole("dialog", { name: "Resign?" });
      await leave.tap();
      await expect(resign).toHaveAccessibleDescription(/records a loss.*Human Elo/);
      await expect(resign.getByRole("button", { name: "Cancel" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(leave).toBeFocused();
      await expect(state(page)).toHaveText("Your turn");
      expect(writes).toEqual([]);
      await leave.tap();
      await resign.getByRole("button", { name: "Resign", exact: true }).tap();
      await expect(page.getByText("The table is up to date. Check it before trying to resign again.")).toBeVisible();
      await expect(state(page)).toHaveText("Onyx’s turn");
      await expect(page.getByRole("heading", { name: "Human Elo changes" })).toHaveCount(0);
      await leave.tap();
      await resign.getByRole("button", { name: "Resign", exact: true }).tap();
      await expect(page.getByText("You resigned.")).toBeVisible();
      await expect(page.getByText("Recovered Crane: 1,507 → 1,496 (-11)")).toBeVisible();
      await expect(page.getByText("Onyx: 1,512 → 1,523 (+11)")).toBeVisible();
      expect(writes).toEqual([{ revision: 1 }, { revision: 2 }]);
      const memberRead = receive(page, path, "GET");
      await page.reload();
      expect((await (await memberRead).json()).ratingResult).toEqual(table.ratingResult);
      await expect(page.getByRole("heading", { name: "Human Elo changes" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Set up another game" })).toBeVisible();
      await expect(leave).toHaveCount(0);
      await fitsPhone(page);
    });

    for (const kind of ["private", "public"] as const) {
      test(`rated Chess ${kind} links survive sign-in and require a separate explicit confirmation`, async ({ page, baseURL }) => {
        const url = urls(baseURL!);
        const signedIn = await mockSignIn(page, url);
        const bodies: unknown[] = [];
        const target = kind === "private" ? { invite: shareCode } : { game: "chess", tableId: ratedTableId };
        await page.route(url("api/guest"), async route => signedIn() ?
          route.fulfill({ json: recovered }) : route.continue());
        await page.route(url("api/board/join"), async route => {
          const data = await postBody<{ acceptRated?: boolean }>(route);
          bodies.push(data);
          if (!signedIn()) return route.fulfill({ status: 403, json: { error: { code: "account_required" } } });
          if (!data.acceptRated) return route.fulfill({ status: 409, json: { error: { code: "rated_confirmation_required" } } });
          return route.fulfill({ json: ratedBoard() });
        });
        const link = url(`chess/?source=fixture#${kind === "private" ? `invite=${shareCode}` : `join=${ratedTableId}`}`);
        await page.goto(link);
        const join = page.getByRole("button", { name: "Join table", exact: true });
        await join.click();
        await expect(page.getByText(/This link will be here so you can choose to join again/)).toBeVisible();
        await page.getByRole("button", { name: "Sign in for rated Chess" }).click();
        await fixtureSignIn(page);
        const account = accountDialog(page);
        await expect(account.getByText("Signed in as Recovered Crane.")).toBeVisible();
        await account.getByRole("button", { name: "Close", exact: true }).click();
        await expect(account).not.toBeVisible();
        await expect(page).toHaveURL(link);
        await expect(page.getByRole("main").getByRole("textbox", { name: "Display name", exact: true })).toHaveValue(recovered.displayName);
        expect(bodies).toEqual([target]);
        await join.click();
        const consent = page.getByRole("dialog", { name: "Join rated table?" });
        await expect(consent).toHaveAccessibleDescription(/result can change your Human Elo/);
        await expect(consent.getByRole("button", { name: "Cancel" })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(join).toBeFocused();
        expect(bodies).toEqual([target, target]);
        await join.click();
        await consent.getByRole("button", { name: "Join rated table", exact: true }).click();
        await expect(page).toHaveURL(url("chess/?source=fixture"));
        await expect(state(page)).toHaveText("Your turn");
        expect(bodies).toEqual([target, target, target, { ...target, acceptRated: true }]);
      });
    }
  });

  test("a waiting table closes on Leave and cannot be rejoined or resumed", async ({ page, browser, baseURL }) => {
    const url = urls(baseURL!);
    await page.setViewportSize({ width: 320, height: 730 });
    await page.goto(url("chess/"));
    const created = receive(page, url("api/board/tables"), "POST");
    await tap(page, "Invite a friend");
    const response = await created;
    expect(response.request().postDataJSON()).not.toHaveProperty("botDifficulty");
    const waiting = await projected(response);
    await page.evaluate(({ mount, tableId }) => history.replaceState({
      ...history.state, courtTable: { mount, game: "chess", tableId, accepted: true }, retained: "state",
    }, ""), { mount: new URL(url()).pathname, tableId: waiting.id });
    await page.reload();
    const invitation = await page.getByRole("textbox", { name: "Invite link" }).inputValue();
    const leave = page.getByRole("button", { name: "Leave table", exact: true });
    expect((await leave.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await leave.tap();
    const dialog = page.getByRole("dialog", { name: "Leave table?" });
    await expect(dialog).toHaveAccessibleDescription(/can’t be resumed/);
    await expect(dialog.getByRole("combobox", { name: "Next host" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(leave).toBeFocused();
    await expect(state(page)).toHaveText("Waiting for players");
    await leave.tap();
    const closed = receive(page, url(`api/board/tables/${waiting.id}/exit`), "POST");
    await dialog.getByRole("button", { name: "Leave table" }).tap();
    const result = await closed;
    expect(result.request().postDataJSON()).toEqual({ revision: waiting.revision });
    expect(result.ok()).toBe(true);
    expect(await result.json()).toEqual({ revision: waiting.revision + 1 });
    await expect(boardOnPage(page, "Chess")).toHaveCount(0);
    await expect(page.getByText("You left the table.", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Chess", exact: true })).toBeFocused();
    expect(await page.evaluate(() => history.state)).toMatchObject({ courtTable: null, retained: "state" });
    const peer = await browser.newContext();
    try {
      const visitor = await peer.newPage();
      await visitor.goto(invitation);
      await visitor.getByRole("button", { name: "Join table" }).click();
      await expect(visitor.getByText(/invitation couldn’t be accepted/)).toBeVisible();
      await expect(visitor).toHaveURL(invitation);
    } finally { await peer.close(); }
    const resumed = receive(page, url("api/board/resume?game=chess"), "GET");
    await page.reload();
    expect(await (await resumed).json()).toEqual({ tableId: null });
    const difficulty = page.getByRole("combobox", { name: "Bot difficulty", exact: true });
    await expect(difficulty).toBeEnabled();
    await expect(difficulty).toHaveValue("standard");
    for (const [id, label] of [["easy", "Easy"], ["hard", "Hard"]]) {
      await difficulty.selectOption(id);
      const restarted = receive(page, url("api/board/tables"), "POST");
      await tap(page, "Play a bot");
      const restartedResponse = await restarted;
      const botTable = await projected(restartedResponse);
      expect(botTable).toMatchObject({ status: "playing", botDifficulty: id });
      expect(botTable.id).not.toBe(waiting.id);
      expect(restartedResponse.request().postDataJSON()).toHaveProperty("botDifficulty", id);
      const variant = page.getByText(`Standard · 2 players · ${label} bot`, { exact: true });
      await expect(variant).toBeVisible();
      await page.reload();
      await expect(variant).toBeVisible();
      await tap(page, "Resign");
      await page.getByRole("dialog", { name: "Resign?" }).getByRole("button", { name: "Resign" }).tap();
      await expect(page.getByText("You resigned.", { exact: true })).toBeVisible();
      await tap(page, "Set up another game");
    }
    await fitsPhone(page);
  });

  test("a stale host exit refreshes, then hands off the same live board without clearing a different save",
    async ({ page, context, browser, baseURL }, info) => {
    const url = urls(baseURL!);
    const motion = await observeMotion(page);
    await page.goto(url("reversi/"));
    await page.getByLabel("Display name").fill("Host");
    const created = receive(page, url("api/board/tables"), "POST");
    await tap(page, "Invite a friend");
    const waiting = await projected(await created);
    const path = url(`api/board/tables/${waiting.id}`);
    const peer = await browser.newContext({ viewport: { width: 320, height: 730 }, hasTouch: true });
    try {
      const visitor = await peer.newPage();
      await visitor.goto(await page.getByRole("textbox", { name: "Invite link" }).inputValue());
      await visitor.getByLabel("Display name").fill("Visitor");
      const joined = receive(visitor, url("api/board/join"), "POST");
      await tap(visitor, "Join table");
      const table = await projected(await joined);
      await expect(state(page)).toHaveText("Your turn");
      const host = await (await context.request.get(path)).json() as Table;
      const move = host.position!.moves[0];
      const headers = { Origin: new URL(path).origin };
      await page.route(`${path}/exit`, async route => {
        const changed = await context.request.post(`${path}/moves`, {
          headers,
          data: { revision: host.revision, moveId: move.id },
        });
        expect(changed.ok()).toBe(true);
        await route.continue();
      }, { times: 1 });
      const close = async () => {
        await tap(page, "Leave table");
        const dialog = page.getByRole("dialog", { name: "Leave table?" });
        await expect(dialog).toHaveAccessibleDescription(/bot will take your seat.*Visitor will become the host/);
        await expect(dialog.getByRole("combobox", { name: "Next host" })).toHaveCount(0);
        await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
        await dialog.getByRole("button", { name: "Leave table" }).tap();
      };
      const stale = receive(page, `${path}/exit`, "POST");
      await close();
      const rejected = await stale;
      expect(rejected.status()).toBe(409);
      expect(rejected.request().postDataJSON()).toEqual({ revision: table.revision });
      await expect(page.getByText("The table is up to date. Check it before trying to leave again.")).toBeVisible();
      await expect(page.getByText(`Last move: ${move.label}`, { exact: true })).toBeVisible();
      await expect(state(page)).toHaveText("Visitor’s turn");
      await expect(page.getByRole("button", { name: "Leave table", exact: true })).toBeEnabled();
      expect(await motion()).toEqual([]);
      const saved = await context.request.post(url("api/board/tables"), {
        headers, data: { game: "reversi", variant: "standard", players: 2, bots: false },
      });
      expect(saved.ok()).toBe(true);
      const other: Table = await saved.json();
      await page.evaluate(entry => history.replaceState({ ...history.state, courtTable: entry }, ""),
        { mount: new URL(url()).pathname, game: "reversi", tableId: other.id, accepted: true });

      const ended = receive(page, `${path}/exit`, "POST");
      await close();
      const result = await ended;
      expect(result.request().postDataJSON()).toEqual({ revision: table.revision + 1 });
      expect(result.ok()).toBe(true);
      expect(await result.json()).toEqual({ revision: table.revision + 2 });
      await expect(page.getByText("You left the table.", { exact: true })).toBeVisible();
      await expect(boardOnPage(page, "Reversi")).toHaveCount(0);
      expect(await page.evaluate(() => history.state.courtTable.tableId)).toBe(other.id);
      await expect(state(visitor)).toHaveText("Your turn");
      await expect(visitor.getByText(/You · Host/)).toBeVisible();
      await expect(visitor.getByText(/Bot ·/)).toBeVisible();
      await expect(visitor.getByText(`Last move: ${move.label}`, { exact: true })).toBeVisible();

      const afterExit = await (await peer.request.get(path)).json() as Table;
      expect(afterExit).toMatchObject({ id: table.id, hostSeat: 1, seat: 1, status: "playing", invite: null });
      const replied = receive(visitor, `${path}/moves`, "POST");
      await boardOnPage(visitor, "Reversi").locator(`[data-cell="${afterExit.position!.moves[0].to}"]`).tap();
      expect((await replied).ok()).toBe(true);
      await expect(state(visitor)).toHaveText("Your turn");
      await fitsPhone(visitor);
      await visitor.screenshot({ path: info.outputPath("continued-reversi-320.png"), fullPage: true });
      await page.reload();
      await expect(state(page)).toHaveText("Waiting for players");
      await expect(page.getByRole("textbox", { name: "Invite link" })).toHaveValue(new RegExp(`${other.invite}$`));
    } finally { await peer.close(); }
  });

  test("browsing away preserves private Chess, while a non-turn resignation records a loss", async ({ page, browser, baseURL }, info) => {
    const url = urls(baseURL!);
    await page.goto(url("chess/"));
    await page.getByLabel("Display name").fill("Ivory");
    await tap(page, "Invite a friend");
    const peer = await browser.newContext({ viewport: { width: 320, height: 730 }, hasTouch: true });
    try {
      const visitor = await peer.newPage();
      await visitor.goto(await page.getByRole("textbox", { name: "Invite link" }).inputValue());
      await visitor.getByLabel("Display name").fill("Onyx");
      const joined = receive(visitor, url("api/board/join"), "POST");
      await tap(visitor, "Join table");
      const table = await projected(await joined);
      expect(table.position?.turn).not.toBe(table.seat);
      await expect(state(visitor)).toHaveText("Ivory’s turn");
      await visitor.getByRole("link", { name: "‹ All games", exact: true }).tap();
      await expect(visitor).toHaveURL(url());
      const resumed = receive(visitor, url("api/board/resume?game=chess"), "GET");
      await visitor.getByRole("link", { name: "Set up Chess" }).tap();
      expect(await (await resumed).json()).toEqual({ tableId: table.id });
      await expect(state(visitor)).toHaveText("Ivory’s turn");
      await expect(visitor.getByRole("button", { name: "Leave table", exact: true })).toBeEnabled();
      await tap(visitor, "Resign");
      const dialog = visitor.getByRole("dialog", { name: "Resign?" });
      await expect(dialog).toHaveAccessibleDescription(/records a loss/);
      await visitor.screenshot({ path: info.outputPath("resign-dialog-320.png") });
      const sent = receive(visitor, url(`api/board/tables/${table.id}/resign`), "POST");
      await dialog.getByRole("button", { name: "Resign" }).tap();
      const response = await sent;
      expect(response.request().postDataJSON()).toEqual({ revision: table.revision });
      expect(await projected(response)).toMatchObject({
        status: "finished", result: { cause: "resignation", loserSeat: table.seat, winnerSeat: table.position!.turn },
      });
      await expect(state(visitor)).toHaveText("Ivory wins.");
      await expect(visitor.getByText("You resigned.", { exact: true })).toBeVisible();
      await expect(state(page)).toHaveText("You won.");
      await expect(page.getByText("Onyx resigned.", { exact: true })).toBeVisible();
      await visitor.reload();
      await expect(visitor.getByRole("button", { name: "Invite a friend" })).toBeEnabled();
    } finally { await peer.close(); }
  });
});
