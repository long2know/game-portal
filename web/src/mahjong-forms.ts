import type { Modal } from "./dialog";
import { button, el, reconcile, text, wind } from "./dom";
import { canHandoff, canMakePublic, isOngoing } from "./mahjong-lifecycle";
import { canManageMatch, classicRules, isTwoTileKongProfile, rulesProfile, tableScore,
  twoBirdRules, twoTileKongV1Rules, twoTileKongV2Rules } from "./mahjong-profile";
import { setMelds } from "./melds";
import { mahjongHostDraft } from "./next-host";
import type { Action, ChatMessage, Face, Payloads, RulesVersion, Seat, Snapshot } from "./protocol";
import { field, submit, toggle } from "./screens";
import { tileLabel } from "./tile";

export function showCreate(modal: Modal, initialRules: RulesVersion | undefined, portal: boolean,
  enter: (payload: Payloads["createRoom"]) => void): HTMLButtonElement {
  const visibility = el("select", "", new Option("Invite only", "invite"), new Option("Public", "public"));
  const hands = el("select", "", el("option", "", "One hand"), el("option", "", "Four hands"));
  const profiles: RulesVersion[] = portal ? [classicRules, twoBirdRules, twoTileKongV2Rules] : [classicRules, twoBirdRules];
  const rules = el("select", "", ...profiles.map(version => new Option(rulesProfile(version).label, version)));
  rules.value = initialRules ?? classicRules;
  const explanation = el("p", "note", portal
    ? "Two-tile Kong shows up to two replacements after a rolled Kong. Classic and house rules use one replacement. Classic reveals up to one bird after a win; the other profiles reveal up to two. These rules stay with the table."
    : "Bird rules stay with this table. You can add or remove bots in the waiting room.");
  explanation.id = "create-rules-note";
  rules.setAttribute("aria-describedby", explanation.id);
  const bots = toggle("Fill the other three seats with bots", false);
  const create = submit("Create table");
  const form = el("form", "form", field("Who can join?", visibility), field("Match length", hands),
    field(portal ? "Table rules" : "Birds", rules), bots.field, explanation);
  if (portal) {
    const listing = el("p", "note", "Public listings show the host’s display name. Anyone can watch public play in Spectate without a link or an account. Players can replace eligible bots, even during a hand.");
    listing.id = "create-visibility-note";
    listing.hidden = true;
    visibility.addEventListener("change", () => {
      listing.hidden = visibility.value !== "public";
      if (listing.hidden) visibility.removeAttribute("aria-describedby");
      else visibility.setAttribute("aria-describedby", listing.id);
    });
    form.append(listing);
  }
  form.append(el("div", "row-actions", create));
  form.addEventListener("submit", event => {
    event.preventDefault();
    const version = profiles[rules.selectedIndex];
    enter({ visibility: visibility.selectedIndex === 0 ? "invite" : "public",
      matchHands: hands.selectedIndex === 0 ? 1 : 4, fillBots: bots.input.checked,
      ...(version && version !== classicRules ? { rulesVersion: version } : {}) });
  });
  modal.show("create", "Create a table", form);
  return create;
}

export function showShareLink(modal: Modal, path: string, state: Snapshot | null): void {
  if (state?.room.status !== "waiting" || state.room.visibility !== "invite" || !state.self.inviteCode) return;
  const link = new URL(path, location.origin);
  link.hash = new URLSearchParams({ invite: state.self.inviteCode }).toString();
  const input = el("input");
  input.readOnly = true;
  input.value = link.href;
  const copy = button("Copy invite link", "btn primary", async () => {
    try {
      await navigator.clipboard.writeText(link.href);
      if (modal.kind === "invite") modal.message("Link copied.");
    } catch {
      if (modal.kind !== "invite") return;
      input.focus();
      input.select();
      modal.message("Link selected. Copy it to send your invitation.");
    }
  });
  modal.show("invite", "Invite friends", el("div", "form",
    el("p", "detail", "Send this link to your friends. They can open it and choose Join."), field("Invite link", input), copy));
}

