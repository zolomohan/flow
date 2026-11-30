/**
 * The floating + on a page with no tab bar, drawn by UIKit as real Liquid
 * Glass rather than imitated in CSS.
 *
 * The page keeps its own + (each screen's head has one, floated to the
 * bottom right by mobile.css); it is made invisible and the native button
 * is laid exactly over it. A tap on the native one clicks the page's, so
 * every screen keeps doing what its + already did.
 *
 * It sits still, which is what makes this safe where the native back button
 * wasn't: nothing has to follow a scroll or a swipe. Every half second the
 * page checks where its + is and whether anything covers it (a stacked
 * page, a sheet, the drawer), and only tells UIKit when that changes.
 * Sheets and the drawer also take it down at once through `holdNativeTabs`.
 */
import { useEffect } from 'react';
import { allowGlassButtons, onGlassButton, placeGlassButton, removeGlassButton } from './nativeTabs';

const ID = 'add';
const CLASS = 'has-native-add';

/** The page's own floating +, when one is on screen and nothing covers it. */
function findPlus(): HTMLElement | null {
  const all = Array.from(
    document.querySelectorAll<HTMLElement>('.app.is-tabless .screen-head .btn'),
  ).filter((b) => b.querySelector(':scope > svg.lucide-plus') && b.getClientRects().length > 0);
  // Not `offsetParent`: the + is `position: fixed`, and a fixed element has
  // none, so every one of them looked hidden.
  for (const b of all.reverse()) {
    const r = b.getBoundingClientRect();
    if (r.width < 20 || r.bottom < 0 || r.top > innerHeight) continue;
    // Something laid over it (a page pushed on top, a sheet, the drawer's
    // scrim) is what a finger would hit there instead.
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (hit && hit.closest('.stack-overlay, .stack-card, .sheet, .sheet-backdrop, .modal, .nav-scrim, .confirm')
      && !hit.closest('.main-scroll')?.contains(b)) continue;
    return b;
  }
  return null;
}

/** Keeps the native + over the page's while `on` (a tabless page on iOS). */
export function useNativeAdd(on: boolean, routeKey: string) {
  useEffect(() => {
    if (!on) return;
    document.documentElement.classList.add(CLASS);
    allowGlassButtons([ID]);
    let last = '';
    const tick = () => {
      const b = findPlus();
      if (!b) {
        if (last !== 'none') removeGlassButton(ID);
        last = 'none';
        return;
      }
      const r = b.getBoundingClientRect();
      const key = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}`;
      if (key === last) return;
      last = key;
      placeGlassButton({ id: ID, symbol: 'plus', x: r.left, y: r.top, size: r.width, visible: true });
    };
    tick();
    // Pages slide in over about a third of a second; the + is where it ends
    // up once they settle.
    const settle = window.setTimeout(tick, 380);
    const every = window.setInterval(tick, 500);
    const off = onGlassButton((id) => {
      if (id === ID) findPlus()?.click();
    });
    return () => {
      window.clearTimeout(settle);
      window.clearInterval(every);
      off.then((x) => x.unregister()).catch(() => {});
      removeGlassButton(ID);
      allowGlassButtons([]);
      document.documentElement.classList.remove(CLASS);
    };
  }, [on, routeKey]);
}
