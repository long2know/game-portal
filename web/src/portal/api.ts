import type { Guest } from "../protocol";

export interface Variant {
  id: string;
  label: string;
}

export interface GameDefinition {
  id: string;
  name: string;
  description: string;
  playerCounts: number[];
  variants: Variant[];
}

export interface Cell {
  id: string;
  row: number;
  column: number;
  owner: number | null;
  piece: string | null;
}

export interface Move {
  id: string;
  label: string;
  from: string | null;
  to: string | null;
  promotion?: string | null;
  via?: string[] | null;
}

export interface Position {
  rows: number;
  columns: number;
  cells: Cell[];
  turn: number | null;
  status: string;
  winners: number[];
  detail: string | null;
  moves: Move[];
  lastMove: Move | null;
  scores?: number[] | null;
}

export interface Seat {
  seat: number;
  name: string | null;
  bot: boolean;
  occupied: boolean;
}

export type BotDifficulty = "easy" | "standard" | "hard";

export interface ChessBotLevel {
  id: BotDifficulty;
  minElo: number;
  maxElo: number;
  targetElo: number;
}

export interface BoardCatalog {
  games: GameDefinition[];
  chessBotLevels?: ChessBotLevel[];
}

export type AccountSession = { signInAvailable: boolean } & (
  | { kind: "account"; profile: Guest; statsPublished: boolean }
  | { kind: "guest"; profile: Guest }
  | { kind: "anonymous" | "expired"; profile: null }
);

export interface ChessRating {
  elo: number;
  ratedGames: number;
}

export interface Table {
  id: string;
  game: string;
  variant: string;
  revision: number;
  status: "waiting" | "playing" | "finished" | "closed";
  seat: number;
  hostSeat: number;
  defaultNextHostSeat?: number;
  invite: string | null;
  seats: Seat[];
  position: Position | null;
  botDifficulty?: BotDifficulty | null;
  endReason?: string | null;
  endedBySeat?: number | null;
  result?: { cause: "resignation"; loserSeat: number; winnerSeat: number } | null;
  rated?: boolean;
  ratingResult?: {
    cause: "checkmate" | "draw" | "resignation";
    winnerSeat: number | null;
    changes: { seat: number; before: number; after: number; delta: number }[];
  } | null;
}

export const isLive = ({ status }: Pick<Table, "status">) => status === "waiting" || status === "playing";

export interface MotionStep {
  move: Move;
  changes: Cell[];
}

export interface TurnMotion {
  fromRevision: number;
  steps: MotionStep[];
}

export type MoveReply = Table & { turnMotion?: TurnMotion };

export class ApiError extends Error {
  constructor(readonly code: string) { super(code); }
}

export const apiCode = (error: unknown) => error instanceof ApiError ? error.code : "";

export function mountedJson(mount: string, options?: Pick<RequestInit, "credentials">) {
  return async function json<T>(path: string, method = "GET", body?: object, abort?: AbortSignal): Promise<T> {
    const timeout = AbortSignal.timeout(8000);
    const response = await fetch(mount + path, {
      method, mode: "same-origin", cache: "no-store", signal: abort ? AbortSignal.any([timeout, abort]) : timeout,
      ...options,
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new ApiError(result?.error?.code ?? "unavailable");
    }
    return response.json();
  };
}
