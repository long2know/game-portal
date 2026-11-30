import type { HostPicker } from "../next-host";
import { button, el, text } from "./dom";

let nextConfirmation = 0;

export class Confirmation {
  readonly root = el("dialog", "court-confirm");
  private readonly title = el("h2");
  private readonly description = el("p", "muted");
  private readonly cancel = button("Cancel", "button secondary", () => this.close());
  private readonly proceed = button("", "button primary", () => {
    const action = this.action;
    const nextHostSeat = this.picker?.alternate();
    this.close();
    action?.(nextHostSeat);
  });
  private action?: (nextHostSeat?: number) => void;
  private picker?: HostPicker;
  private opener?: HTMLElement;

  constructor() {
    const id = `court-confirm-${++nextConfirmation}`;
    this.title.id = `${id}-title`;
    this.description.id = `${id}-description`;
    this.root.setAttribute("aria-labelledby", this.title.id);
    this.root.setAttribute("aria-describedby", this.description.id);
    this.root.addEventListener("close", () => this.restoreFocus());
    this.root.append(this.title, this.description, el("div", "setup-actions", this.cancel, this.proceed));
  }

  show(label: string, description: string, opener: HTMLElement, action: (nextHostSeat?: number) => void, picker?: HostPicker): void {
    this.opener = opener;
    this.action = action;
    this.picker?.field?.remove();
    this.picker = picker;
    text(this.title, `${label}?`);
    text(this.description, picker ? `${description} ${picker.notice}` : description);
    if (picker?.field) this.description.after(picker.field);
    text(this.proceed, label);
    this.root.showModal();
    this.cancel.focus();
  }

  close(): void {
    if (this.root.open) this.root.close();
    this.restoreFocus();
  }

  private restoreFocus(): void {
    if (this.root.open) return;
    this.opener?.focus();
    this.opener = undefined;
    this.action = undefined;
    this.picker?.field?.remove();
    this.picker = undefined;
  }
}
