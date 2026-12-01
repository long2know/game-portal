import { expect, test } from "@playwright/test";
import type { Locator, Page, Response } from "@playwright/test";
import type { ConquestAction, ConquestPosition } from "../src/portal/games/conquest";
import type { MultiplayerTable } from "../src/portal/games/multiplayer";
import { fitsPhone, receive } from "./portal-support";

type Table = MultiplayerTable<ConquestPosition>;
type Game = Table & { position: ConquestPosition };
const table = (page: Page) => page.getByRole("region", { name: "Conquest playing area" });
const button = (root: Page | Locator, name: string | RegExp) => root.getByRole("button", { name, exact: true });
const picker = (root: Page | Locator, name: string) => root.getByRole("combobox", { name, exact: true });
const lobby = (page: Page) => page.getByRole("dialog", { name: "Online lobby" });
const site = (game: Game, id: number) => game.position.territories.find(territory => territory.id === id)!;
const mark = (root: Locator, id: number) => root.locator(`.cq-site[data-site="${id}"]`);

async function snapshot(response: Response): Promise<Game> {
  expect(response.ok(), `${response.request().method()} ${response.url()}: ${response.status()}`).toBe(true);
  const game: Table = await response.json();
  expect(game.position).not.toBeNull();
  return game as Game;
}

async function order(page: Page, endpoint: string, prior: Game, action: ConquestAction, label: string, keyboard = false) {
  const attempt = receive(page, `${endpoint}/actions`, "POST");
  const control = button(table(page), label);
  if (keyboard) await control.press("Enter");
  else await control.tap();
  const response = await attempt;
  expect(response.request().postDataJSON()).toEqual({ revision: prior.revision, action });
  const game = await snapshot(response);
  expect(game.id).toBe(prior.id);
  expect(game.revision).toBe(prior.revision + 1);
  return game;
}

async function optIn(page: Page, name: string) {
  await button(page, /^Online lobby/).tap();
  const panel = lobby(page);
  const availability = panel.getByRole("switch", { name: "Available to play" });
  await expect(availability).toBeEnabled();
  await panel.getByRole("textbox", { name: "Display name" }).fill(name);
  await button(panel, "Save name").tap();
  await expect(panel.getByText("Display name saved.")).toBeVisible();
  await availability.press("Space");
  await expect(availability).toBeChecked();
  await button(panel, "Close").tap();
}

test.beforeEach(({ baseURL }) => {
  test.skip(!baseURL || !/^\/(?:game-)?portal\/$/.test(new URL(baseURL).pathname), "Requires the mounted portal server.");
});

