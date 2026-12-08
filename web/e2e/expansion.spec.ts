import { expect, request as apiRequest, test } from "@playwright/test";
import type { Locator, Page, Response } from "@playwright/test";
import type { HoldemPublicPosition } from "../src/portal/games/holdem-table";
import type { HarborsAction, HarborsPosition } from "../src/portal/games/jade-harbors";

type Table<P> = {
  id: string; seat: number; revision: number; status: string; position: P; invite: string | null;
  seats: { seat: number; name: string; bot: boolean; occupied: boolean }[];
};
type Solo<P> = { variant: string; revision: number; position: P };
type Card = { rank: number; suit: number };
type BigTwoCard = Card & { id: number };
type BigTwo = {
  turnSeat: number | null; winnerSeat: number | null; seats: { seat: number; cardsRemaining: number }[];
  ownCards: BigTwoCard[]; legalMasks: number[]; canPass: boolean;
  lastPlay: { seat: number; cards: BigTwoCard[]; kind: string } | null;
};
type KoiCard = { id: number; month: number; kind: "bright" | "animal" | "ribbon" | "plain"; name: string };
type KoiPlay = { cardId: number; targetIds: number[] };
type KoiTurn = { seat: number; play: { card: KoiCard; captured: KoiCard[] }; draw: { card: KoiCard; captured: KoiCard[] } };
type KoiKoi = {
  phase: "hand" | "draw" | "decision" | "roundEnd" | "finished";
  turnSeat: number | null; dealerSeat: number; round: number; totalRounds: number;
  ownCards: KoiCard[]; field: KoiCard[]; stockCount: number; drawnCard: KoiCard | null;
  recentTurns?: KoiTurn[];
  seats: { seat: number; handCount: number; score: number; continued: boolean; yaku: { name: string; points: number }[]; captured: KoiCard[] }[];
  legalActions: { plays: KoiPlay[]; drawTargets: number[]; canScore: boolean; canContinue: boolean; canNextRound: boolean };
  result: { winnerSeat: number | null; points: number; basePoints: number; sevenPointBonus: boolean; opponentContinued: boolean; nextDealerSeat: number } | null;
  matchWinnerSeat: number | null;
};
type KoiAction = { kind: "play"; cardId: number; targetId?: number } | { kind: "takeDraw"; targetId: number }
  | { kind: "score" } | { kind: "continue" };
type Poker = HoldemPublicPosition & {
  actingSeat: number | null; smallBlindSeat: number; bigBlindSeat: number; ownCards: Card[];
  legalActions: { raise?: { minTo: number; maxTo: number }; canFold: boolean; canCheck: boolean; callAmount: number | null } | null;
  result: { reason: number; showdownHands: { seat: number; cards: Card[] }[] } | null; matchWinnerSeat: number | null;
};
type Klondike = {
  stockCount: number; moves: number; waste: { rank: number; suit: string } | null;
  tableau: { faceUp: boolean; rank?: number | null; suit?: string | null }[][];
  legalMoves: { from: string; to: string; count: number }[];
};
type Sudoku = { given: number[]; values: number[]; moves: number; conflicts: number[] };
type WordTile = { id: number; letter: string; points: number; blank: boolean };
type Words = {
  variant: "duel" | "classic" | "quick"; rows: number; columns: number; rackSize: number; exchangeLimit: number;
  rack: WordTile[]; turn: number; board: { row: number; column: number; tile: WordTile; seat: number; recent?: boolean }[];
  premiums: { row: number; column: number; kind: string }[];
  scores: number[]; rackSizes: number[]; bagCount: number; lastMove: string | null;
};

const routes = [
  ["holdem", "Texas Hold’em", "Set up Texas Hold’em", "poker/resume", "holdem", "Play a bot"],
  ["solitaire", "Solitaire", "Play Solitaire", "solo/solitaire", "solitaire", "Deal cards"],
  ["sudoku", "Sudoku", "Play Sudoku", "solo/sudoku", "sudoku", "Start puzzle"],
  ["word-tiles", "Jade Letters", "Set up Jade Letters", "words/resume", "words", "Play a bot"],
  ["farkle", "Farkle", "Set up Farkle", "farkle/resume", "farkle", "Play a bot"],
  ["backgammon", "Backgammon", "Set up Backgammon", "backgammon/resume", "backgammon", "Play a bot"],
  ["big-two", "Big Two", "Set up Big Two", "big-two/resume", "big-two", "Play with bots"],
  ["koi-koi", "Koi-Koi", "Set up Koi-Koi", "koi-koi/resume", "koi-koi", "Play a bot"],
  ["jade-harbors", "Jade Harbors", "Set up Jade Harbors", "jade-harbors/resume", "jade-harbors", "Play with bots"],
] as const;
const button = (page: Page | Locator, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const watch = (page: Page, url: string, method = "POST", timeout?: number) =>
  page.waitForResponse(response => response.url() === url && response.request().method() === method, { timeout });

async function body<T>(response: Response): Promise<T> {
  const raw = await response.text();
  expect(response.ok(), `${response.status()} on ${new URL(response.url()).pathname}: ${response.ok() ? "" : raw}`).toBe(true);
  return JSON.parse(raw) as T;
}

async function fits(page: Page) {
  const width = page.viewportSize()!.width;
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

async function targets(...controls: Locator[]) {
  for (const control of controls) {
    await expect(control).toBeVisible();
    const { width, height } = (await control.boundingBox())!;
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
  }
}

async function desktopCrop(page: Page, playArea: Locator, path: string) {
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 1366, height: 900 });
  await fits(page);
  await playArea.screenshot({ path });
  await page.setViewportSize(size);
}

const portrait = { width: 320, height: 730 };
const jadeLettersHeading = (page: Page) => page.getByRole("heading", { name: "Jade Letters", level: 1, exact: true });
const wordBoard = (page: Page) => page.getByRole("group", { name: "Jade Letters board", exact: true });
const wordRack = (page: Page) => page.getByRole("group", { name: "Your tile rack" });
const wordSquare = (board: Locator, row: number, column: number, columns: number) =>
  board.locator(`[data-word-index="${row * columns + column}"]`);
const wordTile = (rack: Locator, id: number) => rack.locator(`[data-tile="${id}"]`);
const shortWords = ["AM", "AN", "AS", "AT", "BE", "BY", "DO", "GO", "HE", "IF", "IN", "IS", "IT", "ME", "MY", "NO",
  "OF", "ON", "OR", "OX", "SO", "TO", "UP", "US", "WE"];

function openingWords(rack: WordTile[]) {
  return shortWords.flatMap(word => {
    const first = rack.find(tile => tile.letter === word[0]);
    const second = rack.find(tile => tile.letter === word[1]);
    return first && second ? [[first, second] as const] : [];
  });
}

function findWordLink(racks: [WordTile[], WordTile[]]) {
  for (const opening of openingWords(racks[0])) {
    for (const [offset, anchor] of opening.entries()) {
      for (const word of shortWords) {
        const above = word[1] === anchor.letter;
        if (!above && word[0] !== anchor.letter) continue;
        const tile = racks[1].find(tile => tile.letter === word[above ? 0 : 1]);
        if (tile) return { opening, reply: { row: above ? 6 : 8, column: 7 + offset, tile, word, anchor } };
      }
    }
  }
}

async function wordPan(board: Locator) {
  return board.evaluate(board => {
    const pan = board.closest(".word-board-pan")!;
    return {
      horizontal: pan.scrollWidth > pan.clientWidth, vertical: pan.scrollHeight > pan.clientHeight,
      centeredX: Math.abs(2 * pan.scrollLeft + pan.clientWidth - pan.scrollWidth) <= 2,
      centeredY: Math.abs(2 * pan.scrollTop + pan.clientHeight - pan.scrollHeight) <= 2,
    };
  });
}

async function tapWordSquare(page: Page, square: Locator) {
  await page.locator(".word-board-pan").scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await square.boundingBox())!;
  const center = { x: x + width / 2, y: y + height / 2 };
  expect(await square.evaluate((square, { x, y }) => square.contains(document.elementFromPoint(x, y)), center)).toBe(true);
  await page.touchscreen.tap(center.x, center.y);
}

const wordFixture = (position: Words) => ({
  id: `test-${position.variant}`, seat: 0, revision: 3, status: "playing", invite: null,
  seats: [{ seat: 0, name: "Bamboo", occupied: true }, { seat: 1, name: "Pine", occupied: true }],
  position: { status: "playing", winners: [], detail: null, ...position },
});

const pokerCards = (page: Page) => page.getByRole("group", { name: "Your cards", exact: true }).getByRole("img");
const suitNames = ["clubs", "diamonds", "hearts", "spades"];
const cardName = (rank: number, suit: string) => `${({ 1: "Ace", 11: "Jack", 12: "Queen", 13: "King", 14: "Ace" } as Record<number, string>)[rank] ?? rank} of ${suit}`;
const pokerTable = (page: Page) => page.getByRole("region", { name: "Hold’em table", exact: true });
const roomyPokerDesktop = { width: 1897, height: 1020 };

async function assertPokerLayout(page: Page, { seat: me, position }: Table<Poker>) {
  const table = pokerTable(page);
  const roster = table.getByRole("list", { name: "Seats and chip counts" });
  const seats = position.seats.length;
  await expect(roster.getByRole("listitem")).toHaveCount(seats);
  const community = table.getByRole("group", { name: "Community cards" });
  await expect(community.locator(":scope > *")).toHaveCount(5);
  await expect(roster.locator(`[data-seat="${position.buttonSeat}"]`).getByText("Dealer", { exact: true })).toBeVisible();
  await expect(roster.locator(`[data-seat="${position.smallBlindSeat}"] abbr[title="Small blind"]`)).toHaveText("SB");
  await expect(roster.locator(`[data-seat="${position.bigBlindSeat}"] abbr[title="Big blind"]`)).toHaveText("BB");
  for (const { seat, streetCommitted, dealtIn } of position.seats) {
    const chair = roster.locator(`[data-seat="${seat}"]`);
    const label = seat === me ? "You" : await chair.locator(".poker-seat-name").textContent();
    await expect(chair.locator(".poker-commitment")).toHaveCount(streetCommitted > 0 ? 1 : 0);
    if (streetCommitted) {
      await expect(chair.getByRole("group", { name: `${label}: ${streetCommitted} chips committed this street` }))
        .toHaveText(`In ${streetCommitted}`);
    }
    if (seats > 6 && seat !== me && !position.result?.showdownHands.some(hand => hand.seat === seat)) {
      await expect(chair.getByRole("img", { name: "Face-down card", exact: true })).toHaveCount(dealtIn ? 2 : 0);
      await expect(chair.getByRole("img")).toHaveCount(dealtIn ? 2 : 0);
    }
  }
  const layout = await table.evaluate((table, expanded) => {
    const box = (el: Element) => el.getBoundingClientRect();
    const center = (b: DOMRect) => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });
    const felt = table.querySelector(".poker-felt")!;
    const bounds = box(felt);
    const midpoint = center(bounds);
    const inside = (b: DOMRect) => b.left >= bounds.left - 1 && b.right <= bounds.right + 1 &&
      b.top >= bounds.top - 1 && b.bottom <= bounds.bottom + 1;
    const chipsOnFelt = [...table.querySelectorAll(".poker-commitment")].every(chip => {
      const plate = center(box(chip.closest(".poker-seat")!.querySelector(".poker-nameplate")!));
      const amount = box(chip);
      const c = center(amount);
      return inside(amount) && (c.x - plate.x) * (midpoint.x - plate.x) + (c.y - plate.y) * (midpoint.y - plate.y) > 0;
    });
    const placements = [...table.querySelectorAll<HTMLElement>(".poker-seat")].map(seat => {
      const c = center(box(seat.querySelector(".poker-nameplate")!));
      return { seat: Number(seat.dataset.seat), angle: Math.atan2(midpoint.x - c.x, c.y - midpoint.y), y: c.y };
    });
    const blocks = [...table.querySelectorAll(".poker-hand-caption, .poker-pot, .poker-community, .poker-nameplate, .poker-seat-cards, .poker-commitment")];
    if (expanded) blocks.push(...table.querySelectorAll(".poker-seat-marks > *"));
    const overlaps = blocks.flatMap((item, i) => blocks.slice(i + 1).flatMap(other => {
      const a = box(item), b = box(other);
      return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2 ? [[item.textContent || item.className, other.textContent || other.className]] : [];
    }));
    const stage = box(table.querySelector(".poker-stage")!);
    const clipped = expanded ? blocks.filter(item => {
      const { left, right, top, bottom } = box(item);
      return left < stage.left - 1 || right > stage.right + 1 || top < stage.top - 1 || bottom > stage.bottom + 1;
    }).map(item => item.textContent || item.className) : [];
    return {
      curved: getComputedStyle(felt).borderTopLeftRadius.includes("%"), chipsOnFelt, placements, overlaps,
      clipped, boardInside: [".poker-pot", ".poker-community"].every(selector => inside(box(table.querySelector(selector)!))),
    };
  }, seats > 6);
  expect(layout.curved && layout.chipsOnFelt && layout.boardInside, "pot, cards, and inward commitments stay on the curved felt").toBe(true);
  expect(layout.overlaps).toEqual([]);
  expect(layout.clipped).toEqual([]);
  expect(layout.placements.map(item => item.seat)).toEqual(Array.from({ length: seats }, (_, i) => (me + i) % seats));
  expect(layout.placements[0].y).toBeGreaterThan(Math.max(...layout.placements.slice(1).map(item => item.y)));
  const angles = layout.placements.slice(1).map(item => (item.angle + 2 * Math.PI) % (2 * Math.PI));
  expect(angles).toEqual([...angles].sort((a, b) => a - b));
}

const flowerHand = (page: Page) => page.getByRole("group", { name: "Your cards", exact: true });
const flowerField = (page: Page) => page.getByRole("group", { name: "Field cards", exact: true });
const flowerCard = (area: Locator, id: number) => area.locator(`[data-card-id="${id}"]`);
const flowerTable = (page: Page) => page.getByRole("region", { name: "Koi-Koi playing area" });
const recentKoi = (page: Page) => flowerTable(page).getByRole("region", { name: "Last turns" });
const flowerIds = (area: Locator) => area.locator("[data-card-id]").evaluateAll(cards => cards.map(card => Number(card.getAttribute("data-card-id"))));
const emptyFlowerActions = { plays: [], drawTargets: [], canScore: false, canContinue: false, canNextRound: false };
const flowerAction = (play: KoiPlay, target = play.targetIds[0]): KoiAction => ({
  kind: "play", cardId: play.cardId, ...(play.targetIds.length === 2 ? { targetId: target } : {}),
});
const harborsTable = (page: Page) => page.getByRole("region", { name: "Jade Harbors playing area" });
const noHarborsActions: HarborsPosition["legalActions"] = {
  canRoll: false, canEndTurn: false, piers: [], routes: [], upgrades: [], trades: [],
};
const harborsFixture = (): HarborsPosition => {
  const contents = [
    { x: 0, y: 0, resource: null, number: null }, { x: -1, y: -3, resource: 0, number: 6 },
    { x: 1, y: -3, resource: 1, number: 8 }, { x: 2, y: 0, resource: 2, number: 5 },
    { x: 1, y: 3, resource: 3, number: 9 }, { x: -1, y: 3, resource: 0, number: 4 },
    { x: -2, y: 0, resource: 1, number: 10 },
  ];
  const corners = [[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]];
  const nodes: HarborsPosition["nodes"] = [];
  const routes: HarborsPosition["routes"] = [];
  const tiles = contents.map((tile, index) => {
    const nodeIds = corners.map(([dx, dy]) => {
      const point = { x: tile.x + dx, y: tile.y + dy };
      const existing = nodes.find(node => node.x === point.x && node.y === point.y);
      if (existing) return existing.id;
      const id = 20 + nodes.length;
      nodes.push({ ...point, id, seat: null, level: 0 });
      return id;
    });
    for (const [i, a] of nodeIds.entries()) {
      const b = nodeIds[(i + 1) % nodeIds.length];
      if (!routes.some(route => route.a === a && route.b === b || route.a === b && route.b === a)) {
        routes.push({ id: 100 + routes.length, a, b, seat: null });
      }
    }
    return { ...tile, id: 12 + index, nodeIds };
  });
  return {
    phase: "placePier", turn: 0, turnSeat: 0, winnerSeat: null, lastRoll: null, ownResources: [0, 0, 0, 0],
    tiles, nodes, routes, seats: [0, 1, 2].map(seat => ({ seat, points: 0, resourceCount: 0 })), legalActions: noHarborsActions,
  };
};

