import "./minesweeper.css";
import { Confirmation } from "../confirm";
import { button, el, text } from "../dom";
import type { PortalHost } from "../host";
import { begin, chord, createBoard, hint, presets, reveal, toggleFlag,
  type Difficulty, type Mode, type SweepState } from "./minesweeper-core";
import { blankField, difficulties, fieldKey, modes, readField, readRecords, recordsKey, writeField, writeRecords,
  type FieldRecords, type RecordKind } from "./minesweeper-save";
import type { NoGuessRequest, NoGuessResponse } from "./minesweeper-worker";

const difficultyNames: Record<Difficulty, string> = { beginner: "Beginner", intermediate: "Intermediate", expert: "Expert" };
const modeNames: Record<Mode, string> = { classic: "Classic", "no-guess": "No Guess" };
const ready = "Your first reveal and its neighbors are safe.";
type Tool = "reveal" | "flag";
type Suggestion = NonNullable<ReturnType<typeof hint>>;
interface Job { id: number; index: number; worker: Worker }

function formatTime(ms: number, precision = false): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}${precision ? `.${Math.floor(ms / 100) % 10}` : ""}`;
}

function choice<T extends string>(label: string, options: readonly T[], name: (value: T) => string) {
  const control = el("select");
  for (const value of options) {
    const option = el("option", "", name(value));
    option.value = value;
    control.append(option);
  }
  return { control, field: el("label", "sweep-pick", el("span", "", label), control) };
}

function metric(label: string, className: string) {
  const value = el("dd", className);
  return { value, item: el("div", "", el("dt", "", label), value) };
}

export function mount({ main, mount }: Pick<PortalHost, "main" | "mount">): void {
  let save = blankField();
  let records: FieldRecords = {};
  let blocked = false, damagedSave = false, damagedRecords = false;
  try {
    const raw = localStorage.getItem(fieldKey(mount));
    if (raw !== null) {
      const restored = readField(raw);
      if (restored) save = restored;
      else damagedSave = true;
    }
    const best = readRecords(localStorage.getItem(recordsKey(mount)));
    records = best.times;
    damagedRecords = best.damaged;
  } catch { blocked = true; }

  let tool: Tool = "reveal";
  let cells: HTMLButtonElement[] = [];
  let active = 0;
  let suggested: Suggestion | null = null;
  let lastMessage = save.state?.phase === "playing" ? "Saved field resumed." : ready;
  let job: Job | null = null;
  let retryIndex: number | null = null;
  let nextJob = 0;
  let lastSeed: number | undefined;
  let runningSince: number | null = null;
  let pageActive = true;
  let lastSavedSecond = Math.floor(save.elapsedMs / 1000);
  let timer: number | undefined;

  const heading = el("h1", "", "Minesweeper");
  heading.id = "sweep-title";
  const seal = el("span", "sweep-seal", el("span"));
  seal.setAttribute("aria-hidden", "true");
  const header = el("header", "sweep-mast", seal, el("div", "", el("p", "eyebrow", "The ceramic garden"), heading),
    el("p", "sweep-intro", "Read the clues. Lift every safe tile."));

  const difficulty = choice("Difficulty", difficulties, value => {
    const { width, height } = presets[value];
    return `${difficultyNames[value]} · ${width}×${height}`;
  });
  const mode = choice("Mode", modes, value => modeNames[value]);
  const newField = button("New field", "button primary", () => requestField(save.difficulty, save.mode, newField));
  const setup = el("div", "sweep-setup", difficulty.field, mode.field, newField);
  difficulty.control.addEventListener("change", () => {
    const next = difficulties.find(value => value === difficulty.control.value);
    difficulty.control.value = save.difficulty;
    if (next && next !== save.difficulty) requestField(next, save.mode, difficulty.control);
  });
  mode.control.addEventListener("change", () => {
    const next = modes.find(value => value === mode.control.value);
    mode.control.value = save.mode;
    if (next && next !== save.mode) requestField(save.difficulty, next, mode.control);
  });

  const remaining = metric("Mines left", "sweep-remaining");
  const progress = metric("Safe tiles", "sweep-progress");
  const clock = metric("Active time", "sweep-clock");
  const metrics = el("dl", "sweep-metrics", remaining.item, progress.item, clock.item);
  remaining.value.setAttribute("title", "Mines minus flags");
  const revealTool = button("", "sweep-tool", () => selectTool("reveal"));
  const flagTool = button("", "sweep-tool", () => selectTool("flag"));
  revealTool.append(symbol("lift"), "Reveal");
  flagTool.append(symbol("flag"), "Flag");
  const tools = el("div", "sweep-tools", revealTool, flagTool);
  tools.setAttribute("role", "group");
  tools.setAttribute("aria-label", "Tile tool");
  const clueHelp = button("Hint", "button secondary", suggest);
  const zoom = button("Enlarge", "button secondary", changeZoom);
  zoom.setAttribute("aria-controls", "sweep-scroll");
  zoom.setAttribute("aria-label", "Enlarge grid");
  const toolbar = el("div", "sweep-toolbar", tools, clueHelp, zoom);

  const message = el("p", "sweep-message");
  message.setAttribute("role", "status");
  const cancel = button("Cancel search", "button secondary", () => {
    const index = job?.index;
    stopJob();
    lastMessage = "Search canceled. Reveal a tile to try again.";
    render();
    if (index !== undefined) moveFocus(index);
  });
  const retry = button("Retry search", "button secondary", () => {
    if (retryIndex !== null) search(retryIndex);
  });
  const workerActions = el("div", "sweep-search-actions", cancel, retry);
  const grid = el("div", "sweep-grid");
  grid.setAttribute("role", "grid");
  grid.setAttribute("aria-describedby", "sweep-keys");
  grid.addEventListener("keydown", navigate);
  const scroll = el("div", "sweep-scroll", grid);
  scroll.id = "sweep-scroll";
  const panNote = el("p", "sweep-pan", "Swipe or scroll inside the rim to see more of the field.");
  panNote.hidden = true;
  const panObserver = new ResizeObserver(() => {
    panNote.hidden = scroll.scrollWidth <= scroll.clientWidth + 2 && scroll.scrollHeight <= scroll.clientHeight + 2;
  });
  panObserver.observe(scroll);
  panObserver.observe(grid);
  const storage = el("p", "sweep-storage");
  storage.setAttribute("role", "status");
  const board = el("section", "sweep-board", metrics, toolbar, el("div", "sweep-status", message, workerActions),
    storage, el("div", "sweep-bed", scroll), panNote);
  board.setAttribute("aria-label", "Minesweeper field");

  const recordCells = new Map<RecordKind, HTMLTableCellElement>();
  const best = el("table", "sweep-records");
  best.append(el("caption", "", "Best times"), el("thead", "", el("tr", "", el("td"),
    ...modes.map(value => recordHeader(modeNames[value], "col")))));
  const recordBody = el("tbody");
  for (const level of difficulties) {
    const row = el("tr", "", recordHeader(difficultyNames[level], "row"));
    for (const format of modes) {
      const entry = el("td");
      recordCells.set(`${level}:${format}`, entry);
      row.append(entry);
    }
    recordBody.append(row);
  }
  best.append(recordBody);
  const keys = el("p", "", "Arrows move between tiles; Home and End go to row edges. Enter or Space reveals. F or right-click flags. Press # on a number to chord.");
  keys.id = "sweep-keys";
  const guide = el("details", "sweep-guide", el("summary", "", "How to play"),
    el("p", "", "A number counts mines in the eight neighboring tiles. Reveal every safe tile to win. Flag marks a suspicion; it does not check your answer."),
    el("p", "", "When the flags around a number match it, tap that number to reveal the other neighbors together (a chord). A wrong flag can make a chord hit a mine."),
    el("p", "", "Classic can require a guess. No Guess boards are checked for a deduction-only solution. Hints explain a deduction; using one makes this round ineligible for a best time."),
    keys);
  const notes = el("aside", "sweep-ledger", best, el("p", "sweep-local", "Fastest unassisted clears on this browser."), guide);
  const confirmation = new Confirmation();
  const root = el("section", "sweep", header, setup, el("div", "sweep-layout", board, notes), confirmation.root);
  root.setAttribute("aria-labelledby", heading.id);
  main.append(root);
  buildGrid();
  showStorage();
  render();
  syncClock();

  confirmation.root.addEventListener("close", syncClock);
  document.addEventListener("visibilitychange", () => {
    syncClock();
    if (document.hidden && save.state?.phase === "playing") persist();
  });
  window.addEventListener("pagehide", () => {
    pageActive = false;
    syncClock();
    if (save.state?.phase === "playing") persist();
    if (job) {
      stopJob();
      lastMessage = "Search canceled. Reveal a tile to try again.";
      render();
    }
  });
  window.addEventListener("pageshow", () => { pageActive = true; syncClock(); });

  function recordHeader(label: string, scope: "row" | "col"): HTMLTableCellElement {
    const cell = el("th", "", label);
    cell.scope = scope;
    return cell;
  }

  function symbol(kind: string): HTMLElement {
    const icon = el("span", `sweep-icon sweep-icon-${kind}`);
    icon.setAttribute("aria-hidden", "true");
    return icon;
  }

  function selectTool(next: Tool): void {
    tool = next;
    revealTool.setAttribute("aria-pressed", String(tool === "reveal"));
    flagTool.setAttribute("aria-pressed", String(tool === "flag"));
  }

  function changeZoom(): void {
    const center = () => {
      const rect = scroll.getBoundingClientRect();
      return {
        x: rect.left + scroll.clientLeft + scroll.clientWidth / 2,
        y: rect.top + scroll.clientTop + scroll.clientHeight / 2,
      };
    };
    const current = grid.getBoundingClientRect();
    const from = center();
    const fraction = (offset: number, extent: number) => Math.max(0, Math.min(1, offset / extent));
    const column = fraction(from.x - current.left, current.width), row = fraction(from.y - current.top, current.height);
    save.enlarged = !save.enlarged;
    renderZoom();
    const next = grid.getBoundingClientRect();
    const to = center();
    scroll.scrollBy(next.left + column * next.width - to.x, next.top + row * next.height - to.y);
    persist();
  }

  function renderZoom(): void {
    scroll.toggleAttribute("data-enlarged", save.enlarged);
    zoom.setAttribute("aria-pressed", String(save.enlarged));
    text(zoom, save.enlarged ? "Fit grid" : "Enlarge");
    zoom.setAttribute("aria-label", save.enlarged ? "Fit grid" : "Enlarge grid");
  }

  function requestField(level: Difficulty, format: Mode, opener: HTMLElement): void {
    const reset = () => {
      stopJob();
      retryIndex = null;
      save = blankField(level, format, save.enlarged);
      runningSince = null;
      suggested = null;
      lastMessage = ready;
      selectTool("reveal");
      buildGrid();
      render();
      syncClock();
      persist();
    };
    if (save.state?.phase === "playing") {
      confirmation.show("Start new field", "Replace this unfinished field? Your best times will stay.", opener, reset);
      syncClock();
    } else reset();
  }

  function coordinates(index: number): string {
    const { width } = presets[save.difficulty];
    return `row ${Math.floor(index / width) + 1}, column ${index % width + 1}`;
  }

  function buildGrid(): void {
    const { width, height } = presets[save.difficulty];
    root.dataset.difficulty = save.difficulty;
    grid.setAttribute("aria-label", `${difficultyNames[save.difficulty]} ${modeNames[save.mode]} field`);
    grid.setAttribute("aria-colcount", String(width));
    grid.setAttribute("aria-rowcount", String(height));
    scroll.style.setProperty("--sweep-width", String(width));
    scroll.style.setProperty("--sweep-gaps", String(width - 1));
    const rows: HTMLDivElement[] = [];
    cells = [];
    active = 0;
    for (let row = 0; row < height; row++) {
      const line = el("div", "sweep-row");
      line.setAttribute("role", "row");
      for (let column = 0; column < width; column++) {
        const index = row * width + column;
        const cell = button("", "sweep-tile", () => {
          selectCell(index);
          play(index, tool);
        });
        cell.dataset.cell = String(index);
        cell.tabIndex = index === 0 ? 0 : -1;
        cell.addEventListener("focus", () => selectCell(index));
        cell.addEventListener("contextmenu", event => {
          event.preventDefault();
          selectCell(index);
          play(index, "flag", false);
        });
        const slot = el("div", "", cell);
        slot.setAttribute("role", "gridcell");
        line.append(slot);
        cells.push(cell);
      }
      rows.push(line);
    }
    grid.replaceChildren(...rows);
    scroll.scrollTo(0, 0);
  }

  function selectCell(index: number): void {
    if (active === index) return;
    cells[active].tabIndex = -1;
    active = index;
    cells[active].tabIndex = 0;
  }

  function keepInView(index: number): void {
    const outer = scroll.getBoundingClientRect();
    const tile = cells[index].getBoundingClientRect();
    const edge = 3;
    const x = tile.left < outer.left + edge ? tile.left - outer.left - edge
      : Math.max(0, tile.right - outer.left - scroll.clientWidth + edge);
    const y = tile.top < outer.top + edge ? tile.top - outer.top - edge
      : Math.max(0, tile.bottom - outer.top - scroll.clientHeight + edge);
    if (x || y) scroll.scrollBy(x, y);
  }

  function moveFocus(index: number): void {
    selectCell(index);
    cells[index].focus({ preventScroll: true });
    keepInView(index);
    const tile = cells[index].getBoundingClientRect();
    if (tile.top < 0 || tile.bottom > document.documentElement.clientHeight) {
      cells[index].scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  function navigate(event: KeyboardEvent): void {
    if (!(event.target instanceof HTMLButtonElement) || !event.target.dataset.cell || event.altKey || event.metaKey) return;
    selectCell(Number(event.target.dataset.cell));
    const { width, height } = presets[save.difficulty];
    const column = active % width;
    const row = Math.floor(active / width);
    let next = active;
    switch (event.key) {
      case "ArrowUp": if (row > 0) next -= width; break;
      case "ArrowDown": if (row < height - 1) next += width; break;
      case "ArrowLeft": if (column > 0) next--; break;
      case "ArrowRight": if (column < width - 1) next++; break;
      case "Home": next = event.ctrlKey ? 0 : active - column; break;
      case "End": next = event.ctrlKey ? cells.length - 1 : active + width - 1 - column; break;
      case "Enter":
      case " ": if (!event.repeat) play(active, "reveal"); break;
      case "f":
      case "F": if (!event.ctrlKey && !event.repeat) play(active, "flag", false); else return; break;
      case "#": if (save.state?.marks[active] === "open" && !event.repeat) play(active, "reveal"); break;
      default: return;
    }
    event.preventDefault();
    if (next !== active) moveFocus(next);
  }

  function seed(): number {
    const candidate = crypto.getRandomValues(new Uint32Array(1))[0];
    lastSeed = candidate === lastSeed ? (candidate + 1) >>> 0 : candidate;
    return lastSeed;
  }

  function play(index: number, action: Tool, chordNumbers = true): void {
    if (job) return;
    const state = save.state;
    if (!state) {
      if (action === "flag") {
        text(message, "Reveal a tile before placing flags.");
      } else if (save.mode === "no-guess") search(index);
      else accept(begin(createBoard(save.difficulty, seed(), index)));
      return;
    }
    if (state.phase !== "playing") return;
    let next: SweepState;
    if (state.marks[index] === "open" && chordNumbers) {
      const number = state.board.clues[index];
      if (!number) return;
      const flags = adjacentFlags(state, index);
      if (flags !== number) {
        text(message, `This ${number} has ${flags} adjacent ${flags === 1 ? "flag" : "flags"}. Match the number to chord.`);
        return;
      }
      next = chord(state, index);
    } else if (action === "flag") next = toggleFlag(state, index);
    else {
      if (state.marks[index] === "flag") {
        text(message, "Remove the flag before revealing this tile.");
        return;
      }
      next = reveal(state, index);
    }
    if (next !== state) {
      const feedback = next.marks[index] === "flag" ? `Flag placed at ${coordinates(index)}.`
        : state.marks[index] === "flag" ? `Flag removed from ${coordinates(index)}.` : undefined;
      accept(next, feedback);
    }
  }

  function adjacentFlags(state: SweepState, index: number): number {
    const { width, height } = presets[save.difficulty];
    const row = Math.floor(index / width), column = index % width;
    let count = 0;
    for (let y = Math.max(0, row - 1); y <= Math.min(height - 1, row + 1); y++) {
      for (let x = Math.max(0, column - 1); x <= Math.min(width - 1, column + 1); x++) {
        if (state.marks[y * width + x] === "flag") count++;
      }
    }
    return count;
  }

  function stopJob(): void {
    job?.worker.terminate();
    job = null;
  }

  function search(index: number): void {
    const retryFocused = document.activeElement === retry;
    retryIndex = null;
    try {
      const worker = new Worker(new URL("./minesweeper-worker.ts", import.meta.url), { type: "module" });
      const pending = { id: ++nextJob, index, worker };
      job = pending;
      worker.addEventListener("message", (event: MessageEvent<NoGuessResponse>) => {
        if (job !== pending || event.data?.id !== pending.id) return;
        const found = event.data.board;
        if (!found || found.difficulty !== save.difficulty || found.first !== index) {
          failSearch(index);
          return;
        }
        const willHideFocus = document.activeElement === cancel;
        stopJob();
        accept(begin(found));
        if (willHideFocus) moveFocus(index);
      });
      worker.addEventListener("error", event => {
        if (job !== pending) return;
        event.preventDefault();
        failSearch(index);
      });
      worker.addEventListener("messageerror", () => { if (job === pending) failSearch(index); });
      worker.postMessage({ id: pending.id, difficulty: save.difficulty, seed: seed(), first: index } satisfies NoGuessRequest);
      lastMessage = "Finding a field that can be solved without guessing…";
      render();
      if (retryFocused) cancel.focus({ preventScroll: true });
    } catch { failSearch(index); }
  }

  function failSearch(index: number): void {
    const willHideFocus = document.activeElement === cancel;
    stopJob();
    retryIndex = index;
    lastMessage = "No certified field was opened. Retry with a fresh seed or reveal a different tile.";
    render();
    if (willHideFocus) retry.focus({ preventScroll: true });
  }

  function suggest(): void {
    if (save.state?.phase !== "playing") return;
    suggested = hint(save.state);
    if (!suggested) {
      lastMessage = "The visible clues don’t force a move here. Flags aren’t proof.";
    } else {
      const where = coordinates(suggested.index);
      const proof = suggested.clueIndices.length === 1 ? "the outlined clue proves" : "the outlined clues prove";
      lastMessage = suggested.kind === "mine" ? `Flag ${where}: ${proof} there is a mine.`
        : save.state.marks[suggested.index] === "flag" ? `Remove the flag at ${where}: ${proof} it safe.`
        : `Reveal ${where}: ${proof} it safe.`;
      save.assisted = true;
      persist();
    }
    render();
    if (suggested) {
      if (grid.contains(document.activeElement)) moveFocus(suggested.index);
      else {
        selectCell(suggested.index);
        keepInView(suggested.index);
      }
    }
  }

  function accept(state: SweepState, feedback = "Numbers count the mines next to each tile."): void {
    save.state = state;
    retryIndex = null;
    suggested = null;
    syncClock();
    lastMessage = feedback;
    if (state.phase === "won") {
      const improved = !save.assisted && recordBest();
      lastMessage = wonMessage(improved);
    } else if (state.phase === "lost") lastMessage = lostMessage(state);
    persist();
    render();
    if (state.phase === "lost" && state.exploded !== null) keepInView(state.exploded);
  }

  function wonMessage(improved = false): string {
    const note = save.assisted ? " · Assisted (not a record)" : improved ? " · New local best" : "";
    return `Field cleared in ${formatTime(save.elapsedMs, true)}${note}.`;
  }

  function lostMessage(state: SweepState): string {
    const mistakes = state.marks.reduce((total, mark, i) => total + Number(mark === "flag" && state.board.clues[i] !== -1), 0);
    const errors = mistakes === 0 ? "" : ` ${mistakes} incorrect ${mistakes === 1 ? "flag is" : "flags are"} marked ×.`;
    return `Mine hit at ${coordinates(state.exploded!)}.${errors}`;
  }

  function render(): void {
    difficulty.control.value = save.difficulty;
    mode.control.value = save.mode;
    selectTool(tool);
    renderZoom();
    const state = save.state;
    const phase = state?.phase ?? (job ? "searching" : "ready");
    board.dataset.phase = phase;
    grid.setAttribute("aria-busy", String(job !== null));
    cancel.hidden = job === null;
    retry.hidden = retryIndex === null;
    workerActions.hidden = cancel.hidden && retry.hidden;
    clueHelp.disabled = phase !== "playing";
    revealTool.disabled = flagTool.disabled = phase === "won" || phase === "lost" || phase === "searching";
    if (lastMessage === ready && state) {
      lastMessage = state.phase === "won" ? wonMessage() : state.phase === "lost" ? lostMessage(state) : lastMessage;
    }
    text(message, lastMessage);
    const { width, height, mines } = presets[save.difficulty];
    let flags = 0, opened = 0;
    const supporting = new Set(suggested?.clueIndices);
    const finished = phase === "lost" || phase === "won";
    for (const [index, cell] of cells.entries()) {
      const mark = state?.marks[index] ?? "covered";
      let face: string = mark;
      let label: string = mark === "flag" ? "flagged" : "covered";
      let digit = "";
      if (mark === "flag") flags++;
      if (state && (mark === "open" || finished)) {
        const clue = state.board.clues[index];
        if (index === state.exploded) {
          face = "exploded";
          label = "mine, exploded";
        } else if (clue === -1) {
          face = mark === "flag" || phase === "won" ? "found" : "mine";
          label = mark === "flag" ? "mine, correctly flagged" : "mine";
        } else if (mark === "flag") {
          face = "wrong";
          label = "incorrect flag, safe tile";
        } else if (mark === "open") {
          opened++;
          digit = clue ? String(clue) : "";
          label = clue ? `${clue} adjacent ${clue === 1 ? "mine" : "mines"}` : "empty, no adjacent mines";
        }
      }
      if (cell.dataset.state !== face || cell.dataset.clue !== (digit || undefined)) {
        cell.dataset.state = face;
        if (digit) cell.dataset.clue = digit; else delete cell.dataset.clue;
        cell.replaceChildren(...(digit ? [digit] : face === "wrong" ? ["×"]
          : face === "flag" || face === "found" ? [symbol("flag")]
          : face === "mine" || face === "exploded" ? [symbol("mine")] : []));
      }
      if (suggested?.index === index) {
        cell.dataset.hint = "target";
        label += suggested.kind === "mine" ? ", suggested flag" : mark === "flag" ? ", remove flag" : ", suggested reveal";
      } else if (supporting.has(index)) {
        cell.dataset.hint = "clue";
        label += ", supporting clue";
      } else if (cell.dataset.hint) delete cell.dataset.hint;
      const name = `${coordinates(index)}: ${label}`;
      if (cell.getAttribute("aria-label") !== name) cell.setAttribute("aria-label", name);
    }
    text(remaining.value, String(phase === "won" ? 0 : mines - flags));
    text(progress.value, `${opened}/${width * height - mines}`);
    renderClock();
    for (const [kind, cell] of recordCells) {
      const time = records[kind];
      text(cell, time === undefined ? "—" : formatTime(time, true));
      cell.toggleAttribute("data-current", kind === `${save.difficulty}:${save.mode}`);
    }
  }

  function showStorage(): void {
    const problem = blocked ? "Browser storage is unavailable. Progress or best times may not survive a reload." : [
      damagedSave ? "The saved field couldn’t be read. You can start a new one; valid best times are kept." : "",
      damagedRecords ? "Some best times couldn’t be read. Valid times are kept." : "",
    ].filter(Boolean).join(" ");
    storage.hidden = !problem;
    text(storage, problem);
  }

  function elapsed(): number {
    return Math.min(Number.MAX_SAFE_INTEGER, save.elapsedMs + (runningSince === null ? 0 : performance.now() - runningSince));
  }

  function renderClock(): void {
    text(clock.value, formatTime(elapsed()));
  }

  function syncClock(): void {
    const shouldRun = save.state?.phase === "playing" && pageActive && !document.hidden && !confirmation.root.open;
    if (shouldRun && runningSince === null) {
      runningSince = performance.now();
      timer = window.setInterval(() => {
        renderClock();
        if (!blocked && Math.floor(elapsed() / 1000) !== lastSavedSecond) persist();
      }, 250);
    } else if (!shouldRun && runningSince !== null) {
      save.elapsedMs = Math.floor(elapsed());
      runningSince = null;
      window.clearInterval(timer);
      timer = undefined;
    } else if (!shouldRun && timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
    renderClock();
  }

  function persist(): void {
    const elapsedMs = Math.floor(elapsed());
    try {
      localStorage.setItem(fieldKey(mount), writeField({ ...save, elapsedMs }));
      lastSavedSecond = Math.floor(elapsedMs / 1000);
      damagedSave = false;
    } catch { blocked = true; }
    showStorage();
  }

  function recordBest(): boolean {
    const key: RecordKind = `${save.difficulty}:${save.mode}`;
    const elapsedMs = save.elapsedMs;
    // Merge newer times before writing so other tabs' faster clears are kept.
    try {
      const saved = readRecords(localStorage.getItem(recordsKey(mount)));
      for (const level of difficulties) {
        for (const format of modes) {
          const entry: RecordKind = `${level}:${format}`;
          const time = saved.times[entry];
          if (time !== undefined && time < (records[entry] ?? Infinity)) records[entry] = time;
        }
      }
      damagedRecords ||= saved.damaged;
    } catch { blocked = true; }
    if (elapsedMs >= (records[key] ?? Infinity)) return false;
    records[key] = elapsedMs;
    try {
      localStorage.setItem(recordsKey(mount), writeRecords(records));
      damagedRecords = false;
    } catch { blocked = true; }
    return true;
  }
}