test("Conquest plays committed dice on the 320px chart and reopens the exact bot save", async ({ page, baseURL, request }, info) => {
  const url = (path = "") => new URL(path, baseURL).href;
  const gameUrl = url("conquest/");
  const bare = await request.get(url("conquest?from=bookmark"), { maxRedirects: 0 });
  expect(bare.status()).toBe(308);
  expect(bare.headers().location).toBe(`${new URL(gameUrl).pathname}?from=bookmark`);
  expect((await request.get(url("conquest/private-table/"))).status()).toBe(404);
  const chartModule = page.waitForResponse(response => /\/assets\/conquest-[\w-]+\.js$/.test(response.url()));
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(url());
  await page.getByRole("link", { name: "Set up Conquest", exact: true }).tap();
  await expect(page).toHaveURL(gameUrl);
  expect((await chartModule).ok()).toBe(true);
  const players = picker(page, "Players");
  await expect(players).toHaveValue("3");
  await expect(players.locator("option")).toHaveText(["2 players", "3 players", "4 players", "5 players", "6 players"]);
  const guide = page.getByText("How to play Conquest", { exact: true });
  await guide.tap();
  await expect(page.getByText(/the defender wins ties/)).toBeVisible();
  await guide.tap();

  const started = receive(page, url("api/conquest/tables"), "POST");
  await button(page, "Play with bots").tap();
  const creation = await started;
  expect(creation.request().postDataJSON()).toEqual({ players: 3, bots: true });
  let game = await snapshot(creation);
  const endpoint = url(`api/conquest/tables/${game.id}`);
  const root = table(page);
  expect(game.seats.map(({ bot, occupied }) => [bot, occupied])).toEqual([[false, true], [true, true], [true, true]]);
  expect(game.position).toMatchObject({ phase: "deploy", turn: 1, turnSeat: game.seat });
  await expect(root.getByRole("heading", { name: "Your turn" })).toBeVisible();
  await expect(root.locator(".cq-site")).toHaveCount(24);
  await expect(root.locator(".cq-land")).toHaveCount(6);
  const edges = game.position.territories.flatMap(a => a.neighbors.filter(id => id > a.id).map(id => {
    const b = site(game, id);
    return [String(a.id), String(b.id), String(a.region !== b.region), String(a.x), String(a.y), String(b.x), String(b.y)];
  }));
  expect(await root.locator(".cq-route").evaluateAll(lines => lines.map(line =>
    ["data-from", "data-to", "data-sea", "x1", "y1", "x2", "y2"].map(attr => line.getAttribute(attr))))).toEqual(edges);

  const border = game.position.legalActions.deploy.flatMap(({ to, max }) => {
    const source = site(game, to);
    return source.neighbors.map(id => site(game, id)).filter(enemy => enemy.seat !== game.seat)
      .map(enemy => ({ source, enemy, max }));
  }).sort((a, b) => a.enemy.troops - b.enemy.troops || b.source.troops - a.source.troops)[0]!;
  expect(border).toBeDefined();
  const lens = picker(root, "Chart view");
  const origin = mark(root, border.source.id);
  await lens.selectOption(String(border.source.region));
  await expect(origin.getByText(border.source.name, { exact: true })).toBeVisible();
  await expect(origin).toHaveAccessibleName(new RegExp(`${border.source.name}, Seat ${game.seat + 1} · You`));
  const hit = (await origin.boundingBox())!;
  expect(hit.width).toBeGreaterThanOrEqual(44);
  expect(hit.height).toBeGreaterThanOrEqual(44);
  await origin.tap();
  await expect(picker(root, "Deploy to")).toHaveValue(String(border.source.id));
  await button(root, "Use max").tap();
  const investment = root.getByRole("spinbutton", { name: "Troops to deploy" });
  await expect(investment).toHaveValue(String(border.max));
  game = await order(page, endpoint, game, { kind: "deploy", to: border.source.id, count: border.max }, "Deploy troops");
  expect(site(game, border.source.id).troops).toBe(border.source.troops + border.max);
  expect(game.position.phase).toBe("attack");
  await lens.selectOption("");
  await fitsPhone(page);
  await root.locator(".cq-atlas").screenshot({ path: info.outputPath("conquest-chart-320.png") });

  let occupied = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const attack = game.position.legalActions.attacks.find(route => route.from === border.source.id && route.to === border.enemy.id);
    if (!attack && attempt > 0) break;
    expect(attack).toBeDefined();
    const { from, to, max } = attack!;
    const fromSelect = picker(root, "From");
    const toSelect = picker(root, "To");
    await expect(toSelect).toBeHidden();
    await fromSelect.selectOption(String(from));
    await toSelect.selectOption(String(to));
    const dice = root.getByRole("spinbutton", { name: "Attack dice" });
    await dice.fill(String(max + 1));
    await expect(button(root, "Roll attack dice")).toBeDisabled();
    await dice.fill(String(max));
    game = await order(page, endpoint, game, { kind: "attack", from, to, count: max }, "Roll attack dice", true);
    const battle = game.position.recentBattles.at(-1)!;
    expect(battle).toMatchObject({ turn: 1, from, to, attackerSeat: game.seat, defenderSeat: border.enemy.seat });
    expect(battle.attackDice).toHaveLength(max);
    expect([...battle.attackDice, ...battle.defenseDice].every(face => Number.isInteger(face) && face >= 1 && face <= 6)).toBe(true);
    const last = root.getByRole("region", { name: "Last battle" });
    await expect(last.getByText("Last battle · Turn 1")).toBeVisible();
    await expect(last.locator(".cq-die")).toHaveText([...battle.attackDice, ...battle.defenseDice].map(String));
    await expect(last.locator(".cq-sum")).toHaveText([battle.attackDice, battle.defenseDice].map(faces => `Σ ${faces.reduce((a, b) => a + b)}`));
    await expect(last.locator(".cq-loss")).toHaveText([`${battle.attackerLosses} lost`, `${battle.defenderLosses} lost`]);
    if (!battle.captured) continue;

    expect(game.position.phase).toBe("occupy");
    const choice = game.position.legalActions.occupy!;
    expect(choice).toMatchObject({ from, to });
    await expect(last.getByText(`Captured: ${border.enemy.name}`, { exact: true })).toBeVisible();
    await expect(root.getByText(/troops must move in before attacks resume/i)).toBeVisible();
    await expect(button(root, "End attack")).toBeHidden();
    const count = Math.min(2, choice.max);
    await root.getByRole("spinbutton", { name: "Troops to move" }).fill(String(count));
    game = await order(page, endpoint, game, { kind: "occupy", count }, "Occupy territory", true);
    expect(site(game, to)).toMatchObject({ seat: game.seat, troops: count });
    expect(site(game, from).troops).toBeGreaterThanOrEqual(1);
    occupied = true;
    break;
  }
  info.annotations.push({ type: "Live occupation", description: occupied ? "A capture required a committed troop move." : "These server dice did not capture." });
  game = await order(page, endpoint, game, { kind: "endAttack" }, "End attack");
  const fortify = game.position.legalActions.fortifies[0];
  if (fortify) {
    await picker(root, "From").selectOption(String(fortify.from));
    await picker(root, "To").selectOption(String(fortify.to));
    game = await order(page, endpoint, game, { kind: "fortify", from: fortify.from, to: fortify.to, count: 1 }, "Fortify and end turn");
  } else {
    game = await order(page, endpoint, game, { kind: "endTurn" }, "Pass fortify");
  }
  expect(game.position).toMatchObject({ turn: 4, turnSeat: game.seat, phase: "deploy" });
  await expect(root.getByText("Turn 4 / 120 · Deploy reinforcements", { exact: true })).toBeVisible();
  await root.getByText(/^Battle log · /).tap();
  const history = game.position.recentBattles.slice(-16).reverse();
  await expect(root.locator(".cq-log-rows .cq-battle-route")).toHaveText(history.map(battle =>
    `${site(game, battle.from).name} → ${site(game, battle.to).name}`));
  await expect(root.locator(".cq-log-rows .cq-kicker")).toHaveText(history.map(battle => `Turn ${battle.turn}`));
  await page.setViewportSize({ width: 740, height: 320 });
  await fitsPhone(page);
  await root.locator(".cq-atlas").scrollIntoViewIfNeeded();
  await expect(root.locator(".cq-atlas")).toBeInViewport({ ratio: .85 });
  await root.locator(".cq-atlas").screenshot({ path: info.outputPath("conquest-chart-landscape.png") });

  const reload = receive(page, endpoint, "GET");
  await page.reload();
  expect(await snapshot(await reload)).toEqual(game);
  await expect(page).toHaveURL(gameUrl);
  await expect(mark(root, border.source.id).locator(".cq-site-troops")).toHaveText(String(site(game, border.source.id).troops));

  const allGames = page.getByRole("link", { name: "‹ All games", exact: true });
  await allGames.tap();
  const saved = receive(page, endpoint, "GET");
  await button(page, "Continue Conquest").tap();
  expect(await snapshot(await saved)).toEqual(game);
  await expect(page).toHaveURL(gameUrl);

  await allGames.tap();
  await button(page, "Start fresh: Conquest").tap();
  const confirm = page.getByRole("dialog", { name: "Start fresh?" });
  await expect(confirm.getByText(/previous table won’t be closed or changed/)).toBeVisible();
  const freshWrite = receive(page, url("api/conquest/tables"), "POST");
  const opened = page.waitForResponse(response => response.request().method() === "GET" &&
    response.url().startsWith(url("api/conquest/tables/")) && response.url() !== endpoint);
  await button(confirm, "Start fresh").tap();
  const freshResponse = await freshWrite;
  expect(freshResponse.request().postDataJSON()).toEqual({ players: 3, bots: true });
  expect(freshResponse.ok()).toBe(true);
  const fresh = await snapshot(await opened);
  expect(fresh.id).not.toBe(game.id);
  await expect(page).toHaveURL(gameUrl);
  expect(await (await page.request.get(endpoint)).json()).toEqual(game);

  const freshEndpoint = url(`api/conquest/tables/${fresh.id}`);
  const deploy = fresh.position.legalActions.deploy[0];
  const staleAction = { kind: "deploy", to: deploy.to, count: 1 } as const;
  await picker(root, "Deploy to").selectOption(String(deploy.to));
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let writes = 0;
  page.on("request", event => { if (event.url() === `${freshEndpoint}/actions` && event.method() === "POST") writes++; });
  await page.route(`${freshEndpoint}/actions`, async intercepted => {
    await pending;
    const response = await page.request.post(`${freshEndpoint}/actions`, {
      headers: { Origin: new URL(gameUrl).origin }, data: { revision: fresh.revision, action: staleAction },
    });
    expect(response.ok()).toBe(true);
    await intercepted.continue();
  }, { times: 1 });
  const stale = receive(page, `${freshEndpoint}/actions`, "POST");
  const submit = button(root, "Deploy troops");
  try {
    await submit.tap();
    await expect(submit).toBeDisabled();
    await submit.evaluate(control => (control as HTMLButtonElement).click());
  } finally { release(); }
  const staleReply = await stale;
  expect(staleReply.status()).toBe(409);
  expect(await staleReply.json()).toEqual({ error: { code: "stale_room" } });
  await expect(page.getByText(/table is up to date/i)).toBeVisible();
  expect(writes).toBe(1);
  await expect(picker(root, "Deploy to")).toHaveValue("");
  await expect(mark(root, deploy.to).locator(".cq-site-troops")).toHaveText(String(site(fresh, deploy.to).troops + 1));
});

