import "./watch-share.css";
import { apiCode, mountedJson } from "./api";
import { button, el, text } from "./dom";
import { fragmentPath, isWatchCode } from "./watch-link";

export function watchShare(mount: string, table: { game: string; tableId: string },
  opener: HTMLButtonElement, closed: () => void): () => void {
  const json = mountedJson(mount);
  const mahjong = table.game === "mahjong";
  const control = (label: string, activate: () => void, primary = false) =>
    button(label, `${mahjong ? "btn" : "button"} ${primary ? "primary" : "secondary"}`, activate);
  const title = el("h2", "", "Share a watch link");
  title.id = "watch-sharing-title";
  title.tabIndex = -1;
  const status = el("p", "watch-share-status");
  status.setAttribute("role", "status");
  const input = el("input");
  input.readOnly = true;
  input.spellcheck = false;
  input.autocomplete = "off";
  const copy = control("Copy watch link", () => void copyLink(), true);
  const linkField = el("div", "watch-share-field", el("label", "", "Watch link", input), copy);
  linkField.hidden = true;
  const get = control("Enable watch link", () => void setEnabled(true), true);
  const stop = control("Turn off watch link", () => void setEnabled(false));
  const close = control("Close", () => dialog.close());
  const dialog = el("dialog", "watch-share-dialog", el("header", "", title, close),
    el("p", "", "Anyone with the watch link can see public play and player names. It isn’t a seat invitation; viewers can’t play from the watch page."),
    el("p", "", "Watch links are off by default and expire after 24 hours. Turn off sharing to stop the current link sooner."),
    linkField, el("div", "watch-share-actions", get, stop), status);
  dialog.setAttribute("aria-labelledby", title.id);
  let writing: AbortController | undefined;

  async function setEnabled(enabled: boolean): Promise<void> {
    if (writing || !dialog.open) return;
    const request = new AbortController();
    writing = request;
    get.disabled = stop.disabled = copy.disabled = close.disabled = true;
    text(status, enabled ? "Opening watch access…" : "Turning off watch access…");
    let focus: HTMLElement | undefined;
    try {
      const reply = await json<{ code: string | null }>("api/watch/link", "POST", { ...table, enabled }, request.signal);
      if (request.signal.aborted || !dialog.open) return;
      if (enabled && isWatchCode(reply.code)) {
        input.value = fragmentPath(mount, "watch", "watch", reply.code).href;
        linkField.hidden = false;
        get.hidden = true;
        focus = copy;
        text(status, "Watch link is on.");
      } else if (!enabled && reply.code === null) {
        input.value = "";
        linkField.hidden = true;
        get.hidden = false;
        focus = get;
        text(status, "Watch link is off. The old link no longer works.");
      } else throw new Error("Unconfirmed watch access");
    } catch (error) {
      if (request.signal.aborted || !dialog.open) return;
      const unavailable = ["not_authenticated", "account_required", "forbidden", "room_not_found", "watch_unavailable"]
        .includes(apiCode(error));
      if (unavailable) {
        input.value = "";
        linkField.hidden = true;
        get.hidden = false;
      }
      focus = enabled ? get : stop;
      text(status, unavailable ? "You can’t manage watch sharing for this table now." :
        "Couldn’t confirm the watch setting. Try again.");
    } finally {
      writing = undefined;
      get.disabled = stop.disabled = copy.disabled = close.disabled = false;
      focus?.focus({ preventScroll: true });
    }
  }

  async function copyLink(): Promise<void> {
    const value = input.value;
    if (!value || writing || !dialog.open) return;
    try {
      await navigator.clipboard.writeText(value);
      if (input.value === value && dialog.open) text(status, "Watch link copied.");
    } catch {
      if (input.value !== value || !dialog.open) return;
      input.focus();
      input.select();
      text(status, "Copy the selected link to share it.");
    }
  }

  const onPagehide = () => { if (dialog.open) dialog.close(); };
  window.addEventListener("pagehide", onPagehide);
  dialog.addEventListener("cancel", event => { if (writing) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    window.removeEventListener("pagehide", onPagehide);
    writing?.abort();
    input.value = "";
    dialog.remove();
    if (opener.isConnected && !opener.closest("[hidden], dialog:not([open])") && !opener.disabled) opener.focus({ preventScroll: true });
    else document.querySelector("main")?.focus({ preventScroll: true });
    closed();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  title.focus();
  return () => { if (dialog.open) dialog.close(); };
}
