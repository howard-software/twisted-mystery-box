import { useLayoutEffect, useRef } from "react";

/**
 * A highlight that slides between the items of its parent. Drop it in as the
 * group's first child: it sits under the item matching `active`, and with
 * `followHover` it also slides to whichever item the pointer is over, then
 * returns when the pointer leaves. Each move stretches it sideways and settles
 * back, so it reads as one blob travelling rather than a box teleporting.
 *
 * It reads state from the DOM (aria-pressed, NavLink's `active` class), so the
 * group's own state handling stays as it is.
 */
export function SlidingHighlight({
  active,
  item,
  followHover = false,
  className = "",
  litClass = "is-lit",
  groupClass,
}: {
  /** Selector for the current item, e.g. `a.active`. */
  active: string;
  /** Selector for any item the highlight may visit. */
  item: string;
  followHover?: boolean;
  className?: string;
  /** Put on whichever item the highlight is under, for text colour. */
  litClass?: string;
  /** Added to the parent once the highlight has measured, so CSS can hand over. */
  groupClass: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const highlight = ref.current;
    const group = highlight?.parentElement;
    if (!highlight || !group) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    let hovered: HTMLElement | null = null;
    let current: HTMLElement | null = null;

    const place = () => {
      const target = hovered ?? group.querySelector<HTMLElement>(active);
      group.querySelectorAll(`.${litClass}`).forEach((node) => node.classList.remove(litClass));
      if (!target) {
        highlight.style.opacity = "0";
        current = null;
        return;
      }
      target.classList.add(litClass);
      const moved = current !== null && current !== target;
      highlight.style.opacity = "1";
      highlight.style.width = `${target.offsetWidth}px`;
      highlight.style.height = `${target.offsetHeight}px`;
      highlight.style.transform = `translate(${target.offsetLeft}px, ${target.offsetTop}px)`;
      group.classList.add(groupClass);
      if (moved && !reduceMotion.matches) {
        // The morph: stretch along the travel, squash across it, settle.
        highlight.animate(
          [{ scale: "1 1" }, { scale: "1.12 0.78", offset: 0.4 }, { scale: "1 1" }],
          { duration: 420, easing: "cubic-bezier(0.34, 1.4, 0.64, 1)" },
        );
      }
      current = target;
    };

    const onOver = (event: PointerEvent) => {
      const target = (event.target as Element | null)?.closest<HTMLElement>(item);
      if (!target || !group.contains(target) || target === hovered) return;
      hovered = target;
      place();
    };
    const onLeave = () => {
      hovered = null;
      place();
    };

    place();
    const changes = new MutationObserver(place);
    changes.observe(group, { attributes: true, subtree: true, attributeFilter: ["aria-pressed", "aria-current"] });
    const resized = new ResizeObserver(place);
    resized.observe(group);
    if (followHover) {
      group.addEventListener("pointerover", onOver);
      group.addEventListener("pointerleave", onLeave);
    }
    return () => {
      changes.disconnect();
      resized.disconnect();
      group.removeEventListener("pointerover", onOver);
      group.removeEventListener("pointerleave", onLeave);
      group.classList.remove(groupClass);
    };
  }, [active, item, followHover, litClass, groupClass]);

  return <span ref={ref} className={`sliding-highlight ${className}`.trim()} aria-hidden />;
}

/** The segmented-tabs flavour: follows aria-pressed, no hover tracking. */
export function SegmentedIndicator() {
  return (
    <SlidingHighlight
      active='button[aria-pressed="true"]'
      item="button"
      className="segmented__indicator"
      groupClass="segmented--sliding"
    />
  );
}