test("Conquest accepts the exact private invitation and passes control to seat two", async ({ page, browser, baseURL }) => {
  const url = (path = "") => new URL(path, baseURL).href;
  const gameUrl = url("conquest/");
  const peer = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width: 320, height: 740 } });
  try {
    const second = await peer.newPage();
    await second.goto(url());
    await optIn(second, "Chart Reader");
    await page.goto(gameUrl);
    await optIn(page, "Chart Keeper");
    await picker(page, "Players").selectOption("2");
    const started = receive(page, url("api/conquest/tables"), "POST");
    await button(page, "Invite a friend").tap();
    const creation = await started;
    expect(creation.request().postDataJSON()).toEqual({ players: 2, bots: false });
    const waiting: Table = await creation.json();
    expect(waiting).toMatchObject({ status: "waiting", position: null });
    const endpoint = url(`api/conquest/tables/${waiting.id}`);
    await expect(page.getByText("Open seat 2", { exact: true })).toBeVisible();
    await button(page, "Invite players").tap();
    const guest = lobby(page).getByRole("list", { name: "Available guests" }).getByRole("listitem").filter({ hasText: "Chart Reader" });
    const sending = receive(page, url("api/social/invites"), "POST");
    await button(guest, "Invite").tap();
    const send = await sending;
    expect(send.ok()).toBe(true);
    expect(send.request().postDataJSON()).toEqual({ game: "conquest", tableId: waiting.id, playerId: expect.any(String) });
    await button(lobby(page), "Close").tap();

    await button(second, /^Online lobby/).tap();
    const incoming = lobby(second).getByRole("list", { name: "Incoming invites" }).getByRole("listitem").filter({ hasText: "Chart Keeper" });
    await expect(incoming).toContainText("Conquest");
    const memberRead = receive(second, endpoint, "GET");
    const accepting = second.waitForResponse(response => /\/api\/social\/invites\/[^/]+\/accept$/.test(response.url()));
    await button(incoming, "Accept").tap();
    expect((await accepting).ok()).toBe(true);
    const joined = await snapshot(await memberRead);
    expect(joined).toMatchObject({ id: waiting.id, seat: 1, hostSeat: 0, status: "playing", invite: null });
    expect(joined.seats.map(({ occupied, bot }) => [occupied, bot])).toEqual([[true, false], [true, false]]);
    expect(joined.position.legalActions).toEqual({ deploy: [], attacks: [], occupy: null, fortifies: [], canEndAttack: false, canEndTurn: false });
    await expect(second).toHaveURL(gameUrl);
    await expect(table(second).getByRole("heading", { name: "Chart Keeper’s turn" })).toBeVisible();
    await expect(table(second).getByRole("heading", { name: "Orders" })).toBeHidden();

    await expect(table(page).getByRole("heading", { name: "Your turn" })).toBeVisible();
    const firstRead = await page.request.get(endpoint);
    expect(firstRead.ok()).toBe(true);
    const first: Game = await firstRead.json();
    const deploy = first.position.legalActions.deploy[0];
    await picker(table(page), "Deploy to").selectOption(String(deploy.to));
    await button(table(page), "Use max").tap();
    const stationed = await order(page, endpoint, first, { kind: "deploy", to: deploy.to, count: deploy.max }, "Deploy troops");
    const fortified = await order(page, endpoint, stationed, { kind: "endAttack" }, "End attack");
    const passed = await order(page, endpoint, fortified, { kind: "endTurn" }, "Pass fortify");
    expect(passed.position).toMatchObject({ turn: 2, turnSeat: 1 });
    await expect(table(second).getByRole("heading", { name: "Your turn" })).toBeVisible();
    const claim = passed.position.territories.find(territory => territory.seat === 1)!;
    await picker(table(second), "Deploy to").selectOption(String(claim.id));
    const committed = await order(second, endpoint, passed, { kind: "deploy", to: claim.id, count: 1 }, "Deploy troops", true);
    expect(site(committed, claim.id).troops).toBe(claim.troops + 1);
    const direct = receive(second, endpoint, "GET");
    await second.reload();
    expect(await snapshot(await direct)).toEqual(committed);
    await expect(second).toHaveURL(gameUrl);
    await fitsPhone(second);

    await expect(table(page).getByRole("heading", { name: "Chart Reader’s turn" })).toBeVisible();
    await expect(mark(table(page), claim.id).locator(".cq-site-troops")).toHaveText(String(claim.troops + 1));
    const leave = button(page, "Leave table");
    await leave.tap();
    const confirmation = page.getByRole("dialog", { name: "Leave table?" });
    await expect(confirmation).toContainText("A bot will take your seat.");
    await expect(confirmation).toContainText("Chart Reader will become the host.");
    const departure = receive(page, `${endpoint}/exit`, "POST");
    await button(confirmation, "Leave table").tap();
    const exited = await departure;
    expect(exited.ok()).toBe(true);
    expect(await exited.json()).toEqual({ revision: committed.revision + 1 });
    await expect(table(second).locator('.cq-seat[data-owner="0"]')).toContainText("Bot");
    await expect(table(second).locator('.cq-seat[data-owner="1"]')).toContainText("Host");
    expect((await page.request.get(endpoint)).status()).toBe(404);
  } finally {
    await peer.close();
  }
});
