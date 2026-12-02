/**
 * Native Liquid Glass buttons in the head of whichever sheet or panel is on
 * top, on the iPhone: every `Sheet` (the transaction, account, debt, plan,
 * holding, template, import and filter sheets and the rest), the full-screen
 * pickers (`Select`'s screen), the record picker and quick chat. One look
 * and one place everywhere: the way out at the left, in plain glass (✕, or
 * ‹ on a page of the sheet, or ⌄ for quick chat drawn tall), and the one
 * thing the sheet confirms at the right as a tick in the accent's prominent
 * glass (or quick chat's pencil, in plain glass).
 *
 * The page's own buttons stay where they are in the head, unseen
 * (`has-sheet-glass` in mobile.css), to be measured and clicked through:
 * a tap on the glass clicks the button under it, so each sheet keeps its
 * own handlers.
 *
 * A sheet's slide in and out is a web animation the page runs on the
 * compositor. The glass rides with it: the moment a slide starts, UIKit is
 * told where the buttons are now, where the slide leaves them and how long
 * it takes on which curve, and moves them the same way. A head moved by
 * anything else (a finger dragging the sheet, the keyboard lifting it) has
 * its glass down until it holds still again.
 */
import { useEffect } from 'react';
import { GLASS_PICK, onGlassButton, placeSheetButton, removeGlassButton, type GlassMenuItem } from './nativeTabs';

const HEADS = '.sheet > .sheet-head, .select-screen-head, .add-chat-bar';
const IDS = ['sheet-leading', 'sheet-trailing', 'sheet-menu'] as const;
/** On the root while the glass is in charge, so the page's own head buttons
 *  step back (mobile.css). */
const CLASS = 'has-sheet-glass';
/** iOS's sheet curve, the one the slides use, for a slide that names none. */
const SHEET_CURVE = [0.32, 0.72, 0, 1];

interface Slot { el: HTMLElement; symbol: string; prominent?: boolean; disabled?: boolean;
  /** A ⋯'s menu, opened by UIKit from the glass; `host` hears the choice. */
  menu?: GlassMenuItem[]; host?: HTMLElement }
interface Slide { anims: Animation[]; dy: number; seconds: number; curve: number[] }

/** The head on top: the last one whose middle is not under anything else. */
function topHead(): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>(HEADS))
    .filter((h) => h.getClientRects().length > 0);
  for (const head of all.reverse()) {
    const r = head.getBoundingClientRect();
    if (r.width < 100 || r.bottom < -innerHeight || r.top > innerHeight * 2) continue;
    // Its middle, or (sliding in from below the screen) its top edge's.
    const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
    const hit = document.elementFromPoint(r.left + r.width / 2, y);
    if (hit && head.contains(hit)) return head;
    if (r.top >= innerHeight - 1) return head; // still below the fold, on its way up
  }
  return null;
}

/** A record sheet's ⋯ beside its tick (`Sheet`'s `menu`). */
function moreOf(head: HTMLElement): Slot | null {
  const host = head.querySelector<HTMLElement>(':scope > .sheet-head-more .glass-menu');
  const el = host?.querySelector<HTMLElement>('.more-trigger');
  if (!host || !el) return null;
  let menu: GlassMenuItem[] = [];
  try { menu = JSON.parse(host.dataset.glassMenu ?? '[]'); } catch { /* the page's own menu, then */ }
  return { el, host, menu, symbol: 'ellipsis' };
}

