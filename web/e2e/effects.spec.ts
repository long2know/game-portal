import { expect, test } from "@playwright/test";
import type { Locator, Page, WebSocketRoute } from "@playwright/test";
import type { ClientMessage, Command, Face, Meld, OptionKind, Seat, Snapshot, Tile } from "../src/protocol";

const origin = `http://127.0.0.1:${process.env.MAHJONG_GEOMETRY_PORT ?? 4179}`;
const players = ["River", "Willow", "Ink", "Jade"];
const seats = [0, 1, 2, 3] as Seat[];
const hand: Tile[] = (["b1", "b3", "b3", "b6", "b7", "c2", "c2", "c4", "c6", "c9", "d1", "d5", "d6"] as Face[])
  .map((face, i) => ({ tileId: `held-${i}`, face }));
const drawn: Tile = { tileId: "private-draw", face: "d9" };
const layer = ".table-effects";
const finale = ".hall-finale";

function frame(rev: number, number = 1, draw = true): Snapshot {
  const tiles = draw ? [...hand, drawn] : hand;
  return {
    v: 1, type: "snapshot", roomId: "motion-room", roomRevision: rev + 5, gameRevision: rev,
    serverTimeUtc: new Date().toISOString(),
    room: { visibility: "invite", status: "playing", hostSeat: 0, matchHands: 4, paused: false,
      autoResumeAtUtc: null, rulesVersion: "changsha-v1", chat: [], seats: seats.map(seat => ({
        seat, kind: seat === 0 ? "human" : "bot", connected: seat === 0, ready: true, displayName: players[seat],
      })) },
    game: {
      handNumber: number, dealerSeat: 0, phase: "turn", turnSeat: draw ? 0 : 3, wallCount: 55,
      seats: seats.map(seat => ({ seat, concealedCount: seat === 0 ? tiles.length : 13,
        discards: [], melds: [], revealedTiles: [], total: 0 })),
      window: { windowId: `turn-${rev}`, anchorGameRevision: rev, reason: "turn", trigger: null,
        deadlineUtc: new Date(Date.now() + 30000).toISOString() },
      settlement: null,
    },
    self: { seat: 0, inviteCode: null, hand: tiles, drawnTileId: draw ? drawn.tileId : null,
      legalOptions: draw ? tiles.map(tile => ({
        optionId: `drop-${tile.tileId}`, kind: "discard", tileIds: [tile.tileId], faces: [tile.face],
      })) : [] },
  };
}

function waiting(rev: number): Snapshot {
  const state = frame(rev, 1, false);
  state.game = null;
  state.room.status = "waiting";
  state.self.hand = [];
  return state;
}

function advance(prior: Snapshot): Snapshot {
  const next = structuredClone(prior);
  next.gameRevision++;
  return next;
}

function settled(prior: Snapshot, winners: Seat[] = [1, 2]): Snapshot {
  const state = advance(prior);
  state.roomRevision++;
  state.room.status = state.game!.handNumber === 4 ? "complete" : "betweenHands";
  state.self.legalOptions = [];
  const game = state.game!;
  game.phase = "settled";
  game.turnSeat = game.window = null;
  game.settlement = { reason: "win", sourceSeat: 0, nextDealerSeat: winners.length > 1 ? 0 : winners[0], birds: [],
    winners: winners.map(seat => ({ seat, winBy: "discard", winningTiles: ["b8"], patterns: [] })),
    seatResults: seats.map(seat => {
      const delta = winners.includes(seat) ? 8 : seat === 0 ? -8 * winners.length : 0;
      return { seat, delta, total: game.seats[seat].total + delta };
    }),
  };
  game.seats.forEach(seat => { seat.total = game.settlement!.seatResults[seat.seat].total; });
  return state;
}

function revealed(prior: Snapshot): Snapshot {
  const state = settled(prior);
  const [cha, closed] = state.game!.settlement!.winners;
  cha.winningHand = {
    concealedTiles: ["b8", "b8", "c4", "c4", "d1", "d1", "d1"],
    melds: [
      { kind: "gang", method: "concealed", fromSeat: null, tiles: ["c9", "c9", "c9", "c9"] },
      { kind: "chi", method: "open", fromSeat: 0, tiles: ["d3", "d4", "d5"] },
    ],
  };
  closed.winningHand = {
    concealedTiles: ["b1", "b1", "b1", "b6", "b7", "c1", "c2", "c3", "d2", "d2", "d7", "d8", "d9"],
    melds: [],
  };
  return state;
}

// Only the transport is stubbed. These frames run through the production session, router, renderer and controls.
async function open(page: Page, initial: Snapshot, savedMotion = false, freezeActors = false, entry = origin) {
  let state = initial;
  const links: WebSocketRoute[] = [];
  const commands: Command[] = [];
  const ack = (socket: WebSocketRoute, requestId: string, code?: string) => socket.send(JSON.stringify({
    v: 1, type: "ack", requestId, status: code ? "error" : "ok", error: code ? { code } : null, roomId: state.roomId,
    roomRevision: state.roomRevision, gameRevision: state.gameRevision,
  }));
  const send = (socket: WebSocketRoute) =>
    socket.send(JSON.stringify({ ...state, serverTimeUtc: new Date().toISOString() }));
  await page.addInitScript(selector => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options);
      if (this.closest(selector)) {
        animation.pause();
        animation.currentTime = 0;
      }
      return animation;
    };
  }, freezeActors ? `${layer}, .seat-cast` : layer);
  await page.route("**/api/guest", route => route.fulfill({ json: {
    displayName: players[initial.self.seat], resumeRoomId: initial.roomId,
    preferences: { sound: false, music: false, volume: .7, reducedMotion: savedMotion },
  } }));
  await page.route("**/api/rooms", route => route.fulfill({ json: { rooms: [] } }));
  await page.routeWebSocket("**/ws", socket => {
    links.push(socket);
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "sync") {
        ack(socket, message.requestId);
        send(socket);
      } else if (message.type === "command") commands.push(message);
    });
    socket.send(JSON.stringify({ v: 1, type: "lease", lease: "effect-test", serverTimeUtc: new Date().toISOString(),
      expiresAtUtc: new Date(Date.now() + 180000).toISOString() }));
  });
  await page.goto(entry);
  await expect(page.locator('.connection[data-status="online"]')).toBeVisible();
  if (entry !== origin) await page.getByRole("button", { name: "Resume your table" }).tap();
  return {
    commands,
    acknowledge(snapshot: Snapshot, command: Command) {
      state = snapshot;
      ack(links.at(-1)!, command.requestId);
    },
    publish(snapshot: Snapshot, command?: Command) {
      state = snapshot;
      const socket = links.at(-1)!;
      if (command) ack(socket, command.requestId);
      send(socket);
    },
    reject(snapshot: Snapshot, command: Command, code: string) {
      state = snapshot;
      ack(links.at(-1)!, command.requestId, code);
    },
    reconnect(snapshot: Snapshot) {
      state = snapshot;
      links.at(-1)!.close({ code: 1012, reason: "fixture reconnect" });
    },
  };
}

async function seek(page: Page, milliseconds: number) {
  await page.locator(layer).evaluate((root, time) => {
    for (const animation of root.getAnimations({ subtree: true })) animation.currentTime = time;
  }, milliseconds);
}

async function midpoint(locator: Locator) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const actor = (page: Page, seat: Seat) => page.locator(`[data-actor-seat="${seat}"]`);
const gesture = (page: Page) => page.locator(".seat-actor[data-gesture]");
const joint = (node: Locator, name: string) => node.locator(`[data-joint="${name}"]`);
const eyes = (node: Locator, mood: string) => node.locator(`[data-eyes="${mood}"]`);
const pawPose = (node: Locator, pose: string) => node.locator(`[data-main-paw] [data-hand="${pose}"]`);
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

async function seekCast(page: Page, milliseconds: number) {
  await page.locator(".seat-cast").evaluate((root, time) => {
    for (const animation of root.getAnimations({ subtree: true })) {
      if (animation.effect?.getTiming().iterations !== Infinity) animation.currentTime = time;
    }
  }, milliseconds);
}

async function finishCast(page: Page) {
  await page.locator(".seat-cast").evaluate(root => {
    for (const animation of root.getAnimations({ subtree: true })) {
      if (animation.effect?.getTiming().iterations !== Infinity) animation.finish();
    }
  });
  await expect(gesture(page)).toHaveCount(0);
}

function discardFrom(prior: Snapshot, seat: Seat, face: Face): Snapshot {
  const state = advance(prior);
  const game = state.game!;
  game.seats[seat].discards.push(face);
  game.seats[seat].concealedCount--;
  game.phase = "claim";
  game.turnSeat = null;
  game.window = { ...game.window!, windowId: `discard-${state.gameRevision}`, anchorGameRevision: state.gameRevision,
    reason: "discard", trigger: { seat, faces: [face] } };
  if (seat === state.self.seat) {
    state.self.hand = state.self.hand.filter(tile => tile.tileId !== state.self.drawnTileId);
    state.self.drawnTileId = null;
  }
  state.self.legalOptions = [];
  return state;
}

function publicTurn(prior: Snapshot, seat: Seat): Snapshot {
  const state = advance(prior);
  const game = state.game!;
  game.phase = "turn";
  game.turnSeat = seat;
  game.window = { windowId: `turn-${state.gameRevision}`, anchorGameRevision: state.gameRevision, reason: "turn",
    trigger: null, deadlineUtc: new Date(Date.now() + 30000).toISOString() };
  state.self.legalOptions = [];
  return state;
}

function phoneClaimTurn(rev: number): Snapshot {
  const state = frame(rev, 1, false);
  state.game!.seats[3].concealedCount = 14;
  state.self.hand = (["b3", "b4", "b4", "b5", "b5", "b6", "b6", "b7", "c2", "c2", "d5", "d5", "d5"] as Face[])
    .map((face, i) => ({ tileId: `claim-held-${i}`, face }));
  return state;
}

function phoneClaim(prior: Snapshot): Snapshot {
  const state = discardFrom(prior, 3, "b5");
  state.game!.window!.deadlineUtc = new Date(Date.now() + 8000).toISOString();
  const options: { kind: OptionKind; faces: Face[]; tiles: number[] }[] = [
    { kind: "hu", faces: ["b5"], tiles: [] },
    { kind: "peng", faces: ["b5", "b5", "b5"], tiles: [3, 4] },
    { kind: "chi", faces: ["b3", "b4", "b5"], tiles: [0, 1] },
    { kind: "chi", faces: ["b4", "b5", "b6"], tiles: [1, 5] },
    { kind: "chi", faces: ["b5", "b6", "b7"], tiles: [5, 7] },
    { kind: "pass", faces: [], tiles: [] },
  ];
  state.self.legalOptions = options.map(({ kind, faces, tiles }, i) => ({
    kind, faces, optionId: `claim-${state.gameRevision}-${i}`, tileIds: tiles.map(at => state.self.hand[at].tileId),
  }));
  return state;
}

function phoneHuResponse(prior: Snapshot, reason: "kong" | "lastTile"): Snapshot {
  const state = discardFrom(prior, 3, "c3");
  const game = state.game!;
  game.window!.reason = reason;
  game.window!.deadlineUtc = new Date(Date.now() + 8000).toISOString();
  if (reason === "kong") {
    game.seats[3].discards.pop();
    game.seats[3].concealedCount = 11;
    game.seats[3].melds = [{ kind: "peng", fromSeat: 2, tiles: ["c3", "c3", "c3"] }];
  } else game.wallCount = 0;
  state.self.hand = (["b1", "b2", "b3", "b4", "b5", "b6", "c1", "c2", "d2", "d2", "d3", "d4", "d5"] as Face[])
    .map((face, i) => ({ tileId: `win-held-${i}`, face }));
  state.self.legalOptions = [
    { kind: "hu", faces: ["c3"], tileIds: [], optionId: `${reason}-win` },
    { kind: "pass", faces: [], tileIds: [], optionId: `${reason}-pass` },
  ];
  return state;
}

const kongFaces: Tile[] = [{ tileId: "private-rear", face: "c3" }, { tileId: "private-front", face: "c6" }];

function kongCandidate(revision: number, method: "sum" | "lower" | "tail", seat: Seat = 0): Snapshot {
  const state = frame(revision, 1, false);
  state.room.rulesVersion = "changsha-two-tile-kong-v1";
  const game = state.game!;
  game.turnSeat = seat;
  game.wallCount = { sum: 40, lower: 4, tail: 0 }[method];
  game.kongRoll = { seat, dice: [2, 5], lowerDie: 2, stackMethod: method, stackCount: { sum: 7, lower: 2, tail: 1 }[method] };
  game.seats[seat].melds = [{ kind: "gang", method: "open", fromSeat: 2, tiles: ["d3", "d3", "d3", "d3"] }];
  state.self.hand = (seat === 0
    ? ["b1", "b2", "b3", "b4", "b5", "b6", "c1", "c2", "d2", "d2"]
    : ["b1", "b2", "b3", "b4", "b5", "b6", "c4", "c5", "d2", "d2", "d7", "d8", "d9"]
  ).map((face, i) => ({ tileId: `kong-held-${i}`, face: face as Face }));
  game.seats[seat].concealedCount = 10;
  game.seats[0].concealedCount = state.self.hand.length;
  if (seat === 0) {
    const replacements = state.self.kongReplacements = method === "tail" ? kongFaces.slice(1) : kongFaces;
    state.self.legalOptions = [
      ...(method === "tail" ? [] : [{ kind: "hu" as const, optionId: "own-hu", tileIds: ["private-rear"], faces: ["c3" as const] }]),
      { kind: "discardKong", optionId: "own-discard", tileIds: replacements.map(tile => tile.tileId), faces: replacements.map(tile => tile.face) },
    ];
  }
  return state;
}

function kongBatch(prior: Snapshot, faces: Face[], eligible: boolean): Snapshot {
  const state = advance(prior);
  const game = state.game!;
  const seat = game.turnSeat!;
  game.seats[seat].discards.push(...faces);
  game.phase = "claim";
  game.turnSeat = game.kongRoll = null;
  game.window = { ...game.window!, windowId: `kong-${state.gameRevision}`, anchorGameRevision: state.gameRevision, reason: "kong",
    trigger: { seat, faces } };
  delete state.self.kongReplacements;
  state.self.legalOptions = eligible ? [
    ...faces.map((face, i) => ({ kind: "hu" as const, optionId: `cannon-${i + 1}`, tileIds: [], faces: [face] })),
    { kind: "pass", optionId: "pass-cannon", tileIds: [], faces: [] },
  ] : [];
  return state;
}

function kongChoice(snapshot: Snapshot, optionId: string) {
  const { windowId, anchorGameRevision } = snapshot.game!.window!;
  return { op: "choose", payload: { roomId: snapshot.roomId, windowId, anchorGameRevision, optionId } };
}

