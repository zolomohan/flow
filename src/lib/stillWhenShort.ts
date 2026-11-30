/**
 * A page that fits stays still.
 *
 * A phone page reserves room at its foot so its last row clears the tab bar
 * (`::after` on `.main-scroll`, or the screen's own bottom padding inside a
 * stacked layer). That room is counted as content, so a page whose rows all
 * fit above the bar was still a few dozen pixels taller than its pane, and
 * scrolled by that much with nothing to show for it: Settings' list, whose
 * screen fills the pane and then had the spacer added under it.
 *
 * This measures where the page's real content ends. When it ends above the
 * bar, the pane is marked `is-still` and does not scroll at all; as soon as
 * the content grows past the bar, it scrolls again.
 */
import { useEffect, type RefObject } from 'react';

function px(value: string) {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

function settle(pane: HTMLElement) {
  const screen = pane.firstElementChild as HTMLElement | null;
  if (!screen) return;
  const pad = px(getComputedStyle(screen).paddingBottom);
  const after = px(getComputedStyle(pane, '::after').height);
  // What has to stay clear at the foot: the spacer under the page, or,
  // without one, the screen's own bottom padding, which then does that job.
  const reserve = after > 0 ? after : pad;
  // Where the last row ends, measured from the top of the pane's content.
  // From the screen's children, not the screen: a phone screen is at least
  // as tall as its pane, so its own box always reaches the bottom, and the
  // spacer under it then always made the pane scroll by its height.
  const top = pane.getBoundingClientRect().top - pane.scrollTop;
  let contentEnd = 0;
  for (const child of Array.from(screen.children)) {
    const box = child.getBoundingClientRect();
    if (box.height > 0) contentEnd = Math.max(contentEnd, box.bottom - top);
  }
  const still = contentEnd + reserve <= pane.clientHeight + 1;
  if (still && pane.scrollTop > 0) pane.scrollTop = 0;
  pane.classList.toggle('is-still', still);
}

/** Keeps `ref`'s pane from scrolling while its content fits. */
export function useStillWhenShort(ref: RefObject<HTMLElement | null>, on = true) {
  useEffect(() => {
    const pane = ref.current;
    if (!pane || !on) return;
    let raf = 0;
    const check = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => settle(pane));
    };
    const watch = new ResizeObserver(check);
    watch.observe(pane);
    const observeChildren = () => {
      for (const child of Array.from(pane.children)) watch.observe(child);
    };
    observeChildren();
    // A page swapped inside the pane is a new child to watch.
    const swaps = new MutationObserver(() => {
      observeChildren();
      check();
    });
    swaps.observe(pane, { childList: true });
    check();
    return () => {
      cancelAnimationFrame(raf);
      watch.disconnect();
      swaps.disconnect();
      pane.classList.remove('is-still');
    };
  }, [ref, on]);
}
