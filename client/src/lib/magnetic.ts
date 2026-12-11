/**
 * Magnetic icons. While the pointer is over a control, the control gets
 * `--mx` / `--my` in -1..1 (where the pointer sits relative to its centre), and
 * CSS leans the icon that way with the `translate` property while `scale`
 * grows it. The icon stays anchored in its slot; only the lean moves.
 * Fine pointers only: on touch there is no hover to follow.
 */
const MAGNET_TARGETS = ".btn, .nav a, .sidebar__link, .strip__item--link, .brand, .sidebar-promo a";

export function installMagnetic(root: Document = document): () => void {
  const canHover = window.matchMedia("(hover: hover) and (pointer: fine)");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let current: HTMLElement | null = null;
  let frame = 0;
  let last: PointerEvent | null = null;

  const release = (element: HTMLElement) => {
    element.classList.remove("is-magnet");
    element.style.removeProperty("--mx");
    element.style.removeProperty("--my");
  };

  const update = () => {
    frame = 0;
    const event = last;
    if (!event) return;
    const target = (event.target as Element | null)?.closest<HTMLElement>(MAGNET_TARGETS) ?? null;
    if (current && current !== target) release(current);
    current = target;
    if (!target || target.matches(":disabled")) return;
    const rect = target.getBoundingClientRect();
    const mx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    const my = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    target.classList.add("is-magnet");
    target.style.setProperty("--mx", mx.toFixed(3));
    target.style.setProperty("--my", my.toFixed(3));
  };

  const onMove = (event: PointerEvent) => {
    if (!canHover.matches || reduceMotion.matches || event.pointerType !== "mouse") return;
    last = event;
    if (!frame) frame = requestAnimationFrame(update);
  };

  const onLeaveWindow = () => {
    if (current) release(current);
    current = null;
  };

  root.addEventListener("pointermove", onMove, { passive: true });
  root.documentElement.addEventListener("pointerleave", onLeaveWindow);
  return () => {
    root.removeEventListener("pointermove", onMove);
    root.documentElement.removeEventListener("pointerleave", onLeaveWindow);
    if (frame) cancelAnimationFrame(frame);
  };
}