async function assertKongArt(tiles: Locator, faces: Face[], width: number, height: number) {
  await expect(tiles).toHaveCount(faces.length);
  for (const [i, face] of faces.entries()) {
    const tile = tiles.nth(i);
    const use = tile.locator("use");
    await expect(use).toHaveAttribute("href", new RegExp(`#lt-${face}$`));
    await expect.poll(() => use.evaluate(node => (node as SVGGraphicsElement).getBBox().width)).toBeGreaterThan(0);
    await expect(tile).toBeInViewport({ ratio: 1 });
    const box = (await tile.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(width);
    expect(box.height).toBeGreaterThanOrEqual(height);
  }
}

for (const [width, height, method, label, roll] of [
  [320, 730, "sum", "Hu · Win: 3 characters", "Dice sum selects stack 7"],
  [740, 320, "lower", "Discard both", "Lower die selects stack 2"],
  [1280, 720, "sum", "Hu · Win: 3 characters, replacement 2", "Dice sum selects stack 7"],
] as const) {
  test(`Kong replacement controls commit one current choice at ${width}×${height} (controlled snapshots)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const offer = kongCandidate(31, method);
    const sameFace = width === 1280;
    if (sameFace) {
      offer.self.kongReplacements = [kongFaces[0], { ...kongFaces[1], face: "c3" }];
      offer.self.legalOptions.push({ kind: "hu", optionId: "own-hu-front", tileIds: ["private-front"], faces: ["c3"] });
      offer.self.legalOptions.find(option => option.kind === "discardKong")!.faces = ["c3", "c3"];
    }
    const before = structuredClone(offer);
    before.gameRevision--;
    before.game!.window!.windowId = "before-replacements";
    before.self.kongReplacements = undefined;
    before.self.legalOptions = [];
    before.game!.kongRoll = null;
    const wire = await open(page, before);
    if (width === 740) await page.addStyleTag({ content: ":root { --safe-t: 10px; --safe-r: 22px; --safe-b: 13px; --safe-l: 25px; }" });
    await expect(page.locator(".seat-cast .seat-actor")).toHaveCount(4);
    const rack = page.locator(".rack");
    const dock = await rack.boundingBox();
    const tiles = await rack.locator(".hand-tile").evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.tileId));
    wire.publish(offer);
    const replacements = page.getByRole("group", { name: "Kong replacements" });
    await expect(replacements).toBeVisible();
    await expect(page.locator(".hall-dial-roll")).toHaveText(method === "sum" ? "Sum #7" : "Low #2");
    await expect(page.locator(".board-center [role=status]")).toHaveText(`Kong roll: 2 and 5. ${roll} from the tail.`);
    await assertKongArt(replacements.locator(".tile-art"), ["c3", sameFace ? "c3" : "c6"], 30, 36);
    await expect(replacements.getByRole("img", { name: "6 characters" })).toHaveCount(sameFace ? 0 : 1);
    await expect(replacements.getByRole("button")).toHaveCount(sameFace ? 3 : 2);
    await expect(replacements.getByRole("button", {
      name: sameFace ? "Hu · Win: 3 characters, replacement 1" : "Hu · Win: 3 characters", exact: true,
    })).toBeEnabled();
    await expect(replacements.getByRole("button", { name: "Discard both", exact: true })).toBeEnabled();
    await expect(page.locator(".center-trigger .tile-target, .river .last-discard, .hand-tile.is-drawn, .discard-confirm:visible")).toHaveCount(0);
    expect(await rack.locator(".hand-tile").evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.tileId))).toEqual(tiles);
    expect(await rack.boundingBox()).toEqual(dock);
    for (const control of [...await replacements.getByRole("button").all(),
      page.getByRole("button", { name: "Pause", exact: true }), page.getByRole("button", { name: "Table options" })]) {
      await expect(control).toBeInViewport({ ratio: 1 });
      const box = (await control.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      expect(await control.evaluate(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      })).toBe(true);
    }
    expect(await page.evaluate(() => [document.documentElement.scrollWidth, scrollY])).toEqual([width, 0]);
    await page.screenshot({ path: info.outputPath(`kong-replacements-${width}x${height}.png`), animations: "disabled" });

    const settings = page.getByRole("button", { name: "Settings" });
    await settings.tap();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings).toBeFocused();
    expect(wire.commands).toHaveLength(0);
    const choice = replacements.getByRole("button", { name: label, exact: true });
    if (method === "sum") await choice.press("Enter");
    else await choice.tap();
    await expect(choice).toBeDisabled();
    await choice.dispatchEvent("click");
    await expect(replacements.locator(".tile-art")).toHaveCount(2);
    await expect(page.locator(".last-discard")).toHaveCount(0);
    expect(await rack.boundingBox()).toEqual(dock);
    await expect.poll(() => wire.commands.map(({ op, payload }) => ({ op, payload })))
      .toEqual([kongChoice(offer, sameFace ? "own-hu-front" : method === "sum" ? "own-hu" : "own-discard")]);
    if (method === "lower") {
      wire.publish(kongBatch(offer, ["c3", "c6"], false), wire.commands[0]);
      await expect(replacements).toBeHidden();
      await expect(page.locator(".hall-dial-roll")).toBeHidden();
      await assertKongArt(page.getByRole("group", { name: "Kong discards" }).locator(".tile-art"), ["c3", "c6"], 24, 28);
      await expect(page.locator(".river--near .last-discard")).toHaveCount(2);
      expect(wire.commands).toHaveLength(1);
    }
  });
}

test("v2 sends a post-Peng concealed Kong choice and shows its released batch (controlled snapshots)", async ({ page, baseURL }) => {
  const mount = new URL(baseURL!);
  const entry = /^\/(?:game-)?portal\/$/.test(mount.pathname) ? new URL("mahjong/", mount).href : origin;
  const afterPeng = frame(30, 1, false);
  afterPeng.room.rulesVersion = "changsha-two-tile-kong-v2";
  afterPeng.game!.turnSeat = 0;
  afterPeng.game!.seats[0].melds = [
    { kind: "chi", fromSeat: 3, tiles: ["b1", "b2", "b3"] },
    { kind: "peng", fromSeat: 1, tiles: ["d9", "d9", "d9"] },
  ];
  const faces = ["b6", "b6", "b6", "b6", "c3", "c4", "c5", "c5"] as const;
  const rack = afterPeng.self.hand = faces.map((face, i) => ({ tileId: `post-peng-${i}`, face }));
  afterPeng.game!.seats[0].concealedCount = rack.length;
  const quad = rack.slice(0, 4);
  afterPeng.self.legalOptions = [
    ...rack.map(tile => ({ kind: "discard" as const, optionId: `drop-${tile.tileId}`, tileIds: [tile.tileId], faces: [tile.face] })),
    ...(["bu", "gang"] as const).map(kind => ({ kind, optionId: `quad-${kind}`,
      tileIds: quad.map(tile => tile.tileId), faces: quad.map(tile => tile.face) })),
  ];
  const wire = await open(page, afterPeng, true, true, entry);
  await expect(page.locator(".rack .hand-tile")).toHaveCount(8);
  await expect(page.locator(".rack .is-drawn")).toHaveCount(0);
  const options = page.getByRole("group", { name: "Available table actions" });
  await expect(options.getByRole("button", { name: /^Supplement:/ })).toBeEnabled();
  await options.getByRole("button", { name: /^Roll for Kong:/ }).tap();
  await expect.poll(() => wire.commands[0]).toMatchObject(kongChoice(afterPeng, "quad-gang"));

  const rolled = advance(afterPeng);
  const game = rolled.game!;
  game.wallCount -= 2;
  game.window = { ...game.window!, windowId: "rolled-hidden-quad", anchorGameRevision: rolled.gameRevision };
  game.kongRoll = { seat: 0, dice: [2, 5], lowerDie: 2, stackMethod: "sum", stackCount: 7 };
  game.seats[0].melds.push({ kind: "gang", method: "concealed", fromSeat: null, tiles: [null, null, null, null] });
  game.seats[0].concealedCount = 4;
  rolled.self.hand = rack.slice(4);
  rolled.self.kongReplacements = kongFaces;
  const released = kongFaces.map(tile => tile.face);
  rolled.self.legalOptions = [{ kind: "discardKong", optionId: "release-quad", tileIds: kongFaces.map(tile => tile.tileId), faces: released }];
  wire.publish(rolled, wire.commands[0]);
  const replacements = page.getByRole("group", { name: "Kong replacements" });
  await expect(replacements).toBeVisible();
  await expect(page.locator(".rack .hand-tile")).toHaveCount(4);
  await expect(page.locator(".rack .is-drawn")).toHaveCount(0);
  await replacements.getByRole("button", { name: "Discard both" }).tap();
  await expect.poll(() => wire.commands[1]).toMatchObject(kongChoice(rolled, "release-quad"));
  wire.publish(kongBatch(rolled, released, false), wire.commands[1]);
  await expect(replacements).toBeHidden();
  await expect(page.getByRole("group", { name: "Kong discards" })).toBeVisible();
  await expect(page.locator(".river--near .last-discard")).toHaveCount(2);
});

test("short-wall Kong shows one real replacement and never submits after expiry or on reconnect (controlled snapshots)", async ({ page }) => {
  const offer = kongCandidate(25, "tail");
  const wire = await open(page, offer, true);
  await page.getByRole("button", { name: "Changsha rules" }).tap();
  await expect(page.getByRole("dialog", { name: "Changsha rules" })
    .getByText("This original Two-tile Kong table requires a draw before a concealed Kong.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.clock.install();
  const replacements = page.getByRole("group", { name: "Kong replacements" });
  const discard = replacements.getByRole("button", { name: "Discard replacement", exact: true });
  await expect(discard).toBeEnabled();
  await expect(replacements.getByRole("button")).toHaveCount(1);
  await assertKongArt(replacements.locator(".tile-art"), ["c6"], 30, 36);
  await expect(page.locator(".hall-dial-roll")).toHaveText("Rear #1");
  await expect(page.locator(".board-center [role=status]")).toHaveText("Kong roll: 2 and 5. Rear fallback selects stack 1 from the tail.");
  await discard.focus();
  await page.keyboard.press("Escape");
  await page.clock.fastForward(31_000);
  await expect(page.getByRole("timer")).toHaveText("0s");
  await expect(discard).toBeDisabled();
  await discard.dispatchEvent("click");
  expect(wire.commands).toHaveLength(0);

  const committed = kongBatch(offer, ["c6"], false);
  wire.reconnect(committed);
  await expect(replacements).toBeHidden();
  await assertKongArt(page.getByRole("group", { name: "Kong discards" }).locator(".tile-art"), ["c6"], 24, 28);
  await expect(page.locator(".hall-dial-roll")).toBeHidden();
  await expect(page.locator(".effect-flight")).toHaveCount(0);
  expect(wire.commands).toHaveLength(0);
});

for (const [width, height, faces, label] of [
  [320, 730, ["c3", "c6"], "Hu · Win: 6 characters"],
  [1280, 720, ["c6", "c6"], "Hu · Win · Tile 2: 6 characters"],
] as const) {
  test(`Kong Cannon uses one offered tile at ${width}×${height} (controlled snapshots)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const turn = kongCandidate(40, "sum", 3);
    turn.game!.seats[1].discards = ["b1", "b4", "b7", "d5", "d8", "c3", "c4", "c5", "c6"];
    const wire = await open(page, turn, true);
    if (width === 320) {
      await page.addStyleTag({ content: ".turn-title { font-family: monospace; letter-spacing: .12rem; }" });
    }
    await expect(page.locator(".hall-dial-roll")).toHaveText("Sum #7");
    await expect(page.getByRole("group", { name: "Kong replacements" })).toHaveCount(0);
    await expect(page.locator(".center-trigger .tile-target, .kong-discards .tile-target")).toHaveCount(0);
    await expect(page.locator(".choice-list button")).toHaveCount(0);
    const rack = page.locator(".rack");
    const dock = await rack.boundingBox();
    const offer = kongBatch(turn, [...faces], true);
    wire.publish(offer);
    const choices = page.getByRole("group", { name: "Available table actions" });
    const discards = page.getByRole("group", { name: "Kong discards" });
    await expect(choices).toHaveClass(width === 320 ? /phone-claim/ : "choice-list kong-claim");
    await expect(page.locator(".hall-dial-roll")).toBeHidden();
    await assertKongArt(discards.locator(".tile-art"), [...faces], 24, 28);
    if (width === 1280) {
      const panel = (await discards.boundingBox())!;
      const right = (await page.locator(".river--right").boundingBox())!;
      expect(panel.x + panel.width).toBeLessThan(right.x);
      // Exercise the wider title metrics seen on the Linux runner.
      await page.addStyleTag({ content: ".kong-discards .kong-title { letter-spacing: .12em; }" });
      for (const item of [discards, discards.locator(".kong-title")]) {
        const box = (await item.boundingBox())!;
        expect(box.x + box.width).toBeLessThan(right.x);
      }
    }
    const river = page.locator(".river--left .last-discard");
    await expect(river).toHaveCount(2);
    for (const [i, face] of faces.entries()) await expect(river.nth(i).locator("use")).toHaveAttribute("href", new RegExp(`#lt-${face}$`));
    const controls = choices.getByRole("button");
    await expect(controls).toHaveCount(3);
    await assertKongArt(choices.locator("button .tile-art"), [...faces], 24, 28);
    await expect(choices.getByRole("button", { name: "Pass", exact: true })).toBeEnabled();
    expect(await rack.boundingBox()).toEqual(dock);
    const title = (await discards.getByText("Kong discards", { exact: true }).boundingBox())!;
    const firstTile = (await discards.locator(".tile-art").first().boundingBox())!;
    expect(title.y + title.height).toBeLessThanOrEqual(firstTile.y);
    const selected = choices.getByRole("button", { name: label, exact: true });
    const dimensions = (await selected.boundingBox())!;
    expect(Math.min(dimensions.height, dimensions.width)).toBeGreaterThanOrEqual(44);
    if (width === 320) await selected.tap();
    else await selected.press("Enter");
    await expect.poll(() => wire.commands.map(({ op, payload }) => ({ op, payload })))
      .toEqual([kongChoice(offer, "cannon-2")]);

    const result = settled(offer, [0]);
    result.game!.wallCount = 0;
    result.game!.settlement!.sourceSeat = 3;
    result.game!.settlement!.winners[0].winningTiles = ["c6"];
    result.game!.settlement!.winners[0].patterns = [{ code: "kongCannon", label: "Kong Cannon", points: 6 }];
    result.game!.settlement!.birds = ["d5"];
    wire.publish(result, wire.commands[0]);
    const results = page.getByRole("dialog", { name: "Hand results" });
    await expect(results.getByText("Two-tile Kong · Two birds", { exact: true })).toBeVisible();
    const winning = results.getByRole("group", { name: "Winning tile" }).getByRole("img");
    await expect(winning).toHaveCount(1);
    await expect(winning).toHaveAccessibleName("6 characters");
    await expect(results.getByText("Only one wall tile remained after the win.")).toBeVisible();
  });
}

const claimLabels = [
  "Hu · Win: 5 bamboo", "Peng: 5 bamboo, 5 bamboo, 5 bamboo",
  "Cha: 3 bamboo, 4 bamboo, 5 bamboo", "Cha: 4 bamboo, 5 bamboo, 6 bamboo", "Cha: 5 bamboo, 6 bamboo, 7 bamboo", "Pass",
];

for (const [width, height] of [[320, 700], [740, 320]] as const) {
  test(`portal shared Table options leave the claim rack in reach at ${width}×${height}`, async ({ page, baseURL }) => {
    const mount = new URL(baseURL!);
    test.skip(!/^\/(?:game-)?portal\/$/.test(mount.pathname), "Requires the mounted Mahjong client.");
    await page.setViewportSize({ width, height });
    const turn = phoneClaimTurn(30);
    turn.room.rulesVersion = "changsha-two-tile-kong-v1";
    turn.room.hostSeat = width === 320 ? 1 : 0;
    turn.room.seats[1].kind = "human";
    const wire = await open(page, turn, true, true, new URL("mahjong/", mount).href);
    const inset = width === 740 ? { top: 10, right: 22, bottom: 13, left: 25 } : { top: 8, right: 7, bottom: 9, left: 6 };
    await page.addStyleTag({ content: `:root { --safe-t: ${inset.top}px; --safe-r: ${inset.right}px;
      --safe-b: ${inset.bottom}px; --safe-l: ${inset.left}px; }` });
    const rack = page.locator(".rack");
    const tools = page.getByRole("button", { name: "Table options" });
    await expect(tools).toBeEnabled();
    const before = await rack.boundingBox();
    const offer = phoneClaim(turn);
    wire.publish(offer);
    const choices = page.locator(".choice-list");
    await expect(choices.getByRole("button")).toHaveCount(6);
    await tools.tap();
    await expect(page.getByRole("dialog", { name: "Table options" }).getByRole("button", { name: "Leave table" })).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(tools).toBeFocused();
    expect(await rack.boundingBox()).toEqual(before);
    expect(await page.evaluate(() => [document.documentElement.scrollWidth, scrollY])).toEqual([width, 0]);
    for (const locator of [tools, rack, choices.getByRole("button", { name: "Pass" })]) {
      const box = (await locator.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(inset.left);
      expect(box.y).toBeGreaterThanOrEqual(inset.top);
      expect(box.x + box.width).toBeLessThanOrEqual(width - inset.right + .5);
      expect(box.y + box.height).toBeLessThanOrEqual(height - inset.bottom + .5);
    }
    await choices.getByRole("button", { name: "Pass" }).tap();
    await expect.poll(() => wire.commands[0]).toMatchObject({
      op: "choose", payload: { roomId: offer.roomId, windowId: offer.game!.window!.windowId,
        anchorGameRevision: offer.game!.window!.anchorGameRevision, optionId: offer.self.legalOptions.at(-1)!.optionId },
    });
  });
}

for (const [width, height, picked] of [[320, 700, 3], [740, 320, 4], [667, 320, 1], [430, 844, 2]] as const) {
  test(`compact phone claim options are legible and submit the exact tap at ${width}×${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const turn = phoneClaimTurn(30);
    const wire = await open(page, turn);
    const rack = page.locator(".rack");
    const board = page.locator(".board-stage");
    const choices = page.locator(".choice-list");
    const settings = page.getByRole("button", { name: "Settings" });
    await expect(rack).toBeVisible();
    await expect(choices).toBeHidden();
    if (width === 740) {
      await page.evaluate(() => {
        ["t", "r", "b", "l"].forEach((edge, i) => document.documentElement.style
          .setProperty(`--safe-${edge}`, `${[10, 22, 13, 25][i]}px`));
      });
    }
    if (width === 740 || width === 667) {
      // Reproduce the wrapped action hint with wider text metrics, independently of the host font.
      await page.addStyleTag({ content: ".action-hint { word-spacing: .1em; letter-spacing: .04em; }" });
    }
    if (width === 320) {
      // Exercise wider status text and timer metrics without depending on the runner's installed fonts.
      await page.addStyleTag({ content: ".turn-title { word-spacing: .18em; letter-spacing: .045em; } .timer { letter-spacing: .08em; }" });
    }
    const before = await rack.boundingBox();
    await settings.focus();
    const offer = phoneClaim(turn);
    wire.publish(offer);
    await expect(choices.getByRole("button")).toHaveCount(6);
    await expect(page.locator(".seat-cast .seat-actor")).toHaveCount(4);
    if (width === 320 || width === 740) {
      await page.screenshot({ path: info.outputPath(`phone-claim-${width}.png`), fullPage: true });
    }
    await expect(settings).toBeFocused();
    await expect(page.locator(".table-actions .choice-list")).toHaveCount(0);
    const controls = choices.getByRole("button");
    for (const [i, label] of claimLabels.entries()) {
      await expect(controls.nth(i)).toHaveAccessibleName(label);
      const { width, height } = (await controls.nth(i).boundingBox())!;
      expect(Math.min(width, height), label).toBeGreaterThanOrEqual(44);
      const previews = controls.nth(i).locator(".tile-art");
      const faces = offer.self.legalOptions[i].faces;
      await expect(previews).toHaveCount(faces.length);
      for (const [j, face] of faces.entries()) {
        const artUse = previews.nth(j).locator("use");
        await expect(artUse).toHaveAttribute("href", new RegExp(`#lt-${face}$`));
        await expect.poll(() => artUse.evaluate(use => (use as SVGGraphicsElement).getBBox().width)).toBeGreaterThan(0);
        const art = (await previews.nth(j).boundingBox())!;
        expect(art.width).toBeGreaterThanOrEqual(23);
        expect(art.height).toBeGreaterThanOrEqual(29);
      }
    }
    const box = (await choices.boundingBox())!;
    const stage = (await board.boundingBox())!;
    expect(await rack.boundingBox()).toEqual(before);
    expect(box.x + box.width / 2).toBeCloseTo(stage.x + stage.width / 2, 0);
    expect(box.y + box.height / 2).toBeCloseTo(stage.y + stage.height / 2, 0);
    expect(box.y + box.height).toBeLessThan(before!.y);
    expect(await page.evaluate(() => [document.documentElement.scrollWidth, scrollY])).toEqual([width, 0]);
    await expect(choices.locator(".claim-time")).toHaveText(/^[1-8]s$/);
    await expect(choices.getByRole("button", { name: "Pass" })).toBeInViewport({ ratio: 1 });
    const tile = rack.locator(".hand-tile").first();
    const tilePoint = await midpoint(tile);
    expect(await tile.evaluate((node, { x, y }) => node.contains(document.elementFromPoint(x, y)), tilePoint)).toBe(true);

    if (width === 320) {
      const onBoard = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await settings.tap();
      const dialog = page.getByRole("dialog", { name: "Settings" });
      await expect(dialog).toBeVisible();
      expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest("dialog[open]"), onBoard)).toBe(true);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(choices).toBeVisible();
      expect(wire.commands).toHaveLength(0);
    }

    const pass = controls.last();
    if (width === 320 || width === 740) {
      const inspect = page.getByRole("button", { name: "Exposed tiles", exact: true });
      const viewer = page.getByRole("region", { name: "Exposed tiles" });
      await inspect.tap();
      await expect(viewer.getByRole("heading", { level: 2 })).toBeInViewport();
      await expect(controls.first()).toBeInViewport({ ratio: 1 });
      await expect(pass).toBeInViewport({ ratio: 1 });
      await viewer.getByRole("button", { name: "Back to table" }).tap();
      await expect(inspect).toBeFocused();
      expect(await rack.boundingBox()).toEqual(before);
      expect(wire.commands).toHaveLength(0);
    }
    const passBeforeScroll = await pass.boundingBox();
    const option = controls.nth(picked);
    await option.scrollIntoViewIfNeeded();
    expect(await pass.boundingBox()).toEqual(passBeforeScroll);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    expect(await option.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
    const point = await midpoint(option);
    const original = choices.locator("button").nth(picked);
    await page.touchscreen.tap(point.x, point.y);
    await expect(choices).toBeHidden();
    await expect.poll(() => wire.commands.map(command => command.payload)).toEqual([{
      roomId: offer.roomId, windowId: offer.game!.window!.windowId,
      anchorGameRevision: offer.game!.window!.anchorGameRevision, optionId: offer.self.legalOptions[picked].optionId,
    }]);
    await original.dispatchEvent("click");
    const committed = advance(offer);
    committed.self.legalOptions = [];
    wire.publish(committed, wire.commands[0]);
    await expect(choices.locator("button")).toHaveCount(0);
    expect(wire.commands).toHaveLength(1);
    expect(await rack.boundingBox()).toEqual(before);
  });
}

