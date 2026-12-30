import { appPath } from "./paths";

export interface TableLook {
  classic: boolean;
  hand: boolean;
  usePortraits: boolean;
  portraits?: string;
}

const key = `${appPath}mahjong/table-look`;
let current: TableLook | undefined;

export function tableLook(): TableLook {
  if (current) return current;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    const portraits = typeof saved.portraits === "string" && saved.portraits.length < 250000 &&
      /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(saved.portraits) ? saved.portraits : undefined;
    return current = {
      classic: saved.classic === true, hand: saved.hand !== false,
      usePortraits: !!portraits && saved.usePortraits === true, portraits,
    };
  } catch {
    return current = { classic: false, hand: true, usePortraits: false };
  }
}

export function saveTableLook(look: TableLook): boolean {
  current = look;
  try {
    localStorage.setItem(key, JSON.stringify(look));
    return true;
  } catch {
    return false;
  }
}