function slotsOf(head: HTMLElement): { leading: Slot | null; trailing: Slot | null } {
  let leading: Slot | null = null;
  let trailing: Slot | null = null;
  if (head.classList.contains('add-chat-bar')) {
    const close = head.querySelector<HTMLElement>('.add-chat-close');
    if (close) leading = { el: close, symbol: close.getAttribute('aria-label') === 'Shrink' ? 'chevron.down' : 'xmark' };
    const manual = head.querySelector<HTMLElement>('.add-chat-manual:not(.is-spacer)');
    if (manual) trailing = { el: manual, symbol: 'pencil' };
    return { leading, trailing };
  }
  const cancel = head.querySelector<HTMLElement>(':scope > .sheet-head-cancel');
  const back = head.querySelector<HTMLElement>(':scope > .icon-btn[aria-label="Back"]');
  if (cancel) leading = { el: cancel, symbol: 'xmark' };
  else if (back) leading = { el: back, symbol: 'chevron.left' };
  const confirm = head.querySelector<HTMLButtonElement>(
    ':scope > .sheet-head-action > .foot-actions:last-child > .btn-primary',
  );
  if (confirm) {
    // Its own symbol when it says one (`data-glass-symbol`: Your chats' +),
    // in plain glass; else the confirm's tick in the accent.
    const own = confirm.dataset.glassSymbol;
    trailing = own
      ? { el: confirm, symbol: own, disabled: confirm.disabled }
      : { el: confirm, symbol: 'checkmark', prominent: true, disabled: confirm.disabled };
  } else {
    // A head with its close at the right (the record picker).
    const close = head.querySelector<HTMLElement>(':scope > .icon-btn[aria-label="Close"]');
    if (close) trailing = { el: close, symbol: 'xmark' };
  }
  return { leading, trailing };
}

/** `cubic-bezier(a, b, c, d)` as its four numbers. */
function bezier(easing: string | undefined): number[] | null {
  const m = easing?.match(/cubic-bezier\(([^)]+)\)/);
  if (!m) return null;
  const n = m[1].split(',').map((x) => parseFloat(x));
  return n.length === 4 && n.every((x) => Number.isFinite(x)) ? n : null;
}

