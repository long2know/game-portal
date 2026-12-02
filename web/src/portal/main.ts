import "./styles.css";
import { icon } from "../dom";
import type { Guest } from "../protocol";
import { trackAccountSession } from "./account-entry";
import { apiCode, mountedJson } from "./api";
import { catalog, isBoardId, isLocalGameId } from "./catalog";
import type { ExpansionId } from "./catalog";
import { button, el, link } from "./dom";
import type { PortalHost, ProfileChange } from "./host";
import { isInviteGame } from "./invite-handoff";
import { lobby } from "./lobby";
import { MusicControl } from "./music";
import { onlineLobby } from "./social-entry";

const app = document.querySelector<HTMLElement>("#app")!;
const mount = app.dataset.base ?? "/";
const route = location.pathname.startsWith(mount) ? location.pathname.slice(mount.length).replace(/\/$/, "") : "";
const expansions = {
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
} satisfies Record<ExpansionId, () => Promise<{ mount(host: PortalHost): void }>>;
const expansionId = route as ExpansionId;
const expansion = Object.hasOwn(expansions, route) ? expansions[expansionId] : undefined;
const localRoute = route === "daily-court" || isLocalGameId(route) ? route : null;
const utilityRoute = route === "watch" || route === "stats" || route === "leaderboards";
const publicOnly = route === "watch" || route === "leaderboards";
const json = mountedJson(mount);
const accountSession = publicOnly ? null : trackAccountSession(mount, !localRoute && route !== "lantern-run");
let guest: Guest | undefined;
let opening: Promise<Guest> | undefined;
let profileWrites: Promise<unknown> = Promise.resolve();

function rememberGuest(next: Guest): Guest {
  const reduced = String(next.preferences.reducedMotion);
  if (document.documentElement.dataset.reducedMotion !== reduced) {
    document.documentElement.dataset.reducedMotion = reduced;
    document.dispatchEvent(new Event("court-motion-preference"));
  }
  const nameChanged = !!guest && guest.displayName !== next.displayName;
  guest = next;
  if (nameChanged) document.dispatchEvent(new Event("court-display-name"));
  music?.configure(next.preferences);
  return next;
}

function openGuest(refresh = false): Promise<Guest> {
  return guest && !refresh ? Promise.resolve(guest) : opening ??= json<Guest>("api/guest", "POST", {}).then(rememberGuest)
    .finally(() => { opening = undefined; });
}

function changeProfile(change: ProfileChange, refresh = false): Promise<Guest> {
  const readLatest = refresh && !!guest;
  const write = profileWrites.then(async () => {
    try { return rememberGuest(await json<Guest>("api/profile", "PATCH", change(await openGuest(readLatest)))); }
    catch (error) {
      if (apiCode(error) === "not_authenticated") guest = undefined;
      throw error;
    }
  });
  profileWrites = write.catch(() => {});
  return write;
}

const music = localRoute || utilityRoute ? null : new MusicControl(mount, enabled => changeProfile(({ preferences }) => ({
  preferences: { ...preferences, music: enabled },
}), true));
const brand = link("", mount, "brand");
brand.setAttribute("aria-label", "Jade Court · All games");
brand.append(el("span", "brand-tile"), el("span", "brand-name", "Jade Court"));
const mahjong = link("", `${mount}mahjong/`, "button lobby-mahjong-link");
mahjong.setAttribute("aria-label", "Mahjong table");
mahjong.append(el("span", "", "Mahjong", el("span", "wide-nav-label", " table")));
const socialButton = button("", "button court-lobby-trigger");
socialButton.append(icon("globe"));
const account = button("Account", "button", () => openAccount());
account.setAttribute("aria-haspopup", "dialog");
function openAccount(opener: HTMLButtonElement = account, returnToLobby = false): void {
  void import("./account").then(({ showAccount }) => {
    account.textContent = "Account";
    showAccount(mount, opener, account, rememberGuest, signedIn => accountSession?.reload(signedIn && returnToLobby ? "lobby" : "account"));
  }, () => { account.textContent = "Retry account"; });
}
const nav = el("nav", "site-nav", ...(music ? [music.button] : []), ...(localRoute || utilityRoute ? [] : [socialButton]),
  ...(publicOnly ? [] : [account]),
  localRoute || utilityRoute || isBoardId(route) || expansion || route === "lantern-run"
  ? link("‹ All games", mount, "button")
  : mahjong);
nav.setAttribute("aria-label", "Court navigation");
const main = el("main");
main.id = "main";
main.tabIndex = -1;
const skip = link("Skip to content", "#main", "skip-link");
skip.addEventListener("click", event => {
  event.preventDefault();
  main.focus();
});
const footer = el("footer", "court-footer", el("span", "footer-mark", "◆"), el("span", "", "Jade Court"));
if (route) footer.append(el("span", "footer-note", "A place for a good game."));
else if (app.dataset.version) {
  const { version, revision = "unknown" } = app.dataset;
  const label = el("span", "footer-note", `Version ${version} · ${revision.slice(0, 7)}`);
  footer.append(label);
  if (revision !== "unknown") {
    label.title = revision;
    const images = link("Published images", "https://github.com/long2know/game-portal/pkgs/container/game-portal");
    images.rel = "noreferrer";
    footer.append(images);
  }
}
app.append(skip, el("div", "shell", el("header", "header", brand, nav, ...(music ? [music.note] : [])), main, footer));

async function openView(name: string, render: () => Promise<unknown>): Promise<void> {
  document.title = `${name} · Jade Court`;
  const progress = el("p", "muted", `Opening ${name}…`);
  progress.setAttribute("role", "status");
  main.append(progress);
  try { await render(); }
  catch {
    progress.textContent = `Couldn’t load ${name}. Check your connection and try again.`;
    main.append(button("Reload page", "button secondary", () => location.reload()));
    return;
  }
  progress.remove();
}

if (route === "watch") {
  void openView("Watch", async () => (await import("./watch")).watch(main, mount));
} else if (route === "stats") {
  void openView("My stats", async () => (await import("./stats")).stats(main, mount, openAccount));
} else if (route === "leaderboards") {
  void openView("Leaderboards", async () => (await import("./leaderboards")).leaderboards(main, mount));
} else if (localRoute) {
  void openView(localRoute === "daily-court" ? "Daily Court" : catalog[localRoute].name,
    async () => (await import("./games/local-games")).mountLocal(localRoute, { main, mount }));
} else {
  const onlineGame = isInviteGame(route);
  const localOnly = !onlineGame && route !== "solitaire" && route !== "sudoku";
  const social = onlineLobby(socialButton, { mount, openGuest, openAccount: opener => openAccount(opener, true),
    saveName: name => changeProfile(() => ({ displayName: name })) }, !onlineGame, localOnly);
  const host: PortalHost = { main, mount, openGuest, openAccount, changeProfile, forgetGuest: () => { guest = undefined; }, social };
  if (isBoardId(route)) void openView(catalog[route].name, async () => new (await import("./room")).GameRoom(route, host));
  else if (expansion) void openView(catalog[expansionId].name, async () => (await expansion()).mount(host));
  else {
    if (route === "lantern-run") {
      void openView(catalog[route].name, async () => (await import("./games/lantern-run")).mount(host));
    } else main.append(lobby(mount));
    if (music?.remembered) void openGuest().catch(() => music.preferencesUnavailable());
  }
  music?.restorePending();
  if (accountSession?.returnPanel === "lobby") social.open(socialButton);
}
if (accountSession?.returnPanel === "account" && route !== "seal-dash" && route !== "stats") openAccount();
