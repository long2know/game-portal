import "./account.css";
import type { Guest } from "../protocol";
import { apiCode, mountedJson } from "./api";
import type { AccountSession } from "./api";
import { button, el, link, text } from "./dom";

const endpoint = "api/account";
const transfer = "A new email keeps this guest’s score and saves. A returning account opens its own score and saves; the two profiles aren’t merged.";
const signOutNote = "Signing out ends this browser’s account session. Your account’s score and saves stay with it; you can start fresh as a guest.";
const errors: Record<string, string> = {
  invalid_request: "Check what you entered and try again.",
  invalid_code: "That code is incorrect or expired. Try again or request a new code.",
  forbidden: "This action isn’t allowed. Reopen Account from this court and try again.",
  already_signed_in: "You’re already signed in. Close and reopen Account to check your session.",
  not_authenticated: "Your session ended. Close and reopen Account to check your session.",
  busy: "The court can’t do that right now. If you have an active game, check it before trying again.",
  sign_in_unavailable: "Email sign-in is unavailable. You can still play as a guest.",
  delivery_unavailable: "Couldn’t send a code right now. You can try again or play as a guest.",
};

function field(label: string, input: HTMLInputElement): HTMLLabelElement {
  return el("label", "field", el("span", "", label), input);
}

function leaderboardPreference(checked: boolean, verifying = false) {
  const control = el("input");
  control.type = "checkbox";
  control.checked = checked;
  const note = el("p", "muted", (verifying ? "For new accounts only. " : "") +
    "When checked, your display name, eligible results and Chess rating can appear on public leaderboards. " +
    "Your email and activity time stay private." + (verifying ? " Returning accounts keep their existing choice." : ""));
  note.id = "court-account-leaderboard-note";
  control.setAttribute("aria-describedby", note.id);
  return {
    control, group: el("div", "account-leaderboards",
      el("label", "account-toggle", control, el("strong", "", "Show me on leaderboards")), note),
  };
}