export function rulesContent(profile?: RulesVersion, portal = false): HTMLElement {
  const showTwoTile = portal || isTwoTileKongProfile(profile);
  const rules = showTwoTile ? "table rules" : "bird rules";
  return el("div", "form rules-content",
    el("p", "", profile ? `This table: ${rulesProfile(profile).label}. Local variations exist.` : `Local Changsha rules vary. Choose the ${rules} when you create a table.`),
    el("h3", "", "The table"),
    el("p", "", "Four seats share 108 tiles: bamboo, characters and dots, with four of each numbered tile. East marks the dealer. Your drawn tile is marked separately."),
    el("h3", "", "Your turn"),
    el("p", "", "Choose from the actions shown. To discard, select one tile in your hand, then confirm with the separate discard button. The table clock continues while a dialog is open."),
    el("h3", "", "Claims and wins"),
    el("p", "", "Cha makes a sequence, Peng makes three matching tiles, and a Kong uses four. The table offers only the choices your seat can make; use Pass to decline an optional claim. Tap a seat name to inspect its melds and reveals, or open Exposed tiles to see all four seats. Concealed melds show only tile backs."),
    ...(showTwoTile ? [
      el("h3", "", "Rolling for Kong"),
      el("p", "", profile === twoTileKongV1Rules ? "This original Two-tile Kong table requires a draw before a concealed Kong."
        : "New Two-tile Kong tables let you declare four concealed matching tiles immediately after Cha or Peng, before discarding. Original Two-tile Kong tables require a draw."),
      el("p", "", "In both versions, adding a held fourth tile to a Peng still requires an eligible later draw. Supplement draws one tail tile without a roll or Kong Bloom bonus. Roll for Kong requires a ready hand after forming the Kong."),
      el("p", "", "On the Two-tile Kong table, count stacks from the tail, starting at #1. Use the dice sum; if there aren’t enough stacks, use the lower die, then the rear stack if even that is too far. Take the tiles from that stack, up to two. The older profiles use a single rolled replacement."),
      el("p", "", "Each replacement is a separate choice for Hu, never part of a combined win. If you can’t win or decline, discard all the replacements together. Other players may pass or take one Kong Cannon win each, on one of those tiles."),
    ] : []),
    el("h3", "", "Birds"),
    el("p", "", `After a win, One bird (classic) flips up to one wall tile and Two birds (house rules)${showTwoTile ? " and Two-tile Kong" : ""} flip${showTwoTile ? "" : "s"} up to two, in wall order. A last-tile win uses its winning tile as one reference bird. A draw flips none.`),
    el("p", "", "Rank counts from this hand’s dealer: 1/5/9 dealer, 2/6 next seat, 3/7 opposite, 4/8 previous. In Jade Court, each win payment is multiplied by 1 + the number of birds that count for its payer or winner."),
    el("h3", "", "After a hand"),
    el("p", "", `Results show the points from this hand, the match total and the running table total. A new match with the same seats resets match scores but keeps table scores and ${rules}. Create a new table to change ${rules}.`));
}

const clockFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export class ChatPanel {
  readonly root = el("div", "form");
  readonly input = el("input", "chat-input");
  private readonly log = el("div", "chat-log");
  private readonly empty = el("p", "note", "No messages yet. Say hello.");
  private readonly send = submit("Send");

  constructor(post: (value: string) => void) {
    this.log.setAttribute("role", "log");
    this.log.setAttribute("aria-label", "Table messages");
    this.log.setAttribute("aria-relevant", "additions");
    this.log.tabIndex = 0;
    this.input.setAttribute("aria-label", "Message");
    this.input.placeholder = "Write a message…";
    this.input.maxLength = 300;
    this.input.autocomplete = "off";
    const form = el("form", "chat-composer", this.input, this.send);
    form.addEventListener("submit", event => {
      event.preventDefault();
      const value = this.input.value.trim();
      if (!this.send.disabled && value) post(value);
    });
    this.root.append(this.empty, this.log, form);
  }

  update(messages: ChatMessage[], self: Seat, enabled: boolean): void {
    const atBottom = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 42;
    this.empty.hidden = messages.length !== 0;
    this.log.hidden = messages.length === 0;
    reconcile(this.log, messages, item => item.messageId, item => {
      const date = new Date(item.sentAtUtc);
      const stamp = Number.isFinite(date.getTime()) ? clockFormat.format(date) : "";
      const byline = el("p", "small", `${item.displayName}${stamp ? ` · ${stamp}` : ""}`);
      return el("article", `chat-msg${item.seat === self ? " mine" : ""}`, byline, el("p", "", item.text));
    });
    if (atBottom) this.log.scrollTop = this.log.scrollHeight;
    this.send.disabled = !enabled;
  }

  committed(value: string): void {
    if (this.input.value.trim() === value) this.input.value = "";
  }

  reset(): void {
    this.input.value = "";
    this.log.replaceChildren();
  }
}

const winNames = { selfDraw: "Self-draw", discard: "Claimed discard", robKong: "Robbed kong" };
const sign = (value: number) => value > 0 ? `+${value}` : String(value);

