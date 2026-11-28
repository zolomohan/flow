/**
 * A page one level in that a screen draws in its own place — a folder, a
 * card, a holding, a person, a plan — rather than pushing onto the stack.
 *
 * It opened wherever the list under it had been scrolled to, so a card
 * picked from the bottom of Cards came up halfway down its own page. It now
 * opens at its top, the way a page pushed onto the stack does.
 */

import { useLayoutEffect, useRef } from 'react';

function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let at = el?.parentElement ?? null; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === 'auto' || overflowY === 'scroll') return at;
  }
  return null;
}

/** A ref for the page's root: on opening, its scroller goes to the top. */
export function useOpensAtTop<T extends HTMLElement>(key?: unknown) {
  const root = useRef<T>(null);
  useLayoutEffect(() => {
    const pane = scrollerOf(root.current);
    if (pane) pane.scrollTop = 0;
  }, [key]);
  return root;
}