test("short landscape phone claim choices scroll without moving Pass or the rack", async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 320 });
  const turn = phoneClaimTurn(30);
  turn.self.hand = turn.self.hand.filter(tile => ["b3", "b4", "b6", "b7"].includes(tile.face))
    .filter((tile, i, tiles) => tiles.findIndex(other => other.face === tile.face) === i);
  turn.game!.seats[0].concealedCount = turn.self.hand.length;
  turn.game!.seats[0].melds = [
    { kind: "chi", fromSeat: 3, tiles: ["c1", "c2", "c3"] },
    { kind: "peng", fromSeat: 1, tiles: ["d1", "d1", "d1"] },
    { kind: "peng", fromSeat: 2, tiles: ["d5", "d5", "d5"] },
  ];
  const wire = await open(page, turn);
  const state = discardFrom(turn, 3, "b5");
  const patterns: Face[][] = [["b3", "b4", "b5"], ["b4", "b5", "b6"], ["b5", "b6", "b7"]];
  state.self.legalOptions = patterns.map((faces, i) => ({
    kind: "chi", optionId: `scroll-chi-${i}`, faces,
    tileIds: turn.self.hand.filter(tile => faces.includes(tile.face)).map(tile => tile.tileId),
  }));
  state.self.legalOptions.push({ kind: "pass", faces: [], tileIds: [], optionId: "scroll-pass" });
  const rack = page.locator(".rack");
  await expect(rack).toBeVisible();
  const before = await rack.boundingBox();
  wire.publish(state);
  const choices = page.locator(".choice-list");
  const scrolling = choices.locator(".choice-options");
  const pass = choices.getByRole("button", { name: "Pass" });
  await expect(pass).toBeInViewport({ ratio: 1 });
  const pinned = await pass.boundingBox();
  expect(await scrolling.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  const last = choices.getByRole("button", { name: claimLabels[4] });
  await last.scrollIntoViewIfNeeded();
  expect(await scrolling.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  expect(await pass.boundingBox()).toEqual(pinned);
  expect(await rack.boundingBox()).toEqual(before);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  const point = await midpoint(pass);
  await page.touchscreen.tap(point.x, point.y);
  await expect.poll(() => wire.commands.map(command => command.payload)).toEqual([{
    roomId: state.roomId, windowId: state.game!.window!.windowId,
    anchorGameRevision: state.game!.window!.anchorGameRevision, optionId: "scroll-pass",
  }]);
});

test("compact phone claim options track the current deadline, pause, re-sync and disconnect", async ({ page }) => {
  const turn = phoneClaimTurn(30);
  const wire = await open(page, turn);
  await page.clock.install();
  const first = phoneClaim(turn);
  wire.publish(first);
  const pane = page.locator(".choice-list");
  const pass = pane.getByRole("button", { name: "Pass" });
  await expect(pass).toBeVisible();
  await pass.focus();
  await page.keyboard.press("Escape");
  await expect(pass).toBeFocused();
  const peerResponse = advance(first);
  wire.publish(peerResponse);
  await expect(pass).toBeFocused();
  const oldPass = (await pass.elementHandle())!;

  const paused = structuredClone(peerResponse);
  paused.roomRevision++;
  paused.room.paused = true;
  paused.room.autoResumeAtUtc = new Date(Date.now() + 60000).toISOString();
  paused.game!.window!.deadlineUtc = null;
  wire.publish(paused);
  await expect(pane).toBeHidden();
  await oldPass.dispatchEvent("click");
  expect(wire.commands).toHaveLength(0);
  const resumed = structuredClone(peerResponse);
  resumed.roomRevision = paused.roomRevision + 1;
  resumed.game!.window!.deadlineUtc = new Date(Date.now() + 8000).toISOString();
  wire.publish(resumed);
  await expect(pass).toBeVisible();
  await page.clock.fastForward(9000);
  await expect(page.getByRole("timer")).toHaveText("0s");
  await expect(pane).toBeHidden();
  await oldPass.dispatchEvent("click");

  const kong = phoneHuResponse(resumed, "kong");
  wire.publish(kong);
  const hu = pane.getByRole("button", { name: "Hu · Win: 3 characters" });
  await expect(hu).toBeVisible();
  await expect(pane).toContainText("Kong response");
  await oldPass.dispatchEvent("click");
  await hu.press("Enter");
  await expect(pane).toBeHidden();
  await expect.poll(() => wire.commands.map(command => command.payload)).toEqual([{
    roomId: kong.roomId, windowId: kong.game!.window!.windowId,
    anchorGameRevision: kong.game!.window!.anchorGameRevision, optionId: "kong-win",
  }]);
  const drawOffer = phoneClaimTurn(kong.gameRevision + 1);
  drawOffer.roomRevision = kong.roomRevision;
  drawOffer.game!.turnSeat = 0;
  drawOffer.game!.wallCount = 1;
  drawOffer.game!.window!.reason = "lastTile";
  drawOffer.self.legalOptions = [
    { kind: "draw", faces: [], tileIds: [], optionId: "last-tile-draw" },
    { kind: "pass", faces: [], tileIds: [], optionId: "last-tile-skip" },
  ];
  wire.reject(drawOffer, wire.commands[0], "stale_window");
  await expect(page.getByText("That decision window has closed.", { exact: false })).toBeVisible();
  await expect(page.locator(".table-actions").getByRole("button", { name: "Draw" })).toBeEnabled();

  const last = phoneHuResponse(drawOffer, "lastTile");
  wire.publish(last);
  await expect(pane).toContainText("Last tile");
  await expect(hu).toBeVisible();
  const later = phoneClaimTurn(last.gameRevision + 1);
  wire.reconnect(later);
  await expect(pane).toBeHidden();
  await expect(page.locator('.connection[data-status="online"]')).toBeVisible();
  await page.reload();
  await expect(page.locator(".rack")).toBeVisible();
  await expect(pane).toBeHidden();
  expect(wire.commands).toHaveLength(1);
});

test("claim choices stay docked on desktop, narrow mouse windows and full-screen or split-view tablets", async ({ browser }) => {
  const layouts = [
    { viewport: { width: 1440, height: 900 }, screen: { width: 1440, height: 900 }, touch: false, preview: 19 },
    { viewport: { width: 400, height: 780 }, screen: { width: 430, height: 844 }, touch: false, preview: 14 },
    { viewport: { width: 1024, height: 800 }, screen: { width: 1024, height: 1366 }, touch: true, preview: 19 },
    { viewport: { width: 410, height: 800 }, screen: { width: 1024, height: 1366 }, touch: true, preview: 14 },
  ];
  for (const { viewport, screen, touch, preview } of layouts) {
    const context = await browser.newContext({ viewport, screen, deviceScaleFactor: 1, isMobile: touch, hasTouch: touch });
    try {
      const page = await context.newPage();
      const turn = phoneClaimTurn(30);
      await open(page, phoneClaim(turn));
      expect(await page.evaluate(() => ({
        screen: { width: window.screen.width, height: window.screen.height },
        touch: matchMedia("(pointer: coarse) and (hover: none)").matches,
      }))).toEqual({ screen, touch });
      const choices = page.locator(".table-actions .choice-list");
      const first = choices.getByRole("button", { name: claimLabels[0] });
      await expect(first).toBeEnabled();
      expect((await first.locator(".tile-target").boundingBox())!.width).toBe(preview);
      await first.focus();
      await page.keyboard.press("Tab");
      await expect(choices.getByRole("button", { name: claimLabels[1] })).toBeFocused();
      await expect(choices.locator(".claim-context")).toBeHidden();
    } finally { await context.close(); }
  }
});

test("the resting cast blinks and fidgets without competing with table actions", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 740, height: 320 });
  const initial = frame(17);
  const mount = baseURL && new URL(baseURL);
  const entry = mount && /^\/(?:game-)?portal\/$/.test(mount.pathname) ? new URL("mahjong/", mount).href : origin;
  const wire = await open(page, initial, false, true, entry);
  const cast = page.locator(".seat-cast");
  await expect(cast.locator(".seat-actor")).toHaveCount(4);
  const idles = () => cast.evaluate(root => root.getAnimations({ subtree: true }).filter(animation =>
    (animation.effect as KeyframeEffect).getComputedTiming().iterations === Infinity).length);
  await expect.poll(idles).toBe(12);
  const sampled = await cast.evaluate(root => {
    const props = () => ({
      boxes: [...document.querySelectorAll(".seat-actor, .seat-label, .rack, .hand-tile, .discard-confirm")].map(node =>
        node.getBoundingClientRect().toJSON()),
      joints: [...root.querySelectorAll("[data-joint]")].map(node => getComputedStyle(node).transform),
    });
    const motion = root.getAnimations({ subtree: true }).filter(animation => animation.effect?.getTiming().iterations === Infinity).map(animation => {
      const effect = animation.effect as KeyframeEffect;
      const mark = effect.target!;
      const { delay = 0, duration } = effect.getComputedTiming();
      const pose = mark.getAttribute("data-eyes");
      animation.pause();
      animation.currentTime = delay;
      return { animation, mark, pose, delay, duration: Number(duration), seat: mark.closest(".seat-actor")!.getAttribute("data-character") };
    });
    const before = props();
    const moves = motion.map(({ animation, mark, pose, delay, duration, seat }) => {
      const value = () => getComputedStyle(mark)[pose ? "opacity" : "transform"];
      const rest = value();
      animation.currentTime = delay + duration * (pose ? .026 : .095);
      return { seat, pose, delay, duration, rest, peak: value() };
    });
    (root as Element & { storedIdles?: Animation[] }).storedIdles = motion.map(move => move.animation);
    return { before, peak: props(), moves };
  });
  expect(sampled.peak).toEqual(sampled.before);
  expect(sampled.moves.every(move => move.rest !== move.peak)).toBe(true);
  const blinks = sampled.moves.filter(move => move.pose === "open");
  expect(new Set(blinks.map(move => move.delay)).size).toBe(4);
  expect(new Set(blinks.map(move => move.duration)).size).toBe(4);
  expect(blinks.every(move => move.rest === "1" && move.peak === "0")).toBe(true);
  expect(sampled.moves.filter(move => move.pose === "closed").every(move => move.rest === "0" && move.peak === "1")).toBe(true);
  expect(sampled.moves.filter(move => !move.pose).map(move => move.seat)).toEqual(["Maple", "Pip", "Tallow", "Nori"]);
  const sameTimers = () => cast.evaluate(root => {
    const stored = (root as Element & { storedIdles?: Animation[] }).storedIdles!;
    const current = root.getAnimations({ subtree: true });
    return stored.filter(animation => current.includes(animation) && animation.playState === "paused").length;
  });

  const eye = await midpoint(eyes(actor(page, 1), "open").locator("ellipse").first());
  await page.touchscreen.tap(eye.x, eye.y);
  const viewer = page.getByRole("region", { name: "Exposed tiles" });
  await expect(viewer.getByRole("heading", { name: "Willow (South)" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(wire.commands).toHaveLength(0);

  const called = advance(initial);
  called.game!.seats[1].melds.push({ kind: "peng", fromSeat: 0, tiles: ["b8", "b8", "b8"] });
  wire.publish(called);
  await expect(actor(page, 1)).toHaveAttribute("data-gesture", "call");
  await expect(eyes(actor(page, 1), "open")).toHaveCSS("opacity", "1");
  await expect(eyes(actor(page, 1), "closed")).toHaveCSS("opacity", "0");
  await expect(eyes(actor(page, 2), "closed")).toHaveCSS("opacity", "1");
  expect(await sameTimers()).toBe(12);
  await finishCast(page);
  expect(await sameTimers()).toBe(12);

  const claim = discardFrom(called, 3, "c4");
  wire.publish(claim);
  await expect(actor(page, 3)).toHaveAttribute("data-gesture", "discard");
  await expect(page.locator(".turn-title")).toHaveText("Claim window");
  expect(await sameTimers()).toBe(12);
  await expect(eyes(actor(page, 0), "closed")).toHaveCSS("opacity", "1");
  await finishCast(page);

  const turn = advance(claim);
  turn.game!.phase = "turn";
  turn.game!.turnSeat = 0;
  turn.game!.window = { ...called.game!.window!, windowId: `turn-${turn.gameRevision}`, anchorGameRevision: turn.gameRevision };
  turn.self = called.self;
  wire.publish(turn);
  await expect(page.locator(".turn-title")).toHaveText("Your turn");
  expect(await sameTimers()).toBe(12);

  const paused = structuredClone(turn);
  paused.roomRevision++;
  paused.room.paused = true;
  paused.room.autoResumeAtUtc = new Date(Date.now() + 60_000).toISOString();
  paused.game!.window!.deadlineUtc = null;
  wire.publish(paused);
  await expect(page.locator(".turn-title")).toHaveText("Table paused");
  expect(await idles()).toBe(0);
  const resumed = { ...turn, roomRevision: paused.roomRevision + 1 };
  wire.publish(resumed);
  await expect.poll(idles).toBe(12);
  expect(await sameTimers()).toBe(0);

  const suspend = (kind: "hidden" | "offline", value: boolean) => page.evaluate(({ kind, value }) => {
    const object = kind === "hidden" ? document : navigator;
    const key = kind === "hidden" ? "hidden" : "onLine";
    if (value) Object.defineProperty(object, key, { configurable: true, value: kind === "hidden" });
    else Reflect.deleteProperty(object, key);
    if (kind === "hidden") document.dispatchEvent(new Event("visibilitychange"));
    else window.dispatchEvent(new Event(value ? "offline" : "online"));
  }, { kind, value });
  for (const kind of ["hidden", "offline"] as const) {
    await suspend(kind, true);
    await expect.poll(idles).toBe(0);
    await suspend(kind, false);
    await expect.poll(idles).toBe(12);
    expect(await cast.evaluate(root => root.getAnimations({ subtree: true }).every(animation =>
      animation.effect?.getComputedTiming().progress == null))).toBe(true);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(idles).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(idles).toBe(12);

  await page.route("**/api/profile", route => route.fulfill({
    json: { ...route.request().postDataJSON(), resumeRoomId: initial.roomId },
  }));
  for (const reduced of [true, false]) {
    await page.getByRole("button", { name: "Settings" }).tap();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("checkbox", { name: "Reduce visual motion" }).setChecked(reduced);
    await settings.getByRole("button", { name: "Save settings" }).tap();
    await expect(settings.getByText("Settings saved.")).toBeVisible();
    await settings.getByRole("button", { name: "Close dialog" }).tap();
    await expect.poll(idles).toBe(reduced ? 0 : 12);
  }

  await page.getByRole("button", { name: "9 dots, drawn tile" }).tap();
  const confirm = page.getByRole("button", { name: "Discard 9 dots" });
  await expect(confirm).toBeEnabled();
  expect(wire.commands).toHaveLength(0);
  await confirm.tap();
  await expect.poll(() => wire.commands.map(command => command.payload)).toEqual([{
    roomId: resumed.roomId, windowId: resumed.game!.window!.windowId,
    anchorGameRevision: resumed.game!.window!.anchorGameRevision, optionId: "drop-private-draw",
  }]);
  expect(await idles()).toBe(12);
  const discard = discardFrom(resumed, 0, "d9");
  wire.publish(discard, wire.commands[0]);
  await expect(page.locator(".river--near .last-discard").getByRole("img", { name: "9 dots" })).toBeVisible();
  // The first changed snapshot after visibility returns still establishes the no-replay baseline.
  await expect(gesture(page)).toHaveCount(0);
  expect(await idles()).toBe(12);
  wire.publish(settled(discard));
  await expect(page.getByRole("dialog", { name: "Hand results" })).toBeVisible();
  await finishCast(page);
  expect(await idles()).toBe(0);
});

test("the four drawn eyelids visibly blink within the first seconds at phone size", async ({ page, baseURL }, info) => {
  await page.setViewportSize({ width: 390, height: 780 });
  type Sample = { character: string; milliseconds: number; width: number; height: number; path: string };
  type BlinkWindow = Window & { firstBlinks?: Sample[] };
  await page.addInitScript(() => {
    const firstBlinks: Sample[] = [];
    (window as BlinkWindow).firstBlinks = firstBlinks;
    function observe() {
      for (const actor of document.querySelectorAll(".seat-actor")) {
        const character = actor.getAttribute("data-character")!;
        if (firstBlinks.some(blink => blink.character === character)) continue;
        const open = actor.querySelector('[data-eyes="open"]')!;
        const closed = actor.querySelector<SVGPathElement>('[data-eyes="closed"]')!;
        if (!closed || Number(getComputedStyle(open).opacity) > .05 || Number(getComputedStyle(closed).opacity) < .95) continue;
        const animation = closed.getAnimations()[0];
        const { width, height } = closed.getBoundingClientRect();
        firstBlinks.push({ character, width, height, milliseconds: Number(animation.currentTime), path: closed.getAttribute("d")! });
      }
      if (firstBlinks.length < 4) requestAnimationFrame(observe);
    }
    requestAnimationFrame(observe);
  });
  const mount = baseURL && new URL(baseURL);
  const entry = mount && /^\/(?:game-)?portal\/$/.test(mount.pathname) ? new URL("mahjong/", mount).href : origin;
  await open(page, frame(17), false, false, entry);
  await expect.poll(() => page.evaluate(() => (window as BlinkWindow).firstBlinks?.length)).toBe(4);
  const blinks = (await page.evaluate(() => (window as BlinkWindow).firstBlinks))!;
  expect(blinks.map(sample => sample.character)).toEqual(["Maple", "Pip", "Tallow", "Nori"]);
  expect(blinks[0].milliseconds).toBeGreaterThan(650);
  expect(blinks[0].milliseconds).toBeLessThan(1150);
  expect(blinks.at(-1)!.milliseconds).toBeLessThan(2600);
  expect(new Set(blinks.map(blink => blink.path)).size).toBe(4);
  expect(blinks.every(blink => blink.width > 23 && blink.height > 1.4)).toBe(true);
  await info.attach("Natural blink measurements (CSS pixels and milliseconds)", {
    body: JSON.stringify(blinks, null, 2), contentType: "application/json",
  });
  const holdEyes = (closed: boolean) => page.locator(".seat-cast").evaluate((root, shut) => {
    for (const pose of root.querySelectorAll('[data-eyes="open"], [data-eyes="closed"]')) {
      const animation = pose.getAnimations()[0];
      const { delay, duration } = animation.effect!.getTiming();
      animation.pause();
      animation.currentTime = shut ? delay! + Number(duration) * .026 : 0;
    }
  }, closed);
  await holdEyes(false);
  await page.screenshot({ path: info.outputPath("phone-open-eyes.png") });
  await holdEyes(true);
  await page.screenshot({ path: info.outputPath("phone-authored-eyelids.png") });
});

test("the cast glances at the committed public river, not private Kong tiles or a rob offer", async ({ page }) => {
  const rolled = kongCandidate(211, "sum");
  const wire = await open(page, rolled, false, true);
  const gazes = page.locator(".seat-actor[data-looking]");
  await expect(page.getByRole("group", { name: "Kong replacements" })).toBeVisible();
  await expect(page.locator(".seat-actor")).toHaveCount(4);
  await expect(gazes).toHaveCount(0);

  const aim = async (target: Locator) => {
    const point = await midpoint(target);
    return page.locator(".seat-actor [data-pupils]").evaluateAll((pupils, point) => pupils.map(element => {
      const pupil = element as SVGGElement;
      const eye = pupil.closest('[data-eyes="open"]')!.getBoundingClientRect();
      const world = (pupil.parentNode as SVGGElement).getScreenCTM()!;
      const pose = new DOMMatrix(getComputedStyle(pupil).transform);
      const x = world.a * pose.m41 + world.c * pose.m42;
      const y = world.b * pose.m41 + world.d * pose.m42;
      const dx = point.x - eye.x - eye.width / 2, dy = point.y - eye.y - eye.height / 2;
      return (x * dx + y * dy) / Math.hypot(dx, dy);
    }), point);
  };
  const batch = kongBatch(rolled, ["c3", "c6"], false);
  wire.publish(batch);
  const secondTile = page.locator(".river--near").getByRole("img", { name: "6 characters" });
  await expect(page.locator(".river--near .last-discard")).toHaveCount(2);
  await expect(secondTile).toBeVisible();
  await expect.poll(async () => Math.min(...await aim(secondTile))).toBeGreaterThan(1.25);

  const drawTurn = publicTurn(batch, 1);
  wire.publish(drawTurn);
  await expect(page.locator(".turn-title")).toHaveText("Willow’s turn");
  await expect.poll(async () => Math.min(...await aim(secondTile))).toBeGreaterThan(1.25);
  const discarded = discardFrom(drawTurn, 1, "b5");
  wire.publish(discarded);
  const tile = page.locator(".river--right .last-discard").getByRole("img", { name: "5 bamboo" });
  await expect(tile).toBeVisible();
  await expect(actor(page, 1)).toHaveAttribute("data-gesture", "discard");
  await expect(actor(page, 1).locator("[data-pupils]")).toHaveCSS("transform", "matrix(1, 0, 0, 1, 3, 1)");
  await finishCast(page);
  await expect.poll(async () => Math.min(...await aim(tile))).toBeGreaterThan(1.25);

  const called = publicTurn(discarded, 2);
  called.game!.seats[1].discards.pop();
  called.game!.seats[2].melds = [{ kind: "peng", fromSeat: 1, tiles: ["b5", "b5", "b5"] }];
  wire.publish(called);
  await expect(page.locator(".effect-stamp--peng")).toHaveCount(1);
  await expect(gazes).toHaveCount(0);
  const rob = advance(called);
  rob.game!.phase = "claim";
  rob.game!.turnSeat = null;
  rob.game!.window = { ...rob.game!.window!, windowId: `rob-${rob.gameRevision}`, anchorGameRevision: rob.gameRevision,
    reason: "kong", trigger: { seat: 2, faces: ["b5"] } };
  wire.publish(rob);
  await expect(page.locator(".center-trigger").getByRole("img", { name: "5 bamboo" })).toBeVisible();
  await expect(gazes).toHaveCount(0);

  const next = publicTurn(rob, 3);
  wire.publish(next);
  const fresh = discardFrom(next, 3, "d7");
  wire.publish(fresh);
  await expect(gazes).toHaveCount(4);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(gazes).toHaveCount(0);
  const quiet = discardFrom(fresh, 0, "b1");
  wire.publish(quiet);
  await expect(page.locator(".river--near .last-discard").getByRole("img", { name: "1 bamboo" })).toBeVisible();
  await expect(gazes).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(page.locator(".seat-cast")).toHaveAttribute("data-idling", "");
  await expect(gazes).toHaveCount(0);
});

async function openLastTurns(page: Page, keyboard = false) {
  const options = page.getByRole("button", { name: "Settings" });
  const recap = page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Last turns" });
  if (keyboard) {
    await options.press("Enter");
    await recap.press("Enter");
  } else {
    await options.tap();
    await recap.tap();
  }
}

test("Last turns is a bounded public recap at phone size even in quiet mode", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 730 });
  const initial = kongCandidate(231, "sum");
  initial.game!.seats[3].discards.push("d8");
  initial.self.inspectionGraceAvailable = true;
  initial.room.hostSeat = 1;
  const wire = await open(page, initial, true);
  const control = page.getByRole("button", { name: "Settings" });
  const recap = page.getByRole("dialog", { name: "Last turns" });
  const rows = recap.getByRole("listitem");
  const entries = rows.locator("strong");
  const details = rows.locator("span");
  const empty = recap.getByText("No public turns seen in this hand yet.");
  const bounds = () => page.locator(".rack, .hand-grid, .kong-release .choose").evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().toJSON()));
  await expect(page.getByRole("button", { name: "Discard both" })).toBeEnabled();
  const before = await bounds();
  await expect(control).toBeInViewport({ ratio: 1 });
  const box = (await control.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await openLastTurns(page, true);
  await expect(recap.getByRole("heading", { name: "Last turns" })).toBeFocused();
  await expect(empty).toBeVisible();
  await expect(rows).toHaveCount(0);
  await expect(recap).not.toContainText(/8 dots|3 characters|6 characters|private-rear|private-front/);
  await page.keyboard.press("Escape");
  await expect(control).toBeFocused();
  expect(await bounds()).toEqual(before);
  expect(wire.commands).toHaveLength(0);

  const batch = kongBatch(initial, ["c3", "c6"], false);
  wire.publish(batch);
  await openLastTurns(page);
  await expect(entries).toHaveText(["You discarded"]);
  await expect(details).toHaveText(["3 characters, 6 characters"]);
  await expect(recap.locator('[aria-live="polite"], [role="log"]')).toHaveCount(0);
  const passed = publicTurn(batch, 1);
  wire.publish(passed);
  const drop = discardFrom(passed, 1, "b5");
  wire.publish(drop);
  await expect(entries).toHaveText(["Willow discarded", "You discarded"]);
  wire.publish(drop);
  const claimResponse = advance(drop);
  wire.publish(claimResponse);
  await expect(rows).toHaveCount(2);
  const called = publicTurn(claimResponse, 2);
  called.game!.seats[1].discards.pop();
  called.game!.seats[2].melds = [{ kind: "peng", fromSeat: 1, tiles: ["b5", "b5", "b5"] }];
  wire.publish(called);
  await expect(entries).toHaveText(["Ink called Peng (triplet)", "Willow discarded", "You discarded"]);
  await expect(details.first()).toHaveText("5 bamboo × 3 · from Willow");

  const upgrade = publicTurn(called, 2);
  upgrade.game!.seats[2].melds[0] = { kind: "gang", method: "added", fromSeat: 1, tiles: ["b5", "b5", "b5", "b5"] };
  wire.publish(upgrade);
  const concealed = publicTurn(upgrade, 3);
  concealed.game!.seats[3].melds.push({ kind: "gang", method: "concealed", fromSeat: null, tiles: [null, null, null, null] });
  wire.publish(concealed);
  await expect(entries).toHaveText(["Jade called Concealed Kong", "Ink called Added Kong",
    "Ink called Peng (triplet)", "Willow discarded", "You discarded"]);
  await expect(details.first()).toHaveText("Tiles concealed");
  await expect(details.nth(1)).toHaveText("5 bamboo × 4");

  // The sync baseline and a later skipped sample update the actual board, not the recap.
  const sync = publicTurn(advance(concealed), 1);
  sync.game!.seats[3].discards.push("c7");
  wire.reconnect(sync);
  await expect(page.locator(".river--left").getByRole("img", { name: "7 characters" })).toBeAttached();
  await expect(page.locator('.connection[data-status="online"]')).toBeAttached();
  const skipped = publicTurn(advance(sync), 1);
  skipped.game!.seats[0].discards.push("d4");
  wire.publish(skipped);
  await expect(page.locator(".river--near").getByRole("img", { name: "4 dots" })).toBeAttached();
  await expect(rows).toHaveCount(5);
  const fresh = discardFrom(skipped, 1, "d2");
  wire.publish(fresh);
  await expect(entries.first()).toHaveText("Willow discarded");
  await expect(details.first()).toHaveText("2 dots");
  const result = settled(fresh, [0]);
  result.game!.settlement!.sourceSeat = 1;
  result.game!.settlement!.winners[0].winningTiles = ["d2"];
  result.game!.settlement!.winners[0].winningHand = { concealedTiles: ["c9"], melds: [] };
  result.game!.seats[1].discards.pop();
  wire.publish(result);
  await expect(entries).toHaveText(["You won with Hu", "Willow discarded", "Jade called Concealed Kong",
    "Ink called Added Kong", "Ink called Peng (triplet)", "Willow discarded"]);
  await expect(details.first()).toHaveText("2 dots · Off a discard");
  await expect(recap).not.toContainText(/9 characters|7 characters|4 dots|6 characters|private-/);
  await expect(recap.getByRole("button", { name: "Close dialog" })).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".seat-cast[data-idling], .seat-actor[data-looking]")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("phone-last-turns.png") });
  expect(wire.commands).toHaveLength(0);

  wire.publish(frame(result.gameRevision + 1, 2));
  await expect(empty).toBeVisible();
  await expect(rows).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(control).toBeFocused();
});

