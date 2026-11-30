/**
 * The phone's two floating glass buttons, drawn by UIKit as real Liquid
 * Glass rather than imitated in CSS: the + on a page with no tab bar, and
 * the back button at the head of a page.
 *
 * The page keeps its own buttons, made invisible, and a native one is laid
 * over each; a tap on the native one clicks the page's, so every screen
 * keeps doing what it already did. Neither native button follows the page:
 *
 * - The + sits in its corner, as the page's does.
 * - The back button is pinned where the page's sits with the page scrolled
 *   to the top, the way iOS's own navigation bar keeps it: the title
 *   scrolls away under it. Following the page's scroll is what made the
 *   first native back button lag, so it doesn't.
 *
 * Every 300ms the page checks where its buttons are and whether anything
 * covers them (a page pushed on top, a sheet, the drawer), and only tells
 * UIKit when that changes. While a page is being swiped back, or is sliding
 * in, the back button steps down and comes back once the page settles.
 * Sheets and the drawer take both down at once through `holdNativeTabs`.
 */
import { useEffect } from 'react';
import { backProgress } from './drawer';
import { allowGlassButtons, onGlassButton, placeGlassButton, removeGlassButton } from './nativeTabs';

const CLASS = 'has-native-glass';
const COVERS = '.stack-overlay, .stack-card, .sheet, .sheet-backdrop, .modal, .nav-scrim, .confirm';

interface Spot { el: HTMLElement; x: number; y: number; size: number }

const paneOf = (el: Element) => el.closest<HTMLElement>('.main-scroll, .stack-overlay-inner');

/** Whether a finger at (x, y) would land on `el`'s page rather than on
 *  something laid over it. */
function uncovered(el: HTMLElement, x: number, y: number) {
  const hit = document.elementFromPoint(x, y);
  if (!hit) return true;
  const pane = paneOf(el);
  if (pane?.contains(hit)) return true;
  return !hit.closest(COVERS);
}

function findAdd(): Spot | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>('.app.is-tabless .screen-head .btn'))
    // Not `offsetParent`: the + is `position: fixed`, and a fixed element has
    // none, so every one of them looked hidden.
    .filter((b) => b.querySelector(':scope > svg.lucide-plus') && b.getClientRects().length > 0);
  for (const el of all.reverse()) {
    const r = el.getBoundingClientRect();
    if (r.width < 20 || r.bottom < 0 || r.top > innerHeight) continue;
    if (!uncovered(el, r.left + r.width / 2, r.top + r.height / 2)) continue;
    return { el, x: r.left, y: r.top, size: r.width };
  }
  return null;
}

function findBack(): Spot | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>('.glass-back'))
    .filter((b) => b.getClientRects().length > 0);
  for (const el of all.reverse()) {
    const pane = paneOf(el);
    const r = el.getBoundingClientRect();
    if (r.width < 20) continue;
    // Where it sits with its page at the top: the scroll put back.
    const y = r.top + (pane?.scrollTop ?? 0);
    // A page still sliding in (or out) has it somewhere along the way.
    if (r.left < 0 || r.left > 48 || y < 0 || y > 200) continue;
    if (!uncovered(el, r.left + r.width / 2, y + r.height / 2)) continue;
    return { el, x: r.left, y, size: r.width };
  }
  return null;
}

/** Keeps the native buttons over the page's while `on` (the phone, on iOS). */
export function useNativeGlass(on: boolean, routeKey: string) {
  useEffect(() => {
    if (!on) return;
    document.documentElement.classList.add(CLASS);
    allowGlassButtons(['add', 'back']);
    const last: Record<string, string> = {};
    let add: Spot | null = null;
    let back: Spot | null = null;
    const show = (id: string, spot: Spot | null, symbol: string) => {
      const key = spot ? `${Math.round(spot.x)},${Math.round(spot.y)},${Math.round(spot.size)}` : 'none';
      if (key === last[id]) return;
      last[id] = key;
      if (spot) placeGlassButton({ id, symbol, x: spot.x, y: spot.y, size: spot.size, visible: true });
      else removeGlassButton(id);
    };
    const tick = () => {
      add = findAdd();
      back = backProgress.get() > 0.001 ? null : findBack();
      show('add', add, 'plus');
      show('back', back, 'chevron.left');
    };
    tick();
    // Pages slide in over about a third of a second.
    const settle = window.setTimeout(tick, 380);
    const every = window.setInterval(tick, 300);
    // The back swipe takes the button down the moment it starts.
    const unswipe = backProgress.on('change', (v) => {
      if (v > 0.001 && last.back !== 'none') {
        last.back = 'none';
        removeGlassButton('back');
      }
    });
    const off = onGlassButton((id) => {
      if (id === 'add') (add ?? findAdd())?.el.click();
      if (id === 'back') (back ?? findBack())?.el.click();
    });
    return () => {
      window.clearTimeout(settle);
      window.clearInterval(every);
      unswipe();
      off.then((x) => x.unregister()).catch(() => {});
      removeGlassButton('add');
      removeGlassButton('back');
      allowGlassButtons([]);
      document.documentElement.classList.remove(CLASS);
    };
  }, [on, routeKey]);
}
