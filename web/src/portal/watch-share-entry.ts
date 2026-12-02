import { button, text } from "./dom";

export function watchSharing(mount: string, game: string, trigger = button("Watch sharing", "button secondary")) {
  let tableId: string | undefined;
  let loading = false;
  let dismiss: (() => void) | undefined;
  const label = trigger.getAttribute("aria-label") ?? trigger.textContent;
  const rename = (message: string) => trigger.hasAttribute("aria-label") ? trigger.setAttribute("aria-label", message) : text(trigger, message);
  trigger.hidden = true;
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.addEventListener("click", async () => {
    const id = tableId;
    if (!id || loading || dismiss || trigger.disabled) return;
    loading = true;
    trigger.setAttribute("aria-busy", "true");
    try {
      const { watchShare } = await import("./watch-share");
      if (id !== tableId || trigger.disabled || !trigger.isConnected || trigger.closest("[hidden], dialog:not([open])")) return;
      trigger.removeAttribute("title");
      rename(label);
      const close = watchShare(mount, { game, tableId: id }, trigger, () => { if (dismiss === close) dismiss = undefined; });
      dismiss = close;
    } catch {
      trigger.title = "Couldn’t open watch sharing. Try again.";
      rename("Retry watch sharing");
    } finally {
      loading = false;
      trigger.removeAttribute("aria-busy");
    }
  });
  return {
    trigger,
    update(next: string | undefined, enabled: boolean) {
      trigger.hidden = !next;
      trigger.disabled = !enabled;
      if (tableId === next) return;
      tableId = next;
      dismiss?.();
      dismiss = undefined;
    },
  };
}
