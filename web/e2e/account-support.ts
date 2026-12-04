import { expect } from "@playwright/test";
import type { Locator, Page, Route } from "@playwright/test";
import type { AccountSession, Table } from "../src/portal/api";
import type { Guest } from "../src/protocol";

export const address = "court-ui@example.invalid";
export const demoCode = "012345";
export const recovered: Guest = {
  displayName: "Recovered Crane",
  preferences: { sound: false, music: false, volume: .4, reducedMotion: true },
  resumeRoomId: null,
};

export const accountDialog = (page: Page) => page.getByRole("dialog", { name: "Jade Court account" });
export const accountButton = (page: Page) => page.getByRole("button", { name: "Account", exact: true });

export async function postBody<T>(route: Route): Promise<T> {
  const request = route.request();
  expect(request.method()).toBe("POST");
  expect(await request.headerValue("origin")).toBe(new URL(request.url()).origin);
  return request.postDataJSON();
}

export async function sendCode(dialog: Locator): Promise<Locator> {
  await dialog.getByLabel("Email address").fill(address);
  await dialog.getByRole("button", { name: "Send sign-in code" }).click();
  return dialog.getByLabel("6-digit sign-in code");
}

export async function mockSignIn(page: Page, url: (path?: string) => string) {
  let signedIn = false;
  const session = (): AccountSession => signedIn
    ? { kind: "account", signInAvailable: true, profile: recovered, statsPublished: true }
    : { kind: "anonymous", signInAvailable: true, profile: null };
  await page.route(url("api/account/session"), route => route.fulfill({ json: session() }));
  await page.route(url("api/account/code"), async route => {
    expect(await postBody(route)).toEqual({ email: address });
    await route.fulfill({ status: 202, json: { expiresAtUtc: new Date(Date.now() + 60_000).toISOString() } });
  });
  await page.route(url("api/account/verify"), async route => {
    expect(await postBody(route)).toEqual({ code: demoCode, remember: false, publishStats: true });
    signedIn = true;
    await route.fulfill({ json: session() });
  });
  return () => signedIn;
}

export async function fixtureSignIn(page: Page): Promise<void> {
  const dialog = accountDialog(page);
  const input = await sendCode(dialog);
  await input.fill(demoCode);
  await input.press("Enter");
}

export const ratedTableId = "b".repeat(32);
export const shareCode = "c".repeat(32);
export const ratedBoard = (): Table => ({
  id: ratedTableId, game: "chess", variant: "standard", revision: 1, rated: true, status: "playing", seat: 0, hostSeat: 0,
  invite: null, seats: [
    { seat: 0, name: recovered.displayName, bot: false, occupied: true },
    { seat: 1, name: "Onyx", bot: false, occupied: true },
  ],
  position: {
    rows: 8, columns: 8, turn: 0, status: "playing", winners: [], detail: null,
    cells: Array.from({ length: 64 }, (_, index) => {
      const row = Math.floor(index / 8), column = index % 8;
      const id = `${"abcdefgh"[column]}${8 - row}`;
      const piece = id === "e2" ? "pawn" : id === "e1" || id === "e8" ? "king" : null;
      return { id, row, column, owner: piece ? id === "e8" ? 1 : 0 : null, piece };
    }),
    moves: [{ id: "e2e4", from: "e2", to: "e4", label: "e4" }], lastMove: null,
  },
});