function resultRack(name: string, tiles: Face[], style = ""): HTMLElement {
  const rack = el("div", `meld-group ${style}`, el("div", "result-tiles", ...tiles.map(face => tileLabel(face))),
    el("span", "meld-caption", name));
  rack.setAttribute("role", "group");
  rack.setAttribute("aria-label", name);
  return rack;
}

function resultBirds(state: Snapshot, seatName: (seat: Seat) => string): HTMLElement {
  const game = state.game!;
  const settlement = game.settlement!;
  const { birds } = settlement;
  const section = el("section", "result-section", el("h3", "", `Birds (${birds.length})`));
  if (birds.length) section.append(el("div", "result-birds", ...birds.map(face => {
    const hit = ((game.dealerSeat + Number(face[1]) - 1) % 4) as Seat;
    return resultRack(`Counts for ${seatName(hit)} (${wind(hit, game.dealerSeat)})`, [face], "bird-hit");
  })));
  if (settlement.reason === "draw") section.append(el("p", "note", "A draw flips no birds."));
  else if (settlement.winners.some(winner =>
    winner.patterns.some(({ code }) => code === "lastTileDraw" || code === "lastTileDiscard"))) {
    section.append(el("p", "note", "The winning last tile counts as one reference bird. No extra tile is flipped."));
  } else {
    const availableBeforeReveal = game.wallCount + birds.length;
    const limit = rulesProfile(state.room.rulesVersion).birds;
    if (availableBeforeReveal < limit) section.append(el("p", "note", availableBeforeReveal === 0
      ? "No wall tiles remained after the win." : "Only one wall tile remained after the win."));
  }
  return section;
}

function resultsContent(state: Snapshot, nextHand: HTMLButtonElement | null, actions: HTMLElement[], managed: boolean): HTMLElement {
  const game = state.game!;
  const settlement = game.settlement!;
  const seatName = (seat: Seat) => state.room.seats.find(item => item.seat === seat)?.displayName ?? wind(seat, game.dealerSeat);
  const won = settlement.reason === "win";
  const summary = won ? `${settlement.winners.map(item => seatName(item.seat)).join(" and ")} won this hand.` : "The hand ended in a draw.";
  const nextDealer = settlement.nextDealerSeat;
  const birds = resultBirds(state, seatName);
  const outcome = el("p", "detail", summary);
  const profile = el("p", "note", rulesProfile(state.room.rulesVersion).label);
  const overview = el("div", "result-overview", el("p", "eyebrow", `Hand ${game.handNumber} of ${state.room.matchHands}`),
    ...(won ? [profile, birds, outcome] : [outcome, profile]),
    el("p", "note", `Current dealer: ${seatName(game.dealerSeat)}`),
    el("p", "note", `Next dealer: ${nextDealer == null ? "Not available" : seatName(nextDealer)}`));
  const root = el("div", "form result-review");
  const actionRow = el("div", "row-actions", ...actions);
  const head = el("thead", "", el("tr", "", ...["Seat", "This hand", "Match total", "Table total"].map(label => {
    const column = el("th", "", label);
    column.scope = "col";
    return column;
  })));
  const deltas = el("tbody");
  settlement.seatResults.forEach(row => {
    const name = el("th", "", `${seatName(row.seat)}${row.seat === state.self.seat ? " (you)" : ""}`);
    name.scope = "row";
    const points = el("td", row.delta > 0 ? "positive" : row.delta < 0 ? "negative" : "", sign(row.delta));
    deltas.append(el("tr", "", name, points, el("td", "", sign(row.total)), el("td", "", sign(tableScore(state, row.seat)))));
  });
  const scoreboard = el("table", "scoreboard", el("caption", "sr-only", "Scores by seat"), head, deltas);
  const summaryColumn = el("div", "form result-summary");
  if (nextHand) summaryColumn.append(el("div", "row-actions", nextHand));
  summaryColumn.append(overview, scoreboard);
  root.append(summaryColumn);
  if (won) {
    const hands = el("div", "form winning-hands");
    for (const winner of settlement.winners) {
      const winnerNode = el("section", "winner", el("h3", "", `${seatName(winner.seat)} · ${winNames[winner.winBy]}`));
      const tiles = el("div", "result-tiles");
      if (winner.winningHand) {
        setMelds(tiles, winner.winningHand.melds, game.dealerSeat);
        if (winner.winningHand.concealedTiles.length) tiles.prepend(resultRack("Concealed tiles", winner.winningHand.concealedTiles));
      }
      if (winner.winningTiles.length) tiles.append(resultRack("Winning tile", winner.winningTiles, "winning-event"));
      if (tiles.childElementCount) winnerNode.append(tiles);
      if (winner.patterns.length) winnerNode.append(el("ul", "inline-list",
        ...winner.patterns.map(pattern => el("li", "", `${pattern.label} · ${pattern.points}`))));
      hands.append(winnerNode);
    }
    root.append(hands);
  }
  if (managed && actions.length) root.append(actionRow);
  if (!won) root.append(birds);
  if (settlement.transfers?.length) root.append(el("section", "result-section", el("h3", "", "Score transfers"),
    el("ul", "inline-list", ...settlement.transfers.map(transfer =>
      el("li", "", `${seatName(transfer.fromSeat)} → ${seatName(transfer.toSeat)}: ${transfer.points} (${transfer.reason})`)))));
  if (state.room.status === "complete") root.append(el("p", "note",
    `A new match keeps the ${isTwoTileKongProfile(state.room.rulesVersion) ? "table rules" : "table’s bird rules"} and table total but resets match scores.`));
  if (!managed && actions.length) root.append(actionRow);
  return root;
}

