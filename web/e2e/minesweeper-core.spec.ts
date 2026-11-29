import { expect, test } from "@playwright/test";
import {
  begin, chord, createBoard, generateNoGuess, hint, presets, restoreState, reveal, toggleFlag,
  type Difficulty, type Minefield, type SweepState,
} from "../src/portal/games/minesweeper-core";
import type { NoGuessResponse } from "../src/portal/games/minesweeper-worker";

const sizes = {
  beginner: { width: 9, height: 9, mines: 10 },
  intermediate: { width: 16, height: 16, mines: 40 },
  expert: { width: 30, height: 16, mines: 99 },
} as const;
const difficulties: Difficulty[] = ["beginner", "intermediate", "expert"];

function mapNeighbors(difficulty: Difficulty): number[][] {
  const { width, height } = sizes[difficulty];
  const cells = Array.from({ length: width * height }, (_, i) => i);
  return cells.map(a => cells.filter(b => a !== b &&
    Math.abs(a % width - b % width) <= 1 && Math.abs(Math.floor(a / width) - Math.floor(b / width)) <= 1));
}

const adjacent = {
  beginner: mapNeighbors("beginner"),
  intermediate: mapNeighbors("intermediate"),
  expert: mapNeighbors("expert"),
};

function layout(difficulty: Difficulty, first: number, mines: readonly number[]): Minefield {
  return { difficulty, first, clues: adjacent[difficulty].map((cells, i) =>
    mines.includes(i) ? -1 : cells.filter(cell => mines.includes(cell)).length) };
}

function opening(board: Minefield, starts = [board.first], blocked: readonly number[] = []): Set<number> {
  const visited = new Set<number>();
  const stack = [...starts];
  while (stack.length) {
    const cell = stack.pop()!;
    if (visited.has(cell) || blocked.includes(cell)) continue;
    if (board.clues[cell] === -1) throw new Error(`Tried to open mine ${cell}`);
    visited.add(cell);
    if (board.clues[cell] === 0) stack.push(...adjacent[board.difficulty][cell]);
  }
  return visited;
}

function openIndices(state: SweepState): number[] {
  return state.marks.flatMap((mark, i) => mark === "open" ? [i] : []);
}

const bits = Array.from({ length: 480 }, (_, i) => 1n << BigInt(i));
const bitMasks = (lists: number[][]) => lists.map(cells => cells.reduce((mask, i) => mask | bits[i], 0n));
const masks = {
  beginner: bitMasks(adjacent.beginner),
  intermediate: bitMasks(adjacent.intermediate),
  expert: bitMasks(adjacent.expert),
};

function popcount(value: bigint): number {
  let count = 0;
  for (; value; value &= value - 1n) count++;
  return count;
}

// Independent bitset trace: subtract both directly counted and subset equations, then
// verify each inferred cell against the layout before adding it to the next visible position.
function trace(board: Minefield) {
  const open = opening(board);
  let revealed = 0n, known = 0n, subsetRounds = 0;
  for (const cell of open) revealed |= bits[cell];
  const target = board.clues.length - sizes[board.difficulty].mines;
  while (open.size < target) {
    let safe = 0n, mine = 0n;
    function conclude(mask: bigint, remaining: number): void {
      if (remaining === 0) safe |= mask;
      if (remaining === popcount(mask)) mine |= mask;
    }
    const equations = [];
    for (const clue of open) {
      const zone = masks[board.difficulty][clue];
      const mask = zone & ~(revealed | known);
      if (mask) equations.push({ mask, remaining: board.clues[clue] - popcount(zone & known) });
    }
    for (const { mask, remaining } of equations) conclude(mask, remaining);
    if (!safe && !mine) {
      for (const a of equations) for (const b of equations) {
        if (a.mask !== b.mask && (a.mask & b.mask) === a.mask) {
          conclude(a.mask ^ b.mask, b.remaining - a.remaining);
        }
      }
      if (safe || mine) subsetRounds++;
    }
    if (!safe && !mine) break;
    for (let cell = 0; cell < board.clues.length; cell++) {
      if ((mine & bits[cell]) !== 0n && board.clues[cell] !== -1) {
        throw new Error(`Tried to deduce safe cell ${cell} as a mine`);
      }
      if ((safe & bits[cell]) !== 0n) {
        for (const opened of opening(board, [cell])) {
          open.add(opened);
          revealed |= bits[opened];
        }
      }
    }
    known |= mine;
  }
  return { solved: open.size === target, subsetRounds };
}

