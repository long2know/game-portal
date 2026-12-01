import "./seal-dash.css";
import { button, el, text } from "../dom";
import type { PortalHost } from "../host";
import { dashCourses, SealRun, type DashCourse } from "./seal-dash-course";
import { SealScene } from "./seal-dash-scene";

type Phase = "ready" | "running" | "paused" | "crashed" | "cleared";
type Records = Partial<Record<DashCourse["id"], number>>;
const flightKeys = new Set([" ", "arrowup", "w", "enter"]);
const crashes = { spike: "The seal hit an ink tooth.", gate: "The kite clipped a shutter.",
  ceiling: "The kite hit the ceiling.", floor: "The kite hit the floor." };

function readRecords(raw: string | null): Records {
  const records: Records = {};
  if (raw === null) return records;
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return records;
    for (const { id } of dashCourses) {
      const value = (data as Record<string, unknown>)[id];
      if (typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 100) records[id] = value;
    }
  } catch { /* Invalid persisted data is not a record. */ }
  return records;
}

export function mount({ main, mount }: Pick<PortalHost, "main" | "mount">): void {
  const storageKey = `${mount}court-seal-dash-v1`;
  let blocked = false;
  let records: Records = {};
  try { records = readRecords(localStorage.getItem(storageKey)); } catch { blocked = true; }
  let run = new SealRun(dashCourses[0]);
  let phase: Phase = "ready";
  let attempts = 0;
  let frame = 0;
  let lastTime: number | undefined;
  const keys = new Set<string>();
  let pointer: { target: HTMLElement; id: number } | undefined;
  let pressed = false;
  const held = () => keys.size > 0 || pointer !== undefined;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");

  const title = el("h1", "", "Seal Dash");
  title.id = "dash-title";
  const picker = el("select");
  picker.id = "dash-course";
  for (const course of dashCourses) {
    const option = el("option", "", course.name);
    option.value = course.id;
    picker.append(option);
  }
  const courseLabel = el("label", "", "Course");
  courseLabel.htmlFor = picker.id;
  const header = el("header", "dash-header",
    el("div", "", el("p", "eyebrow", "Jade Court Arcade"), title),
    el("div", "dash-picker", courseLabel, picker));
  const canvas = el("canvas");
  canvas.setAttribute("aria-hidden", "true");
  const scene = new SealScene(canvas);
  const panelTitle = el("h2");
  const panelCaption = el("p");
  const panel = el("div", "dash-overlay", el("div", "dash-card", panelTitle, panelCaption));
  const stage = el("div", "dash-stage", canvas, panel);

  const progress = el("progress");
  progress.max = 100;
  progress.value = 0;
  progress.setAttribute("aria-label", "Course progress");
  const percent = el("span", "dash-percent");
  percent.setAttribute("aria-hidden", "true");
  const mode = el("span", "dash-mode");
  const attempt = el("span", "dash-attempt");
  const hud = el("div", "dash-hud", mode, el("div", "dash-track", progress, percent), attempt);

  const play = button("Start course", "button primary", () => begin(phase !== "paused"));
  const hold = button("Hold to jump", "button primary dash-hold");
  hold.setAttribute("aria-keyshortcuts", "Space ArrowUp W Enter");
  hold.setAttribute("aria-describedby", "dash-keys");
  const pause = button("Pause", "button secondary", () => pauseRun(true));
  pause.setAttribute("aria-keyshortcuts", "P Escape");
  const next = button("Next course", "button secondary", () => {
    const index = dashCourses.indexOf(run.course);
    if (phase === "cleared" && index + 1 < dashCourses.length) selectCourse(dashCourses[index + 1], true);
  });
  const message = el("p", "dash-message");
  message.setAttribute("role", "status");
  const best = el("span", "dash-best");
  const storage = el("p", "dash-storage");
  storage.setAttribute("role", "status");
  const help = el("p", "dash-help",
    "Hold Space, ↑ or W, the painting, or the action button. Press again at a gold ring to bounce. In flight, release to dive. P or Esc pauses.");
  help.id = "dash-keys";
  const root = el("section", "seal-dash", header, el("div", "dash-board", hud, stage,
    el("div", "dash-dock", play, hold, pause, next),
    el("div", "dash-readout", message, best)), help, storage);
  root.setAttribute("aria-labelledby", title.id);
  main.append(root);

  const paint = () => scene.paint(run, held(), motion.matches || document.documentElement.dataset.reducedMotion === "true");
  const resize = () => { scene.resize(); paint(); };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  motion.addEventListener("change", paint);
  document.addEventListener("court-motion-preference", paint);

  function updateProgress(): void {
    const value = run.progress;
    if (progress.value !== value) progress.value = value;
    text(percent, `${value}%`);
  }

  function render(): void {
    root.dataset.state = phase;
    root.dataset.mode = run.mode;
    const running = phase === "running";
    panel.hidden = running;
    picker.disabled = running;
    hold.hidden = pause.hidden = !running;
    play.hidden = running;
    next.hidden = phase !== "cleared" || run.course === dashCourses.at(-1);
    play.textContent = phase === "cleared" ? "Replay course" : phase === "crashed" ? "Retry"
      : phase === "paused" ? "Continue" : "Start course";
    updateProgress();
    text(mode, run.mode === "cube" ? "Cube" : "Kite");
    text(hold, run.mode === "cube" ? "Hold to jump" : "Hold to climb");
    text(attempt, attempts ? `Attempt ${attempts}` : "Ready");
    const record = records[run.course.id] ?? 0;
    text(best, record === 100 ? "Local best · Cleared" : `Local best · ${record}%`);
    storage.hidden = !blocked;
    text(storage, blocked ? "Browser storage is unavailable. Records last only until you leave or reload." : "");

    text(panelTitle, phase === "crashed" ? "Try the line again" : phase === "cleared" ? "Course cleared!"
      : phase === "paused" ? "Paused" : run.course.name);
    text(panelCaption, phase === "ready" ? run.course.description : phase === "crashed" ? `${run.progress}% of the course`
      : phase === "cleared" ? `${run.course.name} · 100%` : "");
    panelCaption.hidden = phase === "paused";
    text(message, phase === "crashed" && run.end && run.end !== "clear" ? crashes[run.end]
      : phase === "cleared" ? "Course cleared. Replay or pick a course."
      : phase === "paused" ? "Continue when you’re ready."
      : phase === "running" ? (run.mode === "ship" ? "Flight · Hold to climb, release to dive."
        : run.ringUsed ? "Ring bounce! Jump the next ink tooth." : "Jump the ink teeth.")
      : "Runs begin only when you start.");
    paint();
  }

  function selectCourse(course: DashCourse, focus: boolean): void {
    run = new SealRun(course);
    picker.value = course.id;
    attempts = 0;
    phase = "ready";
    render();
    if (focus) play.focus({ preventScroll: true });
  }
  picker.addEventListener("change", () => {
    const course = dashCourses.find(course => course.id === picker.value);
    if (course) selectCourse(course, false);
  });

  function updateHeld(): void { hold.toggleAttribute("data-held", held()); }
  function releasePointer(): void {
    if (!pointer) return;
    const { target, id } = pointer;
    pointer = undefined;
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
    updateHeld();
  }
  function stop(): void {
    cancelAnimationFrame(frame);
    lastTime = undefined;
    keys.clear();
    releasePointer();
    pressed = false;
    run.clearInput();
    updateHeld();
  }

  function pauseRun(focus: boolean): void {
    if (phase !== "running") return;
    phase = "paused";
    stop();
    render();
    if (focus) play.focus({ preventScroll: true });
  }

  function begin(fresh: boolean): void {
    if (phase === "running" || document.hidden) return;
    if (fresh) {
      run = new SealRun(run.course);
      attempts++;
    }
    phase = "running";
    render();
    hold.focus({ preventScroll: true });
    frame = requestAnimationFrame(tick);
  }

  function tick(now: number): void {
    if (phase !== "running") return;
    if (document.hidden) { pauseRun(false); return; }
    const previousMode = run.mode;
    const previousRing = run.ringUsed;
    run.advance(lastTime === undefined ? 0 : (now - lastTime) / 1000, held(), pressed);
    lastTime = now;
    pressed = false;
    if (run.end) {
      phase = run.end === "clear" ? "cleared" : "crashed";
      stop();
      const id = run.course.id;
      if (run.progress > (records[id] ?? 0)) {
        records[id] = run.progress;
        if (!blocked) {
          try {
            const latest = readRecords(localStorage.getItem(storageKey));
            for (const { id } of dashCourses) {
              if ((latest[id] ?? 0) > (records[id] ?? 0)) records[id] = latest[id];
            }
            localStorage.setItem(storageKey, JSON.stringify(records));
          } catch { blocked = true; }
        }
      }
      render();
      play.focus({ preventScroll: true });
      return;
    }
    if (previousMode !== run.mode || previousRing !== run.ringUsed) render();
    else { updateProgress(); paint(); }
    frame = requestAnimationFrame(tick);
  }

  const surfaces: HTMLElement[] = [stage, hold];
  for (const target of surfaces) {
    target.addEventListener("pointerdown", event => {
      if (phase !== "running" || pointer || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      pressed ||= !held();
      pointer = { target, id: event.pointerId };
      target.setPointerCapture(event.pointerId);
      hold.focus({ preventScroll: true });
      updateHeld();
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      target.addEventListener(type, event => {
        if (pointer?.id === event.pointerId) releasePointer();
      });
    }
  }
  hold.addEventListener("click", event => {
    if (phase === "running" && event.detail === 0) pressed = true;
  });
  hold.addEventListener("keydown", event => {
    const key = event.key.toLowerCase();
    if (phase !== "running" || event.altKey || event.ctrlKey || event.metaKey || !flightKeys.has(key)) return;
    event.preventDefault();
    if (event.repeat) return;
    pressed ||= !held();
    keys.add(key);
    updateHeld();
  });
  window.addEventListener("keyup", event => {
    if (keys.delete(event.key.toLowerCase())) updateHeld();
  });
  hold.addEventListener("blur", () => { keys.clear(); updateHeld(); });
  root.addEventListener("keydown", event => {
    if (phase === "running" && !event.altKey && !event.ctrlKey && !event.metaKey &&
        (event.key === "Escape" || event.key.toLowerCase() === "p")) {
      event.preventDefault();
      pauseRun(true);
    }
  });
  document.addEventListener("focusin", event => {
    if (event.target instanceof Node && !root.contains(event.target)) pauseRun(false);
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) pauseRun(false); });
  window.addEventListener("blur", () => pauseRun(false));
  window.addEventListener("pagehide", () => pauseRun(false));
  render();
}