interface TableDialog {
  modal: Modal;
  opener: HTMLButtonElement;
  snapshot: () => Snapshot | null;
  actions: (update: (available: boolean) => void) => void;
  command: (action: Action) => boolean;
  watch?: HTMLButtonElement;
}

const matchActions = {
  restartMatch: {
    label: "New game",
    warning: "Start over with the same bots and settings, including bird rules. This resets the match score but keeps the table total.",
  },
  quit: {
    label: "Quit table",
    warning: "End this match and return to the Mahjong lobby. You won’t be able to resume. To keep an ongoing match, use Back to lobby in Settings instead.",
  },
  handoff: {
    label: "Leave table",
    warning: "A bot takes your place so the other players can continue this match. Your seat won’t be reserved. To keep your seat, use Back to lobby instead.",
  },
  leave: {
    label: "Leave table",
    warning: "Give up your seat and return to the Mahjong lobby. Your seat won’t be reserved.",
  },
  makePublic: {
    label: "Make public",
    warning: "Keep the same table and match. The old invite link will stop working. Spectate lists the host’s display name; anyone can watch public play without a link or an account. Joining still requires an open waiting seat or a claimable bot and isn’t available between hands.",
  },
} as const;
type MatchAction = keyof typeof matchActions;

function tableAction(state: Snapshot, change: MatchAction, nextHostSeat?: number): Action | null {
  const payload = { roomId: state.roomId, expectedRoomRevision: state.roomRevision };
  switch (change) {
    case "restartMatch": return canManageMatch(state) ? { op: "restartMatch", payload } : null;
    case "quit": return canManageMatch(state) ? { op: "leaveRoom", payload: { ...payload, abandon: true } } : null;
    case "handoff": return canHandoff(state) ? { op: "leaveRoom", payload: { ...payload, replaceWithBot: true, nextHostSeat } } : null;
    case "makePublic": return canMakePublic(state) ? { op: "makePublic", payload } : null;
    case "leave": return state.room.status === "waiting" || state.room.status === "complete"
      ? { op: "leaveRoom", payload: { ...payload, nextHostSeat } } : null;
  }
}

export function showTableConfirmation({ modal, opener, snapshot, actions, command }: TableDialog, change: MatchAction,
  back: () => void): void {
  const state = snapshot();
  if (!state || !tableAction(state, change)) return;
  const currentState = () => {
    const current = snapshot();
    return current?.roomId === state.roomId ? current : null;
  };
  const draft = change === "leave" || change === "handoff" ? mahjongHostDraft(state) : undefined;
  const { label, warning } = matchActions[change];
  const description = (current: Snapshot) => draft?.notice ? `${warning} ${draft.notice}` :
    change === "handoff" && current.room.hostSeat === current.self.seat ? `${warning} Another player becomes the host.` :
      change === "restartMatch" && isTwoTileKongProfile(state.room.rulesVersion) ? warning.replace("bird rules", "table rules") : warning;
  const cancel = button("Cancel", "btn subtle", back);
  let submitted = false;
  const confirm = button(change === "restartMatch" ? "Start new game" : label, "btn primary", () => {
    const current = currentState();
    if (!current || draft && !draft.matches(current)) return;
    const action = tableAction(current, change, draft?.alternate());
    if (!action) return;
    submitted = true;
    if (!command(action)) submitted = false;
  });
  const detail = el("p", "detail", description(state));
  detail.id = "match-warning";
  confirm.setAttribute("aria-describedby", detail.id);
  const unavailable = el("p", "note", "This action is no longer available. Review the current table.");
  unavailable.setAttribute("role", "status");
  modal.show("match", `${label}?`, el("div", "form", detail, ...(draft ? [draft.field] : []),
    el("div", "row-actions", cancel, confirm), unavailable), opener);
  actions(available => {
    if (!modal.root.open) return;
    const current = currentState();
    if (change === "makePublic" && current?.room.visibility === "public") {
      back();
      return;
    }
    const applicable = current && tableAction(current, change) ? current : null;
    const updated = draft?.update(applicable, available, available && submitted);
    const focusReview = updated && (submitted || document.activeElement === confirm);
    if (draft) text(detail, applicable ? description(applicable) : warning);
    if (draft && available) submitted = false;
    unavailable.hidden = !!applicable;
    confirm.disabled = !available || !unavailable.hidden;
    cancel.disabled = submitted && !available;
    if (focusReview) cancel.focus({ preventScroll: true });
  });
  cancel.focus({ preventScroll: true });
}

