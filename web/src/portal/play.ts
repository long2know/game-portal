import { isBoardId } from "./catalog";
import type { BoardId, ExpansionId } from "./catalog";
import type { PortalHost } from "./host";

export type PlayId = BoardId | ExpansionId | "lantern-run";

const loaders = {
  holdem: () => import("./games/holdem"),
  solitaire: () => import("./games/solitaire"),
  sudoku: () => import("./games/sudoku"),
  "word-tiles": () => import("./games/words"),
  farkle: () => import("./games/farkle"),
  backgammon: () => import("./games/backgammon"),
  "big-two": () => import("./games/big-two"),
  "koi-koi": () => import("./games/koi-koi"),
  "jade-harbors": () => import("./games/jade-harbors"),
  conquest: () => import("./games/conquest"),
  pool: () => import("./games/pool"),
  craps: () => import("./games/craps"),
  "lantern-run": () => import("./games/lantern-run"),
} satisfies Record<ExpansionId | "lantern-run", () => Promise<{ mount(host: PortalHost): void }>>;

export async function play(game: PlayId, host: PortalHost): Promise<void> {
  if (isBoardId(game)) new (await import("./room")).GameRoom(game, host);
  else (await loaders[game]()).mount(host);
}