test("Last turns and the blink clock reset only on the committed restart of hand 1", async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 320 });
  const initial = frame(251, 1, false);
  const wire = await open(page, initial, false, true);
  await expect(page.locator(".seat-actor")).toHaveCount(4);
  const drop = discardFrom(initial, 3, "b5");
  wire.publish(drop);
  await expect(page.locator(".river--left .last-discard")).toHaveCount(1);
  const control = page.getByRole("button", { name: "Settings" });
  const recap = page.getByRole("dialog", { name: "Last turns" });
  const empty = recap.getByText("No public turns seen in this hand yet.");
  await expect(control).toBeInViewport({ ratio: 1 });
  await openLastTurns(page);
  await expect(recap.getByText("Jade discarded")).toBeVisible();
  await page.keyboard.press("Escape");
  const blink = eyes(actor(page, 0), "closed");
  await blink.evaluate(element => { element.getAnimations()[0].currentTime = 3380; });
  await page.getByRole("button", { name: "Table options" }).tap();
  await page.getByRole("button", { name: "New game" }).tap();
  await page.getByRole("button", { name: "Start new game" }).tap();
  await expect.poll(() => wire.commands[0]?.op).toBe("restartMatch");
  const restarted = frame(drop.gameRevision + 1);
  restarted.roomRevision = drop.roomRevision + 1;
  wire.acknowledge(restarted, wire.commands[0]);
  await expect(page.locator(".river--left .last-discard")).toHaveCount(1);
  expect(await blink.evaluate(element => Number(element.getAnimations()[0].currentTime))).toBeGreaterThan(3300);
  wire.publish(restarted);
  await expect(page.locator(".river--left .river-tile")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await blink.evaluate(element => Number(element.getAnimations()[0].currentTime))).toBeLessThan(750);
  await expect(page.locator(".table-caption")).toHaveText("Hand 1 / 4");
  await expect(page.locator(".seat-actor[data-looking]")).toHaveCount(0);
  await openLastTurns(page);
  await expect(empty).toBeVisible();

  const played = discardFrom(restarted, 0, "d9");
  wire.publish(played);
  await expect(recap.getByText("You discarded")).toBeVisible();
  const recovered = frame(played.gameRevision + 2, 1, false);
  recovered.roomRevision = played.roomRevision + 1;
  wire.reconnect(recovered);
  await expect(empty).toBeVisible();
  await expect(page.locator(".seat-actor[data-looking]")).toHaveCount(0);

  const seen = discardFrom(recovered, 3, "c2");
  wire.publish(seen);
  await expect(recap.getByText("Jade discarded")).toBeVisible();
  const unseenRestart = frame(seen.gameRevision + 2);
  unseenRestart.roomRevision = seen.roomRevision + 1;
  wire.reconnect(settled(unseenRestart));
  await expect(empty).toBeVisible();
  await expect(recap.getByRole("listitem")).toHaveCount(0);
});

test("short landscape actors wind up, articulate toward their rivers and settle without moving a tap target", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 740, height: 320 });
  const initial = frame(17);
  const wire = await open(page, initial, false, true);
  await page.evaluate(() => {
    for (const [edge, inset] of [["t", 10], ["r", 22], ["b", 13], ["l", 25]]) {
      document.documentElement.style.setProperty(`--safe-${edge}`, `${inset}px`);
    }
  });
  const cast = page.locator(".seat-cast .seat-actor");
  await expect(cast).toHaveCount(4);
  await expect(page.locator(".seat-cast")).toHaveCSS("pointer-events", "none");
  const stage = (await page.locator(".board-stage").boundingBox())!;
  expect(stage.x).toBeGreaterThanOrEqual(25);
  expect(stage.x + stage.width).toBeLessThanOrEqual(740 - 22);
  for (const seat of seats) {
    const head = (await joint(actor(page, seat), "head").boundingBox())!;
    expect(head.width).toBeGreaterThan(35);
    expect(head.y).toBeGreaterThanOrEqual(stage.y);
    expect(head.y + head.height).toBeLessThanOrEqual(stage.y + stage.height);
  }
  expect(new Set(await cast.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-character")))).size).toBe(4);
  await expect(page.locator(".seat-name")).toHaveText(["You", "Willow", "Ink", "Jade"]);
  await expect(gesture(page)).toHaveCount(0);

  const drawnTile = page.getByRole("button", { name: "9 dots, drawn tile" });
  await drawnTile.tap();
  const confirm = page.getByRole("button", { name: "Discard 9 dots" });
  await expect(confirm).toBeEnabled();
  const near = actor(page, 0), other = actor(page, 1);
  const otherArm = await joint(other, "shoulder").evaluate(node => getComputedStyle(node).transform);
  await page.screenshot({ path: testInfo.outputPath("01-short-seated-before.png") });
  await confirm.tap();
  await expect.poll(() => wire.commands[0]?.op).toBe("choose");
  const tap = await midpoint(confirm);
  await page.touchscreen.tap(tap.x, tap.y);
  expect(wire.commands).toHaveLength(1);
  const first = discardFrom(initial, 0, "d9");
  wire.publish(first, wire.commands[0]);
  await expect(near).toHaveAttribute("data-gesture", "discard");
  await expect(gesture(page)).toHaveCount(1);
  await expect(drawnTile).toHaveCount(0);
  const landing = page.locator(".river--near .last-discard");
  await expect(landing.getByRole("img", { name: "9 dots" })).toBeVisible();
  const target = await midpoint(landing);
  const arm = joint(near, "shoulder"), elbow = joint(near, "elbow"), wrist = joint(near, "wrist");
  const matrix = (node: Locator) => node.evaluate(part => getComputedStyle(part).transform);
  const rest = await midpoint(wrist);
  await seekCast(page, 105);
  const windup = await midpoint(wrist);
  expect(windup.x).toBeLessThan(rest.x - 4);
  await expect(pawPose(near, "open")).toHaveCSS("opacity", "0");
  const prep = await Promise.all([matrix(arm), matrix(elbow), matrix(wrist)]);
  await seekCast(page, 228);
  await seek(page, 228);
  const peak = await midpoint(wrist);
  expect(distance(windup, peak)).toBeGreaterThan(27);
  expect(distance(peak, target)).toBeLessThan(distance(rest, target) - 16);
  const extended = await Promise.all([matrix(arm), matrix(elbow), matrix(wrist)]);
  extended.forEach((value, i) => expect(value).not.toBe(prep[i]));
  await expect(pawPose(near, "open")).toHaveCSS("opacity", "1");
  const hand = (await pawPose(near, "open").boundingBox())!;
  expect(hand.x + hand.width).toBeLessThan(stage.x + stage.width);
  expect(hand.y).toBeGreaterThan(stage.y);
  expect(hand.y + hand.height).toBeLessThan(stage.y + stage.height);
  expect(await matrix(joint(other, "shoulder"))).toBe(otherArm);
  const held = page.getByRole("button", { name: "1 bamboo" });
  const heldBox = await held.boundingBox();
  await page.screenshot({ path: testInfo.outputPath("02-short-seated-reach-228ms.png") });
  await page.evaluate(() => window.visualViewport?.dispatchEvent(new Event("resize")));
  await expect(near).toHaveAttribute("data-gesture", "discard");
  await seekCast(page, 295);
  expect(distance(await midpoint(wrist), peak)).toBeGreaterThan(3);
  expect(await held.boundingBox()).toEqual(heldBox);
  await finishCast(page);
  await seek(page, 510);
  await page.screenshot({ path: testInfo.outputPath("03-short-seated-settled.png") });

  const next = discardFrom(first, 3, "c4");
  wire.publish(next);
  const left = actor(page, 3);
  await expect(left).toHaveAttribute("data-gesture", "discard");
  await expect(gesture(page)).toHaveCount(1);
  const leftWrist = joint(left, "wrist");
  const botRest = await midpoint(leftWrist);
  const leftTarget = await midpoint(page.locator(".river--left .last-discard"));
  await seekCast(page, 228);
  const botPeak = await midpoint(leftWrist);
  expect(botPeak.x).toBeGreaterThan(botRest.x + 12);
  expect(distance(botPeak, leftTarget)).toBeLessThan(distance(botRest, leftTarget) - 9);
});