async function showsFlowerTurn(page: Page, turn: KoiTurn) {
  const receipt = recentKoi(page).locator(`[data-seat="${turn.seat}"]`);
  for (const [label, { card, captured }] of [["Hand played", turn.play], ["Stock flipped", turn.draw]] as const) {
    const part = receipt.getByRole("group", { name: label, exact: true });
    await expect(part).toBeVisible();
    await expect(part).toContainText(captured.length ? `Took ${captured.length} from field` : "Left on field");
    const targets = part.getByRole("group", { name: "Field cards taken" });
    await expect.poll(() => flowerIds(targets)).toEqual(captured.map(item => item.id));
    await expect.poll(() => flowerIds(part)).toEqual([card.id, ...captured.map(item => item.id)]);
  }
}

async function watchFlowerInk(page: Page) {
  await page.addInitScript(() => {
    const prints: number[] = [];
    Object.defineProperty(window, "koiPrints", { value: prints });
    document.addEventListener("animationstart", event => {
      if (event.animationName !== "koi-ink-dry" || !(event.target instanceof HTMLElement)) return;
      prints.push(Number(event.target.closest<HTMLElement>("[data-card-id]")?.dataset.cardId));
    });
  });
  return () => page.evaluate(() => (window as unknown as { koiPrints: number[] }).koiPrints);
}

async function flowerRead(page: Page, endpoint: string): Promise<Table<KoiKoi>> {
  const response = await page.request.get(endpoint);
  expect(response.ok(), new URL(endpoint).pathname).toBe(true);
  return response.json();
}

async function flowerWrite(page: Page, endpoint: string, table: Table<KoiKoi>, action?: KoiAction): Promise<Table<KoiKoi>> {
  const response = await page.request.post(`${endpoint}/${action ? "actions" : "next"}`, {
    headers: { Origin: new URL(endpoint).origin },
    data: { revision: table.revision, ...(action ? { action } : {}) },
  });
  expect(response.ok(), `Koi-Koi ${action?.kind ?? "next"}: ${response.ok() ? "" : await response.text()}`).toBe(true);
  return response.json();
}

function flowerCandidate({ legalActions, ownCards, field }: KoiKoi): KoiAction | undefined {
  const value = (id: number) => {
    const card = [...ownCards, ...field].find(card => card.id === id);
    return id === 32 ? 8 : card?.kind === "bright" ? 5 : card?.kind === "ribbon" ? 3 : card?.kind === "animal" ? 2 : 1;
  };
  const choices = legalActions.plays.flatMap(play => (play.targetIds.length === 2 ? play.targetIds : [undefined]).map(target => ({
    weight: play.targetIds.length ? value(play.cardId) + (target === undefined
      ? play.targetIds.reduce((n, id) => n + value(id), 0) : value(target)) : -value(play.cardId),
    action: flowerAction(play, target),
  }))).sort((a, b) => b.weight - a.weight);
  if (choices.length) return choices[0].action;
  const draw = [...legalActions.drawTargets].sort((a, b) => value(b) - value(a))[0];
  if (draw !== undefined) return { kind: "takeDraw", targetId: draw };
}