test("all classic presets deal deterministic layouts with exact clues and clipped first floods", () => {
  expect(presets).toEqual(sizes);
  for (const difficulty of difficulties) {
    const { width, height, mines } = sizes[difficulty];
    for (const first of [0, width - 1, height * width - 1, width * Math.floor(height / 2)]) {
      const board = createBoard(difficulty, 0xffffffff, first);
      const mineIndices = board.clues.flatMap((clue, i) => clue === -1 ? [i] : []);
      expect(mineIndices, `${difficulty}/${first} mine count`).toHaveLength(mines);
      expect(board, `${difficulty}/${first} adjacency`).toEqual(layout(difficulty, first, mineIndices));
      expect(board.clues[first]).toBe(0);
      expect(adjacent[difficulty][first].every(cell => board.clues[cell] >= 0)).toBe(true);
      expect(openIndices(begin(board))).toEqual([...opening(board)].sort((a, b) => a - b));
      expect(createBoard(difficulty, 0xffffffff, first)).toEqual(board);
      expect(createBoard(difficulty, 0, first).clues).not.toEqual(board.clues);
    }
  }
  expect(() => createBoard("expert", 0x100000000, 0)).toThrow(RangeError);
  expect(() => createBoard("beginner", 0, 81)).toThrow(RangeError);
  expect(generateNoGuess("expert", -1, 0)).toBeNull();
  expect(generateNoGuess("expert", 0, 0.5)).toBeNull();
});

const playBoard = layout("beginner", 0, [2, 18, 29, 30, 31, 32, 33, 34, 35, 36]);

test("zero floods skip flags; exhausting the safe cells wins without flagging mines", () => {
  const initial = Object.freeze(begin(playBoard));
  Object.freeze(initial.marks);
  const flagged = toggleFlag(initial, 73);
  expect(reveal(flagged, 73)).toBe(flagged);
  const flooded = reveal(flagged, 72);
  const expected = new Set([...opening(playBoard), ...opening(playBoard, [72], [73])]);
  expect(openIndices(flooded)).toEqual([...expected].sort((a, b) => a - b));
  expect(flooded.marks[73]).toBe("flag");
  expect(initial.marks[73]).toBe("covered");

  let overflagged = initial;
  for (const i of playBoard.clues.map((_, i) => i).filter(i => initial.marks[i] === "covered").slice(0, 11)) {
    overflagged = toggleFlag(overflagged, i);
  }
  expect(overflagged.marks.filter(mark => mark === "flag")).toHaveLength(11);
  const won = playBoard.clues.reduce((state, value, i) => value === -1 ? state : reveal(state, i), initial);
  expect(won.phase).toBe("won");
  expect(won.exploded).toBeNull();
  expect(won.marks).toEqual(playBoard.clues.map(clue => clue === -1 ? "covered" : "open"));
  expect(hint(won)).toBeNull();
  expect(toggleFlag(won, 2)).toBe(won);
  expect(reveal(won, 2)).toBe(won);
  expect(chord(won, 1)).toBe(won);
});

test("chord requires an open numbered clue and matching flags, and a wrong chord loses atomically", () => {
  const state = begin(playBoard);
  for (const invalid of [-1, 81, 1.25, NaN, Infinity]) {
    expect(reveal(state, invalid)).toBe(state);
    expect(chord(state, invalid)).toBe(state);
    expect(toggleFlag(state, invalid)).toBe(state);
  }
  expect(reveal(state, 0)).toBe(state);
  expect(toggleFlag(state, 0)).toBe(state);
  expect(chord(state, 0)).toBe(state);
  expect(chord(state, 2)).toBe(state);
  const oneFlag = toggleFlag(state, 2);
  expect(chord(oneFlag, 10)).toBe(oneFlag);
  const right = chord(toggleFlag(oneFlag, 18), 10);
  expect(right.phase).toBe("playing");
  expect(right.marks.slice(9, 21)).toEqual([
    "open", "open", "open", "covered", "covered", "covered", "covered", "covered", "covered", "flag", "open", "open",
  ]);
  expect(right.marks[2]).toBe("flag");

  const wrong = toggleFlag(toggleFlag(state, 11), 19);
  const lost = chord(wrong, 10);
  expect(lost).toEqual({ ...wrong, phase: "lost", exploded: 2 });
  expect(lost.marks).toBe(wrong.marks);
  expect(lost.marks[18]).toBe("covered");
  expect(lost.marks[20]).toBe("covered");
  expect(reveal(state, 18)).toEqual({ ...state, phase: "lost", exploded: 18 });
  expect(reveal(lost, 20)).toBe(lost);
  expect(chord(lost, 10)).toBe(lost);
  expect(toggleFlag(lost, 18)).toBe(lost);
  expect(hint(lost)).toBeNull();
});