test("the four reach silhouettes stay on stage beside dense compact rivers", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 740, height: 320 });
  let state = frame(24);
  state.self.hand = [...hand.slice(0, 4), drawn];
  state.self.legalOptions = state.self.legalOptions.filter(option => state.self.hand.some(tile => tile.tileId === option.tileIds[0]));
  state.game!.seats[0].concealedCount = 5;
  state.game!.seats[0].melds = [
    { kind: "chi", fromSeat: 3, tiles: ["b1", "b2", "b3"] },
    { kind: "peng", fromSeat: 1, tiles: ["c2", "c2", "c2"] },
    { kind: "peng", fromSeat: 2, tiles: ["d3", "d3", "d3"] },
  ];
  for (const seat of state.game!.seats) {
    seat.discards = ["c3", "d2", "b9", "b6", "d5", "c8", "d7", "c5", "b8", "c7", "d4"];
  }
  const wire = await open(page, state, false, true);
  await page.evaluate(() => {
    for (const [edge, inset] of [["t", 10], ["r", 22], ["b", 13], ["l", 25]]) {
      document.documentElement.style.setProperty(`--safe-${edge}`, `${inset}px`);
    }
  });
  await expect(page.locator(".local-melds > *")).toHaveCount(3);
  await expect(page.locator(".seat-actor")).toHaveCount(4);
  await page.mouse.click(10, 302);
  const board = (await page.locator(".board-stage").boundingBox())!;
  expect(board.height).toBeLessThan(140);
  for (const seat of seats) {
    state = discardFrom(state, seat, seat === 0 ? drawn.face : "d8");
    wire.publish(state);
    const active = actor(page, seat);
    await expect(active).toHaveAttribute("data-gesture", "discard");
    const wrist = joint(active, "wrist");
    await seekCast(page, 105);
    const wound = await midpoint(wrist);
    await seekCast(page, 228);
    const palm = (await pawPose(active, "open").boundingBox())!;
    expect(distance(wound, await midpoint(wrist)), `seat ${seat} opens away from its folded arm`).toBeGreaterThan(16);
    expect(palm.x).toBeGreaterThanOrEqual(board.x);
    expect(palm.y).toBeGreaterThanOrEqual(board.y);
    expect(palm.x + palm.width).toBeLessThanOrEqual(board.x + board.width);
    expect(palm.y + palm.height).toBeLessThanOrEqual(board.y + board.height);
    if (seat === 3) {
      await seek(page, 228);
      await page.screenshot({ path: testInfo.outputPath("07-dense-seated-reach-228ms.png") });
    }
    await finishCast(page);
  }
});

test("desktop call points and brightens; winning and losing react with different arms and faces", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const initial = frame(26);
  const wire = await open(page, initial, false, true);
  const near = actor(page, 0), far = actor(page, 2), right = actor(page, 1);
  await expect(eyes(far, "open")).toBeVisible();
  const still = await midpoint(joint(far, "wrist"));
  const called = advance(initial);
  called.game!.seats[2].melds.push({ kind: "peng", fromSeat: 3, tiles: ["d3", "d3", "d3"] });
  wire.publish(called);
  await expect(far).toHaveAttribute("data-gesture", "call");
  await expect(gesture(page)).toHaveCount(1);
  await expect(pawPose(far, "point")).toBeVisible();
  await expect(far.locator('[data-mouth="call"]')).toBeVisible();
  await expect(page.locator('[data-seat="2"] .seat-feedback')).toHaveText("Peng");
  await expect(page.locator('[data-seat="2"] .meld-group')).toBeVisible();
  await page.getByRole("button", { name: "9 dots, drawn tile" }).tap();
  const target = page.getByRole("button", { name: "Discard 9 dots" });
  const before = await target.boundingBox();
  await seekCast(page, 261);
  await seek(page, 260);
  expect((await midpoint(joint(far, "wrist"))).y).toBeLessThan(still.y - 24);
  expect(await target.boundingBox()).toEqual(before);
  await page.screenshot({ path: testInfo.outputPath("04-desktop-seat-call-261ms.png") });
  await target.tap();
  await expect.poll(() => wire.commands.length).toBe(1);

  await finishCast(page);
  await expect(far.locator('[data-mouth="rest"]')).toBeVisible();
  wire.publish(settled(called, [1, 2]), wire.commands[0]);
  await expect(right).toHaveAttribute("data-gesture", "win");
  await expect(far).toHaveAttribute("data-gesture", "win");
  await expect(near).toHaveAttribute("data-gesture", "loss");
  await expect(gesture(page)).toHaveCount(3);
  await seekCast(page, 217);
  await seek(page, 217);
  await expect(pawPose(far, "fist")).toBeVisible();
  await expect(pawPose(near, "open")).toBeVisible();
  await expect(eyes(right, "win")).toBeVisible();
  await expect(eyes(near, "loss")).toBeVisible();
  expect((await midpoint(joint(far, "rear-wrist"))).y).toBeLessThan((await midpoint(joint(far, "head"))).y + 3);
  expect((await midpoint(joint(near, "wrist"))).y).toBeGreaterThan((await midpoint(joint(near, "head"))).y + 25);
  const results = page.getByRole("dialog", { name: "Hand results" });
  await expect(results).toBeVisible();
  await results.getByRole("button", { name: "Close dialog" }).tap();
  await page.screenshot({ path: testInfo.outputPath("05-desktop-celebration-and-loss.png") });
  await finishCast(page);
  await expect(eyes(far, "win")).toBeVisible();
  await expect(eyes(near, "loss")).toBeVisible();
  await expect(pawPose(far, "rest")).toBeVisible();
});

test("a cold table chunk catches the first public motion, not a resync", async ({ page }, testInfo) => {
  let release!: () => void, fetched!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { fetched = resolve; });
  await page.route("**/src/actors.css", async route => {
    const response = await route.fetch();
    fetched();
    await wait;
    await route.fulfill({ response });
  });
  const initial = frame(11, 1, false);
  const wire = await open(page, initial, false, true);
  await ready;
  await expect(page.locator(".seat-actor")).toHaveCount(0);
  const discarded = discardFrom(initial, 3, "c4");
  const committed = page.waitForFunction(() => !!document.querySelector(".river--left .last-discard"));
  wire.publish(discarded);
  await committed;
  release();
  await expect(actor(page, 3)).toHaveAttribute("data-gesture", "discard");
  await seekCast(page, 228);
  await seek(page, 228);
  await page.screenshot({ path: testInfo.outputPath("06-portrait-seat-reach-228ms.png") });
  const recovered = settled({ ...discarded, gameRevision: discarded.gameRevision + 2 }, [2]);
  wire.reconnect(recovered);
  await expect(page.getByRole("dialog", { name: "Hand results" })).toBeVisible();
  await expect(gesture(page)).toHaveCount(0);
  await expect(actor(page, 2)).toHaveAttribute("data-mood", "win");
  await expect(eyes(actor(page, 0), "loss")).toBeVisible();
});

test("backed deal packets, turquoise draw and public discard travel without stealing a tap", async ({ page }, testInfo) => {
  const wire = await open(page, waiting(0));
  await expect(page.getByRole("heading", { name: "Take a seat." })).toBeVisible();
  await page.getByRole("button", { name: "Start match" }).tap();
  await expect.poll(() => wire.commands[0]?.op).toBe("start");
  const started = frame(1);
  wire.publish(started, wire.commands[0]);
  const packets = page.locator(".effect-flight--deal.effect-flight");
  await expect(packets).toHaveCount(4);
  await expect(packets.locator(".tile-back")).toHaveCount(4);
  await expect(packets.locator(".tile-art")).toHaveCount(0);
  const rackTile = page.locator("[data-tile-id]").first();
  await expect(rackTile).toHaveAttribute("aria-disabled", "false");
  await expect(page.locator(layer)).toHaveCSS("pointer-events", "none");
  const start = await midpoint(packets.first());
  await seek(page, 246);
  const mid = await midpoint(packets.first());
  expect(mid.y - start.y).toBeGreaterThan(55);
  await page.screenshot({ path: testInfo.outputPath("01-portrait-deal-246ms.png") });

  const baseline = frame(3, 1, false);
  baseline.game!.wallCount = 49;
  baseline.game!.seats[3].discards = ["b2"];
  wire.publish(baseline);
  await expect(page.locator(".wall-count")).toHaveText("49");
  await expect(page.locator(`${layer} > *`)).toHaveCount(0);
  const draw = frame(4);
  draw.game!.wallCount = 48;
  draw.game!.seats[3].discards = ["b2"];
  wire.publish(draw);
  const flight = page.locator(".effect-flight--draw.effect-flight");
  await expect(flight).toHaveCount(1);
  const tile = page.getByRole("button", { name: "9 dots, drawn tile" });
  const before = (await tile.boundingBox())!;
  expect(await flight.locator(".tile-art").evaluate(svg => svg.outerHTML))
    .toBe(await tile.locator(".tile-art").evaluate(svg => svg.outerHTML));
  const takeoff = await midpoint(flight);
  await seek(page, 182);
  const moving = await midpoint(flight);
  expect(Math.hypot(moving.x - takeoff.x, moving.y - takeoff.y)).toBeGreaterThan(70);
  await page.screenshot({ path: testInfo.outputPath("02-portrait-draw-182ms.png") });
  await page.touchscreen.tap(before.x + before.width / 2, before.y + before.height / 2);
  await expect(tile).toHaveAttribute("aria-pressed", "true");
  expect(await tile.boundingBox()).toEqual(before);
  expect(wire.commands).toHaveLength(1);
  const confirm = page.getByRole("button", { name: "Discard 9 dots" });
  const confirmPoint = await midpoint(confirm);
  await seek(page, 302);
  expect(await midpoint(confirm)).toEqual(confirmPoint);
  await page.touchscreen.tap(confirmPoint.x, confirmPoint.y);
  await expect.poll(() => wire.commands.length).toBe(2);
  await page.touchscreen.tap(confirmPoint.x, confirmPoint.y);
  await expect(confirm).toBeDisabled();
  expect(wire.commands).toHaveLength(2);
  const choice = wire.commands[1];
  expect(choice).toMatchObject({ op: "choose", payload: {
    roomId: draw.roomId, windowId: draw.game!.window!.windowId, anchorGameRevision: draw.gameRevision,
    optionId: draw.self.legalOptions.at(-1)!.optionId,
  } });

  const discard = advance(draw);
  discard.self = { ...baseline.self };
  discard.game!.seats[0].concealedCount--;
  discard.game!.seats[0].discards.push("d9");
  discard.game!.phase = "claim";
  discard.game!.turnSeat = null;
  discard.game!.window = { ...discard.game!.window!, windowId: "claim-5", reason: "discard",
    trigger: { seat: 0, faces: ["d9"] }, anchorGameRevision: discard.gameRevision };
  wire.publish(discard, choice);
  const toss = page.locator(".effect-flight--discard.effect-flight");
  await expect(toss).toHaveCount(1);
  await expect(flight).toHaveCount(0);
  await expect(tile).toHaveCount(0);
  await expect(toss.locator("[data-tile-id]")).toHaveCount(0);
  const from = await midpoint(toss);
  expect(from.x).toBeCloseTo(before.x + before.width / 2, 0);
  expect(from.y).toBeCloseTo(before.y + before.height / 2, 0);
  const river = page.locator(".river--near .last-discard");
  await expect(river.getByRole("img", { name: "9 dots" })).toBeVisible();
  await seek(page, 206);
  await page.screenshot({ path: testInfo.outputPath("03-portrait-discard-206ms.png") });
  await seek(page, 337);
  const landing = await midpoint(toss), target = await midpoint(river);
  expect(Math.hypot(landing.x - target.x, landing.y - target.y)).toBeLessThan(4);
});

test("Enhanced hands place public tiles from the relative seat and release them on interruption", async ({ page }) => {
  let state = frame(31);
  state.self.seat = 2;
  const wire = await open(page, state);
  await expect(page.locator(".seat-actor")).toHaveCount(4);
  const hand = page.locator(".effect-hand");
  for (const [seat, place] of [[2, "near"], [3, "right"], [0, "far"], [1, "left"]] as const) {
    state = discardFrom(state, seat, seat === 2 ? "d9" : "c3");
    wire.publish(state);
    await expect(hand).toHaveAttribute("data-place", place);
    await expect(hand.locator("svg")).toBeVisible();
    await expect(hand).toHaveCSS("pointer-events", "none");
    const river = page.locator(`.river--${place} .last-discard`);
    const target = await midpoint(river);
    const finger = hand.locator("[data-finger]").first();
    await seek(page, 90);
    const grip = await finger.evaluate(node => getComputedStyle(node).transform);
    await seek(page, 245);
    expect(distance(await midpoint(hand), target)).toBeLessThan(2);
    expect(distance(await midpoint(page.locator(".effect-flight.in-hand")), target)).toBeLessThan(2);
    expect(await finger.evaluate(node => getComputedStyle(node).transform)).not.toBe(grip);
    await seek(page, 420);
    expect(distance(await midpoint(hand), target)).toBeGreaterThan(8);
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await expect(hand).toHaveCount(0);
    await expect(river.locator(".tile-face")).toHaveCSS("opacity", "1");
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  wire.publish(discardFrom(state, 3, "c7"));
  await expect(page.locator(".river--right .last-discard use")).toHaveAttribute("href", /#lt-c7$/);
  await expect(page.locator(`${layer} > *`)).toHaveCount(0);
});

test("table style, discard hand and imported portraits stay local and preserve the current turn", async ({ page }) => {
  const first = frame(10);
  for (const seat of first.game!.seats) seat.discards = ["b1", "d3", "c6", "d9", "c1", "b2", "b3", "d1", "c2"];
  const wire = await open(page, first);
  const profiles: unknown[] = [];
  await page.route("**/api/profile", route => {
    const profile = route.request().postDataJSON();
    profiles.push(profile);
    return route.fulfill({ json: { ...profile, resumeRoomId: first.roomId } });
  });
  const settings = page.getByRole("button", { name: "Settings" });
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const style = dialog.getByLabel("Table style");
  const animate = dialog.getByLabel("Animate discard hand");
  const save = async () => {
    await dialog.getByRole("button", { name: "Save settings" }).tap();
    await expect(dialog.getByText("Settings saved.", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Close dialog" }).tap();
    expect(profiles.at(-1)).toEqual({ displayName: "River",
      preferences: { sound: false, music: false, volume: .7, reducedMotion: false } });
  };
  await expect(page.locator(".seat-actor")).toHaveCount(4);
  const tile = page.getByRole("button", { name: "9 dots, drawn tile" });
  await tile.tap();
  const size = () => page.locator(".river .tile-art").evaluateAll(tiles =>
    Math.min(...tiles.map(tile => Math.min(tile.getBoundingClientRect().width, tile.getBoundingClientRect().height))));
  const enhanced = await size();
  expect(enhanced).toBeGreaterThan(12);
  await settings.tap();
  await expect(style).toHaveValue("enhanced");
  await expect(animate).toBeChecked();
  await animate.uncheck();
  await dialog.getByText("Import seat portraits").tap();
  const picker = dialog.getByLabel("Portrait strip");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 32;
    const ctx = canvas.getContext("2d")!;
    ["red", "gold", "green", "blue"].forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect(i * 32, 0, 32, 32);
    });
    return canvas.toDataURL().split(",")[1];
  });
  await picker.setInputFiles({ name: "invalid.png", mimeType: "image/png", buffer: Buffer.from("not an image") });
  await expect(dialog.getByText(/Choose a valid PNG/)).toBeVisible();
  await picker.setInputFiles({ name: "seats.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  const preview = dialog.getByRole("img", { name: "Seat portraits in seat order" });
  await expect(preview).toBeVisible();
  const strip = await preview.getAttribute("src");
  await save();
  await expect(tile).toHaveAttribute("aria-pressed", "true");
  expect(wire.commands).toEqual([]);
  const portraits = () => page.locator(".seat-actor").evaluateAll(nodes =>
    nodes.map(node => getComputedStyle(node).backgroundImage));
  expect(await portraits()).toEqual(seats.map(() => `url("${strip}")`));
  await expect(actor(page, 0).locator("[data-facing]")).toBeHidden();
  const discard = discardFrom(first, 0, "d9");
  wire.publish(discard);
  await expect(page.locator(".effect-flight--discard.effect-flight")).toHaveCount(1);
  await expect(page.locator(".effect-hand")).toHaveCount(0);
  await settings.tap();
  await style.selectOption("classic");
  await expect(animate).toBeDisabled();
  await save();
  await expect(actor(page, 0).locator("[data-facing]")).toBeVisible();
  expect(await portraits()).toEqual(seats.map(() => "none"));
  expect(await size()).toBeLessThan(enhanced * .75);
  await page.reload();
  await expect(page.locator(".seat-actor")).toHaveCount(4);
  expect(await size()).toBeLessThan(enhanced * .75);
  wire.publish(discardFrom(discard, 1, "c4"));
  await expect(page.locator(".effect-flight--discard.effect-flight")).toHaveCount(1);
  await expect(page.locator(".effect-hand")).toHaveCount(0);
  await settings.tap();
  await expect(style).toHaveValue("classic");
  await style.selectOption("enhanced");
  await expect(animate).not.toBeChecked();
  await expect(preview).toHaveAttribute("src", strip!);
  await dialog.getByRole("button", { name: "Remove portraits" }).tap();
  await save();
  expect(await size()).toBeCloseTo(enhanced);
  expect(await portraits()).toEqual(seats.map(() => "none"));
  expect(wire.commands).toEqual([]);
});

test("distinct stamp bursts and two seat-local wins fit the short landscape lead-in", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 740, height: 320 });
  let state = frame(10, 1, false);
  const wire = await open(page, state);
  await page.evaluate(() => {
    for (const [edge, inset] of [["t", 10], ["r", 22], ["b", 13], ["l", 25]]) {
      document.documentElement.style.setProperty(`--safe-${edge}`, `${inset}px`);
    }
  });
  expect((await page.locator(".board-stage").boundingBox())!.x).toBeGreaterThanOrEqual(25);
  const cases: { seat: Seat; label: string; meld: Meld }[] = [
    { seat: 1, label: "Cha", meld: { kind: "chi", fromSeat: 0, tiles: ["b4", "b5", "b6"] } },
    { seat: 2, label: "Peng", meld: { kind: "peng", fromSeat: 3, tiles: ["d3", "d3", "d3"] } },
    { seat: 2, label: "Kong", meld: { kind: "gang", method: "added", fromSeat: 3, tiles: ["d3", "d3", "d3", "d3"] } },
    { seat: 3, label: "Supplement", meld: { kind: "bu", method: "concealed", fromSeat: null, tiles: [null, null, null, null] } },
  ];
  for (const { seat, label, meld } of cases) {
    state = advance(state);
    state.game!.seats[seat].melds = [meld];
    state.game!.seats[seat].concealedCount = meld.kind === "chi" || meld.kind === "peng" ? 11 : 10;
    state.game!.turnSeat = seat;
    wire.publish(state);
    const stamp = page.locator(`.effect-stamp--${meld.kind}`);
    await expect(stamp.locator(".effect-caption")).toHaveText(label);
    await expect(stamp.locator(".effect-ring")).toHaveCount(2);
    await expect(stamp.locator(".effect-spark")).toHaveCount(7);
    await expect(page.locator(`[data-seat="${seat}"] .seat-feedback`)).toHaveText(label);
    if (meld.kind === "chi") {
      await expect(page.locator('.seat-label[data-seat="1"]').getByRole("group", { name: "Cha · from East" }))
        .toBeVisible();
    }
    const seal = stamp.locator(".effect-seal");
    const small = (await seal.boundingBox())!;
    await seek(page, 108);
    const big = (await seal.boundingBox())!;
    expect(big.width / small.width).toBeGreaterThan(1.7);
    expect(big.y).toBeLessThan(small.y - 20);
    const viewport = page.viewportSize()!;
    expect(big.x).toBeGreaterThan(0);
    expect(big.x + big.width).toBeLessThan(viewport.width);
    if (meld.kind === "peng") {
      expect(big.y).toBeGreaterThanOrEqual((await page.locator(layer).boundingBox())!.y);
      await page.screenshot({ path: testInfo.outputPath("04-compact-peng-108ms.png") });
    }
    if (meld.method === "concealed") {
      await expect(page.locator(`[data-seat="${seat}"] .meld-group .tile-back`)).toHaveCount(4);
      await expect(stamp.locator(".tile-art")).toHaveCount(0);
    }
  }

  wire.publish(settled(state));
  const wins = page.locator(".effect-stamp--win");
  await expect(wins).toHaveCount(2);
  const results = page.getByRole("dialog", { name: "Hand results" });
  await expect(results).toBeHidden();
  await seek(page, 170);
  await page.screenshot({ path: testInfo.outputPath("05-compact-win-score-170ms.png") });
  await expect(page.locator(".effect-score--gain")).toHaveText(["+8", "+8"]);
  await expect(page.locator(".effect-score--loss")).toHaveText("−16");
  await expect(page.locator('[data-seat="1"] .seat-feedback')).toHaveText("Hu · +8");
  await expect(page.locator('[data-seat="2"] .seat-feedback')).toHaveText("Hu · +8");
  const right = await midpoint(wins.nth(0)), far = await midpoint(wins.nth(1));
  expect(right.x - far.x).toBeGreaterThan(100);
  expect(right.y - far.y).toBeGreaterThan(15);
  await expect(page.locator(".table-actions").getByText("Hand results", { exact: true })).toBeEnabled();
  await expect(results.getByRole("button", { name: "Next hand" })).toBeEnabled();
});

