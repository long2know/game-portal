import type { LocalGameId } from "../catalog";
import type { PortalHost } from "../host";

type LocalHost = Pick<PortalHost, "main" | "mount">;

const games = {
  "mahjong-solitaire": () => import("./mahjong-solitaire"),
  nonograms: () => import("./nonograms"),
  minesweeper: () => import("./minesweeper"),
  "seal-dash": () => import("./seal-dash"),
} satisfies Record<LocalGameId, () => Promise<{ mount(host: LocalHost): void }>>;

export async function mountLocal(route: LocalGameId | "daily-court", host: LocalHost): Promise<void> {
  if (route === "daily-court") (await import("../daily-court")).mountDailyCourt(host.main, host.mount);
  else (await games[route]()).mount(host);
}
