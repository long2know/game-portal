import "./conquest.css";
import { button, el, text } from "../dom";
import type { PortalHost } from "../host";
import { conquestChart } from "./conquest-chart";
import { Multiplayer, nameAt } from "./multiplayer";
import type { MatchView, MultiplayerTable } from "./multiplayer";

type Phase = "deploy" | "attack" | "occupy" | "fortify" | "finished";
type Target = { to: number; max: number };
type Route = Target & { from: number };
type Battle = {
  turn: number; from: number; to: number; attackerSeat: number; defenderSeat: number;
  attackDice: number[]; defenseDice: number[]; attackerLosses: number; defenderLosses: number; captured: boolean;
};

export type ConquestPosition = {
  phase: Phase;
  turnSeat: number | null;
  turn: number;
  winnerSeat: number | null;
  endReason: "conquest" | "turnLimit" | null;
  regions: { id: number; name: string; bonus: number }[];
  territories: { id: number; name: string; region: number; x: number; y: number; seat: number; troops: number; neighbors: number[] }[];
  seats: { seat: number; territories: number; troops: number; eliminated: boolean }[];
  reinforcements: number;
  recentBattles: Battle[];
  legalActions: { deploy: Target[]; attacks: Route[]; occupy: Route | null; fortifies: Route[]; canEndAttack: boolean; canEndTurn: boolean };
};

export type ConquestAction =
  | { kind: "deploy"; to: number; count: number }
  | { kind: "attack" | "fortify"; from: number; to: number; count: number }
  | { kind: "occupy"; count: number }
  | { kind: "endAttack" | "endTurn" };

const phaseName: Record<Phase, string> = {
  deploy: "Deploy reinforcements", attack: "Attack", occupy: "Occupy captured territory", fortify: "Fortify or pass", finished: "Campaign complete",
};
const confirmation: Record<Phase, string> = {
  deploy: "Deploy troops", attack: "Roll attack dice", occupy: "Occupy territory", fortify: "Fortify and end turn", finished: "",
};
const troopCount = (n: number) => `${n} ${n === 1 ? "troop" : "troops"}`;
const siteCount = (n: number) => `${n} ${n === 1 ? "territory" : "territories"}`;
const idOf = (control: HTMLSelectElement) => control.value === "" ? undefined : Number(control.value);
const seatName = (table: MultiplayerTable<ConquestPosition>, seat: number) => `Seat ${seat + 1} · ${nameAt(table, seat)}`;

function chooseOptions(select: HTMLSelectElement, ids: number[], hint: string, label: (id: number) => string) {
  const previous = select.value;
  select.replaceChildren(new Option(hint, ""), ...ids.map(id => new Option(label(id), String(id))));
  if (ids.some(id => String(id) === previous)) select.value = previous;
}

function guide() {
  return el("details", "cq-guide", el("summary", "", "How to play Conquest"),
    el("ol", "",
      el("li", "", el("strong", "", "Deploy. "), "Put all your reinforcements on territories you hold. Holding every site in a region earns its bonus on your next turn."),
      el("li", "", el("strong", "", "Attack. "), "Pick a source, an adjacent enemy site and up to three dice. The defender rolls up to three automatically. Pair the highest dice first; the defender wins ties. Each pair costs the losing side one troop. Dice sums are for reference only."),
      el("li", "", el("strong", "", "Occupy. "), "When you capture a site, move at least one troop into it before you can attack again. Always leave at least one troop behind."),
      el("li", "", el("strong", "", "Fortify or pass. "), "After ending your attacks, move troops once along a connected path you hold, or pass. Either ends your turn."),
      el("li", "", el("strong", "", "Win. "), "Take the whole chart, or hold the most territories after 120 turns. Tied leaders draw.")),
    el("p", "", "Choose outlined chart sites or use the native Orders lists. Pick a region in Chart view to read its site names at close range. No dragging or zoom gestures are needed."));
}