for (const viewer of seats) {
  test(`seat ${viewer} sees its Cha source to the left and submits the original chi option`, async ({ page }) => {
    const predecessor = ((viewer + 3) % 4) as Seat;
    const successor = ((viewer + 1) % 4) as Seat;
    const baseline = frame(20, 1, false);
    baseline.self.seat = viewer;
    const first = discardFrom(baseline, predecessor, "b8");
    first.self.legalOptions = [{
      optionId: "claim-sequence", kind: "chi", tileIds: [hand[3].tileId, hand[4].tileId], faces: ["b6", "b7", "b8"],
    }, { optionId: "decline", kind: "pass", tileIds: [], faces: [] }];
    const wire = await open(page, first);
    const source = page.locator(`.seat-label--left[data-seat="${predecessor}"]`);
    const nextSeat = page.locator(`.seat-label--right[data-seat="${successor}"]`);
    const own = page.locator(`.seat-label--near[data-seat="${viewer}"]`);
    await expect(source.locator(".seat-name")).toHaveText(players[predecessor]);
    await expect(nextSeat.locator(".seat-name")).toHaveText(players[successor]);
    await expect(own.locator(".seat-name")).toHaveText("You");
    await expect(page.locator(".river--left .last-discard").getByRole("img", { name: "8 bamboo" })).toBeVisible();
    expect((await midpoint(source)).x).toBeLessThan((await midpoint(own)).x - 30);
    const sourceActor = actor(page, predecessor);
    await expect(sourceActor).toHaveAttribute("data-place", "left");
    await expect(actor(page, successor)).toHaveAttribute("data-place", "right");
    expect((await midpoint(sourceActor)).x).toBeLessThan((await midpoint(actor(page, viewer))).x - 20);
    await page.getByRole("button", { name: "Cha: 6 bamboo, 7 bamboo, 8 bamboo" }).tap();
    await expect.poll(() => wire.commands[0]).toMatchObject({ op: "choose", payload: {
      windowId: first.game!.window!.windowId, anchorGameRevision: first.gameRevision, optionId: "claim-sequence",
    } });
    const next = advance(first);
    next.game!.seats[predecessor].discards.pop();
    next.game!.seats[viewer].melds = [{ kind: "chi", fromSeat: predecessor, tiles: ["b6", "b7", "b8"] }];
    next.self.hand = next.self.hand.filter(tile => !first.self.legalOptions[0].tileIds.includes(tile.tileId));
    next.self.legalOptions = [];
    wire.publish(next, wire.commands[0]);
    const cha = page.getByRole("group", { name: `Cha · from ${["East", "South", "West", "North"][predecessor]}` });
    await expect(cha.getByRole("img", { name: "8 bamboo" })).toBeVisible();
    await expect(page.locator(".effect-stamp--chi .effect-caption")).toHaveText("Cha");
    await expect(own.locator(".seat-feedback")).toHaveText("Cha");
  });
}

test("Roll for Kong is offered only for the server's legal Gang", async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 320 });
  const first = frame(33);
  first.self.hand = first.self.hand.map((tile, i) => i < 4 ? { ...tile, face: "c8" } : tile);
  const quad = first.self.hand.slice(0, 4);
  first.self.legalOptions = [{ optionId: "supplement-c8", kind: "bu", tileIds: quad.map(tile => tile.tileId), faces: quad.map(tile => tile.face) }];
  const wire = await open(page, first);
  const roll = page.getByRole("button", { name: /^Roll for Kong/ });
  await expect(page.getByRole("button", { name: /^Supplement/ })).toBeVisible();
  await expect(roll).toHaveCount(0);
  const offered = advance(first);
  offered.game!.window = { ...offered.game!.window!, windowId: "legal-kong", anchorGameRevision: offered.gameRevision };
  offered.self.legalOptions = [{ ...offered.self.legalOptions[0], kind: "gang", optionId: "roll-c8" }];
  wire.publish(offered);
  await expect(roll).toBeInViewport({ ratio: 1 });
  await roll.tap();
  await expect.poll(() => wire.commands[0]).toMatchObject({ op: "choose", payload: {
    windowId: "legal-kong", anchorGameRevision: offered.gameRevision, optionId: "roll-c8",
  } });
});

