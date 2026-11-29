export type Difficulty = "beginner" | "intermediate" | "expert";
export type Mode = "classic" | "no-guess";

export const presets = {
  beginner: { width: 9, height: 9, mines: 10 },
  intermediate: { width: 16, height: 16, mines: 40 },
  expert: { width: 30, height: 16, mines: 99 },
} as const satisfies Record<Difficulty, { width: number; height: number; mines: number }>;

export interface Minefield {
  readonly difficulty: Difficulty;
  readonly first: number;
  readonly clues: readonly number[];
}

type Mark = "covered" | "open" | "flag";

export interface SweepState {
  readonly board: Minefield;
  readonly marks: readonly Mark[];
  readonly phase: "playing" | "won" | "lost";
  readonly exploded: number | null;
}

type Hint = { kind: "safe" | "mine"; index: number; clueIndices: readonly number[] };
type Neighbors = readonly (readonly number[])[];

const MINE = -1;
const MAX_ATTEMPTS = 128;
const EXPERT_MAX_ATTEMPTS = 192;
const SEED_STEP = 0x9e3779b9;

function isDifficulty(value: unknown): value is Difficulty {
  return value === "beginner" || value === "intermediate" || value === "expert";
}

function isIndex(value: unknown, length: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < length;
}

function neighborsFor({ width, height }: { width: number; height: number }): Neighbors {
  return Array.from({ length: width * height }, (_, index) => {
    const row = Math.floor(index / width), column = index % width;
    const cells: number[] = [];
    for (let y = Math.max(row - 1, 0); y <= Math.min(row + 1, height - 1); y++) {
      for (let x = Math.max(column - 1, 0); x <= Math.min(column + 1, width - 1); x++) {
        const cell = y * width + x;
        if (cell !== index) cells.push(cell);
      }
    }
    return cells;
  });
}

const neighbors = {
  beginner: neighborsFor(presets.beginner),
  intermediate: neighborsFor(presets.intermediate),
  expert: neighborsFor(presets.expert),
};

function seeded(seed: number) {
  return (size: number) => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return Math.floor(((value ^ (value >>> 14)) >>> 0) * size / 0x100000000);
  };
}

function cluesFor(adjacent: Neighbors, mines: ReadonlySet<number>): number[] {
  return adjacent.map((cells, index) => mines.has(index) ? MINE :
    cells.reduce((count, cell) => count + Number(mines.has(cell)), 0));
}

export function createBoard(difficulty: Difficulty, uint32Seed: number, first: number): Minefield {
  if (!isDifficulty(difficulty) || !isIndex(first, neighbors[difficulty].length) ||
      !isIndex(uint32Seed, 0x100000000)) throw new RangeError("Invalid Minesweeper deal.");
  const adjacent = neighbors[difficulty];
  const available = Array.from(adjacent.keys()).filter(index => index !== first && !adjacent[first].includes(index));
  const draw = seeded(uint32Seed);
  const mines = new Set<number>();
  for (let i = 0; i < presets[difficulty].mines; i++) {
    const j = i + draw(available.length - i);
    [available[i], available[j]] = [available[j], available[i]];
    mines.add(available[i]);
  }
  return { difficulty, first, clues: cluesFor(adjacent, mines) };
}

function flood(board: Minefield, marks: Mark[], starts: readonly number[]): number {
  const adjacent = neighbors[board.difficulty];
  const queue: number[] = [];
  function open(cell: number): void {
    if (marks[cell] !== "covered") return;
    marks[cell] = "open";
    queue.push(cell);
  }
  for (const cell of starts) open(cell);
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    if (board.clues[cell] === 0) for (const next of adjacent[cell]) open(next);
  }
  return queue.length;
}

function cleared(board: Minefield, marks: readonly Mark[]): boolean {
  return board.clues.every((clue, index) => clue === MINE || marks[index] === "open");
}

export function begin(board: Minefield): SweepState {
  const marks: Mark[] = Array(board.clues.length).fill("covered");
  flood(board, marks, [board.first]);
  return { board, marks, phase: cleared(board, marks) ? "won" : "playing", exploded: null };
}