/** A vertical translate as points, a percentage being of `el`'s height. */
function translateY(transform: string | undefined, el: HTMLElement): number | null {
  if (!transform || transform === 'none') return 0;
  const m = transform.match(/translate(?:Y|3d)\(\s*(?:[^,]+,\s*)?(-?[\d.]+)(px|%)?/);
  if (m) return m[2] === '%' ? (parseFloat(m[1]) / 100) * el.offsetHeight : parseFloat(m[1]);
  try {
    return new DOMMatrix(transform).m42;
  } catch {
    return null;
  }
}

/** Every slide carrying `head` right now, together: each ancestor's running
 *  transform animation (the panel's slide in, the keyboard lifting it, …)
 *  adds how far it still has to go. The time is the longest left, on its
 *  curve. */
function slideOf(head: HTMLElement): Slide | null {
  const anims: Animation[] = [];
  let dy = 0;
  let left = 0;
  let curve = SHEET_CURVE;
  let el: HTMLElement | null = head.parentElement;
  while (el && el !== document.documentElement) {
    for (const anim of el.getAnimations()) {
      if (anim.playState !== 'running') continue;
      const effect = anim.effect as KeyframeEffect | null;
      if (!effect || effect.target !== el) continue;
      const frames = effect.getKeyframes();
      const end = frames[frames.length - 1]?.transform as string | undefined;
      if (end === undefined) continue;
      const to = translateY(end, el);
      const now = translateY(getComputedStyle(el).transform, el);
      if (to === null || now === null) continue;
      const timing = effect.getComputedTiming();
      const remaining = Number(timing.endTime ?? 0) - Number(timing.localTime ?? 0);
      if (!(remaining > 30)) continue;
      anims.push(anim);
      dy += to - now;
      if (remaining > left) {
        left = remaining;
        curve = bezier(effect.getTiming().easing as string) ?? bezier(frames[0]?.easing as string) ?? SHEET_CURVE;
      }
    }
    el = el.parentElement;
  }
  return anims.length ? { anims, dy, seconds: left / 1000, curve } : null;
}

/** Keeps the glass on the top sheet's head while `on` (the phone, on iOS). */
export function useSheetGlass(on: boolean) {
  useEffect(() => {
    if (!on) return;
    document.documentElement.classList.add(CLASS);
    const last: Record<string, string> = {};
    const els: Record<string, HTMLElement | null> = {};
    const hosts: { menu: HTMLElement | null } = { menu: null };
    /** The slides the glass is riding, so a ride is sent once per set. */
    let riding: Animation[] = [];
    const same = (a: Animation[], b: Animation[]) => a.length === b.length && a.every((x, i) => x === b[i]);
    let lastRect = '';
    let lastHead: HTMLElement | null = null;

    const hide = (id: string, symbol = 'xmark') => {
      const prev = last[id];
      els[id] = null;
      if (prev === 'none') return;
      last[id] = 'none';
      if (prev !== undefined) placeSheetButton({ id, symbol, x: 0, y: 0, size: 40, visible: false });
    };

    const put = (
      id: string, slot: Slot | null, still: boolean, slide: Slide | null, fresh: boolean, joining: boolean,
    ) => {
      const r = slot?.el.getBoundingClientRect();
      if (!slot || !r || r.width < 20) return hide(id, slot?.symbol);
      if (slide) {
        // Once per slide: from here to where it leaves the head.
        if (!fresh) return;
        els[id] = slot.el;
        last[id] = `ride:${Math.round(r.left)},${Math.round(r.top + slide.dy)}`;
        placeSheetButton({
          id, symbol: slot.symbol, x: r.left, y: r.top + slide.dy, size: r.width, visible: true,
          prominent: slot.prominent, disabled: slot.disabled, menu: slot.menu,
          // Joining a ride already under way, it goes on from where UIKit
          // has it rather than from this guess at where it should be.
          ...(joining ? {} : { fromX: r.left, fromY: r.top }),
          duration: slide.seconds, curve: slide.curve,
        });
        return;
      }
      if (!still) return hide(id, slot.symbol);
      els[id] = slot.el;
      const key = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${slot.symbol},${slot.prominent},${slot.disabled},${slot.menu ? JSON.stringify(slot.menu) : ''}`;
      // Where a ride already left it, nothing to send but a change of look.
      if (last[id] === `ride:${Math.round(r.left)},${Math.round(r.top)}`) {
        last[id] = key;
        return;
      }
      if (key === last[id]) return;
      last[id] = key;
      placeSheetButton({
        id, symbol: slot.symbol, x: r.left, y: r.top, size: r.width, visible: true,
        prominent: slot.prominent, disabled: slot.disabled, menu: slot.menu,
      });
    };

    const tick = () => {
      const head = topHead();
      if (!head) {
        riding = [];
        lastHead = null;
        lastRect = '';
        for (const id of IDS) hide(id);
        return false;
      }
      const r = head.getBoundingClientRect();
      const rect = `${r.left.toFixed(1)},${r.top.toFixed(1)},${r.width.toFixed(1)}`;
      const slide = slideOf(head);
      // A new slide joining (the keyboard's, after the panel's had begun)
      // sends the glass again, from where it is to where they all end.
      const fresh = !!slide && !same(slide.anims, riding);
      const joining = fresh && riding.length > 0;
      if (slide) riding = slide.anims;
      const still = !slide && head === lastHead && rect === lastRect;
      if (!slide) riding = [];
      lastHead = head;
      lastRect = rect;
      const { leading, trailing } = slotsOf(head);
      put('sheet-leading', leading, still, slide, fresh, joining);
      put('sheet-trailing', trailing, still, slide, fresh, joining);
      const more = head.matches('.sheet > .sheet-head') ? moreOf(head) : null;
      hosts.menu = more?.host ?? null;
      put('sheet-menu', more, still, slide, fresh, joining);
      return true;
    };

    /* Every frame while a sheet is up (a slide has to be caught the frame it
       starts), and otherwise only when the page changes. */
    let frame = 0;
    let quietUntil = 0;
    const loop = () => {
      frame = 0;
      const up = tick();
      if (up || performance.now() < quietUntil) frame = requestAnimationFrame(loop);
    };
    const wake = () => {
      quietUntil = performance.now() + 600;
      if (!frame) frame = requestAnimationFrame(loop);
    };
    const watch = new MutationObserver(wake);
    watch.observe(document.body, { childList: true, subtree: true });
    wake();

    const off = onGlassButton((id, action) => {
      if (id === 'sheet-leading' || id === 'sheet-trailing') els[id]?.click();
      // A choice from the ⋯'s native menu goes to its GlassMenu.
      if (id === 'sheet-menu' && action != null) hosts.menu?.dispatchEvent(new CustomEvent(GLASS_PICK, { detail: action }));
    });
    return () => {
      watch.disconnect();
      if (frame) cancelAnimationFrame(frame);
      off.then((x) => x.unregister()).catch(() => {});
      for (const id of IDS) removeGlassButton(id);
      document.documentElement.classList.remove(CLASS);
    };
  }, [on]);
}