test("hints use visible subset evidence, not concealed truth or speculative flags", () => {
  const farMines = [2, 27, 38, 43, 46, 50, 58, 62, 79];
  const a = begin(layout("beginner", 0, [7, ...farMines]));
  const b = begin(layout("beginner", 0, [3, ...farMines]));
  expect(a.marks).toEqual(b.marks);
  expect(openIndices(a).map(cell => a.board.clues[cell])).toEqual(openIndices(b).map(cell => b.board.clues[cell]));
  expect(a.board.clues[3]).not.toBe(b.board.clues[3]);
  const expected = { kind: "safe", index: 20, clueIndices: [1, 10] };
  for (const state of [a, b]) {
    expect(hint(state)).toEqual(expected);
    const flagged = toggleFlag(toggleFlag(state, 20), 3);
    expect(hint(flagged)).toEqual(expected);
    const clues = new Proxy(state.board.clues, { get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key) && state.marks[Number(key)] !== "open") {
        throw new Error(`Read concealed clue ${key}`);
      }
      return Reflect.get(target, key, receiver);
    } });
    expect(hint({ ...flagged, board: { ...state.board, clues } })).toEqual(expected);
  }

  const ambiguous = begin(playBoard);
  expect(hint(ambiguous)).toBeNull();
  expect(hint(toggleFlag(toggleFlag(ambiguous, 11), 19))).toBeNull();
});

test("a proven flagged mine can support a subsequent safe hint with its original clue", () => {
  const state = begin(layout("beginner", 0, [3, 29, 41, 45, 52, 53, 61, 78, 79, 80]));
  expect(hint(state)).toEqual({ kind: "mine", index: 29, clueIndices: [19] });
  const flagged = toggleFlag(toggleFlag(state, 29), 12);
  expect(hint(flagged)).toEqual({ kind: "safe", index: 12, clueIndices: [19, 20] });
  expect(flagged.marks[12]).toBe("flag");
});

test("No Guess deals at every size replay to a win under independent deductions, including Expert starts", () => {
  const starts: [Difficulty, number, number][] = [
    ["beginner", 7, 40], ["intermediate", 42, 0],
    ["expert", 0, 0], ["expert", 0xffffffff, 15], ["expert", 20261128, 224],
  ];
  for (const [difficulty, seed, first] of starts) {
    const board = generateNoGuess(difficulty, seed, first);
    if (!board) throw new Error(`No proven ${difficulty} board for ${first} / ${seed}`);
    expect(board).toMatchObject({ difficulty, first });
    expect(generateNoGuess(difficulty, seed, first)).toEqual(board);
    const proof = trace(board);
    expect(proof.solved, `${difficulty}/${first} independent proof`).toBe(true);
    if (difficulty === "expert") expect(proof.subsetRounds, `expert/${first} subset rounds`).toBeGreaterThan(0);
  }
});

const exhaustedSeed = 1822935481;
const candidateSeed = (attempt: number) => (exhaustedSeed + Math.imul(attempt, 0x9e3779b9)) >>> 0;

test("No Guess exhausts a real bounded search rather than returning an unproved classic layout", () => {
  const candidates = new Set<string>();
  for (let attempt = 0; attempt < 192; attempt++) {
    const candidate = createBoard("expert", candidateSeed(attempt), 0);
    candidates.add(candidate.clues.join(","));
    if (trace(candidate).solved) throw new Error(`Exhaustion fixture has a proof at attempt ${attempt + 1}`);
  }
  expect(candidates.size).toBe(192);
  expect(trace(createBoard("expert", candidateSeed(203), 0)).solved).toBe(true);
  expect(generateNoGuess("expert", exhaustedSeed, 0)).toBeNull();
});

test("restore preserves the exact saved layout, marks and outcome, and proves only that layout", () => {
  const board = generateNoGuess("expert", 0, 0);
  if (!board) throw new Error("Missing proven board");
  const state = toggleFlag(begin(board), board.clues.findIndex(clue => clue === -1));
  const serialized = JSON.parse(JSON.stringify(state));
  const restored = restoreState(serialized, "no-guess");
  expect(restored).toEqual(state);
  expect(restored?.board.clues).not.toBe(serialized.board.clues);
  expect(restored?.marks).not.toBe(serialized.marks);
  expect(board.clues).not.toEqual(createBoard("expert", 0, 0).clues);
  const stalled = begin(createBoard("expert", 0, 0));
  expect(trace(stalled.board).solved).toBe(false);
  expect(restoreState(stalled, "classic")).toEqual(stalled);
  expect(restoreState(stalled, "no-guess")).toBeNull();

  const playing = begin(playBoard);
  const lost = reveal(playing, 18);
  const won = playBoard.clues.reduce((state, value, i) => value === -1 ? state : reveal(state, i), playing);
  expect(restoreState(lost, "classic")).toEqual(lost);
  expect(restoreState(won, "classic")).toEqual(won);
});