function canAct(state: SweepState, index: number): boolean {
  return state.phase === "playing" && isIndex(index, state.marks.length);
}

function openCells(state: SweepState, cells: readonly number[]): SweepState {
  // A losing chord changes no marks; only its first covered mine is blasted.
  const exploded = cells.find(cell => state.board.clues[cell] === MINE);
  if (exploded !== undefined) return { ...state, phase: "lost", exploded };
  const marks = [...state.marks];
  flood(state.board, marks, cells);
  return { ...state, marks, phase: cleared(state.board, marks) ? "won" : "playing" };
}

export function reveal(state: SweepState, index: number): SweepState {
  if (!canAct(state, index) || state.marks[index] !== "covered") return state;
  return openCells(state, [index]);
}

export function toggleFlag(state: SweepState, index: number): SweepState {
  if (!canAct(state, index) || state.marks[index] === "open") return state;
  const marks = [...state.marks];
  marks[index] = marks[index] === "flag" ? "covered" : "flag";
  return { ...state, marks };
}

export function chord(state: SweepState, index: number): SweepState {
  if (!canAct(state, index) || state.marks[index] !== "open" || state.board.clues[index] <= 0) return state;
  const cells = neighbors[state.board.difficulty][index];
  if (cells.filter(cell => state.marks[cell] === "flag").length !== state.board.clues[index]) return state;
  const covered = cells.filter(cell => state.marks[cell] === "covered");
  return covered.length ? openCells(state, covered) : state;
}

interface Constraint {
  readonly clue: number;
  readonly cells: readonly number[];
  readonly remaining: number;
}

interface Deduction {
  readonly kind: Hint["kind"];
  readonly cells: readonly number[];
  readonly anchors: readonly number[];
}

function visibleClues(board: Minefield, marks: readonly Mark[]): (number | undefined)[] {
  return marks.map((mark, index) => mark === "open" ? board.clues[index] : undefined);
}

function deductions(visible: readonly (number | undefined)[], adjacent: Neighbors, known: ReadonlySet<number>): Deduction[] {
  const constraints: Constraint[] = [];
  const basic: Deduction[] = [];
  for (let clue = 0; clue < visible.length; clue++) {
    const value = visible[clue];
    if (value === undefined) continue;
    let remaining = value;
    const cells: number[] = [];
    for (const cell of adjacent[clue]) {
      if (known.has(cell)) remaining--;
      else if (visible[cell] === undefined) cells.push(cell);
    }
    if (remaining < 0 || remaining > cells.length) return [];
    if (!cells.length) continue;
    constraints.push({ clue, cells, remaining });
    if (remaining === 0 || remaining === cells.length) {
      basic.push({ kind: remaining === 0 ? "safe" : "mine", cells, anchors: [clue] });
    }
  }
  if (basic.length) return basic;

  const containing: Constraint[][] = Array.from(visible, () => []);
  for (const constraint of constraints) for (const cell of constraint.cells) containing[cell].push(constraint);
  const subsets: Deduction[] = [];
  for (const small of constraints) {
    // A strict superset has to contain the first cell, adjacent to at most eight clues.
    for (const large of containing[small.cells[0]]) {
      const size = large.cells.length - small.cells.length;
      const remaining = large.remaining - small.remaining;
      if (size <= 0 || (remaining !== 0 && remaining !== size) ||
          !small.cells.every(cell => large.cells.includes(cell))) continue;
      subsets.push({
        kind: remaining === 0 ? "safe" : "mine",
        cells: large.cells.filter(cell => !small.cells.includes(cell)),
        anchors: [small.clue, large.clue],
      });
    }
  }
  return subsets;
}

