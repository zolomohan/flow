import { useEffect, useRef } from 'react';

/**
 * A page head pinned at the top while its list scrolls under it (the phone's
 * `.pinned-head`). The page is told how tall the head is (`--pinned-head-h`
 * on its `.screen`), so the list's own section bands stick just below it
 * rather than behind it; and how far down its ground the head sits
 * (`--pinned-head-y`), so its paper, and theirs, line up with the page's.
 */
export function usePinnedHead<T extends HTMLElement>(on: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const head = ref.current;
    const screen = head?.closest<HTMLElement>('.screen');
    if (!on || !head || !screen) return;
    /* Where the head sits on the page's ground (a pushed page's card, or
       the screen behind the tabs): its paper is drawn from that same point,
       so the specks run on across it rather than stopping at a flat band. */
    const ground = head.closest<HTMLElement>('.stack-card-inner') ?? head.closest<HTMLElement>('.main');
    const set = () => {
      // To the fraction: rounded, a band held under it sat half a pixel off
      // where it rests, and so moved as the page began to scroll.
      screen.style.setProperty('--pinned-head-h', `${head.getBoundingClientRect().height}px`);
      if (ground) {
        const y = head.getBoundingClientRect().top - ground.getBoundingClientRect().top;
        screen.style.setProperty('--pinned-head-y', `${Math.round(y)}px`);
      }
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(head);
    // Once more after the page has slid in, in case it measured mid-way.
    const later = window.setTimeout(set, 450);
    return () => {
      ro.disconnect();
      window.clearTimeout(later);
      screen.style.removeProperty('--pinned-head-h');
      screen.style.removeProperty('--pinned-head-y');
    };
  }, [on]);
  return ref;
}
