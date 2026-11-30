import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { useIsPresent } from 'motion/react';

/** True inside a page held under the one on top (`PhoneStack`): it keeps
 *  what it had open, but none of it counts as up until it is on top again —
 *  the swipe and the shell answer to the page on screen. */
export const UnderContext = createContext(false);

/**
 * How many pages are stacked over the screen's own page right now: a folder
 * opened from Folders, a holding from a sleeve, a person from Debts. A
 * stacked page is a step in from its tab, so on the phone it takes the whole
 * screen — the shell reads this to put the tab bar down while one is open.
 *
 * Counted, not flagged: a page that opens over another one (a holding over a
 * sleeve) and closes leaves the one beneath still stacked.
 */
let depth = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while any stacked page is open. */
export function useStacked(): boolean {
  return useSyncExternalStore(subscribe, () => depth > 0, () => false);
}

/* How each stacked page goes back, innermost last. A stacked page is drawn
   inside its parent page rather than being a route of its own, so the
   shell's history knows nothing of it: the edge swipe asks here first, and
   steps back one page — the one the page's own back button would — before
   it ever touches the history. */
const backs: { current: () => void }[] = [];

/** Whether back would step off a stacked page rather than the screen's own. */
export function hasStackPage(): boolean {
  return backs.length > 0;
}

/** Steps back off the innermost stacked page. False when none is open. */
export function popStackPage(): boolean {
  const top = backs[backs.length - 1];
  if (!top) return false;
  top.current();
  return true;
}

/** Called by a page that is stacked over another, for as long as it is up.
 *  `onBack` is how it is left; the edge swipe uses it. */
export function useStackPage(wanted = true, onBack?: () => void) {
  const under = useContext(UnderContext);
  /* A page sliding out (its layer closed, the back swipe or button already
     taken) is no longer the page back steps off. Counted until its slide
     ended, it took the next back swipe for itself: the swipe hid the page
     it had carried off, stepped "back" off one already gone, and left that
     page hidden over the tab, the swipe's offset still on the tab under it. */
  const present = useIsPresent();
  const active = wanted && !under && present;
  const handler = useRef(onBack ?? (() => {}));
  handler.current = onBack ?? (() => {});
  useEffect(() => {
    if (!active) return;
    depth += 1;
    const entry = { current: () => handler.current() };
    if (onBack) backs.push(entry);
    emit();
    return () => {
      depth = Math.max(0, depth - 1);
      const at = backs.indexOf(entry);
      if (at >= 0) backs.splice(at, 1);
      emit();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, Boolean(onBack)]);
}

/* Pages drawn as a layer over their list (`StackOverlay`) rather than in its
   place. While one is up the back swipe drags that layer alone, so the page
   that shell would otherwise slide (and show what is under it) stays put. */
let overlays: HTMLElement[] = [];
const overlayListeners = new Set<() => void>();
function subscribeOverlays(listener: () => void) {
  overlayListeners.add(listener);
  return () => {
    overlayListeners.delete(listener);
  };
}
export function registerOverlay(el: HTMLElement) {
  overlays = [...overlays, el];
  overlayListeners.forEach((l) => l());
  return () => {
    overlays = overlays.filter((o) => o !== el);
    overlayListeners.forEach((l) => l());
  };
}
/** True while a page is up as a layer over its list. */
export function useOverlayUp(): boolean {
  return useSyncExternalStore(subscribeOverlays, () => overlays.length > 0, () => false);
}
/** After a back swipe has carried the top layer off the screen: hide it at
 *  once, so nothing of it shows again while it is taken down. */
export function hideTopOverlay(): boolean {
  const top = overlays[overlays.length - 1];
  if (!top) return false;
  top.style.visibility = 'hidden';
  return true;
}

/** After a back swipe has carried the top page off the screen, when what it
 *  uncovered is where back goes: hide it at once and leave the rest as is. */
export function hideTopCard(): boolean {
  const cards = document.querySelectorAll<HTMLElement>('.phone-stack > .stack-card.is-top');
  const top = cards[cards.length - 1];
  if (!top) return false;
  top.style.visibility = 'hidden';
  return true;
}
