import type { Snapshot } from "./protocol";

export function isOngoing(state: Snapshot | null): boolean {
  return state?.room.status === "playing" || state?.room.status === "betweenHands";
}

export function canHandoff(state: Snapshot | null): boolean {
  return !!state && isOngoing(state) &&
    state.room.seats.some(seat => seat.kind === "human" && seat.seat !== state.self.seat);
}

export function canMakePublic(state: Snapshot | null): boolean {
  return !!state && state.room.hostSeat === state.self.seat && state.room.visibility === "invite" &&
    (state.room.status === "waiting" || isOngoing(state));
}
