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
import { backProgress, drawerProgress } from './drawer';
import {
  DOCK_GLASS, GLASS_PICK, GLASS_RESTORE, allowGlassButtons, onGlassButton, placeGlassButton, removeGlassButton,
  type GlassMenuItem, type SegmentLook,
} from './nativeTabs';

const CLASS = 'has-native-glass';
/** The glass this file keeps up across page changes. A route change clears
 *  every other button a page left behind, but must leave these allowed, or
 *  nothing here is ever drawn again after the first page change. */
export const PAGE_GLASS = ['add', 'back', 'more', 'tools', 'switch', ...DOCK_GLASS];
const COVERS = '.stack-overlay, .stack-card, .sheet, .sheet-backdrop, .modal, .nav-scrim, .confirm, .select-screen';

interface Spot { el: HTMLElement; x: number; y: number; size: number }
/** The +, and the menu it opens when it does more than one thing (`AddMenu`). */
interface AddSpot extends Spot { host: HTMLElement | null; menu: GlassMenuItem[] }

export const paneOf = (el: Element) => el.closest<HTMLElement>('.main-scroll, .stack-overlay-inner');

/** How far the page has scrolled `el` from where it sits at the top: nothing
 *  for a button in a page's head, which is pinned and already where it sits
 *  at the top. Adding the scroll back to one of those carried the native
 *  button down the page and then took it away past 200px, as the list
 *  scrolled. */
const scrolledBy = (el: Element) =>
  el.closest('.screen > .screen-head') ? 0 : paneOf(el)?.scrollTop ?? 0;

/** Whether a finger at (x, y) would land on `el`'s page rather than on
 *  something laid over it. A tab that isn't the one on show is still laid
 *  out under it, unpainted, so its buttons are never anyone's. */
export function uncovered(el: HTMLElement, x: number, y: number) {
  if (el.closest('.tab-pane:not(.is-active)')) return false;
  // A page opened over the tabs (from the drawer, or pushed) hides the tab
  // under it whatever a point test says: the Dashboard's switch was read as
  // uncovered through the head of every drawer page.
  if (el.closest('.tab-layer') && document.querySelector('.stack-card.is-top')) return false;
  const hit = document.elementFromPoint(x, y);
  if (!hit) return true;
  const pane = paneOf(el);
  // The same pane, not merely inside it: a page stacked over a list
  // (`StackOverlay`) is drawn inside the list's own `.main-scroll`, so
  // `contains` took the plan open over Planned for Planned itself, and the
  // list's + stayed up over the plan.
  if (pane && paneOf(hit) === pane) return true;
  return !hit.closest(COVERS);
}

function findAdd(): AddSpot | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>('.app.is-tabless .screen-head .btn'))
    // Not `offsetParent`: the + is `position: fixed`, and a fixed element has
    // none, so every one of them looked hidden.
    .filter((b) => b.querySelector(':scope > svg.lucide-plus') && b.getClientRects().length > 0);
  for (const el of all.reverse()) {
    const r = el.getBoundingClientRect();
    if (r.width < 20 || r.bottom < 0 || r.top > innerHeight) continue;
    if (!uncovered(el, r.left + r.width / 2, r.top + r.height / 2)) continue;
    const host = el.closest<HTMLElement>('[data-add-menu]');
    let menu: GlassMenuItem[] = [];
    try {
      menu = host ? JSON.parse(host.dataset.addMenu ?? '[]') : [];
    } catch {
      /* a plain +, then */
    }
    return { el, host, menu, x: r.left, y: r.top, size: r.width };
  }
  return null;
}

function findBack(): Spot | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>('.glass-back'))
    .filter((b) => b.getClientRects().length > 0);
  for (const el of all.reverse()) {
    const r = el.getBoundingClientRect();
    if (r.width < 20) continue;
    // Where it sits with its page at the top: the scroll put back.
    const y = r.top + scrolledBy(el);
    // A page still sliding in (or out) has it somewhere along the way.
    if (r.left < 0 || r.left > 48 || y < 0 || y > 200) continue;
    if (!uncovered(el, r.left + r.width / 2, y + r.height / 2)) continue;
    return { el, x: r.left, y, size: r.width };
  }
  return null;
}

/** A page's ⋯ (`GlassMenu`), at the right of its head: pinned like the back
 *  button, and carrying the menu it opens. */
