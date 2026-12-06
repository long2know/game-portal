export const boardIds = ["chess", "go", "reversi", "checkers", "chinese-checkers", "xiangqi", "gomoku"] as const;
const expansionIds = ["holdem", "solitaire", "sudoku", "word-tiles", "farkle", "backgammon", "big-two", "koi-koi", "jade-harbors", "conquest", "pool", "craps"] as const;
const localIds = ["mahjong-solitaire", "nonograms", "minesweeper", "seal-dash"] as const;
export type BoardId = typeof boardIds[number];
export type ExpansionId = typeof expansionIds[number];
export type LocalGameId = typeof localIds[number];
export type GameId = BoardId | ExpansionId | LocalGameId | "mahjong" | "lantern-run";

export const catalog: Record<GameId, { name: string; seats: string; description: string; invitation?: "play" }> = {
  mahjong: {
    name: "Changsha Mahjong", seats: "4 players",
    description: "Draw and discard, claim melds, and complete a winning hand.",
  },
  chess: {
    name: "Chess", seats: "2 players",
    description: "Control the center, develop your pieces, and trap the king.",
  },
  go: {
    name: "Go", seats: "2 players",
    description: "Surround territory and capture stones on a 19×19 grid.",
  },
  reversi: {
    name: "Reversi", seats: "2 players",
    description: "Trap opposing discs between your own to flip them.",
  },
  checkers: {
    name: "Checkers", seats: "2 players",
    description: "Jump to capture; reach the far rank to crown your checker.",
  },
  "chinese-checkers": {
    name: "Chinese Checkers", seats: "2, 3, 4 or 6 players",
    description: "Chain jumps to move all your pegs to the opposite point.",
  },
  holdem: {
    name: "Texas Hold’em", seats: "2–8 players",
    description: "Read the board, manage your stack, and play the odds with play chips only.",
  },
  solitaire: {
    name: "Solitaire", seats: "Solo · Draw one",
    description: "Build four suited piles from ace to king; alternate colors in the tableau.",
    invitation: "play",
  },
  sudoku: {
    name: "Sudoku", seats: "Solo · 3 difficulties",
    description: "Use each digit from 1 to 9 once per row, column, and box.",
    invitation: "play",
  },
  "word-tiles": {
    name: "Jade Letters", seats: "2 players",
    description: "Cross words with letter tiles; use premiums to score more.",
  },
  farkle: {
    name: "Farkle", seats: "2–6 players",
    description: "Keep scoring dice; bank your points or risk losing them on another roll.",
  },
  backgammon: {
    name: "Backgammon", seats: "2 players",
    description: "Hit blots to send them to the bar, then race your checkers home and bear off.",
  },
  "lantern-run": {
    name: "Lantern Run", seats: "Solo · Arcade",
    description: "Dodge kilns and rails, and collect lanterns along the canal.",
    invitation: "play",
  },
  "seal-dash": {
    name: "Seal Dash", seats: "Solo · Arcade",
    description: "Jump ink teeth and fly a kite through mountain shutters.",
    invitation: "play",
  },
  xiangqi: {
    name: "Xiangqi", seats: "2 players · Chinese chess",
    description: "Guard your general, cross the river, and use your cannons to threaten the palace.",
  },
  gomoku: {
    name: "Gomoku", seats: "2 players · Five in a row",
    description: "Lay slate and shell stones on a 15×15 lattice. Five or more in a row wins.",
  },
  "mahjong-solitaire": {
    name: "Mahjong Solitaire", seats: "Solo · Tile matching",
    description: "Match free pairs from a four-tier lantern stack. Play and save in this browser.",
    invitation: "play",
  },
  "big-two": {
    name: "Big Two", seats: "4 players · Card shedding",
    description: "Open with the three of diamonds, beat the play, and be first to empty your hand.",
  },
  "koi-koi": {
    name: "Koi-Koi", seats: "2 players · Flower cards",
    description: "Match cards by month, collect scoring sets, and bank your points or call Koi-Koi.",
  },
  nonograms: {
    name: "Ink Grids", seats: "Solo · Picture logic",
    description: "Read the row and column clues to uncover a picture. Play and save in this browser.",
    invitation: "play",
  },
  "jade-harbors": {
    name: "Jade Harbors", seats: "3 players · Canal network",
    description: "Roll for supplies, lay routes between canalside sites, and raise warehouses.",
  },
  minesweeper: {
    name: "Minesweeper", seats: "Solo · Logic",
    description: "Clear every safe tile. Play Classic or No Guess.",
    invitation: "play",
  },
  conquest: {
    name: "Conquest", seats: "2–6 players · Territory strategy",
    description: "Deploy troops, roll for contested borders, and capture the chart.",
  },
  pool: {
    name: "Pool", seats: "1–4 players · 8-ball or 9-ball",
    description: "Break the rack, aim your cue, and run the table.",
  },
  craps: {
    name: "Craps", seats: "1–12 players · Play chips",
    description: "Call Pass or Don’t Pass, then roll for the point.",
  },
};

export function isBoardId(id: string): id is BoardId {
  return boardIds.some(game => game === id);
}

export function isLocalGameId(id: string): id is LocalGameId {
  return localIds.some(game => game === id);
}