function battleCard(battle: Battle, site: (id: number) => string, owner: (seat: number) => string, latest: boolean) {
  const side = (role: string, seat: number, faces: number[], losses: number) => {
    const total = faces.reduce((sum, face) => sum + face, 0);
    const roll = el("span", "cq-roll", ...faces.map(face => el("span", "cq-die", String(face))),
      el("strong", "cq-sum", `Σ ${total}`));
    roll.setAttribute("role", "img");
    roll.setAttribute("aria-label", `Dice ${faces.join(", ")}; sum ${total}`);
    const row = el("div", "cq-battle-side",
      el("span", "cq-battle-seat", el("b", "", role), el("span", "", owner(seat))),
      roll, el("span", "cq-loss", `${losses} lost`));
    row.dataset.owner = String(seat);
    return row;
  };
  return el("article", "cq-battle-card",
    el("p", "cq-kicker", `${latest ? "Last battle · " : ""}Turn ${battle.turn}`),
    el("p", "cq-battle-route", `${site(battle.from)} → ${site(battle.to)}`),
    side("Attacker", battle.attackerSeat, battle.attackDice, battle.attackerLosses),
    side("Defender", battle.defenderSeat, battle.defenseDice, battle.defenderLosses),
    el("p", battle.captured ? "cq-capture" : "cq-held",
      battle.captured ? `Captured: ${site(battle.to)}` : `Held: ${site(battle.to)}`));
}

