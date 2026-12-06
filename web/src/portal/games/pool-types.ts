export const poolVariants = [["eight-ball", "8-ball"], ["nine-ball", "9-ball"]] as const;
export type PoolVariant = typeof poolVariants[number][0];
export type PoolPoint = { x: number; y: number };
export type PoolBall = PoolPoint & { id: number; pocketed: boolean };
export type PoolMotion = { frameMs: number; frames: PoolBall[][] };
export type PoolActionMotion = PoolMotion & { fromShotNumber: number };
export type PoolView = {
  variant: PoolVariant;
  turnSeat: number | null;
  seats: { seat: number; side: number; group: "solids" | "stripes" | null }[];
  ballInHand: boolean;
  balls: PoolBall[];
  targetBall: number | null;
  winners: number[];
  finished: boolean;
  shotNumber: number;
  foul: string | null;
  motion: PoolMotion | null;
};
export type PoolAction = { kind: "shoot"; angle: number; power: number; cueX?: number; cueY?: number; pocket?: number };

export const poolPockets = [
  { x: 0, y: 0, label: "Far left" }, { x: 1, y: 0, label: "Far middle" }, { x: 2, y: 0, label: "Far right" },
  { x: 0, y: 1, label: "Near left" }, { x: 1, y: 1, label: "Near middle" }, { x: 2, y: 1, label: "Near right" },
] as const;
