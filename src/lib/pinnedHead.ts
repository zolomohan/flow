import { useEffect, useRef } from 'react';

/**
 * A page head pinned at the top while its list scrolls under it (the phone's
 * `.pinned-head`). The page is told how tall the head is (`--pinned-head-h`
 * on its `.screen`), so the list's own section bands stick just below it
 * rather than behind it.
 */
export function usePinnedHead<T extends HTMLElement>(on: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const head = ref.current;
    const screen = head?.closest<HTMLElement>('.screen');
    if (!on || !head || !screen) return;
    const set = () => screen.style.setProperty('--pinned-head-h', `${head.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(head);
    return () => {
      ro.disconnect();
      screen.style.removeProperty('--pinned-head-h');
    };
  }, [on]);
  return ref;
}
