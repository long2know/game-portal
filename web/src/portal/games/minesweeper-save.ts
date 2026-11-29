import { restoreState, type Difficulty, type Mode, type SweepState } from "./minesweeper-core";

export const difficulties = ["beginner", "intermediate", "expert"] as const satisfies readonly Difficulty[];
export const modes = ["classic", "no-guess"] as const satisfies readonly Mode[];

export interface FieldSave {
  difficulty: Difficulty;
  mode: Mode;
  enlarged: boolean;
  elapsedMs: number;
  assisted: boolean;
  state: SweepState | null;
}

export type RecordKind = `${Difficulty}:${Mode}`;
export type FieldRecords = Partial<Record<RecordKind, number>>;

export const fieldKey = (mount: string): string => `${mount}court-minesweeper-v1`;
export const recordsKey = (mount: string): string => `${mount}court-minesweeper-records-v1`;
export const blankField = (difficulty: Difficulty = "beginner", mode: Mode = "classic", enlarged = false): FieldSave =>
  ({ difficulty, mode, enlarged, elapsedMs: 0, assisted: false, state: null });

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parse(raw: string, limit: number): Record<string, unknown> | null {
  if (raw.length <= limit) {
    try {
      const value: unknown = JSON.parse(raw);
      if (object(value) && value.version === 1) return value;
    } catch { /* An unreadable save does not prevent a new field. */ }
  }
  return null;
}

function duration(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function readField(raw: string): FieldSave | null {
  const saved = parse(raw, 16_384);
  if (!saved) return null;
  const { difficulty, mode, enlarged, elapsedMs, assisted } = saved;
  if ((difficulty !== "beginner" && difficulty !== "intermediate" && difficulty !== "expert") ||
      (mode !== "classic" && mode !== "no-guess") ||
      typeof enlarged !== "boolean" || typeof assisted !== "boolean" || !duration(elapsedMs)) return null;
  if (saved.state === null) return elapsedMs === 0 && !assisted ? blankField(difficulty, mode, enlarged) : null;
  const state = restoreState(saved.state, mode);
  return state?.board.difficulty === difficulty ? { difficulty, mode, enlarged, elapsedMs, assisted, state } : null;
}

export function readRecords(raw: string | null): { times: FieldRecords; damaged: boolean } {
  const times: FieldRecords = {};
  if (raw === null) return { times, damaged: false };
  const saved = parse(raw, 2048);
  if (!saved || !object(saved.times)) return { times, damaged: true };
  let valid = 0;
  for (const difficulty of difficulties) {
    for (const mode of modes) {
      const key: RecordKind = `${difficulty}:${mode}`;
      const time = saved.times[key];
      if (duration(time)) {
        times[key] = time;
        valid++;
      }
    }
  }
  return { times, damaged: valid !== Object.keys(saved.times).length };
}

export const writeField = (save: FieldSave) => JSON.stringify({ version: 1, ...save });
export const writeRecords = (times: FieldRecords) => JSON.stringify({ version: 1, times });
