import { soundtrack } from "./audio";
import type { AudioChoices, LanternAudio } from "./audio";
import type { Modal } from "./dialog";
import { button, el, text } from "./dom";
import { canHandoff, isOngoing } from "./mahjong-lifecycle";
import { mahjongHostDraft } from "./next-host";
import type { Guest, Payloads, Preferences, Snapshot } from "./protocol";
import { field, nameField, submit, toggle } from "./screens";
import { tableLook, type TableLook } from "./table-look";
import "./settings.css";

interface Settings {
  guest: Guest;
  snapshot: () => Snapshot | null;
  available: boolean;
  portal: boolean;
  audio: LanternAudio;
  modal: Modal;
  opener: HTMLButtonElement;
  reviewTurns?: () => void;
  leave: (payload: Payloads["leaveRoom"]) => boolean;
  releasingSeat: () => boolean;
  save: (name: string, prefs: Preferences, form: HTMLFormElement, control: HTMLButtonElement,
    look: TableLook, choices?: AudioChoices) => void;
}

function select(options: [string, string][], value: string): HTMLSelectElement {
  const input = el("select");
  for (const [id, label] of options) {
    const option = el("option", "", label);
    option.value = id;
    input.add(option);
  }
  input.value = value;
  return input;
}

async function portraitStrip(file: File): Promise<string> {
  if (file.size > 1_048_576) throw new Error();
  const header = new DataView(await file.slice(0, 24).arrayBuffer());
  const side = header.getUint32(20);
  if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
    side < 16 || side > 512 || header.getUint32(16) !== side * 4) throw new Error();
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    const canvas = el("canvas");
    canvas.height = Math.min(side, 96);
    canvas.width = canvas.height * 4;
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL();
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

function tableSettings() {
  const look = tableLook();
  const style = select([["enhanced", "Enhanced"], ["classic", "Classic"]], look.classic ? "classic" : "enhanced");
  const hand = toggle("Animate discard hand", look.hand);
  const cast = select([["jade", "Jade Court"], ["local", "My portraits"]], look.usePortraits ? "local" : "jade");
  const preview = el("img");
  preview.alt = "Seat portraits in seat order";
  const picker = el("input");
  picker.type = "file";
  picker.accept = "image/png";
  const status = el("p", "note");
  status.setAttribute("role", "status");
  let portraits = look.portraits;
  let loading = false;
  const remove = button("Remove portraits", "btn subtle", () => {
    portraits = undefined;
    cast.value = "jade";
    picker.value = "";
    preview.removeAttribute("src");
    text(status, "Save settings to remove these portraits.");
    update();
  });
  const details = el("details", "portrait-picker", el("summary", "", "Import seat portraits"),
    el("p", "note", "Choose a PNG up to 1 MB with four square portraits side by side, in seat order. Each square must be 16–512 pixels wide."),
    field("Portrait strip", picker), status);
  const note = el("p", "note");
  const group = el("fieldset", "table-look", el("legend", "", "Table appearance"),
    field("Table style", style), hand.field, note, field("Seat characters", cast),
    el("div", "row-actions", preview, remove), details,
    el("p", "note", "Appearance and portraits stay in this browser only."));
  function update(): void {
    const classic = style.value === "classic";
    hand.input.disabled = cast.disabled = classic;
    cast.options[1].disabled = !portraits;
    text(note, classic ? "Classic restores the original table, characters and tile motion." :
      "Reduced motion always turns off the hand.");
    details.hidden = classic;
    preview.hidden = remove.hidden = classic || !portraits;
    if (portraits) preview.src = portraits;
    remove.disabled = picker.disabled = loading;
  }
  style.addEventListener("change", update);
  picker.addEventListener("change", async () => {
    const file = picker.files?.[0];
    if (!file) return;
    loading = true;
    update();
    try {
      portraits = await portraitStrip(file);
      cast.value = "local";
      text(status, "Preview ready. Save settings to use these portraits.");
    } catch {
      text(status, "Choose a valid PNG with four square portraits as described above.");
    } finally {
      loading = false;
      picker.value = "";
      update();
    }
  });
  update();
  return { group, read: (): TableLook | undefined => loading ? undefined : {
    classic: style.value === "classic", hand: hand.input.checked, usePortraits: cast.value === "local", portraits,
  } };
}