function findMore(): (Spot & { menu: GlassMenuItem[]; host: HTMLElement; symbol: string; badge: string }) | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>('.glass-menu'))
    .filter((m) => m.getClientRects().length > 0);
  for (const host of all.reverse()) {
    const el = host.querySelector<HTMLElement>('.more-trigger');
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 20) continue;
    const y = r.top + scrolledBy(el);
    if (r.right < innerWidth - 48 || r.right > innerWidth || y < 0 || y > 200) continue;
    if (!uncovered(el, r.left + r.width / 2, y + r.height / 2)) continue;
    let menu: GlassMenuItem[] = [];
    try {
      menu = JSON.parse(host.dataset.glassMenu ?? '[]');
    } catch {
      /* no menu, then: the tap opens the page's own */
    }
    return {
      el, host, menu, symbol: host.dataset.glassSymbol || 'ellipsis', badge: host.dataset.glassBadge ?? '',
      x: r.left, y, size: r.width,
    };
  }
  return null;
}

interface GroupSpot { el: HTMLElement; x: number; y: number; width: number; height: number;
  items: { id: string; symbol: string; on: boolean }[] }

/** A head's capsule of buttons (`.glass-group[data-glass-id]`, the ledger's
 *  search and filters): placed where it is, since its head stays put. */
function findGroup(): GroupSpot | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>('.glass-group[data-glass-id]'))
    .filter((g) => g.getClientRects().length > 0);
  for (const el of all.reverse()) {
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.top < 0 || r.top > 200 || r.right > innerWidth + 1) continue;
    if (!uncovered(el, r.left + r.width / 2, r.top + r.height / 2)) continue;
    // A lit item says so with its symbol's filled-in variant (`data-symbol-on`)
    // in the theme's ink. UIKit's own filled button sets the icon on a grey
    // disc that washes it out, so the capsule never asks for one.
    const items = Array.from(el.querySelectorAll<HTMLElement>('[data-glass-item]')).map((i) => {
      const lit = i.classList.contains('is-on');
      const plain = i.dataset.symbol ?? 'circle';
      return {
        id: i.dataset.glassItem ?? '',
        symbol: lit ? i.dataset.symbolOn ?? plain : plain,
        on: false,
      };
    });
    return { el, x: r.left, y: r.top, width: r.width, height: r.height, items };
  }
  return null;
}

interface SwitchSpot { el: HTMLElement; x: number; y: number; width: number; height: number;
  segments: { id: string; title: string }[]; selected: string; look: SegmentLook }

const paint = typeof document !== 'undefined'
  ? document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  : null;
/** Any colour CSS computes (`rgb()`, `color-mix`'s `color(srgb …)`) as
 *  `#rrggbbaa`, by painting a pixel of it. */
function hexOf(css: string) {
  if (!paint) return '#00000000';
  paint.clearRect(0, 0, 1, 1);
  paint.fillStyle = '#0000';
  paint.fillStyle = css;
  paint.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b, a].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** How the page draws its switch, so UIKit can draw its own the same. */
function lookOf(control: HTMLElement): SegmentLook {
  const s = getComputedStyle(control);
  const lit = control.querySelector<HTMLElement>('.segment.is-active');
  const unlit = control.querySelector<HTMLElement>('.segment:not(.is-active)');
  const pill = lit?.querySelector<HTMLElement>('.segment-pill');
  const ls = lit ? getComputedStyle(lit) : s;
  const us = unlit ? getComputedStyle(unlit) : ls;
  const ps = pill ? getComputedStyle(pill) : null;
  const num = (v: string) => parseFloat(v) || 0;
  return {
    track: hexOf(s.backgroundColor),
    rim: hexOf(s.borderTopColor),
    pill: hexOf(ps?.backgroundColor ?? 'white'),
    ink: hexOf(ls.color),
    dim: hexOf(us.color),
    radius: num(s.borderTopLeftRadius),
    pillRadius: num(ps?.borderTopLeftRadius ?? ls.borderTopLeftRadius),
    inset: num(s.borderTopWidth) + num(s.paddingTop),
    gap: num(s.columnGap),
    size: num(ls.fontSize),
    weight: num(us.fontWeight) || 500,
    litWeight: num(ls.fontWeight) || 600,
  };
}