test("restore rejects impossible boards, marks, opening floods and final outcomes", () => {
  const initial = begin(playBoard);
  const mines = playBoard.clues.flatMap((clue, i) => clue === -1 ? [i] : []);
  const alterClue = (cell: number, value: unknown) =>
    ({ ...initial, board: { ...playBoard, clues: playBoard.clues.map((clue, i) => i === cell ? value : clue) } });
  const alterMark = (cell: number, value: unknown) =>
    ({ ...initial, marks: initial.marks.map((mark, i) => i === cell ? value : mark) });
  const sparseMarks = [...initial.marks];
  delete sparseMarks[80];
  const wrongCount = layout("beginner", 0, mines.slice(1));
  const wrongHalo = layout("beginner", 0, [1, ...mines.slice(1)]);
  const won = playBoard.clues.reduce((state, value, i) => value === -1 ? state : reveal(state, i), initial);
  const invalid: Record<string, unknown> = {
    primitive: 4, missingBoard: {}, invalidDifficulty: { ...initial, board: { ...playBoard, difficulty: "__proto__" } },
    wrongPreset: { ...initial, board: { ...playBoard, difficulty: "intermediate" } },
    invalidFirst: { ...initial, board: { ...playBoard, first: -1 } },
    clueSize: { ...initial, board: { ...playBoard, clues: [...playBoard.clues, 0] } },
    markSize: { ...initial, marks: initial.marks.slice(1) },
    fractionalClue: alterClue(80, 0.5), falseClue: alterClue(80, 7),
    wrongCount: begin(wrongCount), wrongHalo: { ...initial, board: wrongHalo },
    malformedMark: alterMark(80, "maybe"), missingMark: { ...initial, marks: sparseMarks },
    openedMine: alterMark(2, "open"), coveredFirst: alterMark(0, "covered"), flaggedHalo: alterMark(9, "flag"),
    phase: { ...initial, phase: "paused" }, prematureWin: { ...initial, phase: "won" },
    missedWin: { ...won, phase: "playing" }, blastAfterWin: { ...won, phase: "lost", exploded: 2 },
    playingWithBlast: { ...initial, exploded: 2 }, blastAtSafe: { ...initial, phase: "lost", exploded: 20 },
    blastAtFlag: { ...toggleFlag(initial, 2), phase: "lost", exploded: 2 },
    blastOutside: { ...initial, phase: "lost", exploded: 81 }, lostWithoutBlast: { ...initial, phase: "lost" },
  };
  const wider = begin(createBoard("beginner", 1, 0));
  invalid.truncatedFlood = { ...wider, marks: wider.marks.map((mark, i) => i === 37 ? "covered" : mark) };
  for (const [name, raw] of Object.entries(invalid)) expect(restoreState(raw, "classic"), name).toBeNull();
});

test("same-origin module worker returns each job id with its proved board or explicit exhaustion", async ({ page }) => {
  const port = Number(process.env.MAHJONG_GEOMETRY_PORT ?? 4179);
  await page.goto(`http://127.0.0.1:${port}/e2e/fixtures/geometry.html`);
  const replies = await page.evaluate(async (stalledSeed) => {
    const url = new URL("/src/portal/games/minesweeper-worker.ts", location.href);
    const worker = new Worker(url, { type: "module" });
    try {
      return await new Promise<NoGuessResponse[]>((resolve, reject) => {
        const responses: NoGuessResponse[] = [];
        worker.onmessage = ({ data }) => {
          responses.push(data);
          if (responses.length === 2) resolve(responses);
        };
        worker.onerror = event => reject(new Error(event.message));
        worker.postMessage({ id: 21, difficulty: "expert", seed: 0xffffffff, first: 15 });
        worker.postMessage({ id: 47, difficulty: "expert", seed: stalledSeed, first: 0 });
      });
    } finally { worker.terminate(); }
  }, exhaustedSeed);
  expect(replies).toEqual([{ id: 21, board: generateNoGuess("expert", 0xffffffff, 15) }, { id: 47, board: null }]);
  expect(replies[0].board, "worker returns an independently verifiable board").not.toBeNull();
  expect(trace(replies[0].board!).solved).toBe(true);
});
