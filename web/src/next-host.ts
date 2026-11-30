import { el, text } from "./dom";
import type { Table } from "./portal/api";
import type { Snapshot } from "./protocol";

type Candidate = { seat: number; name: string | null };

function hostPicker(defaultSeat: number | undefined, candidates: Candidate[]) {
  const index = candidates.findIndex(({ seat }) => seat === defaultSeat);
  if (index < 0) return;
  const names = candidates.map(({ name }) => name || "Guest");
  const labels = names.map((name, i) => names.indexOf(name) === names.lastIndexOf(name)
    ? name : `${name} (seat ${candidates[i].seat + 1})`);
  const select = candidates.length > 1
    ? el("select", "", ...candidates.map(({ seat }, i) => new Option(labels[i], String(seat))))
    : undefined;
  if (select) select.selectedIndex = index;
  return {
    notice: `${select ? "By default, " : ""}${labels[index]} will become the host.`,
    field: select && el("label", "field", el("span", "", "Next host"), select),
    select,
    alternate: () => select && select.selectedIndex !== index ? candidates[select.selectedIndex]?.seat : undefined,
  };
}

export type HostPicker = NonNullable<ReturnType<typeof hostPicker>>;

export function tableHostPicker(table: Pick<Table, "seat" | "seats" | "defaultNextHostSeat"> & { hostSeat?: number }) {
  if (table.seat !== table.hostSeat || table.defaultNextHostSeat === undefined) return;
  return hostPicker(table.defaultNextHostSeat, table.seats.filter(item => item.seat !== table.seat && item.occupied && !item.bot));
}

function mahjongHostPicker(state: Snapshot) {
  if (state.room.hostSeat !== state.self.seat || state.self.defaultNextHostSeat === undefined) return;
  return hostPicker(state.self.defaultNextHostSeat, state.room.seats
    .filter(item => item.seat !== state.self.seat && item.kind === "human")
    .map(({ seat, displayName }) => ({ seat, name: displayName })));
}

export function mahjongHostDraft(initial: Snapshot) {
  const { roomId } = initial;
  let revision = initial.roomRevision;
  let picker = mahjongHostPicker(initial);
  const field = el("div", "form");
  const review = el("p", "note");
  review.setAttribute("role", "status");
  review.hidden = true;
  field.append(review);
  if (picker?.field) field.prepend(picker.field);
  field.hidden = !picker?.field;
  return {
    field,
    get notice() { return picker?.notice; },
    matches: (state: Snapshot) => state.roomId === roomId && state.roomRevision === revision,
    alternate: () => picker?.alternate(),
    update(state: Snapshot | null, available: boolean, retry: boolean) {
      let updated = false;
      const current = state?.roomId === roomId;
      // Keep the submitted choice visible while its original request is being checked or retried.
      if (available && current && (retry || state.roomRevision !== revision)) {
        const next = mahjongHostPicker(state);
        if (picker || next) {
          updated = true;
          const focused = !!picker?.select && document.activeElement === picker.select;
          picker?.field?.remove();
          if (next?.field) field.prepend(next.field);
          field.hidden = review.hidden = false;
          text(review, "Review the current host handoff before leaving.");
          if (focused && next?.select) next.select.focus({ preventScroll: true });
        }
        picker = next;
        revision = state.roomRevision;
      }
      review.hidden = !available || !current || !review.textContent;
      field.hidden = !current || (!picker?.field && review.hidden);
      if (picker?.select) picker.select.disabled = !available || !current;
      return updated;
    },
  };
}
