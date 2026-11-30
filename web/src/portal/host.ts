import type { Guest } from "../protocol";
import type { onlineLobby } from "./social-entry";

export type ProfileChange = (current: Guest) => Partial<Pick<Guest, "displayName" | "preferences">>;

export interface PortalHost {
  main: HTMLElement;
  mount: string;
  openGuest: () => Promise<Guest>;
  openAccount: (opener: HTMLButtonElement) => void;
  changeProfile: (change: ProfileChange) => Promise<Guest>;
  forgetGuest: () => void;
  social: ReturnType<typeof onlineLobby>;
}

export const readInvite = () => new URLSearchParams(location.hash.slice(1)).get("invite");
