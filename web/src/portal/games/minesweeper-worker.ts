import { generateNoGuess, type Difficulty, type Minefield } from "./minesweeper-core";

export interface NoGuessRequest {
  id: number;
  difficulty: Difficulty;
  seed: number;
  first: number;
}

export interface NoGuessResponse {
  id: number;
  board: Minefield | null;
}

self.addEventListener("message", ({ data }: MessageEvent<NoGuessRequest>) => {
  if (!data || !Number.isFinite(data.id)) return;
  const { id, difficulty, seed, first } = data;
  const result: NoGuessResponse = { id, board: generateNoGuess(difficulty, seed, first) };
  self.postMessage(result);
});