/** A head's switch of views (`.glass-segmented[data-glass-id]`, the
 *  Dashboard's Wealth and Spending), at the right of its title: drawn by
 *  UIKit as its own segmented control. Gone while the page is moving. */
function findSwitch(): SwitchSpot | null {
  if (backProgress.get() > 0.001 || drawerProgress.get() > 0.001) return null;
  const all = Array.from(document.querySelectorAll<HTMLElement>('.glass-segmented[data-glass-id]'))
    .filter((g) => g.getClientRects().length > 0);
  for (const el of all.reverse()) {
    const control = el.querySelector<HTMLElement>('.segmented') ?? el;
    const r = control.getBoundingClientRect();
    if (r.width < 40 || r.top < 0 || r.top > 200 || r.left < 0 || r.right > innerWidth + 1) continue;
    if (!uncovered(el, r.left + r.width / 2, r.top + r.height / 2)) continue;
    const buttons = Array.from(control.querySelectorAll<HTMLElement>('.segment[data-value]'));
    const segments = buttons.map((b) => ({ id: b.dataset.value ?? '', title: b.textContent?.trim() ?? '' }));
    const selected = buttons.find((b) => b.classList.contains('is-active'))?.dataset.value ?? '';
    return {
      el: control, x: r.left, y: r.top, width: r.width, height: r.height, segments, selected, look: lookOf(control),
    };
  }
  return null;
}