export function showSettings({ guest, snapshot, available, portal, audio, modal, opener, reviewTurns, leave, releasingSeat, save }: Settings): (enabled: boolean) => void {
  const name = nameField(guest.displayName);
  name.required = true;
  const preferences = guest.preferences;
  const sound = toggle("Tile and turn sounds", preferences.sound);
  const music = toggle("Quiet table music", preferences.music);
  const motion = toggle("Reduce visual motion", preferences.reducedMotion);
  const volume = el("input");
  volume.type = "range";
  volume.min = "0";
  volume.max = "100";
  volume.value = String(Math.round(preferences.volume * 100));
  const readout = el("span", "", `Volume · ${volume.value}%`);
  const track = audio.deviceChoices ? select([
    ["inkstone", "Rain on the Inkstone"], ["apricot", "Apricot Steps"], ["still", "Still Water"], ["bamboo", "Bamboo by the Xiang"],
    ["spark", "Skyline Spark"], ["postcard", "Amber Postcard"],
  ], audio.choices.track) : undefined;
  const recordingKey = audio.callRecordingKey;
  const voice = recordingKey ? select([
    ["off", "Off"], ["mixed", "English Cha · Mandarin Peng/Hu"],
    ["lower", "Mandarin · lower"], ["higher", "Mandarin · higher"],
    ["changsha", "Changsha dialect (your recordings)"],
  ], audio.choices.voice) : undefined;
  let changshaReady = false;
  const chosenTrack = () => track ? soundtrack(track.value) : audio.choices.track;
  const preview = () => audio.preview({
    sound: sound.input.checked, music: [music.input.checked, Number(volume.value) / 100, chosenTrack()],
  });
  track?.addEventListener("change", preview);
  sound.input.addEventListener("click", preview);
  sound.input.addEventListener("change", preview);
  music.input.addEventListener("click", preview);
  music.input.addEventListener("change", preview);
  volume.addEventListener("input", event => {
    text(readout, `Volume · ${volume.value}%`);
    preview();
    if (event.isTrusted && navigator.userActivation?.isActive) audio.unlock();
  });
  preview();
  const audioNote = el("p", "note", audio.note);
  audioNote.id = "table-audio-note";
  audioNote.setAttribute("role", "status");
  audio.changed = () => text(audioNote, audio.note);
  const test = button("Test sound", "btn subtle");
  test.setAttribute("aria-describedby", audioNote.id);
  test.addEventListener("click", event => {
    if (!event.isTrusted) return;
    event.preventDefault();
    audio.testSound(() => form.isConnected && !form.hidden && modal.root.open && modal.kind === "settings");
  });
  const control = submit("Save settings");
  const actions = el("div", "row-actions", control);
  const form = el("form", "form", field("Display name", name), sound.field, music.field);
  if (reviewTurns) form.prepend(el("div", "row-actions", button("Last turns", "btn secondary", reviewTurns)));
  if (track) form.append(field("Soundtrack", track));
  form.append(el("label", "field", readout, volume), test, audioNote);
  if (voice && recordingKey) {
    const note = el("p", "note", "Calls follow tile sounds and volume. The soundtrack and voice are saved in this browser for this portal.");
    note.id = "device-audio-note";
    voice.setAttribute("aria-describedby", note.id);
    const option = voice.querySelector<HTMLOptionElement>('option[value="changsha"]')!;
    option.disabled = true;
    const recordings = el("div", "note", "Checking Changsha recordings…");
    form.append(field("Spoken table calls", voice), note, recordings);
    void import("./changsha-settings").then(({ changshaSettings }) => {
      if (!form.isConnected || !modal.root.open) return;
      recordings.replaceWith(changshaSettings(recordingKey, modal.root, ready => {
        changshaReady = ready;
        option.disabled = !ready;
      }));
    }, () => text(recordings, "Changsha recordings are unavailable. Table cues still play."));
  }
  const appearance = tableSettings();
  form.append(motion.field, appearance.group, actions);
  const roomId = snapshot()?.roomId;
  const room = () => {
    const state = snapshot();
    return state?.roomId === roomId ? state : null;
  };
  const canRelease = (state: Snapshot | null) => portal && canHandoff(state);
  let enabled = available;
  const leaveButton = button("Leave table", "btn subtle", () => {
    const state = room();
    if (enabled && state) leave({ roomId: state.roomId, expectedRoomRevision: state.roomRevision });
  });
  const reserveNote = el("p", "note", "Your seat stays reserved. Timed decisions continue at the table.");
  if (roomId) {
    actions.append(leaveButton);
    form.append(reserveNote);
  }
  const handoffLabel = "Leave and let a bot play";
  let draft: ReturnType<typeof mahjongHostDraft> | undefined;
  let submitted = false;
  const handoff = button(handoffLabel, "btn secondary", () => {
    const state = room();
    if (!enabled || !state || !canRelease(state)) return;
    draft = mahjongHostDraft(state);
    warning.after(draft.field);
    show(true);
    update(enabled);
    cancel.focus();
  });
  const handoffActions = el("div", "row-actions", handoff);
  if (portal && roomId) form.append(handoffActions);
  const cancel = button("Cancel", "btn subtle", () => {
    draft?.field.remove();
    draft = undefined;
    submitted = false;
    show(false);
    (handoffActions.hidden ? leaveButton : handoff).focus();
  });
  const confirm = button(handoffLabel, "btn primary", () => {
    const state = room();
    if (!enabled || !state || !canRelease(state) || !draft?.matches(state)) return;
    submitted = true;
    if (!leave({ roomId: state.roomId, expectedRoomRevision: state.roomRevision, replaceWithBot: true,
      nextHostSeat: draft.alternate() })) {
      submitted = false;
      update(false);
    }
  });
  const warning = el("p", "detail");
  warning.id = "seat-handoff-warning";
  confirm.setAttribute("aria-describedby", warning.id);
  const handoffStatus = el("p", "note");
  handoffStatus.setAttribute("role", "status");
  const confirmation = el("div", "form", warning, el("div", "row-actions", cancel, confirm), handoffStatus);
  const content = portal && roomId ? el("div", "", form, confirmation) : form;
  function show(confirming = false): void {
    form.hidden = confirming;
    confirmation.hidden = !confirming;
    modal.show("settings", confirming ? `${handoffLabel}?` : "Settings", content, opener);
  }
  function update(available: boolean): void {
    enabled = available;
    const state = room();
    const reserve = isOngoing(state);
    leaveButton.hidden = !state || portal && !reserve;
    leaveButton.disabled = !available;
    text(leaveButton, reserve ? "Back to lobby" : "Leave table");
    reserveNote.hidden = !reserve;
    const eligible = canRelease(state);
    handoffActions.hidden = !eligible;
    handoff.disabled = !available;
    confirm.disabled = !available || !eligible;
    const updated = draft?.update(eligible ? state : null, available, available && submitted);
    const focusReview = updated && (submitted || document.activeElement === confirm);
    if (available) submitted = false;
    const detail = state?.room.status === "betweenHands" ?
      "A bot takes your place for the next hand. The other players keep playing. Your seat won’t be reserved." :
      "A bot takes your place in the current hand. The other players keep playing. Your seat won’t be reserved, and you can’t rejoin this hand.";
    text(warning, eligible && draft?.notice ? `${detail} ${draft.notice}` : detail);
    const pending = releasingSeat();
    cancel.disabled = pending;
    const status = pending ? "Waiting for the table to confirm your handoff…" :
      eligible ? "" : "The handoff is no longer available. Return to Settings to review the table.";
    handoffStatus.hidden = !status;
    text(handoffStatus, status);
    if (focusReview) cancel.focus({ preventScroll: true });
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    const displayName = name.value.trim();
    if (!displayName || /[\u0000-\u001f\u007f-\u009f]/u.test(displayName)) {
      modal.message("Enter a display name of 1–24 characters without controls.");
      name.focus();
      return;
    }
    if (voice?.value === "changsha" && !changshaReady && audio.choices.voice !== "changsha") {
      modal.message("Save all three Changsha recordings before enabling this voice.");
      return;
    }
    const look = appearance.read();
    if (!look) {
      modal.message("Wait for the portrait preview, then save again.");
      return;
    }
    const prefs: Preferences = { sound: sound.input.checked, music: music.input.checked,
      volume: Number(volume.value) / 100, reducedMotion: motion.input.checked };
    save(displayName, prefs, form, control, look, voice ? { track: chosenTrack(), voice: voice.value as AudioChoices["voice"] } : undefined);
  });
  update(available);
  show();
  void import("./fullscreen").then(module => module.addFullscreen(actions),
    () => actions.before(el("p", "note", "Full screen unavailable.")));
  return update;
}
