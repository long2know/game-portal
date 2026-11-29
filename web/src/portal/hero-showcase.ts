import styles from "./hero-showcase.css?inline";
import { catalogPreview } from "./catalog-art";
import { button, el, text } from "./dom";

const scenes = [
  [null, "Go · slate and shell on kaya"],
  ["mahjong", "Changsha Mahjong · ivory on jade"],
  ["chess", "Chess · ink and ivory"],
  ["minesweeper", "Minesweeper · ceramic garden"],
  ["big-two", "Big Two · cards on baize"],
] as const;
const dwell = 9500;

export function mountShowcase(plate: HTMLElement, dwelled: boolean): void {
  const study = plate.querySelector<HTMLElement>(".hero-study")!;
  const caption = plate.querySelector("figcaption")!;
  const controls = plate.querySelector(".showcase-controls")!;
  const next = controls.querySelector("button")!;
  const previous = button("‹", "button secondary", () => select(-1));
  const toggle = button("Ⅱ", "button secondary", () => { if (!reduced()) paused = !paused; schedule(); });
  previous.setAttribute("aria-label", "Previous showcase scene");
  next.classList.remove("small");
  text(next, "›");
  next.setAttribute("aria-label", "Next showcase scene");
  next.addEventListener("click", () => select(1));
  controls.prepend(previous, toggle);
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Game showcase controls");
  plate.before(el("style", "", styles));
  const status = el("span", "showcase-status");
  status.setAttribute("role", "status");
  caption.before(status);
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const preferences = document.documentElement;
  const reduced = () => motion.matches || preferences.dataset.reducedMotion === "true";
  let index = 0;
  let paused = false;
  let visible = false;
  let hovered = matchMedia("(any-hover: hover)").matches && plate.matches(":hover");
  let timer = 0;

  function move(by: number, announce: boolean): void {
    index = (index + by + scenes.length) % scenes.length;
    const [game, label] = scenes[index];
    if (game) {
      const art = catalogPreview(game, "table");
      art.classList.add("showcase-art");
      study.replaceChildren(art);
    } else study.replaceChildren();
    caption.textContent = label;
    if (announce) text(status, label);
  }

  function schedule(advance = false): void {
    clearTimeout(timer);
    toggle.disabled = reduced();
    text(toggle, paused ? "▶" : "Ⅱ");
    const label = toggle.disabled ? "Showcase rotation off with reduced motion" : paused ? "Resume showcase" : "Pause showcase";
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
    if (paused || toggle.disabled || !visible || document.hidden || !plate.isConnected ||
      hovered || plate.contains(document.activeElement)) return;
    if (advance) move(1, false);
    timer = window.setTimeout(() => schedule(true), dwell);
  }

  function select(step: number): void {
    move(step, true);
    schedule();
  }

  if (!dwelled) move(1, true);
  const refresh = () => schedule();
  new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= .5;
    schedule(dwelled);
    dwelled = false;
  }, { threshold: .5 }).observe(plate);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pagehide", () => clearTimeout(timer));
  window.addEventListener("pageshow", refresh);
  motion.addEventListener("change", refresh);
  new MutationObserver(refresh).observe(preferences, { attributes: true, attributeFilter: ["data-reduced-motion"] });
  plate.addEventListener("pointerenter", event => {
    if (event.pointerType === "touch") return;
    hovered = true;
    refresh();
  });
  plate.addEventListener("pointerleave", event => {
    if (event.pointerType === "touch") return;
    hovered = false;
    refresh();
  });
  plate.addEventListener("focusin", refresh);
  plate.addEventListener("focusout", () => queueMicrotask(refresh));
  refresh();
}
