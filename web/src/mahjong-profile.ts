import type { RulesVersion, Seat, Snapshot } from "./protocol";

export const classicRules = "changsha-v1";
export const twoBirdRules = "changsha-two-bird-v1";
export const twoTileKongV1Rules = "changsha-two-tile-kong-v1";
export const twoTileKongV2Rules = "changsha-two-tile-kong-v2";
const twoTileKong = { label: "Two-tile Kong · Two birds", birds: 2 } as const;
const rulesProfiles = {
  [classicRules]: { label: "One bird (classic)", birds: 1 },
  [twoBirdRules]: { label: "Two birds (house rules)", birds: 2 },
  [twoTileKongV1Rules]: twoTileKong,
  [twoTileKongV2Rules]: twoTileKong,
} as const satisfies Record<RulesVersion, { label: string; birds: 1 | 2 }>;

export function isTwoTileKongProfile(version?: RulesVersion): boolean {
  return version === twoTileKongV1Rules || version === twoTileKongV2Rules;
}

export function rulesProfile(version: RulesVersion = classicRules) {
  return rulesProfiles[version];
}

export function tableScore(state: Snapshot, seat: Seat): number {
  return state.room.tableTotals?.[seat] ??
    state.game?.settlement?.seatResults.find(row => row.seat === seat)?.total ??
    state.game?.seats.find(row => row.seat === seat)?.total ?? 0;
}

export function canManageMatch(state: Snapshot | null): boolean {
  return !!state?.game && state.room.hostSeat === state.self.seat &&
    state.room.seats.every(seat => seat.seat === state.self.seat || seat.kind === "bot");
}