test.describe("mounted Jade Court expansion", () => {
  test.beforeEach(async ({ baseURL, page }) => {
    test.skip(!baseURL || !/^\/(?:game-)?portal\/$/.test(new URL(baseURL).pathname), "Requires the mounted portal runtime.");
    await page.setViewportSize(portrait);
  });

  test("catalog links, canonical paths and lazy assets stay isolated", async ({ page, baseURL, request }) => {
    const url = (path = "") => new URL(path, baseURL).href;
    const mount = new URL(url()).pathname;
    const seen = new Set<string>();
    const errors: string[] = [];
    page.on("request", event => seen.add(new URL(event.url()).pathname));
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(url());
    await expect(page.getByRole("heading", { name: "Find your next move." })).toBeVisible();
    const featureAssets = () => [...seen].filter(path =>
      /\/assets\/(?:holdem|solitaire|sudoku|words|farkle|backgammon|big-two|koi-koi|koi-deck|koi-felt|nonograms|jade-harbors|multiplayer|solo|cards|shared|room)-/.test(path));
    expect(featureAssets()).toEqual([]);
    for (const [route, name, linkName, api, chunk, entry] of routes) {
      const bare = await request.get(url(`${route}?from=bookmark`), { maxRedirects: 0 });
      expect(bare.status()).toBe(308);
      expect(bare.headers().location).toBe(`${mount}${route}/?from=bookmark`);
      seen.clear();
      const opened = watch(page, url(`api/${api}`), "GET");
      const card = page.getByRole("link", { name: linkName, exact: true });
      await expect(card).toHaveAttribute("href", `${mount}${route}/`);
      await expect(card.getByRole("heading", { name, exact: true })).toBeVisible();
      await card.tap();
      await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
      await expect(page).toHaveTitle(`${name} · Jade Court`);
      expect((await opened).ok()).toBe(true);
      await expect(button(page, entry)).toBeEnabled();
      await targets(button(page, entry));
      await fits(page);
      expect(featureAssets()).toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`/assets/${chunk}-[\\w-]+\\.js$`))]));
      expect(featureAssets().filter(path => routes.some(([, , , , other]) =>
        other !== chunk && path.includes(`/assets/${other}-`)))).toEqual([]);
      expect([...seen].filter(path => !path.startsWith(mount))).toEqual([]);
      await page.getByRole("link", { name: "‹ All games", exact: true }).tap();
      await expect(page).toHaveURL(url());
    }
    expect(errors).toEqual([]);
  });

  test("Jade Harbors projected fixture distinguishes supplies and dice and confirms exact legal targets", async ({ page, baseURL }, info) => {
    const url = (path = "") => new URL(path, baseURL).href;
    const id = "b".repeat(32);
    const endpoint = url(`api/jade-harbors/tables/${id}`);
    const opening = harborsFixture();
    const [first, site] = opening.tiles[1].nodeIds;
    const routes = opening.routes.filter(({ a, b }) => a === site || b === site);
    const route = routes.at(-1)!;
    const pier = opening.nodes.map(node => node.id === site ? { ...node, seat: 0, level: 1 } : node);
    const withRoute = opening.routes.map(edge => edge.id === route.id ? { ...edge, seat: 0 } : edge);
    const phases: HarborsPosition[] = [
      { ...opening, legalActions: { ...noHarborsActions, piers: [first, site] } },
      { ...opening, phase: "placeRoute", nodes: pier, legalActions: { ...noHarborsActions, routes: routes.map(({ id }) => id) } },
      { ...opening, phase: "roll", turn: 1, nodes: pier, routes: withRoute, legalActions: { ...noHarborsActions, canRoll: true } },
      { ...opening, phase: "build", turn: 1, nodes: pier, routes: withRoute, lastRoll: [3, 4], ownResources: [3, 1, 1, 2],
        seats: [{ seat: 0, points: 1, resourceCount: 7 }, { seat: 1, points: 2, resourceCount: 2 }, { seat: 2, points: 2, resourceCount: 4 }],
        legalActions: { ...noHarborsActions, piers: [first], routes: [routes[0].id], upgrades: [site],
          canEndTurn: true, trades: [{ give: 0, take: 3, cost: 2 }] } },
    ];
    const raised: HarborsPosition = {
      ...phases[3], nodes: pier.map(node => node.id === site ? { ...node, level: 2 } : node), ownResources: [3, 1, 0, 0],
      seats: [{ seat: 0, points: 2, resourceCount: 4 }, ...phases[3].seats.slice(1)],
      legalActions: { ...noHarborsActions, canEndTurn: true, trades: [{ give: 0, take: 3, cost: 2 }] },
    };
    phases.push(raised, { ...raised, phase: "roll", turnSeat: 1, turn: 2, legalActions: noHarborsActions });
    const submitted: unknown[] = [];
    const snapshot = () => ({
      id, revision: 6 + submitted.length, status: "playing", seat: 0, invite: null, position: phases[submitted.length],
      seats: [{ seat: 0, name: "Guest", occupied: true }, { seat: 1, name: "Cedar", occupied: true, bot: true },
        { seat: 2, name: "Reed", occupied: true, bot: true }],
    });
    // The projected snapshots are controlled; the mounted shell, art, guest session and inputs are the real UI.
    await page.route(url("jade-harbors/"), async request => request.fulfill({ response: await request.fetch({ url: url() }) }));
    await page.route(url("api/jade-harbors/resume"), request => request.fulfill({ json: { tableId: id } }));
    await page.route(endpoint, request => request.fulfill({ json: snapshot() }));
    await page.route(`${endpoint}/actions`, request => {
      submitted.push(request.request().postDataJSON());
      return submitted.length === 5 ? request.fulfill({ status: 409, json: { error: { code: "stale_room" } } }) :
        request.fulfill({ json: snapshot() });
    });
    await page.goto(url("jade-harbors/"));
    const table = harborsTable(page);
    const chart = table.locator(".jh-chart");
    const picker = table.getByRole("combobox");
    const boardChoice = (kind: string, value: number) => chart.locator(`[data-kind="${kind}"][data-target="${value}"] ellipse`);
    const status = table.locator(".jh-phase");
    await expect(status).toHaveText("Your turn · place a free pier");
    await expect(table.getByRole("group", { name: "No roll yet" })).toBeVisible();
    const viewBox = await chart.getAttribute("viewBox");
    await expect(chart.locator(".jh-terrain")).toHaveCount(opening.tiles.length);
    await expect(chart.locator(".jh-terrain-name")).toHaveText(["Basin", "Timber", "Clay", "Grain", "Stone", "Timber", "Clay"]);
    await expect(chart.locator(".jh-terrain-number")).toHaveText(["6", "8", "5", "9", "4", "10"]);
    const ledger = table.getByText("Read the map", { exact: true });
    await targets(ledger, picker, button(table, "Build pier"));
    await ledger.focus();
    await page.keyboard.press("Enter");
    await expect(table.getByText(`Timber 6 · Sites ${opening.tiles[1].nodeIds.join(", ")}`, { exact: true })).toBeVisible();
    await expect(table.getByText("Nothing built yet.", { exact: true })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(chart.locator("[data-kind=buildPier]")).toHaveCount(2);
    await expect(picker.locator("option")).toHaveCount(3);
    await expect(button(table, "Build pier")).toBeDisabled();
    await boardChoice("buildPier", site).tap();
    await expect(picker).toHaveValue(String(site));
    await expect(chart.locator(`[data-target="${site}"][data-picked]`)).toBeVisible();
    expect(submitted).toEqual([]);
    await button(table, "Build pier").press("Enter");
    await expect(status).toHaveText("Your turn · connect a free route");
    await expect(picker).toHaveAccessibleName("Choose a route");
    await expect(picker).toBeFocused();
    await expect(picker).toHaveValue("");
    await expect(chart.locator(`[data-site="${site}"][data-level="1"][data-owner="0"]`)).toBeVisible();
    await picker.selectOption(String(route.id));
    await expect(chart.locator(`[data-target="${route.id}"][data-picked]`)).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(button(table, "Build route")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(status).toHaveText("Your turn · roll the dice");
    await expect(chart.locator(`[data-route="${route.id}"][data-owner="0"]`)).toBeVisible();
    await expect(button(table, "Roll dice")).toBeFocused();
    await button(table, "Roll dice").tap();
    await expect(status).toHaveText("Your turn · build, trade, or end turn");
    await expect(table.getByRole("group", { name: "Last roll: 3 plus 4 equals 7" })).toBeVisible();
    await expect(table.locator(".jh-die")).toHaveText(["3", "4"]);
    await expect(table.getByText("Market rate this turn: 2 for 1.")).toBeVisible();
    const scores = table.getByRole("list", { name: "Seats, points and supply totals" });
    await expect(scores.getByRole("listitem").filter({ hasText: "Cedar" })).toHaveText(/2 points.*2 supplies/);
    await expect(scores.locator("[data-acting]")).toContainText("You");
    const hand = table.getByRole("list", { name: "Your supplies" }).getByRole("listitem");
    await expect(hand).toHaveText([/Timber\s*3/, /Clay\s*1/, /Grain\s*1/, /Stone\s*2/]);
    await expect(hand.locator("svg path")).toHaveCount(4);
    await button(table, "Warehouse").tap();
    await expect(picker).toHaveAccessibleName("Choose a pier to upgrade");
    await picker.selectOption(String(site));
    await picker.press("Escape");
    await expect(picker).toBeFocused();
    await expect(picker).toHaveValue("");
    await expect(button(table, "Raise warehouse")).toBeDisabled();
    await boardChoice("upgrade", site).tap();
    for (const viewport of [portrait, { width: 740, height: 320 }, { width: 820, height: 900 }, { width: 1366, height: 900 }]) {
      await page.setViewportSize(viewport);
      await fits(page);
      await targets(picker, button(table, "Raise warehouse"), button(table, "End turn"));
      await expect(chart).toHaveAttribute("viewBox", viewBox!);
    }
    await table.screenshot({ path: info.outputPath("harbors-fixture-desktop.png") });
    await page.setViewportSize(portrait);
    await table.screenshot({ path: info.outputPath("harbors-fixture-320.png") });
    await button(table, "Raise warehouse").tap();
    await expect(chart.locator(`[data-site="${site}"][data-level="2"][data-owner="0"]`)).toBeVisible();
    await expect(hand).toHaveText([/Timber\s*3/, /Clay\s*1/, /Grain\s*0/, /Stone\s*0/]);
    await button(table, "Market").tap();
    await expect(picker.locator("option")).toHaveText(["Select an option…", "2 Timber → 1 Stone"]);
    await picker.selectOption("0:3");
    await button(table, "Make trade").press("Enter");
    await expect(status).toHaveText("Cedar’s turn · roll the dice");
    await expect(status).toBeFocused();
    await expect(page.getByText("The table is up to date. Check the latest play before trying again.")).toBeVisible();
    await expect(table.getByRole("group", { name: "Last roll: 3 plus 4 equals 7" })).toBeVisible();
    await expect(table.getByText("Market rate this turn: 2 for 1.")).not.toBeVisible();
    await expect(picker).not.toBeVisible();
    expect(submitted).toEqual([
      { revision: 6, action: { kind: "buildPier", target: site } },
      { revision: 7, action: { kind: "buildRoute", target: route.id } },
      { revision: 8, action: { kind: "roll" } },
      { revision: 9, action: { kind: "upgrade", target: site } },
      { revision: 10, action: { kind: "trade", give: 0, take: 3 } },
    ]);
  });

  test("Jade Harbors starts three seats with bots, commits setup and a roll, then opens the exact save", async ({ page, baseURL }, info) => {
    const url = (path = "") => new URL(path, baseURL).href;
    await page.goto(url());
    await page.getByRole("link", { name: "Set up Jade Harbors", exact: true }).tap();
    await expect(page).toHaveURL(url("jade-harbors/"));
    const creation = watch(page, url("api/jade-harbors/tables"));
    await button(page, "Play with bots").tap();
    const created = await creation;
    expect(created.request().postDataJSON()).toEqual({ players: 3, bots: true });
    let game = await body<Table<HarborsPosition>>(created);
    expect(game.seats.map(({ bot, occupied }) => [bot, occupied])).toEqual([[false, true], [true, true], [true, true]]);
    expect(game.position.lastRoll).toBeNull();
    const table = harborsTable(page);
    const endpoint = url(`api/jade-harbors/tables/${game.id}`);
    const played: string[] = [];
    async function move(action: HarborsAction, label: string) {
      const revision = game.revision;
      const attempt = watch(page, `${endpoint}/actions`);
      await button(table, label).tap();
      const response = await attempt;
      expect(response.request().postDataJSON()).toEqual({ revision, action });
      game = await body<Table<HarborsPosition>>(response);
      expect(game.revision).toBeGreaterThan(revision);
      played.push(action.kind);
    }
    for (let i = 0; i < 4; i++) {
      const { phase, turnSeat, legalActions } = game.position;
      expect(turnSeat).toBe(game.seat);
      const pier = phase === "placePier";
      expect(phase).toBe(i % 2 === 0 ? "placePier" : "placeRoute");
      const target = (pier ? legalActions.piers : legalActions.routes)[0];
      expect(target).toBeDefined();
      await table.getByRole("combobox").selectOption(String(target));
      await move({ kind: pier ? "buildPier" : "buildRoute", target }, pier ? "Build pier" : "Build route");
      const owned = pier ? game.position.nodes : game.position.routes;
      expect(owned.find(piece => piece.id === target)?.seat).toBe(game.seat);
    }
    expect(played).toEqual(["buildPier", "buildRoute", "buildPier", "buildRoute"]);
    expect(game.position.phase).toBe("roll");
    expect(game.position.ownResources.reduce((sum, count) => sum + count, 0)).toBeGreaterThan(0);
    await move({ kind: "roll" }, "Roll dice");
    expect(game.position.phase).toBe("build");
    const dice = game.position.lastRoll!;
    expect(dice).toHaveLength(2);
    expect(dice.every(face => Number.isInteger(face) && face >= 1 && face <= 6)).toBe(true);
    await expect(table.locator(".jh-die")).toHaveText(dice.map(String));
    await expect(table.locator(".jh-terrain")).toHaveCount(game.position.tiles.length);
    await expect(table.locator(".jh-site[data-level='1'][data-owner]")).toHaveCount(6);
    await expect(table.locator(".jh-link[data-owner]")).toHaveCount(6);
    const hand = table.getByRole("list", { name: "Your supplies" });
    await expect(hand.locator("strong")).toHaveText(game.position.ownResources.map(String));
    await fits(page);
    await table.screenshot({ path: info.outputPath("harbors-live-320.png") });
    await desktopCrop(page, table, info.outputPath("harbors-live-desktop.png"));
    await page.setViewportSize({ width: 740, height: 320 });
    await fits(page);
    await targets(button(table, "End turn"), table.getByText("Read the map", { exact: true }));
    await table.locator(".jh-board").evaluate(node => node.scrollIntoView({ block: "start" }));
    await expect(button(table, "End turn")).toBeInViewport({ ratio: 1 });
    await expect(table.locator(".jh-chart")).toBeInViewport({ ratio: .75 });
    await table.screenshot({ path: info.outputPath("harbors-live-740x320.png") });
    const resumed = watch(page, endpoint, "GET");
    await page.reload();
    expect(await body<Table<HarborsPosition>>(await resumed)).toEqual(game);
    await expect(table.locator(".jh-die")).toHaveText(dice.map(String));
    await page.getByRole("link", { name: "‹ All games", exact: true }).tap();
    const save = watch(page, endpoint, "GET");
    await button(page, "Continue Jade Harbors").tap();
    expect(await body<Table<HarborsPosition>>(await save)).toEqual(game);
    await expect(page).toHaveURL(url("jade-harbors/"));
    await expect(hand.locator("strong")).toHaveText(game.position.ownResources.map(String));
    await move({ kind: "endTurn" }, "End turn");
    expect(game.position.turnSeat).toBe(game.seat);
    expect(game.position.turn).toBe(4);
    await expect(button(table, "Roll dice")).toBeEnabled();
  });

  test("Jade Harbors admits a share guest and a private invite guest to the exact three-human table", async ({ page, playwright, request, baseURL }, info) => {
    const url = (path = "") => new URL(path, baseURL).href;
    const gameUrl = url("jade-harbors/");
    const hostName = `Harbor ${info.project.name}`;
    const recipientName = `Mooring ${info.project.name}`;
    const headers = { Origin: new URL(gameUrl).origin };
    const peer = await playwright.request.newContext({ extraHTTPHeaders: headers });
    const online = page.getByRole("button", { name: /^Online lobby/ });
    const panel = page.getByRole("dialog", { name: "Online lobby" });
    try {
      await page.goto(gameUrl);
      await online.tap();
      await panel.getByRole("textbox", { name: "Display name" }).fill(hostName);
      await button(panel, "Save name").tap();
      await expect(panel.getByText("Display name saved.")).toBeVisible();
      const availability = panel.getByRole("switch", { name: "Available to play" });
      await expect(availability).toBeEnabled();
      await availability.focus();
      await page.keyboard.press("Space");
      await expect(availability).toBeChecked();
      await page.keyboard.press("Escape");
      await expect(panel).not.toBeVisible();
      const creation = watch(page, url("api/jade-harbors/tables"));
      await button(page, "Invite friends").tap();
      const created = await creation;
      expect(created.request().postDataJSON()).toEqual({ players: 3, bots: false });
      const waiting = await body<Table<HarborsPosition>>(created);
      expect(waiting.position).toBeNull();
      await expect(page.getByText("Open seat 3")).toBeVisible();
      const invitation = new URL(await page.getByRole("textbox", { name: "Invite link" }).inputValue());
      expect(invitation.pathname).toBe(new URL(gameUrl).pathname);
      expect(invitation.origin).toBe(headers.Origin);
      const code = new URLSearchParams(invitation.hash.slice(1)).get("invite");
      expect(code).toBeTruthy();
      expect((await request.post(url("api/guest"), { headers, data: {} })).ok()).toBe(true);
      const join = await request.post(url("api/jade-harbors/join"), { headers, data: { invite: code } });
      expect(join.ok()).toBe(true);
      const second: Table<HarborsPosition> = await join.json();
      expect(second.id).toBe(waiting.id);
      expect(second.position).toBeNull();
      expect(second.seats[2].occupied).toBe(false);

      expect((await peer.post(url("api/guest"), { data: {} })).ok()).toBe(true);
      expect((await peer.patch(url("api/profile"), { data: { displayName: recipientName } })).ok()).toBe(true);
      const presence = await peer.post(url("api/social/presence"), {
        data: { tabId: "harbors-invite-test", active: true, busy: false, available: true },
      });
      expect(presence.ok()).toBe(true);
      await button(page, "Invite players").tap();
      const invite = watch(page, url("api/social/invites"));
      await button(panel.getByRole("list", { name: "Available guests" }).getByRole("listitem")
        .filter({ hasText: recipientName }), "Invite").tap();
      const sent = await invite;
      expect(sent.request().postDataJSON()).toEqual({ game: "jade-harbors", tableId: waiting.id, playerId: expect.any(String) });
      expect(sent.ok()).toBe(true);
      // Reuse the browser page with the recipient's separate real guest cookie.
      const { cookies } = await peer.storageState();
      await page.goto("about:blank");
      await page.context().clearCookies();
      await page.context().addCookies(cookies);
      await page.goto(url());
      await online.tap();
      const incoming = panel.getByRole("list", { name: "Incoming invites" }).getByRole("listitem").filter({ hasText: hostName });
      await expect(incoming).toContainText("Jade Harbors");
      const endpoint = url(`api/jade-harbors/tables/${waiting.id}`);
      const readExact = watch(page, endpoint, "GET");
      await button(incoming, "Accept").tap();
      const exact = await body<Table<HarborsPosition>>(await readExact);
      expect(exact.id).toBe(waiting.id);
      expect(exact.seat).not.toBe(waiting.seat);
      expect(exact.seat).not.toBe(second.seat);
      expect(exact.seats.map(({ occupied, bot }) => [occupied, bot])).toEqual([[true, false], [true, false], [true, false]]);
      expect(exact.position.phase).toBe("placePier");
      expect(exact.position.legalActions.piers).toEqual([]);
      await expect(page).toHaveURL(gameUrl);
      await expect(harborsTable(page)).toBeVisible();
      await expect(harborsTable(page).getByRole("combobox")).not.toBeVisible();
      const restored = watch(page, endpoint, "GET");
      await page.reload();
      expect(await body<Table<HarborsPosition>>(await restored)).toEqual(exact);

      const readShare = await request.get(endpoint);
      expect(readShare.ok()).toBe(true);
      expect(await readShare.json()).toMatchObject({ id: exact.id, seat: second.seat, status: "playing" });
    } finally {
      await peer.dispose();
    }
  });

  test("Koi-Koi invites a second guest, matches a real month, and resumes only that guest’s hand", async ({ page, browser, baseURL }, info) => {
    const url = (path: string) => new URL(path, baseURL).href;
    const destination = url("koi-koi/");
    await page.goto(destination);
    await expect(page.locator(".koi-study .koi-card-art")).toHaveCount(3);
    await expect(page.locator(".koi-study")).toHaveCSS("background-image", /koi-felt-[\w-]+\.svg/);
    await targets(button(page, "Invite a friend"));
    await page.locator(".koi-study").screenshot({ path: info.outputPath("koi-koi-study-320.png") });
    const created = watch(page, url("api/koi-koi/tables"));
    await button(page, "Invite a friend").tap();
    const response = await created;
    expect(response.request().postDataJSON()).toEqual({ players: 2, bots: false });
    const waiting = await body<Table<KoiKoi>>(response);
    expect(waiting.position).toBeNull();
    await expect(button(page, "Invite players")).toBeEnabled();
    const invite = await page.getByRole("textbox", { name: "Invite link" }).inputValue();
    expect(new URL(invite).pathname).toBe(new URL(destination).pathname);
    expect(new URL(invite).hash).toMatch(/^#invite=.+$/);
    const peer = await browser.newContext({ viewport: portrait, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    const friend = await peer.newPage();
    try {
      await friend.goto(invite);
      await expect(friend.getByRole("heading", { name: "A friend saved you a seat.", exact: true })).toBeVisible();
      const joined = watch(friend, url("api/koi-koi/join"), "POST", 12_000);
      await button(friend, "Join table").tap();
      let table = await body<Table<KoiKoi>>(await joined);
      await expect(friend).toHaveURL(destination);
      expect(table.id).toBe(waiting.id);
      expect(table.seat).not.toBe(waiting.seat);
      const endpoint = url(`api/koi-koi/tables/${table.id}`);
      const players = [page, friend];
      let play: KoiPlay | undefined;
      for (let attempts = 0; attempts < 18; attempts++) {
        if (table.position.legalActions.canNextRound) {
          table = await flowerWrite(players[table.seat], endpoint, table);
          continue;
        }
        const turn = table.position.turnSeat!;
        expect([0, 1]).toContain(turn);
        if (table.seat !== turn) table = await flowerRead(players[turn], endpoint);
        const legal = table.position.legalActions;
        play = legal.plays.find(play => play.targetIds.length === 1) ?? legal.plays.find(play => play.targetIds.length > 0);
        if (play) break;
        const move = legal.canScore ? { kind: "score" } as const : flowerCandidate(table.position);
        expect(move, "a legal move before the first matching hand play").toBeDefined();
        table = await flowerWrite(players[turn], endpoint, table, move);
      }
      expect(play, "a real same-month capture").toBeDefined();
      const match = play!;
      const opened = players[table.seat];
      const opponent = players[1 - table.seat];
      const ink = await watchFlowerInk(opened);
      await opened.emulateMedia({ reducedMotion: "no-preference" });
      expect((await opened.request.patch(url("api/profile"), {
        headers: { Origin: new URL(destination).origin },
        data: { preferences: { sound: false, music: false, volume: .7, reducedMotion: true } },
      })).ok()).toBe(true);
      await opened.reload();
      await expect(opened.locator("html")).toHaveAttribute("data-reduced-motion", "true");
      const other = await flowerRead(opponent, endpoint);
      const tray = flowerHand(opened);
      await expect(tray.getByRole("button")).toHaveCount(table.position.ownCards.length);
      await expect(flowerHand(opponent).getByRole("button")).toHaveCount(other.position.ownCards.length);
      expect(await flowerIds(tray)).toEqual(table.position.ownCards.map(card => card.id));
      expect(await flowerIds(flowerHand(opponent))).toEqual(other.position.ownCards.map(card => card.id));
      expect(await flowerIds(flowerField(opened))).toEqual(table.position.field.map(card => card.id));
      await expect.poll(() => flowerIds(flowerField(opponent))).toEqual(table.position.field.map(card => card.id));
      const opponentVisible = await flowerIds(flowerTable(opponent));
      expect(opponentVisible.filter(id => table.position.ownCards.some(card => card.id === id))).toEqual([]);
      await expect(opponent.locator(`.koi-seat[data-seat="${table.seat}"]`)).toContainText(`${table.position.ownCards.length} in hand`);
      await fits(opened);
      await targets(...await tray.getByRole("button").all());
      await expect(tray.locator(".koi-face-top").first()).toBeVisible();
      await opened.screenshot({ path: info.outputPath("koi-koi-320-opening.png"), fullPage: true });
      await desktopCrop(opened, flowerTable(opened), info.outputPath("koi-koi-desktop.png"));
      await opened.setViewportSize({ width: 740, height: 320 });
      await fits(opened);
      await targets(...await tray.getByRole("button").all());
      await flowerTable(opened).scrollIntoViewIfNeeded();
      await expect(tray.getByRole("button").first()).toBeInViewport({ ratio: .9 });
      await expect(flowerField(opened).getByRole("button").first()).toBeInViewport({ ratio: .9 });
      await opened.screenshot({ path: info.outputPath("koi-koi-740x320.png") });
      await opened.setViewportSize(portrait);
      const chosen = flowerCard(tray, match.cardId);
      const submitted: KoiAction[] = [];
      opened.on("request", event => {
        if (event.url() === `${endpoint}/actions`) submitted.push(event.postDataJSON().action);
      });
      await chosen.tap();
      await expect(chosen).toHaveAttribute("aria-pressed", "true");
      const matches = flowerField(opened).locator("[data-match]");
      expect(await matches.evaluateAll(cards => cards.map(card => Number(card.getAttribute("data-card-id"))).sort((a, b) => a - b)))
        .toEqual([...match.targetIds].sort((a, b) => a - b));
      expect(submitted).toEqual([]);
      const send = watch(opened, `${endpoint}/actions`);
      if (match.targetIds.length === 2) {
        await expect(button(opened, "Capture match")).toBeHidden();
        const target = flowerCard(flowerField(opened), match.targetIds[0]);
        await targets(target);
        await target.tap();
      } else await button(opened, match.targetIds.length === 1 ? "Capture match" : "Capture all three").tap();
      const reply = await send;
      expect(reply.request().postDataJSON()).toEqual({ revision: table.revision, action: flowerAction(match) });
      const moved = await body<Table<KoiKoi>>(reply);
      let completed = moved;
      if (moved.position.phase === "draw") {
        expect(moved.position.recentTurns).toEqual(table.position.recentTurns);
        const [target] = moved.position.legalActions.drawTargets;
        const take = watch(opened, `${endpoint}/actions`);
        await flowerCard(flowerField(opened), target).tap();
        completed = await body<Table<KoiKoi>>(await take);
        const draw = completed.position.recentTurns?.find(turn => turn.seat === table.seat)?.draw;
        expect(draw?.card).toEqual(moved.position.drawnCard);
        expect(draw?.captured.map(card => card.id)).toEqual([target]);
      }
      const turn = completed.position.recentTurns?.find(turn => turn.seat === table.seat);
      const taken = match.targetIds.length === 2 ? match.targetIds.slice(0, 1) : match.targetIds;
      expect(turn?.play.card).toEqual(table.position.ownCards.find(card => card.id === match.cardId));
      expect(turn?.play.captured.map(card => card.id).sort((a, b) => a - b)).toEqual([...taken].sort((a, b) => a - b));
      const captured = completed.position.seats.find(seat => seat.seat === completed.seat)!.captured.map(card => card.id);
      expect(captured).toEqual(expect.arrayContaining([match.cardId, ...taken]));
      await expect(chosen).toHaveCount(0);
      await showsFlowerTurn(opened, turn!);
      await showsFlowerTurn(opponent, turn!);
      await expect(recentKoi(opened).getByRole("article", { name: "Your last turn" })).toContainText("You");
      await expect(recentKoi(opponent).locator(`[data-seat="${table.seat}"]`)).not.toHaveAccessibleName("Your last turn");
      expect(await ink()).toEqual([]);
      await fits(opened);
      await recentKoi(opened).screenshot({ path: info.outputPath("koi-koi-last-turns-320.png") });
      const publicTray = opponent.locator(".koi-trays summary").filter({ hasText: / · Captures/ });
      await expect(publicTray).toContainText(`· ${captured.length}`);
      await publicTray.tap();
      expect(await flowerIds(opponent.getByRole("group", { name: /Captured cards/ }))).toEqual(captured);
      await opponent.goto(url(""));
      const save = opponent.getByRole("button", { name: "Continue Koi-Koi", exact: true });
      await expect(save).toBeVisible();
      await expect(opponent.getByRole("button", { name: "Start fresh: Koi-Koi", exact: true })).toHaveCount(0);
      const savedSeat = watch(opponent, endpoint, "GET", 12_000);
      await save.tap();
      const resumed = await body<Table<KoiKoi>>(await savedSeat);
      expect(resumed).toMatchObject({ id: table.id, seat: other.seat });
      await expect(opponent).toHaveURL(destination);
      await expect(flowerHand(opponent).getByRole("button")).toHaveCount(resumed.position.ownCards.length);
      expect(await flowerIds(flowerHand(opponent))).toEqual(resumed.position.ownCards.map(card => card.id));
      await showsFlowerTurn(opponent, turn!);
    } finally { await peer.close(); }
  });

  test("Koi-Koi banks a real scoring set and makes the next round with the earned points", async ({ page, baseURL }) => {
    const url = (path: string) => new URL(path, baseURL).href;
    await page.goto(url("koi-koi/"));
    const created = watch(page, url("api/koi-koi/tables"));
    await button(page, "Play a bot").tap();
    let table = await body<Table<KoiKoi>>(await created);
    const endpoint = url(`api/koi-koi/tables/${table.id}`);
    for (let steps = 0; steps < 45 && !(table.position.legalActions.canScore && table.position.round < table.position.totalRounds); steps++) {
      const action = flowerCandidate(table.position);
      if (action) table = await flowerWrite(page, endpoint, table, action);
      else if (table.position.legalActions.canNextRound) table = await flowerWrite(page, endpoint, table);
      else break;
    }
    expect(table.position.legalActions.canScore, "a scoring turn in actual bot play").toBe(true);
    expect(table.position.round).toBeLessThan(table.position.totalRounds);
    await page.reload();
    const bank = button(page, "Bank points");
    await targets(bank);
    const koi = button(page, "Call Koi-Koi");
    if (table.position.legalActions.canContinue) await targets(koi);
    else await expect(koi).toHaveCount(0);
    const seat = table.position.seats.find(seat => seat.seat === table.seat)!;
    expect(seat.yaku.length).toBeGreaterThan(0);
    for (const set of seat.yaku) await expect(page.locator(".koi-decision")).toContainText(set.name);
    const scored = watch(page, `${endpoint}/actions`);
    await bank.focus();
    await page.keyboard.press("Enter");
    const scoring = await scored;
    expect(scoring.request().postDataJSON()).toEqual({ revision: table.revision, action: { kind: "score" } });
    const settled = await body<Table<KoiKoi>>(scoring);
    expect(settled.position.result?.winnerSeat).toBe(table.seat);
    const points = settled.position.result!.points;
    expect(points).toBeGreaterThan(0);
    await expect(page.getByRole("region", { name: "Round result" })).toContainText(`You banked ${points}`);
    await expect(page.locator(`.koi-seat[data-seat="${table.seat}"] .koi-seat-score strong`)).toHaveText(String(seat.score + points));
    const next = button(page, "Next round");
    await targets(next);
    await expect(next).toBeFocused();
    const dealt = watch(page, `${endpoint}/next`);
    await next.tap();
    const progress = await dealt;
    expect(progress.request().postDataJSON()).toEqual({ revision: settled.revision });
    const newRound = await body<Table<KoiKoi>>(progress);
    expect(newRound.id).toBe(table.id);
    expect(newRound.position.round).toBe(table.position.round + 1);
    expect(newRound.position.dealerSeat).toBe(settled.position.result!.nextDealerSeat);
    expect(newRound.position.seats.find(item => item.seat === table.seat)!.score).toBe(seat.score + points);
    await expect(page.getByText(`Round ${newRound.position.round} / ${newRound.position.totalRounds}`, { exact: true })).toBeVisible();
    await expect(page.locator(".koi-card[aria-pressed=true]")).toHaveCount(0);
    expect(newRound.position.recentTurns).toEqual([]);
    await expect(recentKoi(page).getByText("No completed turn this round.")).toBeVisible();
    await expect(recentKoi(page).getByRole("img")).toHaveCount(0);
  });

  test("Koi-Koi projected fixture exercises exact targets, focus, and a stacked Koi-Koi award", async ({ page, baseURL }, info) => {
    // Only the Koi-Koi snapshots are substituted; the built shell, assets and input code are the real app.
    const url = (path: string) => new URL(path, baseURL).href;
    await page.route(url("koi-koi/"), async route => route.fulfill({ response: await route.fetch({ url: url("") }) }));
    const sample = (id: number, kind: KoiCard["kind"], name: string): KoiCard => ({ id, month: Math.floor(id / 4) + 1, kind, name });
    const crane = sample(0, "bright", "Crane");
    const pineRibbon = sample(1, "ribbon", "Pine poem");
    const pinePlain = sample(2, "plain", "Pine");
    const cherry = sample(8, "bright", "Curtain");
    const geese = sample(29, "animal", "Geese");
    const moon = sample(28, "bright", "Moon");
    const cup = sample(32, "animal", "Cup");
    const pampas = sample(31, "plain", "Pampas grass");
    const boar = sample(24, "animal", "Boar");
    const clover = sample(25, "ribbon", "Bush Clover ribbon");
    const prior: KoiTurn = { seat: 1, play: { card: cherry, captured: [] }, draw: { card: boar, captured: [clover] } };
    const matched: KoiTurn = { seat: 0, play: { card: crane, captured: [pinePlain] }, draw: { card: geese, captured: [moon] } };
    const cherryPlain = sample(10, "plain", "Cherry");
    const phoenix = sample(44, "bright", "Phoenix");
    const reply: KoiTurn = { seat: 1, play: { card: cherryPlain, captured: [cherry] }, draw: { card: phoenix, captured: [] } };
    const otherField = [cherry, sample(12, "animal", "Cuckoo"), sample(13, "ribbon", "Wisteria ribbon"), sample(14, "plain", "Wisteria")];
    const ownCards = [crane, sample(4, "animal", "Warbler"), sample(9, "ribbon", "Cherry poem"), sample(15, "plain", "Wisteria"),
      sample(36, "animal", "Deer")];
    const seat = { seat: 0, handCount: ownCards.length, score: 0, continued: false, yaku: [], captured: [cup] };
    const other = { ...seat, seat: 1, handCount: 4, captured: [boar, clover] };
    const opening: KoiKoi = {
      phase: "hand", turnSeat: 0, dealerSeat: 0, round: 1, totalRounds: 4, result: null, matchWinnerSeat: null,
      ownCards, field: [pineRibbon, pinePlain, ...otherField, moon, pampas], drawnCard: null, stockCount: 14, seats: [seat, other],
      recentTurns: [prior],
      legalActions: { ...emptyFlowerActions, plays: [{ cardId: 0, targetIds: [1, 2] }, { cardId: 4, targetIds: [] },
        { cardId: 9, targetIds: [8] }, { cardId: 15, targetIds: [12, 13, 14] }, { cardId: 36, targetIds: [] }] },
    };
    const draw: KoiKoi = {
      ...opening, phase: "draw", ownCards: ownCards.slice(1), drawnCard: geese, stockCount: 13, field: [pineRibbon, ...otherField, moon, pampas],
      seats: [{ ...seat, handCount: ownCards.length - 1, captured: [crane, pinePlain, cup] }, other],
      legalActions: { ...emptyFlowerActions, drawTargets: [28, 31] },
    };
    const decision: KoiKoi = {
      ...draw, phase: "decision", drawnCard: null, field: draw.field.filter(card => card.id !== 28),
      seats: [{ ...draw.seats[0], captured: [...draw.seats[0].captured, geese, moon], yaku: [{ name: "Moon Viewing", points: 5 }] }, other],
      recentTurns: [matched, prior],
      legalActions: { ...emptyFlowerActions, canScore: true, canContinue: true },
    };
    const result: KoiKoi = {
      ...decision, phase: "roundEnd", turnSeat: null, stockCount: 12,
      seats: [{ ...decision.seats[0], continued: true },
        { ...other, handCount: 3, score: 28, captured: [...other.captured, cherryPlain, cherry] }],
      field: [...decision.field.filter(card => card.id !== cherry.id), phoenix],
      recentTurns: [matched, reply],
      result: { winnerSeat: 1, points: 28, basePoints: 7, sevenPointBonus: true, opponentContinued: true, nextDealerSeat: 1 },
      legalActions: { ...emptyFlowerActions, canNextRound: true },
    };
    const id = "d".repeat(32);
    const endpoint = url(`api/koi-koi/tables/${id}`);
    const submitted: unknown[] = [];
    let position: KoiKoi = { ...opening, recentTurns: undefined };
    let revision = 2;
    const table = () => ({
      id, seat: 0, revision, status: "playing", invite: null, position,
      seats: [{ seat: 0, name: "Guest", occupied: true }, { seat: 1, name: "Willow", bot: true, occupied: true }],
    });
    await page.route(url("api/koi-koi/resume"), route => route.fulfill({ json: { tableId: id } }));
    await page.route(endpoint, route => route.fulfill({ json: table() }));
    await page.route(`${endpoint}/actions`, route => {
      submitted.push(route.request().postDataJSON());
      position = revision === 3 ? draw : revision === 4 ? decision : result;
      revision++;
      return route.fulfill({ json: table() });
    });
    const ink = await watchFlowerInk(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const artwork = page.waitForResponse(response => /\/assets\/koi-deck-[\w-]+\.svg$/.test(response.url()));
    await page.goto(url("koi-koi/"));
    const hand = flowerHand(page);
    const field = flowerField(page);
    const arena = flowerTable(page);
    await expect(hand.getByRole("button")).toHaveCount(ownCards.length);
    await expect(recentKoi(page)).toHaveCount(0);
    expect((await artwork).ok()).toBe(true);
    await expect.poll(() => arena.locator(".koi-card-art use").evaluateAll(uses =>
      uses.every(use => (use as SVGGraphicsElement).getBBox().width > 0))).toBe(true);
    const chosen = flowerCard(hand, 0);
    await chosen.focus();
    const scrollBefore = await page.evaluate(() => scrollY);
    position = opening;
    revision = 3;
    await showsFlowerTurn(page, prior);
    await expect(chosen).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBeCloseTo(scrollBefore, 0);
    expect(await ink()).toEqual([]);
    for (const [cardId, count, action] of [[4, 0, "Leave on field"], [9, 1, "Capture match"], [15, 3, "Capture all three"]] as const) {
      const card = flowerCard(hand, cardId);
      await card.tap();
      await expect(field.locator("[data-match]")).toHaveCount(count);
      await expect(field.locator("button[aria-disabled=false]")).toHaveCount(0);
      await targets(button(page, action));
    }
    expect(submitted).toEqual([]);
    const ribbon = flowerCard(field, 1);
    const plain = flowerCard(field, 2);
    await chosen.focus();
    await page.keyboard.press("Enter");
    await expect(ribbon).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(plain).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(chosen).toBeFocused();
    await expect(chosen).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Enter");
    await expect(plain).toHaveAccessibleName("January · Pine · Plain 1");
    await expect(field.locator("button[aria-disabled=false]")).toHaveCount(2);
    await fits(page);
    await page.screenshot({ path: info.outputPath("koi-fixture-phone.png"), fullPage: true });
    await desktopCrop(page, arena, info.outputPath("koi-fixture-desktop.png"));
    await page.setViewportSize({ width: 740, height: 320 });
    await fits(page);
    await targets(chosen, ribbon, plain);
    await arena.screenshot({ path: info.outputPath("koi-fixture-landscape.png") });
    await plain.tap();
    await expect(arena.locator(".koi-draw").getByRole("img", { name: "August · Geese · Animal", exact: true })).toBeVisible();
    await showsFlowerTurn(page, prior);
    await expect(recentKoi(page).getByRole("article", { name: "Your last turn" })).toHaveCount(0);
    expect(await ink()).toEqual([]);
    await expect(flowerCard(field, 28)).toBeFocused();
    await expect(field.locator("button[aria-disabled=false]")).toHaveCount(2);
    await page.keyboard.press("Enter");
    const bank = button(page, "Bank points");
    const koi = button(page, "Call Koi-Koi");
    await targets(bank, koi);
    await expect(bank).toBeFocused();
    await expect(arena.locator(".koi-decision")).toContainText("Moon Viewing · 5 points");
    await showsFlowerTurn(page, matched);
    await showsFlowerTurn(page, prior);
    await fits(page);
    const recap = (await recentKoi(page).boundingBox())!;
    const mats = (await arena.locator(".koi-mats").boundingBox())!;
    expect(recap.y).toBeGreaterThanOrEqual(mats.y + mats.height);
    await expect(recentKoi(page).getByRole("img", { name: "January · Pine · Plain 1", exact: true })).toBeVisible();
    await expect(recentKoi(page).getByRole("img", { name: "August · Geese · Animal", exact: true })).toBeVisible();
    await expect(recentKoi(page).getByRole("img", { name: "January · Pine poem · Ribbon", exact: true })).toHaveCount(0);
    await expect.poll(ink).toEqual([29]);
    await recentKoi(page).screenshot({ path: info.outputPath("koi-last-turns-fixture-740.png") });
    await desktopCrop(page, recentKoi(page), info.outputPath("koi-last-turns-fixture-desktop.png"));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
    await koi.tap();
    await expect(arena.getByText("Willow banked 28 points")).toBeVisible();
    await expect(arena.getByText("7 from sets · 7+ points ×2 · Opponent called Koi-Koi ×2")).toBeVisible();
    await expect(arena.getByText("Next dealer: Willow")).toBeVisible();
    await showsFlowerTurn(page, reply);
    expect(await ink()).toEqual([29]);
    expect(submitted).toEqual([
      { revision: 3, action: { kind: "play", cardId: 0, targetId: 2 } },
      { revision: 4, action: { kind: "takeDraw", targetId: 28 } },
      { revision: 5, action: { kind: "continue" } },
    ]);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.reload();
    await showsFlowerTurn(page, matched);
    await showsFlowerTurn(page, reply);
    expect(await ink()).toEqual([]);
  });

  test("Big Two plays the exact opening card and rotates back to a real free lead", async ({ page, browser, baseURL }, info) => {
    const url = (path: string) => new URL(path, baseURL).href;
    await page.goto(url("big-two/"));
    const create = watch(page, url("api/big-two/tables"));
    await button(page, "Invite friends").tap();
    const created = await create;
    expect(created.request().postDataJSON()).toEqual({ players: 4, bots: false });
    const waiting = await body<Table<BigTwo>>(created);
    await expect(button(page, "Invite players")).toBeEnabled();
    const invite = await page.getByRole("textbox", { name: "Invite link" }).inputValue();
    expect(new URL(invite).pathname).toBe(new URL(url("big-two/")).pathname);
    const peers = await Promise.all(["Ink", "Linen", "Copper"].map(async name => {
      const context = await browser.newContext({ viewport: portrait, isMobile: true, hasTouch: true });
      return { context, name, page: await context.newPage() };
    }));
    try {
      const at = [page];
      let joined = waiting;
      for (const peer of peers) {
        await peer.page.goto(invite);
        await peer.page.getByRole("textbox", { name: "Display name" }).fill(peer.name);
        const reply = watch(peer.page, url("api/big-two/join"));
        await button(peer.page, "Join table").tap();
        joined = await body<Table<BigTwo>>(await reply);
        expect(joined.id).toBe(waiting.id);
        at[joined.seat] = peer.page;
      }
      const endpoint = url(`api/big-two/tables/${waiting.id}`);
      const opened = at[joined.position.turnSeat!];
      const direct = (at: Page) => at.request.get(endpoint);
      let initial = await (await direct(opened)).json() as Table<BigTwo>;
      const opening = initial.position.ownCards.find(card => card.rank === 3 && card.suit === 1)!;
      const chosen = opened.getByRole("group", { name: "Your cards", exact: true });
      await expect(chosen.getByRole("button")).toHaveCount(13);
      for (const [seat, user] of at.entries()) {
        const board = user.getByRole("region", { name: "Big Two playing area" });
        await expect(board.locator(".big-two-seat").first()).toHaveAttribute("data-seat", String(seat));
        await expect(board.locator(".big-two-seat .big-two-count")).toHaveText(Array(4).fill("13 cards"));
        await expect(board.getByRole("img", { name: "Face-down card" })).toHaveCount(0);
      }
      const pass = button(opened, "Pass");
      const play = button(opened, "Play selected");
      await targets(play, pass);
      await expect(pass).toBeDisabled();
      const nonOpening = chosen.locator(`button:not([data-card-id="${opening.id}"])`).first();
      await nonOpening.focus();
      await opened.keyboard.press("Enter");
      await expect(nonOpening).toHaveAttribute("aria-pressed", "true");
      await expect(play).toBeDisabled();
      const diamond = button(chosen, "3 of diamonds");
      await diamond.focus();
      await opened.keyboard.press("Escape");
      await diamond.tap();
      await expect(diamond).toHaveAttribute("aria-pressed", "true");
      await expect(opened.locator(".big-two-centre")).toHaveCSS("background-image", /big-two-baize-[\w-]+\.svg/);
      await fits(opened);
      for (const card of await chosen.getByRole("button").all()) {
        expect((await card.boundingBox())!.width).toBeGreaterThanOrEqual(39);
        await expect(card).toBeInViewport();
      }
      await opened.screenshot({ path: info.outputPath("big-two-320-opening.png") });
      const send = watch(opened, `${endpoint}/actions`);
      await play.tap();
      const result = await send;
      expect(result.request().postDataJSON()).toEqual({ revision: initial.revision, action: { kind: "play", cards: [opening.id] } });
      initial = await body<Table<BigTwo>>(result);
      expect(initial.position.lastPlay).toEqual({ seat: initial.seat, kind: "single", cards: [opening] });
      await expect(chosen.getByRole("button")).toHaveCount(12);
      for (let i = 0; i < 3; i++) {
        const user = at[initial.position.turnSeat!];
        const passed = watch(user, `${endpoint}/actions`);
        await expect(user.getByRole("group", { name: "Last played cards" }).getByRole("img", { name: "3 of diamonds" })).toBeVisible();
        await button(user, "Pass").tap();
        const reply = await passed;
        expect(reply.request().postDataJSON()).toEqual({ revision: initial.revision, action: { kind: "pass" } });
        initial = await body<Table<BigTwo>>(reply);
      }
      expect(initial.position.lastPlay).toBeNull();
      expect(initial.position.turnSeat).toBe(joined.position.turnSeat);
      await expect(opened.getByText("Trick cleared · free lead", { exact: true })).toBeVisible();
      await expect(pass).toBeDisabled();
      const landscape = await browser.newContext({ storageState: await opened.context().storageState(),
        viewport: { width: 740, height: 320 }, isMobile: true, hasTouch: true });
      try {
        const view = await landscape.newPage();
        const resumed = watch(view, endpoint, "GET");
        await view.goto(url("big-two/"));
        expect((await body<Table<BigTwo>>(await resumed)).id).toBe(waiting.id);
        await expect(view.getByRole("group", { name: "Your cards" }).getByRole("button")).toHaveCount(12);
        await expect(view.getByText("Trick cleared · free lead", { exact: true })).toBeVisible();
        await expect.poll(() => view.evaluate(() => innerWidth)).toBe(740);
        await fits(view);
        const leave = button(view, "Leave table");
        await expect(leave).toBeInViewport({ ratio: 1 });
        await targets(leave);
        await expect(button(view, "Play selected")).toBeInViewport({ ratio: .95 });
        await view.screenshot({ path: info.outputPath("big-two-740x320.png") });
      } finally { await landscape.close(); }
    } finally { await Promise.all(peers.map(({ context }) => context.close())); }
  });

  test("Big Two runs a four-seat bot hand to its authoritative winner", async ({ page, baseURL }) => {
    const url = (path: string) => new URL(path, baseURL).href;
    await page.goto(url("big-two/"));
    const create = watch(page, url("api/big-two/tables"));
    await button(page, "Play with bots").tap();
    const response = await create;
    expect(response.request().postDataJSON()).toEqual({ players: 4, bots: true });
    let table = await body<Table<BigTwo>>(response);
    expect(table.seats.map(seat => seat.bot)).toEqual([false, true, true, true]);
    const origin = new URL(baseURL!).origin;
    for (let i = 0; table.status === "playing" && i < 40; i++) {
      const { legalMasks, ownCards } = table.position;
      const mask = legalMasks.at(-1);
      const next = await page.request.post(url(`api/big-two/tables/${table.id}/actions`), {
        headers: { Origin: origin }, data: { revision: table.revision, action: mask === undefined ? { kind: "pass" } :
          { kind: "play", cards: ownCards.filter((_, index) => mask & (1 << index)).map(card => card.id) } },
      });
      expect(next.ok()).toBe(true);
      table = await next.json();
    }
    expect(table.status).toBe("finished");
    const winner = table.position.winnerSeat!;
    await expect(page.locator(".big-two-turn")).toHaveText(winner === table.seat ? "You won!" : `${table.seats[winner].name} wins.`);
    await expect(page.locator(`[data-winner][data-seat="${winner}"] .big-two-count`)).toHaveText("0 cards");
    await expect(button(page, "Play selected")).toBeDisabled();
    await expect(button(page, "Pass")).toBeDisabled();
    await expect(button(page, "Set up another game")).toBeEnabled();
  });

  test("Solitaire draws and moves real cards, then reloads and restarts", async ({ page, baseURL }, info) => {
    const url = (path: string) => new URL(path, baseURL).href;
    const game = url("api/solo/solitaire");
    const moves = `${game}/moves`;
    await page.goto(url("solitaire/"));
    const deal = watch(page, game);
    await button(page, "Deal cards").tap();
    const dealReply = await deal;
    expect(dealReply.request().postDataJSON()).toEqual({ variant: "draw-one" });
    let table = await body<Solo<Klondike>>(dealReply);
    const board = page.getByRole("group", { name: "Solitaire board", exact: true });
    const under = table.position.tableau.flat().filter(card => !card.faceUp);
    expect(under.length).toBeGreaterThan(0);
    expect(under.every(card => card.rank == null && card.suit == null)).toBe(true);
    await expect(board.getByRole("img", { name: "Face-down card" })).toHaveCount(under.length);
    const drawn = watch(page, moves);
    await button(board, /^Draw card,/).tap();
    const drawReply = await drawn;
    expect(drawReply.request().postDataJSON()).toEqual({ revision: table.revision, action: { kind: "draw" } });
    const first = await body<Solo<Klondike>>(drawReply);
    expect(first.position.stockCount).toBe(table.position.stockCount - 1);
    await expect(button(board, `Waste: ${cardName(first.position.waste!.rank, first.position.waste!.suit)}`)).toBeVisible();
    table = first;
    for (let attempt = 0; !table.position.legalMoves.length && table.position.stockCount > 0 && attempt < 23; attempt++) {
      const drawn = watch(page, moves);
      const stock = button(board, /^Draw card,/);
      await expect(stock).toBeEnabled();
      await stock.tap();
      table = await body(await drawn);
    }
    const action = table.position.legalMoves[0];
    expect(action, "A fresh deal should offer a legal move after drawing through stock").toBeDefined();
    const origin = board.locator(`[data-control="${action.from}/${action.count}"]`);
    const destination = board.locator(`[data-control="${action.to}/1"]`);
    await origin.focus();
    await page.keyboard.press("Enter");
    await expect(destination).toHaveAttribute("data-target", "");
    const moved = watch(page, moves);
    await destination.tap();
    const result = await moved;
    expect(result.request().postDataJSON()).toEqual({ revision: table.revision, action: { kind: "move", ...action } });
    const after = await body<Solo<Klondike>>(result);
    expect(after.position.moves).toBe(table.position.moves + 1);
    const resumed = watch(page, game, "GET");
    await page.reload();
    expect((await body<{ table: Solo<Klondike> }>(await resumed)).table).toEqual(after);
    await expect(page.getByText(`Draw one · ${after.position.moves} moves`, { exact: true })).toBeVisible();
    await fits(page);
    await expect.poll(() => board.evaluate(node => node.parentElement!.scrollWidth > node.parentElement!.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath("solitaire-320.png"), fullPage: true });
    await desktopCrop(page, board, info.outputPath("solitaire-desktop.png"));
    await button(page, "Restart game").tap();
    const dialog = page.getByRole("dialog", { name: "Restart game?" });
    await expect(button(dialog, "Cancel")).toBeFocused();
    const restarted = watch(page, game);
    await button(dialog, "Restart game").tap();
    expect((await body<Solo<Klondike>>(await restarted)).position.moves).toBe(0);
    await expect(page.getByText("Draw one · 0 moves", { exact: true })).toBeVisible();
  });

  test("Sudoku gives keyboard and touch input, readonly clues, hints and saved progress", async ({ page, baseURL }, info) => {
    const url = (path: string) => new URL(path, baseURL).href;
    const game = url("api/solo/sudoku");
    const moves = `${game}/moves`;
    await page.goto(url("sudoku/"));
    const difficulty = page.getByRole("combobox", { name: "Difficulty" });
    await expect(difficulty).toBeEnabled();
    await expect(difficulty).toHaveValue("standard");
    await difficulty.selectOption("easy");
    const started = watch(page, game);
    await button(page, "Start puzzle").tap();
    const start = await body<Solo<Sudoku>>(await started);
    expect(start.variant).toBe("easy");
    const board = page.getByRole("group", { name: "Sudoku board", exact: true });
    await expect(board.getByRole("button")).toHaveCount(81);
    const at = (index: number) => board.locator(`[data-index="${index}"]`);
    const open = start.position.given.findIndex((value, index, values) => !value && values.slice(index - index % 9, index - index % 9 + 9).some(Boolean));
    const rowStart = open - open % 9;
    const given = start.position.given.findIndex((value, index) => !!value && index >= rowStart && index < rowStart + 9);
    const value = start.position.given[given];
    await at(given).focus();
    await expect(at(given)).toHaveAccessibleName(/given/);
    await expect(button(page, String(value))).toBeDisabled();
    await at(open).focus();
    const neighbor = open % 9 < 8 ? open + 1 : open - 1;
    await page.keyboard.press(neighbor > open ? "ArrowRight" : "ArrowLeft");
    await expect(at(neighbor)).toBeFocused();
    await page.keyboard.press(neighbor > open ? "ArrowLeft" : "ArrowRight");
    const entered = watch(page, moves);
    await page.keyboard.press(String(value));
    const enter = await entered;
    expect(enter.request().postDataJSON()).toEqual({ revision: start.revision, action: { kind: "set", index: open, value } });
    const wrong = await body<Solo<Sudoku>>(enter);
    expect(wrong.position.conflicts).toContain(open);
    await expect(at(open)).toHaveAccessibleName(/conflict/);
    await expect(at(given)).toHaveAccessibleName(/conflict/);
    const cleared = watch(page, moves);
    await button(page, "Clear square").tap();
    const clear = await body<Solo<Sudoku>>(await cleared);
    expect(clear.position.values[open]).toBe(0);
    expect(clear.position.conflicts).toEqual([]);
    const hinted = watch(page, moves);
    await button(page, "Get a hint").tap();
    const hint = await hinted;
    expect(hint.request().postDataJSON()).toEqual({ revision: clear.revision, action: { kind: "hint" } });
    const saved = await body<Solo<Sudoku>>(hint);
    const changed = saved.position.values.findIndex((entry, index) => entry !== clear.position.values[index]);
    expect(changed).toBeGreaterThanOrEqual(0);
    expect(saved.position.values.filter((entry, index) => entry !== clear.position.values[index])).toHaveLength(1);
    await page.reload();
    await expect(at(changed)).toHaveText(String(saved.position.values[changed]));
    await expect(page.getByText(`Easy · ${saved.position.moves} moves`, { exact: true })).toBeVisible();
    await fits(page);
    await targets(button(page, "Get a hint"), button(page, "Restart puzzle"), button(page, "1"));
    await page.screenshot({ path: info.outputPath("sudoku-320.png"), fullPage: true });
    await desktopCrop(page, page.locator(".sudoku-panel"), info.outputPath("sudoku-desktop.png"));
    await difficulty.selectOption("hard");
    await button(page, "Restart puzzle").tap();
    const dialog = page.getByRole("dialog", { name: "Restart puzzle?" });
    await button(dialog, "Cancel").tap();
    await expect(at(changed)).toHaveText(String(saved.position.values[changed]));
    await button(page, "Restart puzzle").tap();
    const restarted = watch(page, game);
    await button(dialog, "Restart puzzle").tap();
    expect(await body(await restarted)).toMatchObject({ variant: "hard", position: { moves: 0 } });
    await expect(page.getByText("Hard · 0 moves", { exact: true })).toBeVisible();
  });

  test("Jade Letters keeps a private draft, scores a word and resumes after the bot turn", async ({ page, baseURL }, info) => {
    const url = (path: string) => new URL(path, baseURL).href;
    const game = url("api/words/tables");
    await page.goto(url("word-tiles/"));
    await expect(jadeLettersHeading(page)).toBeVisible();
    await expect(page).toHaveTitle("Jade Letters · Jade Court");
    await expect(button(page, "Play a bot")).toBeEnabled();
    await page.screenshot({ path: info.outputPath("jade-letters-setup-320.png"), fullPage: true });
    const create = async () => {
      const created = watch(page, game);
      await button(page, "Play a bot").tap();
      const response = await created;
      expect(response.request().postDataJSON()).toEqual({ players: 2, bots: true });
      return body<Table<Words>>(response);
    };
    const pick = (table: Table<Words>) => !table.position.board.length ? openingWords(table.position.rack)[0] : undefined;
    let table = await create();
    for (let attempt = 0; !pick(table) && attempt < 10; attempt++) {
      await button(page, "Leave table").tap();
      await button(page.getByRole("dialog", { name: "Leave table?" }), "Leave table").tap();
      await button(page, "Set up another game").tap();
      table = await create();
    }
    const tiles = pick(table)!;
    expect(tiles, "The rack has a common two-letter opener").toBeDefined();
    const endpoint = `${game}/${table.id}/actions`;
    const writes: unknown[] = [];
    page.on("request", request => { if (request.url() === endpoint) writes.push(request.postDataJSON()); });
    const rack = wordRack(page);
    const board = wordBoard(page);
    const { rows, columns } = table.position;
    const row = Math.floor(rows / 2), column = Math.floor(columns / 2);
    const center = wordSquare(board, row, column, columns);
    const neighbor = wordSquare(board, row, column + 1, columns);
    const tile = (id: number) => wordTile(rack, id);
    const bot = table.seats[1];
    expect(table).toMatchObject({ seat: 0, status: "playing", invite: null });
    expect(bot).toMatchObject({ seat: 1, bot: true, occupied: true });
    expect(table.position).toMatchObject({ variant: "duel", rows: 15, columns: 15, rackSize: 7, turn: 0, scores: [0, 0] });
    await expect(jadeLettersHeading(page)).toBeVisible();
    await expect(page.getByText("Duel · 7 tiles")).toBeVisible();
    await expect(board.getByRole("button")).toHaveCount(rows * columns);
    await expect(rack.getByRole("button")).toHaveCount(table.position.rackSize);
    await expect(center).toHaveAccessibleName(/center, empty$/);
    await expect(center).toHaveText("✦");
    await expect(wordSquare(board, 0, 0, columns)).toHaveText("2L");
    await expect(wordSquare(board, 0, 5, columns)).toHaveText("3W");
    const marks = new Map([["double-letter", "2L"], ["triple-letter", "3L"], ["double-word", "2W"], ["triple-word", "3W"]]);
    for (const [kind, mark] of marks) {
      const premium = table.position.premiums.find(premium => premium.kind === kind)!;
      await expect(wordSquare(board, premium.row, premium.column, columns)).toHaveText(mark);
      await expect(page.getByRole("list", { name: "Premium squares" })
        .getByText(new RegExp(`^${kind.replace("-", " ")}$`, "i"))).toBeVisible();
    }
    await expect.poll(() => wordPan(board)).toEqual({ horizontal: true, vertical: true, centeredX: true, centeredY: true });
    await expect(board.locator('[tabindex="0"]')).toHaveCount(1);
    await expect(center).toHaveAttribute("tabindex", "0");
    await targets(center, neighbor, tile(tiles[0]!.id), button(page, "Submit word"), button(page, "Center board"));
    await tile(tiles[0]!.id).tap();
    await tapWordSquare(page, center);
    await expect(center).toHaveAttribute("data-draft", "");
    await expect(center).not.toHaveAttribute("data-premium", /.+/);
    expect(writes).toEqual([]);
    await button(page, "Recall tiles").tap();
    await expect(center).toHaveText("✦");
    await expect(rack.getByRole("button")).toHaveCount(table.position.rack.length);
    await tile(tiles[0]!.id).tap();
    await center.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowRight");
    await expect(neighbor).toBeFocused();
    await tile(tiles[1]!.id).tap();
    await neighbor.tap();
    await expect(neighbor).toHaveAccessibleName(/draft/);
    expect(writes).toEqual([]);
    await fits(page);
    await button(page, "Center board").tap();
    await page.screenshot({ path: info.outputPath("word-draft-320.png"), fullPage: true });
    await desktopCrop(page, page.locator(".word-layout"), info.outputPath("word-draft-desktop.png"));
    const played = watch(page, endpoint);
    await button(page, "Submit word").tap();
    const play = await body<Table<Words>>(await played);
    expect(writes).toEqual([{ revision: table.revision, action: { kind: "place", placements: [
      { row, column, tileId: tiles[0]!.id }, { row, column: column + 1, tileId: tiles[1]!.id },
    ] } }]);
    expect(play.revision).toBe(table.revision + 1);
    expect(play.position.turn).toBe(table.seat);
    expect(play.position.scores[table.seat]).toBe(tiles[0].points + tiles[1].points);
    expect(play.position.board.filter(cell => cell.seat === table.seat)).toEqual(tiles.map((tile, offset) =>
      ({ row, column: column + offset, tile, seat: table.seat })));
    const botCells = play.position.board.filter(cell => cell.seat === bot.seat);
    const lastMove = play.position.lastMove ?? "";
    const botScore = play.position.scores[bot.seat];
    if (lastMove === "Seat 2 passed.") {
      expect(botCells).toEqual([]);
      expect(botScore).toBe(0);
    } else {
      expect(botCells.length).toBeGreaterThan(0);
      expect(lastMove).toMatch(new RegExp(`^Seat 2 played [A-Z]+(?:, [A-Z]+)* \\(\\+${botScore}\\)\\.$`));
    }
    expect(play.position.board.filter(cell => cell.recent)).toEqual(botCells);
    expect(play.position.bagCount).toBe(table.position.bagCount - tiles.length - botCells.length);
    await expect(board.locator("[data-recent]")).toHaveCount(botCells.length);
    const scoreRow = page.getByRole("list", { name: "Scores and rack sizes" }).getByRole("listitem").nth(bot.seat);
    await expect(scoreRow).toContainText(bot.name);
    await expect(scoreRow).toContainText(`${botScore} pts`);
    await expect(center).not.toHaveAttribute("data-draft", "");
    await expect(center).not.toHaveAttribute("data-premium", /.+/);
    await expect(center).toHaveText(`${tiles[0]!.letter}${tiles[0]!.points}`);
    await expect(page.getByText(`Last move: ${lastMove}`, { exact: true })).toBeVisible();
    await info.attach("jade-letters-turn", {
      body: JSON.stringify({
        humanWord: tiles.map(tile => tile.letter).join(""),
        botMove: lastMove,
        scores: play.position.scores,
        revision: [table.revision, play.revision],
      }),
      contentType: "application/json",
    });
    await button(page, "Center board").tap();
    await page.screenshot({ path: info.outputPath("word-duel-320-committed.png"), fullPage: true });
    const resumed = watch(page, `${game}/${table.id}`, "GET");
    await page.reload();
    expect(await body<Table<Words>>(await resumed)).toEqual(play);
    await expect(jadeLettersHeading(page)).toBeVisible();
    await expect(center).toHaveAccessibleName(new RegExp(tiles[0]!.letter));
    await expect(rack.locator("[data-tile]")).toHaveCount(play.position.rack.length);
  });

  test("Jade Letters Duel scores a real mobile and desktop guest's linked words", async ({ page, browser, baseURL }, info) => {
    const url = (path: string) => new URL(path, baseURL).href;
    const game = url("api/words/tables");
    const desktop = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    try {
      const peer = await desktop.newPage();
      await page.goto(url("word-tiles/"));
      await page.getByRole("textbox", { name: "Display name" }).fill("Linden");
      const players = [page, peer];
      let tables: Table<Words>[];
      let link: ReturnType<typeof findWordLink>;
      let endpoint: string;
      for (let attempt = 0; ; attempt++) {
        const made = watch(page, game);
        await button(page, "Invite a friend").tap();
        const created = await body<Table<Words>>(await made);
        endpoint = `${game}/${created.id}`;
        await expect(jadeLettersHeading(page)).toBeVisible();
        await expect(page.getByRole("heading", { name: "Send the invitation", exact: true })).toBeVisible();
        const invite = new URL(url("word-tiles/"));
        invite.hash = new URLSearchParams({ invite: created.invite! }).toString();
        await expect(page.getByRole("textbox", { name: "Invite link" })).toHaveValue(invite.href);
        invite.search = "?from=friend";
        const bare = new URL(invite);
        bare.pathname = bare.pathname.slice(0, -1);
        await peer.goto(bare.href);
        await expect(peer).toHaveURL(invite.href);
        await expect(jadeLettersHeading(peer)).toBeVisible();
        await expect(peer).toHaveTitle("Jade Letters · Jade Court");
        await expect(peer.getByRole("heading", { name: "A friend saved you a seat.", exact: true })).toBeVisible();
        if (attempt === 0) await peer.screenshot({ path: info.outputPath("jade-letters-invite-desktop.png") });
        await peer.getByRole("textbox", { name: "Display name" }).fill("Rowan");
        const joined = watch(peer, url("api/words/join"));
        await button(peer, "Join table").click();
        const visitor = await body<Table<Words>>(await joined);
        invite.hash = "";
        await expect(peer).toHaveURL(invite.href);
        const host = await page.request.get(endpoint);
        await expect(host).toBeOK();
        tables = [await host.json() as Table<Words>, visitor];
        link = findWordLink([tables[0].position.rack, tables[1].position.rack]);
        if (link || attempt === 5) break;
        await expect(wordBoard(page)).toBeVisible();
        await button(page, "Leave table").tap();
        await button(page.getByRole("dialog", { name: "Leave table?" }), "Leave table").tap();
        await button(page, "Set up another game").tap();
      }
      expect(link, "The seats can form two linked words from their real racks").toBeDefined();
      const { opening, reply } = link!;
      for (const table of tables) expect(table.position).toMatchObject({ variant: "duel", bagCount: 90, board: [], turn: 0 });
      expect(new Set(tables.flatMap(table => table.position.rack.map(tile => tile.id))).size).toBe(14);
      const draft = async (seat: number, row: number, column: number, tile: WordTile) => {
        const viewer = players[seat];
        const square = wordSquare(wordBoard(viewer), row, column, 15);
        const control = wordTile(wordRack(viewer), tile.id);
        if (viewer === page) {
          await control.tap();
          await tapWordSquare(viewer, square);
        } else {
          await control.click();
          await square.click();
        }
        await expect(square).toHaveAccessibleName(/draft/);
      };
      const submit = async (seat: number) => {
        const viewer = players[seat];
        const posted = watch(viewer, `${endpoint}/actions`);
        if (viewer === page) await button(viewer, "Submit word").tap();
        else await button(viewer, "Submit word").click();
        return body<Table<Words>>(await posted);
      };

      await draft(0, 7, 7, opening[0]);
      await draft(0, 7, 8, opening[1]);
      await expect(wordBoard(peer).locator("[data-draft], [data-recent]")).toHaveCount(0);
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(wordRack(page)).toBeInViewport({ ratio: 1 });
      await expect(button(page, "Submit word")).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath("word-duel-mobile-320-draft.png") });
      const first = await submit(0);
      const firstWord = opening.map(tile => tile.letter).join("");
      const firstScore = opening[0].points + opening[1].points;
      expect(first.position.lastMove).toBe(`Seat 1 played ${firstWord} (+${firstScore}).`);
      expect(first.position.scores[0]).toBe(firstScore);
      for (const viewer of players) {
        await expect(wordBoard(viewer).locator("[data-recent]")).toHaveCount(2);
        await expect(wordSquare(wordBoard(viewer), 7, 7, 15)).toHaveAccessibleName(/last play/);
      }

      await draft(1, reply.row, reply.column, reply.tile);
      await expect(wordBoard(peer).locator("[data-recent]")).toHaveCount(2);
      await expect(wordBoard(peer).locator("[data-draft]")).toHaveCount(1);
      await expect(wordBoard(page).locator("[data-draft]")).toHaveCount(0);
      await peer.locator(".word-layout").screenshot({ path: info.outputPath("word-duel-desktop-draft.png") });
      const second = await submit(1);
      const replyScore = reply.anchor.points + reply.tile.points;
      expect(second.position.lastMove).toBe(`Seat 2 played ${reply.word} (+${replyScore}).`);
      expect(second.position.scores[1]).toBe(replyScore);
      expect(second.position.board.filter(cell => cell.recent)).toEqual([
        { row: reply.row, column: reply.column, seat: 1, tile: reply.tile, recent: true },
      ]);
      for (const viewer of players) {
        await expect(wordBoard(viewer).locator("[data-recent]")).toHaveCount(1);
        await expect(wordBoard(viewer).locator("[data-draft]")).toHaveCount(0);
        await expect(viewer.getByRole("list", { name: "Scores and rack sizes" })).toContainText(`${replyScore} pts`);
      }
      await fits(peer);
      await peer.locator(".word-layout").screenshot({ path: info.outputPath("word-duel-desktop-committed.png") });
      await button(page, "Center board").tap();
      await fits(page);
      await page.screenshot({ path: info.outputPath("word-duel-multiplayer-320.png"), fullPage: true });
      // Ignore polls from the old document; read the persisted body outside the browser navigation.
      let committed = false;
      peer.on("framenavigated", frame => { if (frame === peer.mainFrame()) committed = true; });
      const reloaded = peer.waitForRequest(request => committed && request.url() === endpoint &&
        request.method() === "GET" && request.frame() === peer.mainFrame());
      await Promise.all([reloaded, peer.reload()]);
      const restored = await peer.request.get(endpoint);
      await expect(restored).toBeOK();
      expect((await restored.json() as Table<Words>).position).toEqual(second.position);

      const board = wordBoard(peer);
      const recent = wordSquare(board, reply.row, reply.column, 15);
      await expect(board.locator("[data-recent]")).toHaveCount(1);
      await expect(recent).toHaveAttribute("data-recent", "");
      await expect(recent).toHaveAccessibleName(/last play/);
      await expect(recent.locator(".word-tile > span")).toHaveText(reply.tile.letter);
      const ownScore = peer.getByRole("list", { name: "Scores and rack sizes" }).getByRole("listitem")
        .filter({ has: peer.getByText("You", { exact: true }) });
      await expect(ownScore.locator(".word-score-value")).toHaveText(`${replyScore} pts`);
      await expect(wordRack(peer).locator(".word-tile > span")).toHaveText(second.position.rack.map(tile => tile.letter));
    } finally { await desktop.close(); }
  });

  test("Jade Letters assigns and recalls distinct Classic blanks by touch and keyboard", async ({ page, baseURL, browserName }, info) => {
    await page.setViewportSize({ width: 390, height: 780 });
    const url = (path: string) => new URL(path, baseURL).href;
    const rackTiles = [
      { id: 99, letter: "?", points: 0, blank: true },
      ...[..."ECIND"].map((letter, index) => ({ id: index + 10, letter, points: letter === "C" ? 3 : 1, blank: false })),
      { id: 100, letter: "?", points: 0, blank: true },
    ];
    const table = wordFixture({
      variant: "classic", rows: 15, columns: 15, rackSize: 7, exchangeLimit: 0, turn: 0, rack: rackTiles, board: [],
      premiums: [{ row: 7, column: 7, kind: "double-word" }], scores: [0, 0], rackSizes: [7, 7], bagCount: 6, lastMove: null,
    });
    const game = url(`api/words/tables/${table.id}`);
    const writes: unknown[] = [];
    await page.route(url("api/words/resume"), route => route.fulfill({ json: { tableId: table.id } }));
    await page.route(game, route => route.fulfill({ json: table }));
    await page.route(`${game}/actions`, async route => {
      writes.push(route.request().postDataJSON());
      await route.fulfill({ status: 400, json: { error: { code: "illegal_action" } } });
    });
    await page.goto(url("word-tiles/"));
    await expect(jadeLettersHeading(page)).toBeVisible();
    await expect(page.getByText("Classic · 7 tiles")).toBeVisible();
    const board = wordBoard(page), rack = wordRack(page);
    const center = wordSquare(board, 7, 7, 15), left = wordSquare(board, 7, 6, 15), right = wordSquare(board, 7, 8, 15);
    const first = wordTile(rack, 99), second = wordTile(rack, 100);
    const picker = page.getByRole("dialog", { name: "Choose a blank letter" });
    const cancel = button(picker, "Cancel");
    await expect(button(page, "Exchange tiles")).toBeDisabled();
    await expect(first).toHaveAccessibleName("Blank, 0 points · tile 1");
    await expect(first).toHaveText("?0");
    await expect(first.locator(".word-tile")).toHaveAttribute("data-blank", "");
    await fits(page);
    await expect.poll(() => wordPan(board)).toEqual({ horizontal: true, vertical: true, centeredX: true, centeredY: true });
    if (browserName === "chromium") {
      const pan = page.locator(".word-board-pan");
      await pan.scrollIntoViewIfNeeded();
      const area = (await pan.boundingBox())!;
      const x = area.x + area.width * .75, y = area.y + area.height * .75;
      const input = await page.context().newCDPSession(page);
      const scrolled = pan.evaluate(node => new Promise<boolean>(resolve => {
        node.addEventListener("scrollend", () => resolve(true), { once: true });
        setTimeout(() => resolve(false), 3500);
      }));
      await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let step = 1; step <= 6; step++) {
        await input.send("Input.dispatchTouchEvent", {
          type: "touchMove", touchPoints: [{ x: x - step * 17, y: y - step * 20 }],
        });
      }
      await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await input.detach();
      expect(await scrolled).toBe(true);
    } else {
      await center.focus();
      await page.keyboard.press("Control+End");
      await expect(wordSquare(board, 14, 14, 15)).toBeFocused();
    }
    await expect.poll(() => wordPan(board)).toMatchObject({ centeredX: false, centeredY: false });
    await button(page, "Center board").tap();
    await expect(center).toBeFocused();
    await expect.poll(() => wordPan(board)).toMatchObject({ centeredX: true, centeredY: true });

    await first.focus();
    await page.keyboard.press("Space");
    await expect(first).toBeFocused();
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/Blank selected/)).toBeVisible();
    await tapWordSquare(page, center);
    await expect(cancel).toBeFocused();
    await targets(button(picker, "A"), button(picker, "Z"), cancel);
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();
    await expect(center).toBeFocused();
    await expect(center).toHaveText("2W");
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Enter");
    await page.keyboard.press("O");
    await expect(center).toBeFocused();
    await expect(center).toHaveAccessibleName(/O, blank, 0 points, draft/);
    await expect(center).toHaveText("O0");
    await page.keyboard.press("Enter");
    await expect(center).toHaveText("2W");
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Enter");
    await page.keyboard.press("a");
    await expect(center).toHaveText("A0");
    await expect(center.locator(".word-tile")).toHaveAttribute("data-blank", "");

    await second.tap();
    await tapWordSquare(page, right);
    await cancel.tap();
    await expect(right).toBeFocused();
    await expect(center).toHaveText("A0");
    await expect(second).toHaveAttribute("aria-pressed", "true");
    await tapWordSquare(page, right);
    await page.screenshot({ path: info.outputPath("word-blank-390.png") });
    await button(picker, "T").tap();
    await expect(right).toHaveText("T0");
    await wordTile(rack, 11).tap();
    await tapWordSquare(page, left);
    await expect(left.locator(".word-tile")).not.toHaveAttribute("data-blank", "");
    expect(writes).toEqual([]);
    await expect(page).toHaveURL(url("word-tiles/"));

    const submit = button(page, "Submit word");
    await submit.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText(/That play wasn’t accepted/)).toBeVisible();
    expect(writes).toEqual([{ revision: table.revision, action: { kind: "place", placements: [
      { row: 7, column: 7, tileId: 99, letter: "A" },
      { row: 7, column: 8, tileId: 100, letter: "T" },
      { row: 7, column: 6, tileId: 11 },
    ] } }]);
    await expect(submit).toBeFocused();
    await expect(center).toHaveText("A0");
    await expect(right).toHaveText("T0");
  });

  test("Jade Letters resumes a Quick board without premiums or lost tiles", async ({ page, baseURL }) => {
    const url = (path: string) => new URL(path, baseURL).href;
    const normal = (letter: string, id: number) => ({ id, letter, points: 1, blank: false });
    const table = wordFixture({
      variant: "quick", rows: 11, columns: 11, rackSize: 6, exchangeLimit: 3, turn: 0,
      rack: [..."ECINDL"].map((letter, index) => normal(letter, index + 1)), board: [
        { row: 5, column: 5, seat: 0, tile: normal("A", 44) },
        { row: 5, column: 6, seat: 0, tile: normal("T", 55) },
      ],
      premiums: [], scores: [2, 0], rackSizes: [6, 6], bagCount: 32, lastMove: "Seat 1 played AT (+2).",
    });
    await page.route(url("api/words/resume"), route => route.fulfill({ json: { tableId: table.id } }));
    await page.route(url(`api/words/tables/${table.id}`), route => route.fulfill({ json: table }));
    await page.goto(url("word-tiles/"));
    await expect(jadeLettersHeading(page)).toBeVisible();
    const board = wordBoard(page);
    const center = wordSquare(board, 5, 5, 11);
    await expect(board.getByRole("button")).toHaveCount(121);
    await expect(wordRack(page).getByRole("button")).toHaveCount(6);
    await expect(page.getByText("Quick · 6 tiles")).toBeVisible();
    await expect(page.getByRole("list", { name: "Premium squares" })).toBeHidden();
    await expect(board.locator("[data-premium]")).toHaveCount(0);
    await expect(center).toHaveText("A1");
    await button(page, "Exchange tiles").tap();
    for (const tile of table.position.rack.slice(0, 4)) await wordTile(wordRack(page), tile.id).tap();
    await expect(page.getByText("Select up to 3 to exchange. 3 selected.")).toBeVisible();
    await expect(wordTile(wordRack(page), table.position.rack[3].id)).toHaveAttribute("aria-pressed", "false");
    await page.reload();
    await expect(center).toHaveText("A1");
    await expect(wordSquare(board, 5, 6, 11)).toHaveText("T1");
    await expect(page.getByText("Last move: Seat 1 played AT (+2).")).toBeVisible();
  });

  for (const players of [4, 6, 8]) {
    test(`Hold’em deals ${players} illustrated seats without exposing opponents’ cards`, async ({ page, baseURL }, info) => {
      const url = (path: string) => new URL(path, baseURL).href;
      const assets = new URL(url("assets/"));
      const isCast = (href: string) => href.startsWith(assets.href) && /\/holdem-cast-[\w-]+\.svg$/.test(href);
      const artRequests: string[] = [];
      page.on("request", request => {
        if (request.url().startsWith(assets.href) &&
          /\/(?:holdem-cast|card-back|card-linen|card-table-[\w-]+|poker-chip|bellot-[\w-]+)-[\w-]+\.svg$/.test(request.url())) {
          artRequests.push(request.url());
        }
      });
      if (players === 8) await page.setViewportSize(roomyPokerDesktop);
      await page.goto(url("holdem/"));
      const picker = page.getByRole("combobox", { name: "Players", exact: true });
      await expect(picker).toHaveValue("2");
      if (players === 8) {
        expect((await page.locator(".shell").boundingBox())!.width, "setup stays in the normal shell").toBeLessThan(1300);
        await page.setViewportSize(portrait);
      }
      if (players === 4) {
        await expect(picker).toHaveAccessibleDescription(/2–8 players.*seven bots.*seven seats/);
        await expect(picker.locator("option")).toHaveText([
          "2 players", "3 players", "4 players", "5 players", "6 players", "7 players", "8 players",
        ]);
        await targets(picker);
      }
      await picker.selectOption({ label: `${players} players` });
      await expect(button(page, "Invite friends")).toBeEnabled();
      expect(artRequests).toEqual([]);
      const game = url("api/poker/tables");
      const created = watch(page, game);
      const painted = page.waitForResponse(response => isCast(response.url()));
      await button(page, "Play with bots").tap();
      const response = await created;
      expect(response.request().postDataJSON()).toEqual({ players, bots: true });
      const opening = await body<Table<Poker>>(response);
      const { position } = opening;
      expect(opening).toMatchObject({ status: "playing", position: { actingSeat: opening.seat, result: null } });
      expect(opening.seats.filter(seat => seat.bot)).toHaveLength(players - 1);
      const portraitFile = await painted;
      expect(portraitFile.ok()).toBe(true);

      const roster = page.getByRole("list", { name: "Seats and chip counts" });
      const seats = roster.getByRole("listitem");
      await expect(seats).toHaveCount(players);
      const portraits = roster.locator(".poker-portrait use");
      await expect(portraits).toHaveCount(players);
      const ink = () => portraits.evaluateAll(uses => uses.map(use => {
        const art = use.closest("svg")!;
        const { width, height } = (use as SVGGraphicsElement).getBBox();
        return {
          href: use.getAttribute("href")!,
          painted: width > 0 && height > 0 && art.getBoundingClientRect().width >= 32,
          decorative: art.getAttribute("aria-hidden") === "true" && art.getAttribute("focusable") === "false",
        };
      }));
      await expect.poll(async () => (await ink()).every(item => item.painted && item.decorative)).toBe(true);
      const portraitsBySeat = (await ink()).map(item => item.href);
      expect(new Set(portraitsBySeat).size).toBe(players);
      expect(portraitsBySeat.every(href => href.startsWith(`${portraitFile.url()}#`))).toBe(true);
      await expect(roster.locator(".poker-seat-name")).toHaveText(position.seats.map(({ seat }) =>
        seat === opening.seat ? "You" : opening.seats.find(item => item.seat === seat)!.name));
      await expect(roster.locator(".poker-stack")).toHaveText(position.seats.map(({ stack }) => `${stack} chips`));
      await expect(roster.locator("[data-acting]")).toContainText("To act");
      await expect(roster.locator("[data-acting]").locator(".poker-seat-name")).toHaveText("You");
      await expect(page.getByText("Your turn", { exact: true })).toBeVisible();
      const pot = page.getByText(`${position.potChips} chips in the pot`, { exact: true });
      await expect(pot).toBeVisible();
      const community = page.getByRole("group", { name: "Community cards" });
      await expect(community.getByRole("img")).toHaveCount(0);
      await expect(pokerCards(page)).toHaveCount(2);
      for (const card of position.ownCards) {
        await expect(pokerCards(page).and(page.getByRole("img", { name: cardName(card.rank, suitNames[card.suit]), exact: true }))).toBeVisible();
      }
      await expect(roster.getByRole("img", { name: "Face-down card", exact: true })).toHaveCount(2 * (players - 1));
      await expect(roster.locator(".poker-seat-cards:not(.poker-own)").getByRole("img")).toHaveCount(2 * (players - 1));
      await assertPokerLayout(page, opening);

      const amount = position.legalActions!.callAmount;
      const action = button(page, amount === null ? "Check" : `Call ${amount}`);
      const leave = button(page, "Leave table");
      const actions = [action, ...(position.legalActions!.canFold ? [button(page, "Fold")] : []),
        ...(position.legalActions!.raise ? [button(page, "Raise")] : [])];
      if (players === 8 && position.legalActions!.raise) {
        actions.push(page.getByRole("spinbutton", { name: "Street total (chips)" }));
      }
      await targets(leave, ...actions);
      await fits(page);
      if (players >= 6) {
        await roster.evaluate(list => list.scrollIntoView({ block: "center", behavior: "instant" }));
      }
      await expect(roster).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath(`holdem-${players}-seats-320.png`), fullPage: true });
      if (players === 8) {
        await page.setViewportSize(roomyPokerDesktop);
        await page.evaluate(() => scrollTo(0, 0));
        await fits(page);
        await assertPokerLayout(page, opening);
        const stage = pokerTable(page).locator(".poker-stage");
        const rail = page.getByRole("heading", { name: "At the rail" }).locator("..");
        const stageBox = (await stage.boundingBox())!;
        const railBox = (await rail.boundingBox())!;
        const own = (await pokerCards(page).first().boundingBox())!;
        const slot = (await community.locator(":scope > *").first().boundingBox())!;
        const portraitBox = (await roster.locator(".poker-portrait").first().boundingBox())!;
        const chip = (await stage.locator(".poker-chip-stack").first().boundingBox())!;
        await info.attach("Hold’em desktop geometry (CSS px)", {
          body: JSON.stringify({ stage: stageBox, rail: railBox, own, slot, portrait: portraitBox, chip }, null, 2),
          contentType: "application/json",
        });
        await page.screenshot({ path: info.outputPath("holdem-eight-1897x1020.png") });
        expect(stageBox.width, "large desktop playing surface").toBeGreaterThanOrEqual(1000);
        expect(own.width, "readable private face").toBeGreaterThanOrEqual(56);
        expect(slot.width, "larger community face slot").toBeGreaterThanOrEqual(55);
        expect(portraitBox.width, "readable seat portrait").toBeGreaterThanOrEqual(42);
        expect(chip.width, "readable committed-chip icon").toBeGreaterThanOrEqual(18);
        expect(railBox.x).toBeGreaterThan(stageBox.x + stageBox.width);
        for (const item of [stage, rail, ...actions]) await expect(item).toBeInViewport({ ratio: 1 });
        await action.click({ trial: true });
      }
      if (players >= 6) {
        const label = players === 6 ? "six" : "eight";
        await page.setViewportSize({ width: 1366, height: 900 });
        await page.evaluate(() => scrollTo(0, 0));
        await assertPokerLayout(page, opening);
        await page.screenshot({ path: info.outputPath(`holdem-${label}-desktop.png`), fullPage: true });
        await action.evaluate(control => control.scrollIntoView({ block: "center", behavior: "instant" }));
        await expect(action).toBeInViewport({ ratio: 1 });
        await page.setViewportSize({ width: 740, height: 320 });
        await page.evaluate(() => scrollTo(0, 0));
        await fits(page);
        await targets(leave, ...actions);
        for (const item of [pot, community, pokerCards(page).first(), ...actions]) {
          await expect(item).toBeInViewport({ ratio: 1 });
        }
        await assertPokerLayout(page, opening);
        await page.screenshot({ path: info.outputPath(`holdem-${label}-short-landscape.png`), fullPage: true });
      }
      const acted = watch(page, `${game}/${opening.id}/actions`);
      if (players === 8) {
        await action.focus();
        await page.keyboard.press("Tab");
        const nextControl = actions[1];
        await expect(nextControl).toBeFocused();
        await expect(nextControl).toHaveCSS("outline-style", "solid");
        await page.keyboard.press("Shift+Tab");
        await expect(action).toBeFocused();
        await page.keyboard.press("Enter");
      } else {
        await action.tap();
      }
      const turn = await acted;
      expect(turn.request().postDataJSON()).toEqual({
        revision: opening.revision, action: { kind: amount === null ? "check" : "call" },
      });
      const saved = await body<Table<Poker>>(turn);
      expect(saved.revision).toBe(opening.revision + 1);
      const resumed = watch(page, `${game}/${opening.id}`, "GET");
      await page.reload();
      expect(await body<Table<Poker>>(await resumed)).toMatchObject({ seat: opening.seat, revision: saved.revision });
      await expect.poll(async () => (await ink()).map(item => item.href)).toEqual(portraitsBySeat);
      await assertPokerLayout(page, saved);
      if (players === 8) {
        await page.goto(url(""));
        await button(page, "Start fresh: Texas Hold’em").tap();
        const fresh = watch(page, game);
        const opened = page.waitForResponse(response =>
          response.request().method() === "GET" && response.url().startsWith(`${game}/`) &&
          response.url() !== `${game}/${saved.id}`);
        await page.getByRole("dialog", { name: "Start fresh?", exact: true })
          .getByRole("button", { name: "Start fresh", exact: true }).tap();
        const response = await fresh;
        expect(response.ok()).toBe(true);
        expect(response.request().postDataJSON()).toEqual({ players: 8, bots: true });
        const next = await body<Table<Poker>>(await opened);
        expect(next.id).not.toBe(saved.id);
        await expect(page).toHaveURL(url("holdem/"));
        await expect(pokerTable(page).getByRole("listitem")).toHaveCount(8);
        expect(await (await page.request.get(`${game}/${saved.id}`)).json()).toMatchObject({ revision: saved.revision });
      }
    });
  }

  test("public Hold’em fits seven dealt seats on a phone", async ({ page, baseURL }) => {
    const url = (path: string) => new URL(path, baseURL).href;
    await page.goto(url("holdem/"));
    await page.getByRole("combobox", { name: "Players", exact: true }).selectOption("7");
    await page.getByRole("combobox", { name: "Table visibility" }).selectOption("public");
    const created = watch(page, url("api/poker/tables"));
    await button(page, "Play with bots").tap();
    const response = await created;
    expect(response.request().postDataJSON()).toEqual({ players: 7, bots: true, visibility: "public" });
    const table = await body<Table<Poker>>(response);
    expect(table.position.seats).toHaveLength(7);
    await fits(page);
    await assertPokerLayout(page, table);
    await page.setViewportSize({ width: 740, height: 320 });
    await fits(page);
    await assertPokerLayout(page, table);
  });

  test("private Hold’em opens the selected four human seats and keeps the invite link", async ({ page, baseURL }) => {
    const url = (path: string) => new URL(path, baseURL).href;
    await page.goto(url("holdem/"));
    await page.getByRole("textbox", { name: "Display name" }).fill("Willow");
    const picker = page.getByRole("combobox", { name: "Players", exact: true });
    await picker.selectOption({ label: "4 players" });
    const created = watch(page, url("api/poker/tables"));
    await button(page, "Invite friends").tap();
    const response = await created;
    expect(response.request().postDataJSON()).toEqual({ players: 4, bots: false });
    const waiting = await body<Table<null>>(response);
    expect(waiting).toMatchObject({ status: "waiting", position: null });
    await expect(page.locator(".waiting-roster li")).toHaveText(["Willow · You · Host", "Open seat 2", "Open seat 3", "Open seat 4"]);
    const invitation = new URL(url("holdem/"));
    invitation.hash = new URLSearchParams({ invite: waiting.invite! }).toString();
    await expect(page.getByRole("textbox", { name: "Invite link" })).toHaveValue(invitation.href);
    await expect(button(page, "Invite players")).toBeEnabled();
    await expect(pokerTable(page)).toHaveCount(0);
    await fits(page);
    await page.setViewportSize(roomyPokerDesktop);
    expect((await page.locator(".shell").boundingBox())!.width, "waiting stays in the normal shell").toBeLessThan(1300);
  });

  test("Hold’em uses street totals and a seated next-hand control against a bot", async ({ page, baseURL }, info) => {
    const url = (path: string) => new URL(path, baseURL).href;
    const game = url("api/poker/tables");
    await page.goto(url("holdem/"));
    const created = watch(page, game);
    await button(page, "Play a bot").tap();
    const opening = await body<Table<Poker>>(await created);
    const endpoint = `${game}/${opening.id}`;
    await expect(pokerCards(page)).toHaveCount(2);
    await assertPokerLayout(page, opening);
    const opposite = page.getByRole("list", { name: "Seats and chip counts" });
    await expect(opposite.getByRole("img", { name: "Face-down card" })).toHaveCount(2);
    await expect(page.getByText(/Hand 1 · Preflop · Blinds/)).toBeVisible();
    const amount = page.getByRole("spinbutton", { name: "Street total (chips)" });
    const range = opening.position.legalActions!.raise!;
    await expect(amount).toHaveAttribute("min", String(range.minTo));
    await expect(amount).toHaveAttribute("max", String(range.maxTo));
    await expect(amount).toHaveValue(String(range.minTo));
    await targets(button(page, "Raise"), button(page, "Fold"), button(page, "Leave table"));
    await fits(page);
    await amount.fill(String(range.maxTo + 1));
    const actions: unknown[] = [];
    page.on("request", req => { if (req.url() === `${endpoint}/actions`) actions.push(req.postDataJSON()); });
    await button(page, "Raise").tap();
    expect(await amount.evaluate((input: HTMLInputElement) => input.validity.rangeOverflow)).toBe(true);
    await amount.fill(String(range.minTo));
    await page.screenshot({ path: info.outputPath("holdem-bot-320.png"), fullPage: true });
    await desktopCrop(page, page.locator(".holdem-layout"), info.outputPath("holdem-desktop.png"));
    const raised = watch(page, `${endpoint}/actions`);
    await button(page, "Raise").tap();
    const raise = await raised;
    expect(raise.request().postDataJSON()).toEqual({ revision: opening.revision, action: { kind: "raise", to: range.minTo } });
    expect(actions).toHaveLength(1);
    let after = await body<Table<Poker>>(raise);
    for (let turn = 0; !after.position.result && turn < 4; turn++) {
      expect(after.position.actingSeat).toBe(opening.seat);
      const legal = after.position.legalActions!;
      const kind = legal.canFold ? "fold" : "check";
      if (!legal.canFold) {
        expect(legal.canCheck).toBe(true);
        await expect(button(page, "Fold")).toHaveCount(0);
      }
      const sent = watch(page, `${endpoint}/actions`);
      await button(page, kind === "fold" ? "Fold" : "Check").tap();
      const action = await sent;
      expect(action.request().postDataJSON()).toEqual({ revision: after.revision, action: { kind } });
      after = await body<Table<Poker>>(action);
    }
    expect(after.position.result).not.toBeNull();
    const next = watch(page, `${endpoint}/next`);
    await button(page, "Next hand").tap();
    const deal = await next;
    expect(deal.request().postDataJSON()).toEqual({ revision: after.revision });
    expect((await body<Table<Poker>>(deal)).position.handNumber).toBe(2);
    const resumed = watch(page, endpoint, "GET");
    await page.reload();
    expect((await body<Table<Poker>>(await resumed)).position.handNumber).toBe(2);
    await expect(page.getByText(/Hand 2 ·/)).toBeVisible();
  });

  test("private Hold’em shares only public cards until a two-guest showdown", async ({ page, browser, baseURL }, info) => {
    const url = (path: string) => new URL(path, baseURL).href;
    const game = url("api/poker/tables");
    await page.goto(url("holdem/"));
    await page.getByRole("textbox", { name: "Display name" }).fill("Host");
    const made = watch(page, game);
    await button(page, "Invite a friend").tap();
    const waiting = await body<Table<Poker>>(await made);
    expect(waiting.status).toBe("waiting");
    const endpoint = `${game}/${waiting.id}`;
    const invitation = new URL(await page.getByRole("textbox", { name: "Invite link" }).inputValue());
    expect(invitation.pathname).toBe(new URL(url("holdem/")).pathname);
    expect(invitation.hash).toBe(`#${new URLSearchParams({ invite: waiting.invite! })}`);
    const peer = await browser.newContext({ viewport: portrait, hasTouch: true });
    try {
      const visitor = await peer.newPage();
      invitation.search = "?from=friend";
      await visitor.goto(invitation.href);
      await expect(visitor).toHaveURL(invitation.href);
      await visitor.getByRole("textbox", { name: "Display name" }).fill("Amethyst Terrace");
      const joined = watch(visitor, url("api/poker/join"));
      await button(visitor, "Join table").tap();
      const view = await body<Table<Poker>>(await joined);
      invitation.hash = "";
      await expect(visitor).toHaveURL(invitation.href);
      expect(view.seat).not.toBe(waiting.seat);
      expect(view.position.ownCards).toHaveLength(2);
      const assertCards = async (viewer: Page, cards: Card[]) => {
        await expect(pokerCards(viewer)).toHaveCount(2);
        for (const card of cards) await expect(pokerCards(viewer).and(viewer.getByRole("img", {
          name: cardName(card.rank, suitNames[card.suit]), exact: true,
        }))).toBeVisible();
      };
      await assertCards(visitor, view.position.ownCards);
      await expect(visitor.getByRole("img", { name: "Face-down card", exact: true })).toHaveCount(2);
      await expect(page.getByRole("img", { name: "Face-down card", exact: true })).toHaveCount(2);
      const hostView = await page.request.get(endpoint);
      const host = await hostView.json() as Table<Poker>;
      await assertCards(page, host.position.ownCards);
      await assertPokerLayout(page, host);
      await assertPokerLayout(visitor, view);
      const seatPortraits = (viewer: Page) => pokerTable(viewer).locator(".poker-portrait use").evaluateAll(uses =>
        Object.fromEntries(uses.map(use => [(use.closest("[data-seat]") as HTMLElement).dataset.seat, use.getAttribute("href")])));
      expect(await seatPortraits(visitor)).toEqual(await seatPortraits(page));
      expect(new Set([...host.position.ownCards, ...view.position.ownCards].map(card => `${card.rank}/${card.suit}`)).size).toBe(4);
      expect(host.position.result).toBeNull();
      const leader = host.position.actingSeat === host.seat ? page : visitor;
      const responder = leader === page ? visitor : page;
      const acting = leader === page ? host : view;
      await leader.getByRole("spinbutton", { name: "Street total (chips)" }).fill(String(acting.position.legalActions!.raise!.maxTo));
      const raised = watch(leader, `${endpoint}/actions`);
      await button(leader, "Raise").tap();
      const allIn = await body<Table<Poker>>(await raised);
      expect(allIn.position.result).toBeNull();
      await expect(pokerTable(responder).locator(`[data-seat="${acting.seat}"]`).getByText("All-in", { exact: true })).toBeVisible();
      await expect(pokerTable(responder).locator(`[data-seat="${acting.seat}"] .poker-commitment`))
        .toHaveText(`In ${allIn.position.seats.find(item => item.seat === acting.seat)!.streetCommitted}`);
      await assertPokerLayout(responder, { ...allIn, seat: responder === page ? host.seat : view.seat });
      const called = watch(responder, `${endpoint}/actions`);
      await button(responder, /^Call \d+$/).tap();
      const showdown = await body<Table<Poker>>(await called);
      expect(showdown.position.board).toHaveLength(5);
      expect(showdown.position.result).toMatchObject({ reason: 1, showdownHands: expect.arrayContaining([
        expect.objectContaining({ seat: host.seat, cards: host.position.ownCards }),
        expect.objectContaining({ seat: view.seat, cards: view.position.ownCards }),
      ]) });
      for (const viewer of [page, visitor]) {
        await expect(viewer.getByRole("img", { name: "Face-down card", exact: true })).toHaveCount(0);
        await expect(viewer.getByRole("group", { name: "Community cards" }).getByRole("img")).toHaveCount(5);
        const theirSeat = viewer === page ? view.seat : host.seat;
        const reveals = pokerTable(viewer).locator(`[data-seat="${theirSeat}"] .poker-seat-cards`).getByRole("img");
        await expect(reveals).toHaveCount(2);
        for (const face of showdown.position.result!.showdownHands.find(item => item.seat === theirSeat)!.cards) {
          await expect(reveals.and(viewer.getByRole("img", { name: cardName(face.rank, suitNames[face.suit]), exact: true }))).toBeVisible();
        }
        await assertPokerLayout(viewer, { ...showdown, seat: viewer === page ? host.seat : view.seat });
        await expect(button(viewer, "Next hand")).toHaveCount(showdown.position.matchWinnerSeat == null ? 1 : 0);
      }
      await fits(visitor);
      await visitor.screenshot({ path: info.outputPath("holdem-showdown-320.png"), fullPage: true });
    } finally { await peer.close(); }
  });

  test("Hold’em cues only a confirmed live commitment and respects reduced motion", async ({ page, baseURL }) => {
    const url = (path: string) => new URL(path, baseURL).href;
    const headers = { origin: new URL(baseURL!).origin };
    const tables = url("api/poker/tables");
    const peer = await apiRequest.newContext({ extraHTTPHeaders: headers });
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.chipCues = "";
      new MutationObserver(records => {
        for (const added of records.flatMap(record => [...record.addedNodes])) {
          if (added instanceof HTMLElement && added.matches(".poker-chip-flight") && added.getAnimations().length) {
            document.documentElement.dataset.chipCues += added.closest<HTMLElement>("[data-seat]")!.dataset.seat!;
          }
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
    }, { once: true }));
    try {
      const guest = await peer.post(url("api/guest"), { data: { displayName: "Copper Guest" } });
      expect(guest.ok()).toBe(true);
      await page.goto(url("holdem/"));
      const made = watch(page, tables);
      await button(page, "Invite a friend").tap();
      const waiting = await body<Table<null>>(await made);
      const joined = await peer.post(url("api/poker/join"), { data: { invite: waiting.invite } });
      expect(joined.ok()).toBe(true);
      const { seat } = await joined.json() as Table<Poker>;
      const endpoint = `${tables}/${waiting.id}`;
      const cues = (expected: string) => expect(page.locator("html")).toHaveAttribute("data-chip-cues", expected);
      const exchange = async () => {
        await expect(button(page, "Raise")).toBeEnabled();
        const raised = watch(page, `${endpoint}/actions`);
        await button(page, "Raise").tap();
        const host = await body<Table<Poker>>(await raised);
        const player = await (await peer.get(endpoint)).json() as Table<Poker>;
        const to = player.position.legalActions!.raise!.minTo;
        const response = await peer.post(`${endpoint}/actions`, { data: { revision: host.revision, action: { kind: "raise", to } } });
        expect(response.ok()).toBe(true);
        const accepted = await response.json() as Table<Poker>;
        expect(accepted.revision).toBe(host.revision + 1);
        expect(accepted.position.street).toBe(host.position.street);
        await expect(pokerTable(page).locator(`[data-seat="${seat}"] .poker-commitment`)).toHaveText(`In ${to}`);
        return to;
      };
      await expect(pokerTable(page)).toBeVisible();
      await cues("");
      await exchange();
      await cues(String(seat));
      await page.emulateMedia({ reducedMotion: "reduce" });
      await exchange();
      await cues(String(seat));
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const saved = await page.request.patch(url("api/profile"), {
        headers, data: { preferences: { reducedMotion: true, sound: true, music: false, volume: .7 } },
      });
      expect(saved.ok()).toBe(true);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-reduced-motion", "true");
      await expect(pokerTable(page)).toBeVisible();
      await cues("");
      const to = await exchange();
      await cues("");
      await page.reload();
      await expect(pokerTable(page).locator(`[data-seat="${seat}"] .poker-commitment`)).toHaveText(`In ${to}`);
      await cues("");
    } finally { await peer.dispose(); }
  });
});