export function hint(state: SweepState): Hint | null {
  if (state.phase !== "playing") return null;
  const visible = visibleClues(state.board, state.marks), adjacent = neighbors[state.board.difficulty];
  const known = new Set<number>();
  const supporting = new Map<number, readonly number[]>();
  for (let round = 0; round < visible.length; round++) {
    const groups = deductions(visible, adjacent, known);
    if (!groups.length) return null;
    const inferred = new Map<number, readonly number[]>();
    for (const { kind, cells, anchors } of groups) {
      const proof = new Set(anchors);
      for (const clue of anchors) {
        for (const cell of adjacent[clue]) {
          for (const source of supporting.get(cell) ?? []) proof.add(source);
        }
      }
      const clueIndices = Array.from(proof).sort((a, b) => a - b);
      for (const index of cells) {
        if (kind === "safe" || state.marks[index] !== "flag") return { kind, index, clueIndices };
        inferred.set(index, clueIndices);
      }
    }
    // Flags never count as evidence. Only carry forward mines proved in this round.
    for (const [index, proof] of inferred) {
      known.add(index);
      supporting.set(index, proof);
    }
  }
  return null;
}

function solvable(board: Minefield): boolean {
  const { difficulty, clues } = board;
  const { mines } = presets[difficulty];
  const target = clues.length - mines;
  const marks: Mark[] = Array(clues.length).fill("covered");
  let opened = flood(board, marks, [board.first]);
  const known = new Set<number>();
  for (let round = 0; opened < target && round < clues.length; round++) {
    const groups = deductions(visibleClues(board, marks), neighbors[difficulty], known);
    if (!groups.length) return false;
    for (const { kind, cells } of groups) {
      if (kind === "mine") {
        for (const cell of cells) {
          if (clues[cell] !== MINE) return false;
          known.add(cell);
        }
      } else {
        if (cells.some(cell => clues[cell] === MINE)) return false;
        opened += flood(board, marks, cells);
      }
    }
  }
  return opened === target;
}

export function generateNoGuess(difficulty: Difficulty, seed: number, first: number): Minefield | null {
  if (!isDifficulty(difficulty) || !isIndex(first, neighbors[difficulty].length) ||
      !isIndex(seed, 0x100000000)) return null;
  const limit = difficulty === "expert" ? EXPERT_MAX_ATTEMPTS : MAX_ATTEMPTS;
  for (let attempt = 0; attempt < limit; attempt++) {
    const board = createBoard(difficulty, (seed + Math.imul(attempt, SEED_STEP)) >>> 0, first);
    if (solvable(board)) return board;
  }
  return null;
}

function record(raw: unknown): raw is Record<string, unknown> {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw);
}

export function restoreState(raw: unknown, mode: Mode): SweepState | null {
  if ((mode !== "classic" && mode !== "no-guess") || !record(raw) || !record(raw.board)) return null;
  const { difficulty, first, clues } = raw.board;
  const { phase, exploded, marks } = raw;
  if (!isDifficulty(difficulty) || (phase !== "playing" && phase !== "won" && phase !== "lost")) return null;
  const adjacent = neighbors[difficulty], length = adjacent.length;
  if (!isIndex(first, length) || !Array.isArray(clues) || clues.length !== length ||
      !Array.isArray(marks) || marks.length !== length) return null;

  const mines = new Set<number>();
  const savedMarks: Mark[] = [];
  for (let cell = 0; cell < length; cell++) {
    const clue: unknown = clues[cell], mark: unknown = marks[cell];
    if (clue === MINE) mines.add(cell);
    else if (!isIndex(clue, 9)) return null;
    if (mark !== "covered" && mark !== "open" && mark !== "flag") return null;
    if (clue === MINE && mark === "open") return null;
    savedMarks.push(mark);
  }
  if (mines.size !== presets[difficulty].mines) return null;
  const checkedClues = cluesFor(adjacent, mines);
  if (checkedClues[first] !== 0 || !checkedClues.every((value, cell) => value === clues[cell])) return null;
  const board: Minefield = { difficulty, first, clues: checkedClues };
  if (!begin(board).marks.every((mark, cell) => mark !== "open" || savedMarks[cell] === "open")) return null;

  const won = cleared(board, savedMarks);
  if (phase === "lost") {
    if (won || !isIndex(exploded, length) || !mines.has(exploded) || savedMarks[exploded] !== "covered") return null;
  } else if (exploded !== null || phase !== (won ? "won" : "playing")) return null;
  if (mode === "no-guess" && !solvable(board)) return null;
  return { board, marks: savedMarks, phase, exploded };
}