export function showAccount(mount: string, opener: HTMLButtonElement, fallback: HTMLButtonElement,
  rememberProfile: (profile: Guest) => void, identityChanged: (signedIn: boolean) => void): void {
  if (document.querySelector(".court-account[open]")) return;
  const json = mountedJson(mount);
  const heading = el("h2", "", "Jade Court account");
  heading.id = "court-account-title";
  const close = button("Close", "button secondary", () => dialog.close());
  close.autofocus = true;
  const content = el("div", "account-content");
  const status = el("p", "muted");
  status.setAttribute("role", "status");
  const error = el("p", "account-error");
  error.setAttribute("role", "alert");
  const dialog = el("dialog", "court-account", el("header", "", heading, close), content, status, error);
  dialog.setAttribute("aria-labelledby", heading.id);
  let busy = false;
  let expiry = 0;
  let publishNewAccount = true;
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    clearTimeout(expiry);
    dialog.remove();
    (opener.isConnected && !opener.closest("[hidden]") ? opener : fallback).focus({ preventScroll: true });
  });

  async function run(pending: string, failed: string, action: () => Promise<void>, focus?: HTMLElement): Promise<void> {
    if (busy) return;
    busy = close.disabled = true;
    content.setAttribute("inert", "");
    dialog.focus();
    text(error, "");
    text(status, pending);
    try { await action(); }
    catch (issue) {
      const code = apiCode(issue);
      text(status, "");
      text(error, Object.hasOwn(errors, code) ? errors[code] : failed);
    } finally {
      content.removeAttribute("inert");
      busy = close.disabled = false;
      (focus ?? content.querySelector<HTMLElement>("[data-account-focus]") ?? close).focus({ preventScroll: true });
    }
  }

  function submit(form: HTMLFormElement, action: () => void): void {
    form.addEventListener("submit", event => { event.preventDefault(); if (!busy) action(); });
  }

  function signOut(label: string): HTMLButtonElement {
    return button(label, "button secondary", () => {
      void run("Clearing this browser’s session…", "Couldn’t confirm sign-out. Close and reopen Account to check your session.", async () => {
        const { ok } = await json<{ ok: boolean }>(`${endpoint}/sign-out`, "POST", {});
        if (ok !== true) throw new Error();
        identityChanged(false);
      });
    });
  }

  function emailForm(note: string, expired: boolean, focus: boolean): void {
    clearTimeout(expiry);
    if (focus) text(error, "");
    text(status, "");
    const email = el("input");
    email.type = "email";
    email.autocomplete = "off";
    email.required = true;
    email.setAttribute("data-account-focus", "");
    const send = button("Send sign-in code", "button primary");
    send.type = "submit";
    const form = el("form", "", field("Email address", email), send);
    submit(form, () => {
      const address = email.value.trim();
      void run("Sending the code…", "Couldn’t send the code. Check your connection and try again.", async () => {
        const { expiresAtUtc } = await json<{ expiresAtUtc: string }>(`${endpoint}/code`, "POST", { email: address });
        email.value = "";
        verifyForm(expiresAtUtc, note, expired);
      });
    });
    content.replaceChildren(el("p", "", note), el("p", "muted", transfer), form);
    if (expired) content.append(signOut("Continue as guest"));
    if (focus) email.focus();
  }

  function verifyForm(expiresAtUtc: string, note: string, expired: boolean): void {
    const code = el("input");
    code.inputMode = "numeric";
    code.autocomplete = "one-time-code";
    code.pattern = "[0-9]{6}";
    code.maxLength = 6;
    code.required = true;
    code.setAttribute("data-account-focus", "");
    const leaderboard = leaderboardPreference(publishNewAccount, true);
    leaderboard.control.addEventListener("change", () => { publishNewAccount = leaderboard.control.checked; });
    const remember = el("input");
    remember.type = "checkbox";
    const verify = button("Sign in", "button primary");
    verify.type = "submit";
    const form = el("form", "", field("6-digit sign-in code", code), leaderboard.group,
      el("label", "account-toggle", remember, "Remember this browser for up to 90 days"),
      el("div", "setup-actions", verify, button("Request a new code", "button secondary", () => {
        code.value = "";
        emailForm(note, expired, true);
      })));
    submit(form, () => {
      const value = code.value;
      code.value = "";
      void run("Checking the code…", "Couldn’t confirm sign-in. Close and reopen Account to check your session.", async () => {
        const result = await json<AccountSession>(`${endpoint}/verify`, "POST", {
          code: value, remember: remember.checked, publishStats: publishNewAccount,
        });
        if (result.kind !== "account") throw new Error();
        clearTimeout(expiry);
        identityChanged(true);
      });
    });
    content.replaceChildren(el("p", "", "Enter the 6-digit code from your email."), form);
    if (expired) content.append(signOut("Continue as guest"));
    text(status, "Code requested.");
    const remaining = Date.parse(expiresAtUtc) - Date.now();
    if (Number.isFinite(remaining)) expiry = window.setTimeout(() => {
      if (!busy) text(status, "The code may have expired. Request a new one if it no longer works.");
    }, Math.min(remaining, 2_147_483_647));
  }

  function profileForm(profile: Guest, statsPublished: boolean): void {
    const { control, group } = leaderboardPreference(statsPublished);
    control.addEventListener("change", () => {
      const published = control.checked;
      void run("Saving leaderboard visibility…", "Couldn’t save leaderboard visibility. Try again.", async () => {
        control.disabled = true;
        try {
          const result = await json<{ published: boolean }>(`${endpoint}/stats/visibility`, "PATCH", { published });
          if (typeof result.published !== "boolean") throw new Error();
          statsPublished = result.published;
          text(status, statsPublished ? "Your eligible results can appear on leaderboards." : "You’re hidden from public leaderboards.");
        } finally {
          control.checked = statsPublished;
          control.disabled = false;
        }
      }, control);
    });
    const name = el("input");
    name.setAttribute("autocomplete", "nickname");
    name.maxLength = 24;
    name.required = true;
    name.value = profile.displayName;
    name.setAttribute("data-account-focus", "");
    const volume = el("input");
    volume.type = "range";
    volume.min = "0";
    volume.max = "1";
    volume.step = "any";
    volume.value = String(profile.preferences.volume);
    const toggles = (["sound", "music", "reducedMotion"] as const).map((key, index) => {
      const control = el("input");
      control.type = "checkbox";
      control.checked = profile.preferences[key];
      return { key, control, label: el("label", "account-toggle", control, ["Sound effects", "Music", "Reduce motion"][index]) };
    });
    const settings = el("details", "account-preferences", el("summary", "", "Play preferences"),
      ...toggles.map(item => item.label), field("Volume", volume));
    const save = button("Save profile", "button primary");
    save.type = "submit";
    const nameLine = el("p", "", "Signed in as ", el("strong", "", profile.displayName), ".");
    const form = el("form", "", field("Display name", name), settings, save);
    submit(form, () => {
      const displayName = name.value.trim();
      if (!displayName || /[\u0000-\u001f\u007f-\u009f]/u.test(displayName)) {
        text(error, "Enter a display name without control characters.");
        name.focus();
        return;
      }
      const preferences = { ...profile.preferences, volume: Number(volume.value) };
      for (const { key, control } of toggles) preferences[key] = control.checked;
      const changed = preferences.volume !== profile.preferences.volume || toggles.some(({ key }) => preferences[key] !== profile.preferences[key]);
      void run("Saving your profile…", "Couldn’t save your profile. Try again.", async () => {
        const next = await json<Guest>("api/profile", "PATCH", { displayName, ...(changed ? { preferences } : {}) });
        rememberProfile(next);
        profileForm(next, statsPublished);
        text(status, "Profile saved.");
      });
    });
    content.replaceChildren(nameLine, group, form, link("My stats", `${mount}stats/`, "button secondary"),
      el("p", "muted", signOutNote), signOut("Sign out"));
  }

  function load(): void {
    void run("Checking your session…", "Couldn’t check your session. Try again; guest play is still available.", async () => {
      const session = await json<AccountSession>(`${endpoint}/session`);
      text(status, "");
      if (session.profile) rememberProfile(session.profile);
      if (session.kind === "account") {
        profileForm(session.profile, session.statsPublished);
        return;
      }
      const expired = session.kind === "expired";
      const note = expired ? "This browser’s session expired. Clear it to start fresh as a guest; your account’s score and saves stay with it." :
        session.kind === "guest" && session.profile ? `Playing as ${session.profile.displayName}. Email sign-in is optional.` :
        "You can play as a guest without an account.";
      if (session.signInAvailable) emailForm(note, expired, false);
      else content.replaceChildren(el("p", "", note), el("p", "muted", errors.sign_in_unavailable),
        ...(expired ? [signOut("Continue as guest")] : []));
    });
  }

  content.append(button("Check session again", "button secondary", load));
  document.body.append(dialog);
  dialog.showModal();
  load();
}