/** Keeps the native buttons over the page's while `on` (the phone, on iOS). */
export function useNativeGlass(on: boolean, routeKey: string) {
  // Set up once for as long as the phone shows the glass, not once per page:
  // tearing everything down on each route change took the back button and
  // the head's switch away and put them back on every page change.
  useEffect(() => {
    if (!on) return;
    let settling = false;
    let settleTimer = 0;
    document.documentElement.classList.add(CLASS);
    allowGlassButtons(PAGE_GLASS);
    const last: Record<string, string> = {};
    let add: AddSpot | null = null;
    let back: Spot | null = null;
    let more: ReturnType<typeof findMore> = null;
    let tools: GroupSpot | null = null;
    let views: SwitchSpot | null = null;
    const show = (id: string, spot: Spot | null, symbol: string, menu?: GlassMenuItem[], badge?: string) => {
      const key = spot
        ? `${Math.round(spot.x)},${Math.round(spot.y)},${Math.round(spot.size)},${symbol},${menu ? JSON.stringify(menu) : ''},${badge ?? ''}`
        : 'none';
      if (key === last[id]) return;
      last[id] = key;
      if (spot) placeGlassButton({ id, symbol, x: spot.x, y: spot.y, size: spot.size, visible: true, menu, badge });
      else removeGlassButton(id);
    };
    const tick = () => {
      add = findAdd();
      const swiping = backProgress.get() > 0.001;
      const found = swiping ? null : findBack();
      // A page sliding in that has a back button of its own keeps the one
      // already up, standing still, as iOS's does; it only goes when the
      // page arriving has none.
      const keep = settling && !found && !swiping && !!last.back && last.back !== 'none'
        && document.querySelector('.glass-back') !== null;
      if (!keep) {
        back = found;
        show('back', back, 'chevron.left');
      }
      show('add', add, 'plus', add?.menu.length ? add.menu : undefined);
      more = backProgress.get() > 0.001 ? null : findMore();
      show('more', more, more?.symbol ?? 'ellipsis', more?.menu.length ? more.menu : undefined, more?.badge);
      tools = findGroup();
      const key = tools
        ? `${Math.round(tools.x)},${Math.round(tools.y)},${Math.round(tools.width)},${JSON.stringify(tools.items)}`
        : 'none';
      if (key !== last.tools) {
        last.tools = key;
        if (tools) {
          placeGlassButton({
            id: 'tools', symbol: '', x: tools.x, y: tools.y, size: tools.height, width: tools.width,
            visible: true, items: tools.items,
          });
        } else removeGlassButton('tools');
      }
      // While a page slides in the switch is not placed at all: placed, it
      // was drawn part way across with the page and again where it landed.
      views = settling ? null : findSwitch();
      const viewsKey = views
        ? `${Math.round(views.x)},${Math.round(views.y)},${Math.round(views.width)},${JSON.stringify(views.segments)},${views.selected},${JSON.stringify(views.look)}`
        : 'none';
      // Slid off with the drawer: left as it is until the drawer is shut.
      const drawerUp = drawerProgress.get() > 0.001 && last.switch === 'hidden';
      if (!drawerUp && viewsKey !== last.switch) {
        last.switch = viewsKey;
        if (views) {
          placeGlassButton({
            id: 'switch', symbol: '', x: views.x, y: views.y, size: views.height, width: views.width,
            visible: true, segments: views.segments, selected: views.selected, look: views.look,
          });
        } else removeGlassButton('switch');
      }
    };
    tick();
    routeChanged.current = () => {
      settling = true;
      if (last.switch !== 'none') {
        last.switch = 'none';
        removeGlassButton('switch');
      }
      window.clearTimeout(settleTimer);
      // Pages slide in over about a third of a second.
      settleTimer = window.setTimeout(() => {
        settling = false;
        tick();
      }, 380);
      tick();
    };
    const every = window.setInterval(tick, 300);
    // A page that changed its head at once (the ledger's search) asks for it.
    window.addEventListener(GLASS_RESTORE, tick);
    // The back swipe takes the button down the moment it starts.
    const unswipe = backProgress.on('change', (v) => {
      if (v > 0.001 && last.back !== 'none') {
        last.back = 'none';
        removeGlassButton('back');
      }
      if (v > 0.001 && last.more !== 'none') {
        last.more = 'none';
        removeGlassButton('more');
      }
      if (v > 0.001 && last.switch !== 'none') {
        last.switch = 'none';
        removeGlassButton('switch');
      }
    });
    // The drawer slides the page aside: the switch slides off with it the
    // moment it starts (UIKit animates it out), and back in once it is home.
    const undrawer = drawerProgress.on('change', (v) => {
      if (v > 0.001 && last.switch !== 'none' && last.switch !== 'hidden') {
        // Hidden, not gone: UIKit still holds it, and shows it again when
        // the drawer's cover lifts. Marked so, the next look round that finds
        // no switch (another page was opened from the drawer) takes it down
        // for good; it was left up over every page opened from the drawer.
        last.switch = 'hidden';
        if (views) {
          placeGlassButton({
            id: 'switch', symbol: '', x: views.x, y: views.y, size: views.height, width: views.width,
            visible: false, segments: views.segments, selected: views.selected, look: views.look,
          });
        } else removeGlassButton('switch');
      } else if (v <= 0.001) tick();
    });
    const off = onGlassButton((id, action) => {
      if (id === 'add') {
        const a = add ?? findAdd();
        if (action != null && a?.host) a.host.dispatchEvent(new CustomEvent(GLASS_PICK, { detail: action }));
        else if (!a?.menu.length) a?.el.click();
      }
      if (id === 'back') {
        const b = findBack() ?? back;
        (b && b.el.isConnected ? b.el : document.querySelector<HTMLElement>('.glass-back'))?.click();
      }
      if (id === 'switch' && action) {
        (views ?? findSwitch())?.el.querySelector<HTMLElement>(`.segment[data-value="${action}"]`)?.click();
      }
      if (id === 'tools' && action) {
        (tools ?? findGroup())?.el
          .querySelector<HTMLElement>(`[data-glass-item="${action}"] button`)?.click();
      }
      if (id === 'more') {
        const m = more ?? findMore();
        if (action != null) m?.host.dispatchEvent(new CustomEvent(GLASS_PICK, { detail: action }));
        else if (!m?.menu.length) m?.el.click();
      }
    });
    return () => {
      routeChanged.current = () => {};
      window.clearTimeout(settleTimer);
      window.clearInterval(every);
      window.removeEventListener(GLASS_RESTORE, tick);
      unswipe();
      undrawer();
      off.then((x) => x.unregister()).catch(() => {});
      removeGlassButton('add');
      removeGlassButton('back');
      removeGlassButton('more');
      removeGlassButton('tools');
      removeGlassButton('switch');
      allowGlassButtons([]);
      document.documentElement.classList.remove(CLASS);
    };
  }, [on]);

  useEffect(() => { routeChanged.current(); }, [routeKey]);
}

/** Told when the page changes, by `useNativeGlass`'s route effect. */
const routeChanged: { current: () => void } = { current: () => {} };