function view(send: (action: ConquestAction) => void): MatchView<ConquestPosition> {
  let position: ConquestPosition | undefined;
  let tableId: string | undefined;
  let revision: number | undefined;
  let active = false;
  let sites = new Map<number, ConquestPosition["territories"][number]>();
  const siteName = (id: number) => sites.get(id)?.name ?? `Site ${id + 1}`;

  const turn = el("p", "cq-kicker");
  const status = el("h2", "cq-status");
  status.tabIndex = -1;
  const turnNote = el("p", "cq-turn-note");
  const announcement = el("div", "cq-turn", turn, status, turnNote);
  announcement.setAttribute("role", "status");
  const seats = el("ul", "cq-seats");
  seats.setAttribute("role", "list");
  seats.setAttribute("aria-label", "Table seats and standings");

  const from = el("select");
  const to = el("select");
  const fromField = el("label", "", "From", from);
  const toCaption = el("span", "");
  const toField = el("label", "", toCaption, to);
  const amount = el("input");
  amount.type = "number";
  amount.min = "1";
  amount.step = "1";
  amount.inputMode = "numeric";
  amount.setAttribute("aria-describedby", "cq-amount-limit");
  const amountCaption = el("span", "");
  const amountHint = el("span", "cq-amount-limit");
  amountHint.id = "cq-amount-limit";
  const amountField = el("label", "", amountCaption, amount);
  const useMax = button("Use max", "button secondary", () => {
    const max = limit();
    if (!active || max === undefined) return;
    amount.value = String(max);
    paintCount();
  });
  const amountRow = el("div", "cq-amount", amountField, useMax, amountHint);
  const prompt = el("p", "cq-prompt");
  prompt.setAttribute("aria-live", "polite");
  const confirm = button("", "button primary", () => {
    if (!active || !position) return;
    const count = amount.valueAsNumber;
    const max = limit();
    if (max === undefined || !Number.isInteger(count) || count < 1 || count > max) return;
    const { phase, legalActions } = position;
    const a = idOf(from);
    const b = idOf(to);
    if (phase === "deploy" && b !== undefined) commit({ kind: "deploy", to: b, count });
    else if ((phase === "attack" || phase === "fortify") && a !== undefined && b !== undefined)
      commit({ kind: phase, from: a, to: b, count });
    else if (phase === "occupy" && legalActions.occupy) commit({ kind: "occupy", count });
  });
  const endAttack = button("End attack", "button secondary", () => {
    if (active && position?.legalActions.canEndAttack) commit({ kind: "endAttack" });
  });
  const endTurn = button("Pass fortify", "button secondary", () => {
    if (active && position?.legalActions.canEndTurn) commit({ kind: "endTurn" });
  });
  const fields = el("div", "cq-fields", fromField, toField, amountRow, confirm);
  const passes = el("div", "cq-pass", endAttack, endTurn);
  const orders = el("section", "cq-orders", el("p", "cq-kicker", "Field orders"),
    el("h2", "", "Orders"), prompt, fields, passes);

  const map = conquestChart(id => {
    if (!active || !position) return;
    if (id === idOf(from)) {
      from.value = to.value = "";
    } else if (idOf(from) === undefined && origins().includes(id)) {
      from.value = String(id);
      to.value = "";
    } else if (destinations().some(target => target.to === id)) {
      to.value = String(id);
    } else {
      return;
    }
    paintOrders(true);
  });
  const latest = el("section", "cq-latest");
  latest.setAttribute("aria-label", "Last battle");
  const logLabel = el("summary", "");
  const logRows = el("ol", "cq-log-rows");
  logRows.setAttribute("role", "list");
  const log = el("details", "cq-log", logLabel, logRows);
  const directory = el("div", "cq-directory");
  const read = el("details", "cq-guide",
    el("summary", "", "Territory ledger"), el("p", "", "Region bonuses, owners, garrisons and linked sites."), directory);
  const root = el("section", "cq-table", announcement, seats,
    el("div", "cq-board", map.root, el("div", "cq-rail", orders, latest)), log, read);
  root.setAttribute("aria-label", "Conquest playing area");

  from.addEventListener("change", () => {
    to.value = "";
    paintOrders(true);
  });
  to.addEventListener("change", () => paintOrders(true));
  amount.addEventListener("input", paintCount);

  function paths() {
    return position?.phase === "attack" ? position.legalActions.attacks :
      position?.phase === "fortify" ? position.legalActions.fortifies : [];
  }
  function origins() {
    return [...new Set(paths().map(route => route.from))];
  }
  function destinations() {
    return position?.phase === "deploy" ? position.legalActions.deploy : paths().filter(route => route.from === idOf(from));
  }
  function limit() {
    return position?.phase === "occupy" ? position.legalActions.occupy?.max :
      destinations().find(target => target.to === idOf(to))?.max;
  }
  function paintCount() {
    const count = amount.valueAsNumber;
    const max = limit();
    const valid = max !== undefined && Number.isInteger(count) && count >= 1 && count <= max;
    amount.setAttribute("aria-invalid", String(!valid && amount.value !== ""));
    confirm.setAttribute("aria-disabled", String(!active || !valid));
  }
  function paintOrders(resetCount = false) {
    if (!position) return;
    const { phase, legalActions: legal, reinforcements } = position;
    const sources = origins();
    const siteLabel = (id: number) => `${siteName(id)} · ${troopCount(sites.get(id)?.troops ?? 0)}`;
    chooseOptions(from, sources, "Select a source…", siteLabel);
    const choices = destinations();
    chooseOptions(to, choices.map(target => target.to), "Select a destination…", siteLabel);
    const a = idOf(from);
    const b = idOf(to);
    const max = limit();
    const occupied = phase === "occupy" ? legal.occupy : null;
    const deploy = phase === "deploy";
    const rolling = phase === "attack";
    const parts = deploy ? !!choices.length : sources.length > 0 || !!occupied;
    orders.hidden = !parts && !legal.canEndAttack && !legal.canEndTurn;
    fields.hidden = !parts;
    fromField.hidden = !sources.length;
    toField.hidden = !choices.length;
    amountRow.hidden = max === undefined;
    confirm.hidden = max === undefined;
    endAttack.hidden = !legal.canEndAttack;
    endTurn.hidden = !legal.canEndTurn;
    passes.hidden = endAttack.hidden && endTurn.hidden;
    from.disabled = to.disabled = amount.disabled = useMax.disabled = !active;
    endAttack.setAttribute("aria-disabled", String(!active));
    endTurn.setAttribute("aria-disabled", String(!active));
    text(toCaption, deploy ? "Deploy to" : "To");
    text(amountCaption, rolling ? "Attack dice" : deploy ? "Troops to deploy" : "Troops to move");
    text(confirm, confirmation[phase]);
    text(prompt, occupied ? `Move troops from ${siteName(occupied.from)} into ${siteName(occupied.to)} before continuing.` :
      deploy ? `${troopCount(reinforcements)} left to deploy. ${b === undefined ? "Choose a territory you hold." : `Deploy to ${siteName(b)}.`}` :
        sources.length > 0 ? a === undefined ? "Choose a source territory." :
          b === undefined ? `From ${siteName(a)}: choose a destination. Tap the source again to clear it.` :
            `${siteName(a)} → ${siteName(b)}. Choose ${rolling ? "the number of dice" : "how many troops to move"}.` :
          rolling ? "No attacks available. End the attack to continue." : "No fortification available. Pass to end your turn.");
    if (max !== undefined) {
      amount.max = String(max);
      if (resetCount) amount.value = "1";
    } else {
      amount.value = "";
    }
    text(amountHint, max === undefined ? "" : max === 1 ? "Exactly 1 available." : `Choose 1–${max}.`);
    const markers = a === undefined ? (sources.length ? sources : choices.map(({ to }) => to)) :
      [a, ...choices.map(({ to }) => to)];
    map.highlight({ targets: new Set(active ? markers : []), from: occupied?.from ?? a, to: occupied?.to ?? b });
    paintCount();
  }

  function commit(action: ConquestAction) {
    active = false;
    send(action);
  }

  return {
    root,
    show(table, enabled) {
      const current = table.position;
      if (!current) return;
      position = current;
      const { phase, turnSeat, winnerSeat, endReason, recentBattles } = current;
      const eliminated = current.seats.some(seat => seat.seat === table.seat && seat.eliminated);
      const yours = turnSeat === table.seat && !eliminated;
      active = enabled && table.status === "playing" && yours && phase !== "finished";
      const newTable = tableId !== table.id;
      const changed = newTable || revision !== table.revision;
      const focused = document.activeElement;
      if (changed) {
        tableId = table.id;
        revision = table.revision;
        root.dataset.phase = phase;
        from.value = to.value = "";
        sites = new Map(current.territories.map(site => [site.id, site]));
        const owner = (seat: number) => seatName(table, seat);
        text(turn, `Turn ${current.turn} / 120 · ${phaseName[phase]}`);
        const victor = winnerSeat === null ? "" : winnerSeat === table.seat ? "You win" : `${nameAt(table, winnerSeat)} wins`;
        text(status, phase === "finished" ? winnerSeat === null ? "The campaign ends in a draw." : `${victor}!` :
          yours ? "Your turn" : turnSeat === null ? "Waiting for the next turn" : `${nameAt(table, turnSeat)}’s turn`);
        const battles = recentBattles.slice(-16).reverse();
        const last = battles[0];
        text(turnNote, phase === "finished" ? endReason === "turnLimit" ?
          winnerSeat === null ? "The leading seats tied at the 120-turn limit." : "Most territories at the 120-turn limit."
          : "One seat holds the entire chart." :
          phase === "occupy" && last?.captured ? `${siteName(last.to)} was captured. Troops must move in before attacks resume.` :
            eliminated ? "You’re eliminated. You can still follow the chart." :
              yours ? "" : "The chart updates when the active seat commits an order.");
        seats.replaceChildren(...current.seats.map(seat => {
          const member = table.seats.find(item => item.seat === seat.seat);
          const tags = [seat.eliminated ? "Eliminated" : seat.seat === turnSeat ? "Active" : "",
            seat.seat === table.hostSeat ? "Host" : "", member?.bot ? "Bot" : ""].filter(Boolean).join(" · ");
          const card = el("li", "cq-seat",
            el("div", "cq-seat-title", el("span", "cq-seat-mark", `S${seat.seat + 1}`), el("strong", "", nameAt(table, seat.seat))),
            el("p", "cq-seat-score", `${siteCount(seat.territories)} · ${troopCount(seat.troops)}`),
            ...(tags ? [el("span", "cq-seat-tag", tags)] : []));
          card.dataset.owner = String(seat.seat);
          card.toggleAttribute("data-turn", seat.seat === turnSeat);
          return card;
        }));
        map.draw(current, owner, newTable);
        latest.replaceChildren(last ? battleCard(last, siteName, owner, true) :
          el("div", "cq-no-battle", el("p", "cq-kicker", "Battle dispatch"), el("p", "", "No battles yet.")));
        text(logLabel, `Battle log · ${battles.length === 16 ? "last 16" : battles.length}`);
        logRows.replaceChildren(...battles.map(battle => el("li", "", battleCard(battle, siteName, owner, false))));
        log.hidden = !battles.length;
        directory.replaceChildren(...current.regions.map(region => el("section", "",
          el("h3", "", `${region.name} · +${region.bonus} reinforcements`),
          el("ul", "", ...current.territories.filter(site => site.region === region.id).map(site =>
            el("li", "", el("strong", "", site.name), ` — ${owner(site.seat)} · ${troopCount(site.troops)}. `,
              `Links: ${site.neighbors.map(siteName).join(", ")}.`))))));
      }
      paintOrders(changed);
      if (changed && focused instanceof HTMLElement && orders.contains(focused)) {
        const nextControl = active ? [from, to, amount, endAttack, endTurn].find(node => !node.closest("[hidden]")) : undefined;
        (nextControl ?? status).focus({ preventScroll: true });
      }
    },
  };
}

export function mount(host: PortalHost): void {
  new Multiplayer(host, {
    game: "conquest", endpoint: "conquest", playerCounts: [2, 3, 4, 5, 6], defaultPlayers: 3, view, guide: guide(),
    setupHint: "Choose 2–6 seats. Start against bots, or open a private table for friends. Deploy, attack, and fortify on a chart of 24 territories.",
  });
}