export function showTableDialog(dialog: TableDialog, results: boolean, portal: boolean): void {
  const { modal, opener, snapshot, actions, command } = dialog;
  const state = snapshot();
  const managed = canManageMatch(state);
  if (!state?.game || (results ? !state.game.settlement : !(managed || portal && isOngoing(state)))) return;
  const complete = state.room.status === "complete";
  const currentState = () => {
    const current = snapshot();
    return current?.roomId === state.roomId ? current : null;
  };
  const send = (op: "nextHand" | "rematch" | "leaveRoom") => {
    const current = currentState();
    if (current) command({ op, payload: { roomId: current.roomId, expectedRoomRevision: current.roomRevision } });
  };
  const visible = new Map<HTMLButtonElement, (current: Snapshot) => boolean>();
  const controls: HTMLButtonElement[] = [];
  const addControl = (control: HTMLButtonElement, when: (current: Snapshot) => boolean) => {
    visible.set(control, when);
    controls.push(control);
  };
  const nextHand = results && !complete ? button("Next hand", "btn primary", () => send("nextHand")) : null;
  if (nextHand) visible.set(nextHand, current => current.room.status === "betweenHands");
  const title = results ? complete ? "Match results" : "Hand results" : "Table options";
  const detail = el("p", "detail");
  const reservation = el("p", "note", "Back to lobby keeps your seat reserved.");
  const show = () => {
    const current = currentState();
    if (results && (current?.game?.handNumber !== state.game!.handNumber || !current?.game?.settlement)) {
      modal.close();
      return;
    }
    modal.show(results ? "results" : "match", title, content, results && !managed ? undefined : opener);
    actions(available => {
      const current = currentState();
      visible.forEach((when, control) => {
        control.hidden = !current || !when(current);
        control.disabled = !available || control.hidden;
      });
      reservation.hidden = !portal || !isOngoing(current);
      if (!results && current) text(detail, !portal
        ? "Start over with these bots or leave this table permanently."
        : current.room.status === "complete" ? "The match is complete."
        : current.room.visibility === "invite" ? "Invite-only table."
        : current.room.status === "betweenHands" ? "Public table. Anyone can watch in Spectate, but joining isn’t available between hands."
        : "Public table. Anyone can watch in Spectate. The join list shows it while a bot is eligible for takeover.");
    });
  };
  const addConfirm = (change: MatchAction, when = (current: Snapshot) => !!tableAction(current, change)) => {
    const choice = button(matchActions[change].label, "btn secondary", () => {
      if (currentState()) showTableConfirmation(dialog, change, () => {
        show();
        if (!choice.hidden) choice.focus({ preventScroll: true });
      });
    });
    addControl(choice, when);
  };
  if (managed || portal) {
    addConfirm("restartMatch");
    addConfirm("quit");
  }
  if (portal && !complete) {
    addConfirm("handoff");
    addConfirm("makePublic");
    const reserve = button("Back to lobby", "btn subtle", () => send("leaveRoom"));
    reserve.title = "Keep your seat reserved";
    addControl(reserve, isOngoing);
  }
  if (portal || complete && !managed) {
    const shared = (current: Snapshot) => current.room.status === "complete" && !canManageMatch(current);
    addControl(button("Rematch", "btn primary", () => send("rematch")),
      current => shared(current) && current.room.hostSeat === current.self.seat);
    if (portal) addConfirm("leave", shared);
    else addControl(button("Leave table", "btn subtle", () => send("leaveRoom")), shared);
  }
  if (dialog.watch && (!results || complete && !managed)) {
    addControl(dialog.watch, current => current.room.hostSeat === current.self.seat);
  }
  const content = results ? resultsContent(state, nextHand, controls, managed)
    : el("div", "form", detail, reservation, el("div", "row-actions", ...controls));
  show();
}