for (const [width, height] of [[1440, 900], [740, 320]] as const) {
  test(`two committed winners light the hall and reveal their actual hands at ${width}×${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1500));
    const first = discardFrom(frame(40, 1, false), 0, "b8");
    const won = revealed(first);
    first.game!.seats[1].melds = [
      { kind: "gang", method: "concealed", fromSeat: null, tiles: [null, null, null, null] },
      { kind: "chi", fromSeat: 0, tiles: ["d3", "d4", "d5"] },
    ];
    won.game!.seats[1].melds = first.game!.seats[1].melds;
    for (const [i, seat] of won.game!.seats.entries()) {
      seat.discards.unshift(...(["c3", "d2", "b9", "b6", "d5", "c8", "d7"] as Face[]));
      first.game!.seats[i].discards = seat.discards;
    }
    const wire = await open(page, first, false, true);
    if (width === 740) {
      await page.evaluate(() => {
        for (const [edge, inset] of [["t", 10], ["r", 22], ["b", 13], ["l", 25]]) {
          document.documentElement.style.setProperty(`--safe-${edge}`, `${inset}px`);
        }
      });
      // Stress both columns with wider text and larger font metrics than the compact defaults.
      await page.addStyleTag({ content: `
        .modal .winner h3 { font-size: 1.075rem; }
        .modal .winner .meld-caption { font-size: .74rem; letter-spacing: .09em; }
        .modal .scoreboard { font-size: .9rem; letter-spacing: .065em; }
        .modal .result-overview :is(.detail, .note) { font-size: .95rem; letter-spacing: .04em; }
      ` });
    }
    await expect(page.locator(".seat-actor")).toHaveCount(4);
    await expect(page.locator(".seat-label[data-seat='1'] .tile-back")).toHaveCount(4);
    await expect(page.locator(finale)).toHaveCount(0);
    wire.publish(won);

    const art = page.locator(finale), crest = art.locator(".finale-crest"), relays = art.locator("[data-finale-seat]");
    await expect(relays).toHaveCount(2);
    await expect(art).toHaveAttribute("aria-hidden", "true");
    await expect(art).toHaveCSS("pointer-events", "none");
    await expect(page.locator(".seat-label[data-seat='1'] .seat-feedback")).toHaveText("Hu · +8");
    await expect(page.locator(".seat-label[data-seat='2'] .seat-feedback")).toHaveText("Hu · +8");
    await expect(page.locator(".table-effects .effect-score--loss")).toHaveText("−16");
    const participants = await relays.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-finale-seat")));
    expect(participants).toEqual(["1", "2"]);
    const resultsButton = page.locator(".table-actions").getByRole("button", { name: "Hand results" });
    await expect(resultsButton).toBeEnabled();
    const geometry = () => Promise.all([".board-stage", ".rack", ".table-actions"].map(sel => page.locator(sel).boundingBox()));
    const layout = await geometry();
    const starting = await Promise.all([midpoint(relays.nth(0)), midpoint(relays.nth(1))]);
    for (const [i, seat] of ([1, 2] as const).entries()) {
      const position = await midpoint(actor(page, seat));
      expect(distance(position, starting[i]), `seat ${seat} originates at its actor`).toBeLessThan(width === 740 ? 34 : 62);
    }
    await seekCast(page, 162);
    await seek(page, 162);
    const flying = await Promise.all([midpoint(relays.nth(0)), midpoint(relays.nth(1))]);
    expect(distance(flying[0], starting[0])).toBeGreaterThan(38);
    expect(distance(flying[1], starting[1])).toBeGreaterThan(16);
    await page.screenshot({ path: testInfo.outputPath("01-votives-in-flight-162ms.png") });
    await seekCast(page, 374);
    await seek(page, 374);
    await expect(crest).toHaveCSS("opacity", "1");
    const lantern = await midpoint(crest), bounds = (await crest.boundingBox())!;
    const docked = await Promise.all([midpoint(relays.nth(0)), midpoint(relays.nth(1))]);
    expect(distance(docked[0], lantern)).toBeLessThan(bounds.width * .45);
    expect(distance(docked[1], lantern)).toBeLessThan(bounds.width * .45);
    expect(distance(docked[0], docked[1])).toBeGreaterThan(bounds.width * .30);
    expect(lantern.x).toBeGreaterThan(layout[0]!.x + layout[0]!.width * .5);
    expect(lantern.x).toBeLessThan(layout[0]!.x + layout[0]!.width * .72);
    expect(bounds.width).toBeGreaterThan(width === 740 ? 100 : 200);
    expect(await geometry()).toEqual(layout);
    const buttonPoint = await midpoint(resultsButton);
    expect(await resultsButton.evaluate((node, p) => node.contains(document.elementFromPoint(p.x, p.y)), buttonPoint))
      .toBe(true);
    await page.screenshot({ path: testInfo.outputPath("02-lantern-tableau-374ms.png") });

    const updatedName = width === 740 ? "Jade of the Lantern Hall" : "Jade II";
    const dealerName = width === 740 ? "River of the Jade Court" : players[0];
    wire.publish({ ...won, roomRevision: won.roomRevision + 1,
      room: { ...won.room, seats: won.room.seats.map(seat => seat.seat === 3 ? { ...seat, displayName: updatedName } :
        seat.seat === 0 ? { ...seat, displayName: dealerName } : seat) } });
    await expect(page.locator('.seat-label[data-seat="3"] .seat-name')).toHaveText(updatedName);
    expect(await midpoint(relays.nth(0))).toEqual(docked[0]);
    const results = page.getByRole("dialog", { name: "Hand results" });
    if (width === 740) {
      await resultsButton.focus();
      await page.keyboard.press("Enter");
    } else {
      await page.clock.runFor(539);
      await expect(results).toBeHidden();
      await page.clock.runFor(1);
    }
    await expect(results).toBeVisible();
    await expect(results.getByText("Willow and Ink won this hand.")).toBeVisible();
    await expect(results.getByRole("row", { name: `${dealerName} (you) -16 -16 -16` })).toHaveCount(1);
    await expect(results.getByText(`Next dealer: ${dealerName}`, { exact: true })).toBeVisible();
    await expect(results.getByRole("rowheader", { name: updatedName, exact: true })).toBeVisible();
    const firstWinner = results.locator(".winner").filter({ hasText: "Willow" });
    const secondWinner = results.locator(".winner").filter({ hasText: "Ink" });
    await expect(firstWinner.getByRole("group", { name: "Concealed tiles" }).getByRole("img")).toHaveCount(7);
    await expect(firstWinner.getByRole("group", { name: "Concealed Kong" }).getByRole("img", { name: "9 characters" }))
      .toHaveCount(4);
    await expect(page.locator(".exposed-panel .meld-concealed .tile-back")).toHaveCount(4);
    await expect(page.locator(".exposed-panel .meld-concealed use")).toHaveCount(0);
    await expect(page.locator('.exposed-panel use[href$="#lt-b8"], .exposed-panel use[href$="#lt-c9"]')).toHaveCount(0);
    await expect(firstWinner.getByRole("group", { name: "Cha · from East" }).getByRole("img")).toHaveCount(3);
    await expect(firstWinner.getByRole("img", { name: "8 bamboo" })).toHaveCount(3);
    await expect(secondWinner.getByRole("group", { name: "Concealed tiles" }).getByRole("img")).toHaveCount(13);
    for (const winner of [firstWinner, secondWinner]) {
      const event = winner.getByRole("group", { name: "Winning tile" });
      await expect(event.getByRole("img", { name: "8 bamboo" })).toHaveCount(1);
      await expect(event).toHaveCSS("border-top-color", "rgb(218, 172, 101)");
    }
    await expect(results.getByRole("img", { name: "6 dots" })).toHaveCount(0);
    await expect(results.getByRole("img", { name: "Concealed tile" })).toHaveCount(0);
    if (width === 740) await expect(results.locator(".winning-hands")).toBeInViewport({ ratio: 1 });
    expect(await results.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await finishCast(page);
    await expect(art).toHaveCount(0);
    await page.locator(layer).evaluate(root => root.getAnimations({ subtree: true }).forEach(animation => animation.finish()));
    await page.screenshot({ path: testInfo.outputPath("03-official-winning-hands.png") });
    const next = results.getByRole("button", { name: "Next hand" });
    if (width === 740) {
      await expect(next).toBeInViewport({ ratio: 1 });
      for (const button of [next, results.getByRole("button", { name: "Close dialog" })]) {
        const box = (await button.boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      }
      const nextBounds = (await next.boundingBox())!;
      const handBounds = (await results.locator(".winning-hands").boundingBox())!;
      expect(nextBounds.x + nextBounds.width).toBeLessThan(handBounds.x);
      await testInfo.attach("compact-review-bounds", {
        body: JSON.stringify({ nextHand: nextBounds, winningHands: handBounds }), contentType: "application/json",
      });
      expect(await results.getByRole("cell").evaluateAll(cells =>
        cells.every(cell => cell.scrollWidth <= cell.clientWidth))).toBe(true);
      const point = await midpoint(next);
      expect(await next.evaluate((node, p) => node.contains(document.elementFromPoint(p.x, p.y)), point)).toBe(true);
      await page.touchscreen.tap(point.x, point.y);
    } else {
      await next.focus();
      await expect(next).toBeFocused();
      await page.keyboard.press("Enter");
    }
    await expect.poll(() => wire.commands[0]?.op).toBe("nextHand");
  });
}

test("settled hands render before deferred art on first sync; that art never catches up", async ({ page }) => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/src/finale.css", async route => {
    await blocked;
    await route.continue();
  });
  const recovered = revealed(frame(61, 4, false));
  recovered.room.seats[3].kind = "human";
  await open(page, recovered, false, true);
  const results = page.getByRole("dialog", { name: "Match results" });
  try {
    await expect(results).toBeVisible();
    await expect(results.getByRole("group", { name: "Concealed Kong" }).getByRole("img")).toHaveCount(4);
    await expect(results.getByRole("group", { name: "Winning tile" })).toHaveCount(2);
    await expect(results.getByRole("button", { name: "Rematch" })).toBeEnabled();
    await expect(results.getByRole("button", { name: "Leave table" })).toBeEnabled();
    await expect(results.getByRole("button", { name: "New game" })).toHaveCount(0);
    expect(await results.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await expect(page.locator(".seat-actor")).toHaveCount(0);
  } finally { release(); }
  await expect(page.locator(".seat-actor")).toHaveCount(4);
  await expect(page.locator(finale)).toHaveCount(0);
  await expect(results.getByRole("group", { name: "Winning tile" })).toHaveCount(2);
});

test("the finale skips draws and releases all effects on visibility loss, reconnect and departure", async ({ page }) => {
  const first = frame(70);
  const wire = await open(page, first, false, true);
  const art = page.locator(finale);
  const results = page.getByRole("dialog", { name: "Hand results" });
  await expect(page.locator(".seat-actor")).toHaveCount(4);
  const draw = settled(first);
  const game = draw.game!;
  game.settlement = { reason: "draw", sourceSeat: null, nextDealerSeat: 0, winners: [], birds: [],
    seatResults: seats.map(seat => ({ seat, delta: 0, total: 0 })) };
  game.seats.forEach(seat => { seat.total = 0; });
  wire.publish(draw);
  await expect(results.getByText("The hand ended in a draw.")).toBeVisible();
  await expect(results.locator(".winning-hands")).toHaveCount(0);
  await expect(art).toHaveCount(0);
  await expect(page.locator(".effect-stamp--win")).toHaveCount(0);

  const turn = async (after: Snapshot, number: number) => {
    const state = frame(after.gameRevision + 1, number);
    wire.publish(state);
    await expect(page.locator(".table-caption")).toHaveText(`Hand ${number} / 4`);
    return state;
  };
  const second = settled(await turn(draw, 2), [3]);
  wire.publish(second);
  await expect(art.locator("[data-finale-seat]")).toHaveAttribute("data-finale-seat", "3");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(art).toHaveCount(0);
  await expect(results).toBeVisible();
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const third = revealed(await turn(second, 3));
  wire.publish(third);
  await expect(art.locator("[data-finale-seat]")).toHaveCount(2);
  wire.reconnect(third);
  await expect(art).toHaveCount(0);
  await expect(page.locator('.connection[data-status="online"]')).toBeVisible();
  await expect(results.getByRole("group", { name: "Concealed Kong" }).getByRole("img")).toHaveCount(4);

  const last = settled(await turn(third, 4), [2]);
  wire.publish(last);
  const active = await art.elementHandle();
  const match = page.getByRole("dialog", { name: "Match results" });
  await expect(match.getByRole("button", { name: "New game" })).toBeVisible();
  await match.getByRole("button", { name: "Quit table" }).tap();
  await page.getByRole("dialog", { name: "Quit table?" })
    .getByRole("button", { name: "Quit table" }).tap();
  await expect.poll(() => wire.commands[0]?.op).toBe("leaveRoom");
  expect(wire.commands[0].payload).toEqual({ roomId: last.roomId, expectedRoomRevision: last.roomRevision, abandon: true });
  wire.publish(last, wire.commands[0]);
  await expect(page.getByRole("button", { name: "Play with bots" })).toBeVisible();
  expect(await active.evaluate(node => node.parentElement === null && node.getAnimations({ subtree: true }).length === 0)).toBe(true);
});

for (const [resultLabel, handNumber] of [["Hand results", 1], ["Match results", 4]] as const) {
  test(`portal ${resultLabel} can confirm a permanent leave without starting another hand`, async ({ page, baseURL }) => {
    const mount = new URL(baseURL!);
    test.skip(!/^\/(?:game-)?portal\/$/.test(mount.pathname), "Requires the mounted Mahjong client.");
    await page.setViewportSize({ width: 320, height: 700 });
    const complete = handNumber === 4;
    const first = frame(75, handNumber);
    first.room.seats[1].kind = "human";
    if (complete) {
      first.self.defaultNextHostSeat = 1;
      first.room.seats[1].displayName = "Pine";
      first.room.seats[2].kind = "human";
      first.room.seats[2].displayName = "Maple";
    }
    const initial = settled(first, [2]);
    const wire = await open(page, initial, true, true, new URL("mahjong/", mount).href);
    const results = page.getByRole("dialog", { name: resultLabel, exact: true });
    const makePublic = results.getByRole("button", { name: "Make public", exact: true });
    let current = initial;
    if (complete) {
      await expect(makePublic).toHaveCount(0);
      await expect(results.getByRole("button", { name: "Rematch" })).toBeEnabled();
    } else {
      await expect(results.getByRole("button", { name: "Next hand" })).toBeEnabled();
      await makePublic.tap();
      const publishDialog = page.getByRole("dialog", { name: "Make public?", exact: true });
      const publish = publishDialog.getByRole("button", { name: "Make public", exact: true });
      await expect(publish).toHaveAccessibleDescription(/anyone can watch public play without a link or an account.*joining.*isn’t available between hands/i);
      await publish.tap();
      await expect.poll(() => wire.commands[0]?.payload).toEqual({ roomId: initial.roomId, expectedRoomRevision: initial.roomRevision });
      const latest = { ...initial, roomRevision: initial.roomRevision + 1 };
      wire.reject(latest, wire.commands[0], "stale_room");
      wire.publish(latest);
      await expect(publishDialog.getByText(/The room changed while you were acting/)).toBeVisible();
      await expect(publish).toBeEnabled();
      await publish.tap();
      await expect.poll(() => wire.commands[1]).toMatchObject({
        op: "makePublic", payload: { roomId: initial.roomId, expectedRoomRevision: latest.roomRevision },
      });
      current = { ...latest, roomRevision: latest.roomRevision + 1, room: { ...latest.room, visibility: "public" } };
      wire.acknowledge(current, wire.commands[1]);
      await expect(publish).toBeDisabled();
      await expect(publishDialog).toBeVisible();
      wire.publish(current);
      await expect(results).toBeVisible();
      await expect(makePublic).toHaveCount(0);
    }

    await results.getByRole("button", { name: "Leave table", exact: true }).tap();
    const confirmation = page.getByRole("dialog", { name: "Leave table?", exact: true });
    const confirm = confirmation.getByRole("button", { name: "Leave table", exact: true });
    const next = confirmation.getByRole("combobox", { name: "Next host" });
    await expect(confirm).toHaveAccessibleDescription(complete
      ? /Give up your seat.*Pine will become the host/ : /A bot takes your place.*Another player becomes the host/);
    await expect(confirmation.getByRole("button", { name: "Cancel" })).toBeFocused();
    if (complete) {
      await expect(next).toHaveValue("1");
      await next.selectOption({ label: "Maple" });
    } else await expect(next).toHaveCount(0);
    await confirm.tap();
    const commandCount = complete ? 1 : 3;
    await expect.poll(() => wire.commands.length).toBe(commandCount);
    expect(wire.commands.map(command => command.op)).toEqual(complete ? ["leaveRoom"] : ["makePublic", "makePublic", "leaveRoom"]);
    expect(wire.commands.at(-1)!.payload).toEqual({ roomId: initial.roomId, expectedRoomRevision: current.roomRevision,
      ...(complete ? { nextHostSeat: 2 } : { replaceWithBot: true }) });
    wire.acknowledge(current, wire.commands.at(-1)!);
    await expect(page.getByRole("button", { name: "Play with bots" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Resume your table" })).toHaveCount(0);
  });
}

test("first sync, gaps, reconnect, duplicate snapshots and rematch obey revision continuity", async ({ page }) => {
  const first = frame(5);
  const wire = await open(page, first, false, true);
  const active = page.locator(`${layer} > *`);
  const packets = page.locator(".effect-flight--deal.effect-flight");
  await expect(page.locator(".hand-tile")).toHaveCount(14);
  await expect(page.locator(".seat-actor")).toHaveCount(4);
  await expect(active).toHaveCount(0);

  const scored = settled(first, [2]);
  wire.publish(scored);
  await expect(page.locator(".effect-stamp--win")).toHaveCount(1);
  await expect(page.locator(`${finale} [data-finale-seat]`)).toHaveAttribute("data-finale-seat", "2");
  await page.setViewportSize({ width: 740, height: 320 });
  await expect(page.locator(finale)).toHaveCount(0);
  await expect(page.locator(".seat-label[data-seat='2'] .seat-feedback")).toHaveText("Hu · +8");
  const next = frame(scored.gameRevision + 1, 2);
  wire.publish(next);
  await expect(packets).toHaveCount(4);
  await expect(page.locator(".effect-stamp--win")).toHaveCount(0);
  await seek(page, 203);
  const position = await midpoint(packets.first());
  wire.publish({ ...next, roomRevision: next.roomRevision + 1,
    room: { ...next.room, seats: next.room.seats.map(seat => seat.seat === 1 ? { ...seat, displayName: "Willow II" } : seat) } });
  await expect(page.locator('[data-seat="1"] .seat-name')).toHaveText("Willow II");
  expect(await midpoint(packets.first())).toEqual(position);

  const skipped = { ...settled(frame(next.gameRevision + 3, 4)), roomRevision: next.roomRevision + 4 };
  wire.publish(skipped);
  await expect(page.getByRole("dialog", { name: "Match results" })).toBeVisible();
  await expect(active).toHaveCount(0);
  await expect(page.locator(finale)).toHaveCount(0);
  const rematch = waiting(skipped.gameRevision + 1);
  wire.publish(rematch);
  await expect(page.getByRole("heading", { name: "Take a seat." })).toBeVisible();
  await expect(active).toHaveCount(0);
  const restart = frame(rematch.gameRevision + 1);
  wire.publish(restart);
  await expect(packets).toHaveCount(4);
  await expect(actor(page, 0)).toHaveAttribute("data-gesture", "gather");
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(active).toHaveCount(0);
  await expect(gesture(page)).toHaveCount(0);

  const recovered = settled(restart);
  wire.reconnect(recovered);
  await expect(page.getByRole("dialog", { name: "Hand results" })).toBeVisible();
  await expect(page.locator('.connection[data-status="online"]')).toBeVisible();
  await expect(active).toHaveCount(0);
  await expect(page.locator(finale)).toHaveCount(0);
  wire.publish(frame(recovered.gameRevision + 1, 2));
  await expect(packets).toHaveCount(4);
});

test("bot-only hand results restart the match but keep table scores without replaying effects", async ({ page }) => {
  const first = frame(91, 2);
  const wire = await open(page, first, false, true);
  await expect(page.locator(".seat-actor")).toHaveCount(4);
  const scored = settled(first, [2]);
  scored.room.tableTotals = [-5, 0, 5, 0];
  wire.publish(scored);
  await expect(page.locator(`${finale} [data-finale-seat]`)).toHaveAttribute("data-finale-seat", "2");
  const results = page.getByRole("dialog", { name: "Hand results", exact: true });
  const newGame = results.getByRole("button", { name: "New game" });
  await expect(results.getByRole("button", { name: "Next hand" })).toBeVisible();
  await expect(results.getByRole("button", { name: "Quit table" })).toBeVisible();
  await newGame.tap();
  const confirm = page.getByRole("dialog", { name: "New game?" });
  await confirm.getByRole("button", { name: "Cancel" }).tap();
  await expect(newGame).toBeFocused();
  await expect(results.getByRole("row", { name: "River (you) -8 -8 -5" })).toBeVisible();
  expect(wire.commands).toHaveLength(0);

  await newGame.tap();
  await confirm.getByRole("button", { name: "Start new game" }).tap();
  await expect.poll(() => wire.commands[0]?.op).toBe("restartMatch");
  expect(wire.commands[0].payload).toEqual({ roomId: scored.roomId, expectedRoomRevision: scored.roomRevision });
  const fresh = frame(scored.gameRevision + 1);
  fresh.roomRevision = scored.roomRevision + 1;
  fresh.room.tableTotals = scored.room.tableTotals;
  wire.publish(fresh, wire.commands[0]);
  await expect(page.locator(".table-caption")).toHaveText("Hand 1 / 4");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Table options" })).toBeFocused();
  await expect(page.locator(".seat-score")).toHaveText(["-5", "0", "5", "0"]);
  await expect(page.locator(`${layer} > *`)).toHaveCount(0);
  await expect(page.locator(finale)).toHaveCount(0);
});

test("full opening proofs fit beside both centered seat labels at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const first = frame(110, 1, false);
  const far: Face[] = ["b3", "b3", "c1", "c1", "c3", "c3", "c9", "d1", "d3", "d3", "d4", "d7", "d7"];
  const near: Face[] = ["b1", "b1", "b4", "b4", "b6", "b6", "b7", "b9", "c7", "c7", "d6", "d9", "d9"];
  first.room.seats[2].displayName = "Tallow";
  const game = first.game!;
  game.dealerSeat = 2;
  game.wallCount = 54;
  game.seats[2].discards = ["c6"];
  game.seats[3].concealedCount = 14;
  game.seats[2].revealedTiles = far;
  game.seats[0].revealedTiles = near;
  first.self.hand = near.map((face, i) => ({ tileId: `opening-${i}`, face }));
  await open(page, first, true);

  await expect(page.locator(".edge-reveals").getByRole("img")).toHaveCount(far.length + near.length);
  await page.setViewportSize({ width: 320, height: 740 });
  const facesOf = (tiles: Locator) => tiles.locator("use").evaluateAll(nodes =>
    nodes.map(node => node.getAttribute("href")?.split("#")[1]));
  for (const [place, faces] of [["far", far], ["near", near]] as const) {
    const edge = page.locator(`.seat-label--${place} .edge-reveals`);
    const tiles = edge.getByRole("img");
    const right = await edge.evaluate(node => ({
      stage: node.closest(".board-stage")!.getBoundingClientRect().right,
      tile: Math.max(...Array.from(node.children, tile => tile.getBoundingClientRect().right)),
    }));
    expect(right.tile, `${place} proof must not extend past the board's right edge`).toBeLessThanOrEqual(right.stage);
    await expect(tiles).toHaveCount(faces.length);
    expect(await facesOf(tiles)).toEqual(faces.map(face => `lt-${face}`));
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  const trigger = page.getByRole("button", { name: "Exposed tiles", exact: true });
  await expect(trigger).toBeInViewport({ ratio: 1 });
  await trigger.tap();
  const viewer = page.getByRole("region", { name: "Exposed tiles" });
  await expect(viewer.getByRole("heading", { name: "Exposed tiles" })).toBeFocused();
  const revealed = viewer.getByRole("group", { name: "Revealed tiles" }).getByRole("img");
  expect(await facesOf(revealed)).toEqual([...near, ...far].map(face => `lt-${face}`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.keyboard.press("Escape");
  await expect(page.locator(".edge-reveals").getByRole("img")).toHaveCount(far.length + near.length);
});

for (const [width, height] of [[320, 730], [740, 320]]) {
  test(`committed opponent melds stay legible without moving the ${width}px table controls`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const first = frame(111);
    first.game!.dealerSeat = 1;
    first.game!.seats[1].concealedCount = 10;
    first.game!.seats[1].melds = [{ kind: "gang", method: "concealed", fromSeat: null, tiles: [null, null, null, null] }];
    const wire = await open(page, first);
    await page.addStyleTag({ content: width === 740
      ? ":root { --safe-t: 10px; --safe-r: 22px; --safe-b: 13px; --safe-l: 25px }"
      : ":root { --safe-t: 8px; --safe-r: 7px; --safe-b: 9px; --safe-l: 6px }" });
    await expect(page.locator(".seat-actor")).toHaveCount(4);
    if (width === 320) await page.addStyleTag({ content: ".seat-cast { visibility: hidden }" });
    const trigger = page.getByRole("button", { name: /^Exposed tiles/ });
    const viewer = page.getByRole("region", { name: "Exposed tiles" });
    const willow = page.getByRole("button", { name: "Willow (East) exposed tiles" });
    const back = viewer.getByRole("button", { name: "Back to table" });
    await expect(trigger).toHaveCount(1);
    await expect(trigger).toBeInViewport({ ratio: 1 });
    expect(await willow.evaluate(node => Math.min(node.clientWidth, node.clientHeight))).toBeGreaterThanOrEqual(44);
    const bounds = () => page.locator(".board-plane, .hand-grid, .table-actions, .discard-confirm").evaluateAll(nodes =>
      nodes.map(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x + scrollX, y + scrollY, width, height].map(value => Number(value.toFixed(2)));
      }));
    const before = await bounds();
    if (width === 320) await trigger.press("Enter");
    else await trigger.tap();
    await expect(viewer.getByRole("heading", { level: 3 })).toHaveText(["You (North)", "Willow (East)", "Ink (South)", "Jade (West)"]);
    await expect(viewer.getByText("No exposed tiles yet.").filter({ visible: true })).toHaveCount(3);
    await expect(viewer.getByRole("img", { name: "Concealed tile" })).toHaveCount(4);
    expect(await bounds()).toEqual(before);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();

    const called = advance(first);
    called.game!.seats[0].revealedTiles = ["d8"];
    called.game!.seats[1].concealedCount = 7;
    called.game!.seats[1].melds.push({ kind: "chi", method: null, fromSeat: 0, tiles: ["b2", "b3", "b4"] });
    wire.publish(called);
    await expect(trigger.getByText("New")).toBeVisible();
    await expect(trigger).toBeInViewport({ ratio: 1 });
    const control = (await trigger.boundingBox())!;
    expect(Math.min(control.width, control.height)).toBeGreaterThanOrEqual(44);
    expect(await bounds()).toEqual(before);
    const edge = page.locator('.seat-label[data-seat="1"] .edge-melds').getByRole("img", { name: "2 bamboo" });
    expect((await edge.boundingBox())!.width).toBeGreaterThan(11);
    await expect(page.locator(`${layer} > *`)).toHaveCount(0);
    if (width === 320) {
      await willow.tap();
    } else {
      const eye = await midpoint(actor(page, 1).locator('[data-eyes="open"] ellipse').first());
      await page.touchscreen.tap(eye.x, eye.y);
    }
    await expect(viewer.getByRole("heading", { name: "Exposed tiles" })).toBeFocused();
    await expect(viewer.getByRole("heading", { level: 3 })).toHaveText(["Willow (East)"]);
    await expect(willow).toHaveAttribute("aria-expanded", "true");
    expect(await bounds()).toEqual(before);
    expect(await page.evaluate(() => [document.documentElement.scrollWidth, scrollY])).toEqual([width, 0]);
    await expect(viewer.getByText("Latest seen: Willow (East) · Cha · from North")).toBeVisible();
    const cha = viewer.getByRole("group", { name: "Cha · from North" });
    const face = cha.getByRole("img", { name: "2 bamboo" });
    await expect(face).toBeInViewport();
    const drawnFace = (await face.boundingBox())!;
    expect(drawnFace.width).toBeGreaterThanOrEqual(44);
    expect(drawnFace.height).toBeGreaterThanOrEqual(54);
    await expect(face.locator("use")).toHaveAttribute("href", /\/tile-suits\.svg#lt-b2$/);
    await expect.poll(() => face.locator("use").evaluate(node => (node as SVGGraphicsElement).getBBox().width)).toBeGreaterThan(0);
    const backs = viewer.getByRole("group", { name: "Concealed Kong" });
    await expect(backs.getByRole("img", { name: "Concealed tile" })).toHaveCount(4);
    await expect(backs.locator("use")).toHaveCount(0);
    await expect(page.locator('.edge-melds .meld-concealed use')).toHaveCount(0);
    await viewer.getByRole("button", { name: "All seats" }).tap();
    await expect(viewer.getByRole("heading", { level: 3 })).toHaveCount(4);
    const reveal = viewer.getByRole("group", { name: "Revealed tiles" }).getByRole("img", { name: "8 dots" });
    await expect(reveal.locator("use")).toHaveAttribute("href", /\/tile-suits\.svg#lt-d8$/);
    await expect(viewer.getByRole("img", { name: "9 dots" })).toHaveCount(0);
    const scroller = viewer.getByRole("group", { name: "Public tiles by seat" });
    expect(await scroller.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
    await reveal.scrollIntoViewIfNeeded();
    await expect(reveal).toBeInViewport({ ratio: 1 });
    await expect(back).toBeInViewport({ ratio: 1 });
    expect(await bounds()).toEqual(before);
    expect(Math.min((await back.boundingBox())!.width, (await back.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
    if (width === 320) await page.keyboard.press("Escape");
    else await back.tap();
    await expect(willow).toBeFocused();
    await expect(viewer).toBeHidden();
    await expect(trigger.getByText("New")).toBeHidden();
    expect(await page.locator(".discard-confirm").evaluate(node => {
      const rect = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);

    const pending = advance(called);
    pending.game!.phase = "claim";
    pending.game!.turnSeat = null;
    pending.self.legalOptions = [];
    pending.game!.seats[2].concealedCount = 8;
    pending.game!.seats[2].melds = [
      { kind: "peng", method: null, fromSeat: 3, tiles: ["c5", "c5", "c5"] },
      { kind: "gang", method: "open", fromSeat: 1, tiles: ["d4", "d4", "d4", "d4"] },
    ];
    pending.game!.window = { ...pending.game!.window!, windowId: "rob-bu", anchorGameRevision: pending.gameRevision,
      reason: "kong", trigger: { seat: 2, faces: ["c5"] } };
    wire.publish(pending);
    await trigger.tap();
    await expect(viewer.getByRole("group", { name: "Peng · from West" }).getByRole("img")).toHaveCount(3);
    await expect(viewer.getByRole("group", { name: "Kong · from East", exact: true }).getByRole("img")).toHaveCount(4);
    await expect(viewer.getByRole("group", { name: /^Added Supplement/ })).toHaveCount(0);
    await back.tap();
    const added = advance(pending);
    added.game!.phase = "turn";
    added.game!.turnSeat = 2;
    added.game!.seats[2].melds[0] = { kind: "bu", method: "added", fromSeat: 3, tiles: ["c5", "c5", "c5", "c5"] };
    added.game!.window = { ...added.game!.window!, windowId: "after-bu", anchorGameRevision: added.gameRevision,
      reason: "turn", trigger: null };
    wire.reconnect(added);
    await expect(page.locator('.connection[data-status="online"]')).toBeVisible();
    await expect(trigger.getByText("New")).toBeVisible();
    await trigger.tap();
    await expect(viewer.getByText("Latest seen: Ink (South) · Added Supplement · from West")).toBeVisible();
    await expect(viewer.getByRole("group", { name: "Added Supplement · from West" }).getByRole("img", { name: "5 characters" })).toHaveCount(4);
    await expect(cha.getByRole("img")).toHaveCount(3);
    await expect(backs.locator("use")).toHaveCount(0);
    expect(wire.commands).toHaveLength(0);
    await info.attach("exposed-layout", { body: JSON.stringify({ width, height, before, control, drawnFace }), contentType: "application/json" });
  });
}

test("an explicit inspector switch requests only the approved window and waits for its committed deadline", async ({ page }) => {
  const first = frame(170);
  const wire = await open(page, first, true);
  const trigger = page.getByRole("button", { name: "Exposed tiles", exact: true });
  const viewer = page.getByRole("region", { name: "Exposed tiles" });
  const heading = viewer.getByRole("heading", { level: 2 });
  const willow = page.getByRole("button", { name: "Willow (South) exposed tiles" });
  await trigger.tap();
  await expect(heading).toBeFocused();
  expect(wire.commands).toHaveLength(0);

  const turn = frame(171);
  const eligible = advance(turn);
  eligible.self.inspectionGraceAvailable = true;
  eligible.game!.wallCount = 48;
  eligible.game!.window!.deadlineUtc = new Date(Date.now() + 120000).toISOString();
  const { windowId, anchorGameRevision } = eligible.game!.window!;
  wire.publish(eligible);
  await expect(page.locator(".wall-count")).toHaveText("48");
  await expect(heading).toBeFocused();
  expect(wire.commands).toHaveLength(0);
  const selected = page.getByRole("button", { name: "9 dots, drawn tile" });
  const discard = page.getByRole("button", { name: "Discard 9 dots" });
  await selected.tap();
  await willow.tap();
  await expect.poll(() => wire.commands.map(({ op, payload }) => ({ op, payload }))).toEqual([
    { op: "inspectExposed", payload: { roomId: eligible.roomId, windowId, anchorGameRevision } },
  ]);
  await expect(discard).toBeEnabled();
  await expect(heading).toBeFocused();
  await expect(viewer.getByRole("heading", { level: 3 })).toHaveText(["Willow (South)"]);
  const timer = page.getByRole("timer");
  const seconds = async () => parseInt(await timer.innerText(), 10);
  const original = await seconds();

  wire.reconnect(eligible);
  await expect.poll(() => wire.commands).toEqual([wire.commands[0], wire.commands[0]]);
  await expect(discard).toBeEnabled();
  await expect(heading).toBeFocused();
  const extended = advance(eligible);
  delete extended.self.inspectionGraceAvailable;
  extended.game!.window!.deadlineUtc = new Date(Date.parse(eligible.game!.window!.deadlineUtc!) + 5000).toISOString();
  wire.acknowledge(extended, wire.commands[0]);
  expect(await seconds()).toBeLessThanOrEqual(original);
  wire.publish(extended);
  await expect.poll(seconds).toBeGreaterThan(original);
  await expect(heading).toBeFocused();
  await expect(viewer.getByRole("heading", { level: 3 })).toHaveText(["Willow (South)"]);
  await expect(selected).toHaveAttribute("aria-pressed", "true");
  await viewer.getByRole("button", { name: "All seats" }).tap();
  await expect(viewer.getByRole("heading", { level: 3 })).toHaveCount(4);
  expect(wire.commands).toHaveLength(2);

  const ending = frame(174);
  ending.game!.wallCount = 49;
  ending.self.inspectionGraceAvailable = true;
  wire.publish(ending);
  await expect(page.locator(".wall-count")).toHaveText("49");
  await willow.tap();
  await expect.poll(() => wire.commands[2]).toMatchObject({
    op: "inspectExposed", payload: { windowId: ending.game!.window!.windowId },
  });
  const after = frame(175);
  after.self.inspectionGraceAvailable = true;
  wire.reconnect(after);
  await expect(page.locator(".wall-count")).toHaveText("55");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeEnabled();
  await expect(heading).toBeFocused();
  expect(wire.commands).toHaveLength(3);
});

test("optional exposed inspection never blocks a discard, hides a phone claim, or reports a refused grant", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 730 });
  const first = frame(181);
  first.self.inspectionGraceAvailable = true;
  const wire = await open(page, first, true);
  const trigger = page.getByRole("button", { name: "Exposed tiles", exact: true });
  const viewer = page.getByRole("region", { name: "Exposed tiles" });
  const seat = page.getByRole("button", { name: "Willow (South) exposed tiles" });
  const selected = page.getByRole("button", { name: "9 dots, drawn tile" });
  const discard = page.getByRole("button", { name: "Discard 9 dots" });
  await trigger.tap();
  await expect.poll(() => wire.commands[0]?.op).toBe("inspectExposed");
  wire.reject(first, wire.commands[0], "invalid_request");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeEnabled();
  // The rejected window remains flagged in this fixture. A later manual switch must not retry it.
  await seat.tap();
  await expect(viewer.getByRole("heading", { level: 3 })).toHaveText(["Willow (South)"]);
  await expect(page.locator(".notice")).toBeHidden();
  expect(wire.commands).toHaveLength(1);

  const next = frame(182);
  next.self.inspectionGraceAvailable = true;
  next.game!.wallCount = 49;
  wire.publish(next);
  await expect(page.locator(".wall-count")).toHaveText("49");
  await selected.tap();
  await trigger.tap();
  await expect.poll(() => wire.commands[1]?.op).toBe("inspectExposed");
  const point = await midpoint(discard);
  expect(await discard.evaluate((node, at) => node.contains(document.elementFromPoint(at.x, at.y)), point)).toBe(true);
  await page.touchscreen.tap(point.x, point.y);
  await expect.poll(() => wire.commands[2]).toMatchObject(kongChoice(next, "drop-private-draw"));
  wire.acknowledge(next, wire.commands[1]);
  await expect(discard).toBeDisabled();

  const claim = phoneClaim(phoneClaimTurn(183));
  wire.publish(claim, wire.commands[2]);
  await expect(viewer).toBeVisible();
  const pass = page.getByRole("button", { name: "Pass", exact: true });
  await expect(pass).toBeInViewport({ ratio: 1 });
  await pass.tap();
  await expect.poll(() => wire.commands[3]).toMatchObject(kongChoice(claim, claim.self.legalOptions.at(-1)!.optionId));
  expect(wire.commands).toHaveLength(4);
});

for (const [width, height] of [[320, 730], [740, 320]] as const) {
  test(`two-bird results show both faces before scrolling at ${width}×${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const complete = width === 320;
    const state = frame(130, complete ? 4 : 2);
    state.room.rulesVersion = "changsha-two-bird-v1";
    state.room.status = complete ? "complete" : "betweenHands";
    state.room.tableTotals = [-11, 28, -31, 14];
    const winnerName = "W".repeat(24), dealerName = "M".repeat(24);
    state.room.seats[0].displayName = winnerName;
    state.room.seats[2].displayName = dealerName;
    state.self.legalOptions = [];
    const game = state.game!;
    game.dealerSeat = 2;
    game.phase = "settled";
    game.turnSeat = game.window = null;
    game.wallCount = 0;
    game.settlement = {
      reason: "win", sourceSeat: 2, nextDealerSeat: 0,
      winners: [{ seat: 0, winBy: "discard", winningTiles: ["d8"], patterns: [{ code: "plain", label: "Ordinary win (平胡)", points: 1 }] }],
      birds: ["d5", "c3"], transfers: [{ fromSeat: 2, toSeat: 0, points: 6, reason: "win" }],
      seatResults: [
        { seat: 0, delta: 6, total: 10 }, { seat: 1, delta: 0, total: -12 },
        { seat: 2, delta: -6, total: -8 }, { seat: 3, delta: 0, total: 10 },
      ],
    };
    game.seats.forEach(seat => { seat.total = game.settlement!.seatResults[seat.seat].total; });
    await open(page, state, true);
    if (!complete) await page.addStyleTag({ content: ":root { --safe-t: 10px; --safe-r: 22px; --safe-b: 13px; --safe-l: 25px; }" });
    const results = page.getByRole("dialog", { name: complete ? "Match results" : "Hand results" });
    const birds = results.getByRole("group", { name: /^Counts for / });
    await expect(birds).toHaveCount(2);
    const first = birds.nth(0).getByRole("img", { name: "5 dots", exact: true });
    const second = birds.nth(1).getByRole("img", { name: "3 characters", exact: true });
    await expect(first).toBeInViewport({ ratio: 1 });
    await expect(second).toBeInViewport({ ratio: 1 });
    if (!complete) await expect(results.getByRole("button", { name: "Next hand" })).toBeInViewport({ ratio: 1 });
    const [left, right] = await Promise.all([first.boundingBox(), second.boundingBox()]);
    expect(left!.y).toBe(right!.y);
    expect(left!.x + left!.width).toBeLessThan(right!.x);
    expect(await results.evaluate(node => node.scrollTop)).toBe(0);
    expect(await birds.evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth))).toBe(true);
    expect(await results.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await expect(birds.nth(0)).toHaveAccessibleName(`Counts for ${dealerName} (East)`);
    await expect(birds.nth(1)).toHaveAccessibleName(`Counts for ${winnerName} (West)`);
    await expect(first.locator("use")).toHaveAttribute("href", /#lt-d5$/);
    await expect(second.locator("use")).toHaveAttribute("href", /#lt-c3$/);

    await expect(results.getByRole("heading", { name: "Birds (2)", exact: true })).toBeInViewport({ ratio: 1 });
    await expect(results.getByRole("columnheader")).toHaveText(["Seat", "This hand", "Match total", "Table total"]);
    await expect(results.getByRole("row", { name: new RegExp(`^${winnerName} \\(you\\)`) }).getByRole("cell")).toHaveText(["+6", "+10", "-11"]);
    await expect(results.getByText("Two birds (house rules)", { exact: true })).toBeVisible();
    await expect(results.getByText(`Current dealer: ${dealerName}`)).toBeVisible();
    await expect(results.getByText(`Next dealer: ${winnerName}`)).toBeVisible();
    await expect(results.getByText(/wall tiles? remained after the win/)).toHaveCount(0);
    await expect(results.getByRole("group", { name: "Winning tile" }).getByRole("img", { name: "8 dots" })).toBeVisible();
    await expect(results.getByText(`${dealerName} → ${winnerName}: 6 (win)`)).toBeVisible();
    if (complete) await expect(results.getByText(/A new match keeps the table’s bird rules/)).toBeVisible();
    await page.screenshot({ path: info.outputPath("table-ledger.png") });
  });
}

for (const [name, wall, birds, code, note] of [
  ["one wall tile", 0, ["d5"], "plain", "Only one wall tile remained after the win."],
  ["no wall tiles", 0, [], "kongBloom", "No wall tiles remained after the win."],
  ["last-tile self-draw", 0, ["b8"], "lastTileDraw", "The winning last tile counts as one reference bird. No extra tile is flipped."],
  ["last-tile discard", 0, ["b8"], "lastTileDiscard", "The winning last tile counts as one reference bird. No extra tile is flipped."],
  ["a draw with one unclaimed tile", 1, [], "draw", "A draw flips no birds."],
] as const) {
  test(`two-bird results explain ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 740, height: 320 });
    const state = settled(frame(30), code === "draw" ? [] : [1]);
    state.room.rulesVersion = "changsha-two-bird-v1";
    state.game!.wallCount = wall;
    const settlement = state.game!.settlement!;
    settlement.birds = [...birds];
    if (code === "draw") {
      settlement.reason = "draw";
      settlement.sourceSeat = null;
      settlement.nextDealerSeat = 1;
    } else {
      const [winner] = settlement.winners;
      winner.patterns = [{ code, label: name, points: 1 }];
      if (code === "lastTileDraw") {
        winner.winBy = "selfDraw";
        settlement.sourceSeat = null;
      }
    }

    await open(page, state, true);
    const results = page.getByRole("dialog", { name: "Hand results" });
    await expect(results.getByRole("button", { name: "Next hand" })).toBeInViewport({ ratio: 1 });
    await expect(results.getByRole("heading", { name: `Birds (${birds.length})`, exact: true })).toBeVisible();
    await expect(results.getByText(note, { exact: true })).toBeVisible();
    const counted = results.getByRole("group", { name: /^Counts for / });
    await expect(counted).toHaveCount(birds.length);
    if (birds.length) await expect(counted.locator("use")).toHaveAttribute("href", new RegExp(`#lt-${birds[0]}$`));
  });
}

for (const preference of ["OS", "saved"] as const) {
  test(`${preference} reduced motion keeps immediate rack, call labels and results without ghosts`, async ({ page }) => {
    if (preference === "OS") await page.emulateMedia({ reducedMotion: "reduce" });
    const first = waiting(0);
    const wire = await open(page, first, preference === "saved");
    const started = frame(1);
    wire.publish(started);
    await expect(page.locator(".hand-tile")).toHaveCount(14);
    await expect(page.locator(".hand-tile.is-drawn .draw-mark")).toBeVisible();
    await expect(eyes(actor(page, 0), "open")).toBeVisible();
    await expect(gesture(page)).toHaveCount(0);
    const called = advance(started);
    called.game!.seats[2].melds.push({ kind: "peng", fromSeat: 3, tiles: ["d3", "d3", "d3"] });
    wire.publish(called);
    await expect(page.locator('[data-seat="2"] .seat-feedback')).toHaveText("Peng");
    await expect(pawPose(actor(page, 2), "rest")).toBeVisible();
    await expect(gesture(page)).toHaveCount(0);
    wire.publish(settled(called, [2]));
    const results = page.getByRole("dialog", { name: "Hand results" });
    await expect(results).toBeVisible();
    await expect(results.getByRole("group", { name: "Winning tile" }).getByRole("img", { name: "8 bamboo" })).toBeVisible();
    await expect(results.getByRole("group", { name: "Concealed tiles" })).toHaveCount(0);
    await expect(page.locator(finale)).toHaveCount(0);
    await expect(page.locator('[data-seat="2"] .seat-feedback')).toHaveText("Hu · +8");
    await expect(gesture(page)).toHaveCount(0);
    await expect(eyes(actor(page, 2), "win")).toBeVisible();
    await expect(eyes(actor(page, 0), "loss")).toBeVisible();
    await expect(page.locator(`${layer} > *`)).toHaveCount(0);
  });
}

test("saving reduced motion during a deal interrupts the visible packets", async ({ page }) => {
  const first = waiting(0);
  const wire = await open(page, first, false, true);
  await page.route("**/api/profile", route => route.fulfill({
    json: { ...route.request().postDataJSON(), resumeRoomId: first.roomId },
  }));
  await page.evaluate(path => import(path).then(() => {}), "/src/actors.ts");
  const started = frame(1);
  wire.publish(started);
  await expect(page.locator(".effect-flight--deal.effect-flight")).toHaveCount(4);
  await expect(actor(page, 0)).toHaveAttribute("data-gesture", "gather");
  await seek(page, 246);
  await page.getByRole("button", { name: "Settings" }).tap();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("checkbox", { name: "Reduce visual motion" }).check();
  await settings.getByRole("button", { name: "Save settings" }).tap();
  await expect(settings.getByText("Settings saved.")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-reduced-motion", "true");
  await expect(page.locator(`${layer} > *`)).toHaveCount(0);
  await expect(gesture(page)).toHaveCount(0);
  await settings.getByRole("button", { name: "Close dialog" }).tap();
  await expect(page.getByRole("button", { name: "9 dots, drawn tile" })).toHaveAttribute("aria-disabled", "false");
});

test("pause and visibility interrupt the active cue; no catch-up on return", async ({ page }) => {
  const wire = await open(page, waiting(0), false, true);
  await page.evaluate(path => import(path).then(() => {}), "/src/actors.ts");
  const start = frame(1);
  wire.publish(start);
  const active = page.locator(`${layer} > *`);
  await expect(page.locator(".effect-flight--deal.effect-flight")).toHaveCount(4);
  await expect(actor(page, 0)).toHaveAttribute("data-gesture", "gather");
  const paused = { ...start, roomRevision: start.roomRevision + 1,
    room: { ...start.room, paused: true, autoResumeAtUtc: new Date(Date.now() + 60000).toISOString() } };
  wire.publish(paused);
  await expect(page.locator(".turn-title")).toHaveText("Table paused");
  await expect(active).toHaveCount(0);
  await expect(gesture(page)).toHaveCount(0);
  const resumed = { ...start, roomRevision: paused.roomRevision + 1 };
  wire.publish(resumed);
  await expect(page.locator(".turn-title")).toHaveText("Your turn");
  await expect(active).toHaveCount(0);
  await expect(gesture(page)).toHaveCount(0);

  const firstCall = advance(resumed);
  firstCall.game!.seats[1].melds.push({ kind: "chi", fromSeat: 0, tiles: ["b4", "b5", "b6"] });
  wire.publish(firstCall);
  await expect(page.locator(".effect-stamp--chi")).toHaveCount(1);
  await expect(actor(page, 1)).toHaveAttribute("data-gesture", "call");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(active).toHaveCount(0);
  await expect(gesture(page)).toHaveCount(0);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const missed = advance(firstCall);
  missed.game!.seats[2].melds.push({ kind: "peng", fromSeat: 1, tiles: ["d3", "d3", "d3"] });
  wire.publish(missed);
  await expect(page.locator('[data-seat="2"] .meld-group')).toHaveCount(1);
  await expect(active).toHaveCount(0);
  await expect(gesture(page)).toHaveCount(0);
  const fresh = advance(missed);
  fresh.game!.seats[3].melds.push({ kind: "gang", method: "concealed", fromSeat: null, tiles: [null, null, null, null] });
  wire.publish(fresh);
  await expect(page.locator(".effect-stamp--gang")).toHaveCount(1);
  await expect(actor(page, 3)).toHaveAttribute("data-gesture", "call");
  await page.locator(layer).evaluate(root =>
    root.getAnimations({ subtree: true }).forEach(animation => animation.play()));
  await expect(active).toHaveCount(0);
});
