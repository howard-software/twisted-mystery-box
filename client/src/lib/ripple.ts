/**
 * Click ripple for every button-like control. One delegated listener covers
 * the shared Button, raw `.btn` buttons, tabs and nav links alike, so no
 * component has to opt in. The wave starts where the pointer went down.
 */
const RIPPLE_TARGETS = ".btn, .segmented button, .nav a, .sidebar__link, .strip__item--link";

export function installRipple(root: Document = document): () => void {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const onPointerDown = (event: PointerEvent) => {
    if (reduceMotion.matches || event.button !== 0) return;
    const target = (event.target as Element | null)?.closest<HTMLElement>(RIPPLE_TARGETS);
    if (!target || target.matches(":disabled, [aria-disabled='true']")) return;

    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2.2;
    const wave = document.createElement("span");
    wave.className = "ripple";
    wave.style.width = wave.style.height = `${size}px`;
    wave.style.left = `${event.clientX - rect.left - size / 2}px`;
    wave.style.top = `${event.clientY - rect.top - size / 2}px`;
    target.appendChild(wave);
    wave.addEventListener("animationend", () => wave.remove(), { once: true });
  };

  root.addEventListener("pointerdown", onPointerDown);
  return () => root.removeEventListener("pointerdown", onPointerDown);
}
