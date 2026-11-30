import { useEffect } from 'react';

const HEADS = '.screen > .screen-head';

/**
 * Every page's head is pinned at the top on the phone while its page
 * scrolls under it (`mobile.css`). Section bands further down the page stick
 * just under it, so each screen is told how tall its head is
 * (`--pinned-head-h`), whichever page it is and whenever it appears: one
 * watcher for the whole app, rather than a hook every page has to remember.
 */
export function usePinnedHeads(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const root = document.querySelector<HTMLElement>('.app') ?? document.body;
    const watched = new Set<HTMLElement>();
    // To the fraction, from the box itself: a band held under the head sat
    // half a pixel off where it rests when rounded, and moved as the page
    // began to scroll; and a head sliding in is not a head changing size.
    const sizes = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const head = entry.target as HTMLElement;
        const height = entry.borderBoxSize?.[0]?.blockSize ?? head.offsetHeight;
        head.parentElement?.style.setProperty('--pinned-head-h', `${height}px`);
      }
    });
    let frame = 0;
    const scan = () => {
      frame = 0;
      const now = new Set(root.querySelectorAll<HTMLElement>(HEADS));
      for (const head of now) {
        if (!watched.has(head)) {
          watched.add(head);
          sizes.observe(head);
        }
      }
      for (const head of watched) {
        if (!now.has(head)) {
          watched.delete(head);
          sizes.unobserve(head);
        }
      }
    };
    // Pages come and go (a push, a layer, a tab's first visit): look again,
    // once a frame at most, whenever the tree changes.
    const changes = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(scan);
    });
    changes.observe(root, { childList: true, subtree: true });
    scan();
    return () => {
      changes.disconnect();
      sizes.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [on]);
}
