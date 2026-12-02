/**
 * A chat's composer drawn by UIKit in Liquid Glass (`GlassField` in the
 * native-tabs plugin), on iOS. The page keeps its own composer row in the
 * layout, unseen and as tall as the native one, so the conversation above
 * still ends where the field begins; the native field types, sends and
 * rides the keyboard by itself, and tells the page what was typed.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { backProgress, drawerProgress } from './drawer';
import { uncovered } from './nativeGlass';
import {
  focusNativeField, onIOS, onNativeField, placeNativeField, removeNativeField, type FieldItem, type NativeFieldArgs,
} from './nativeTabs';

/** The home indicator's height, read once from the page's own inset. */
let safeBottom: number | null = null;
export function safeAreaBottom() {
  if (safeBottom !== null) return safeBottom;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;bottom:0;height:0;padding-bottom:env(safe-area-inset-bottom,0px);visibility:hidden';
  document.body.appendChild(probe);
  safeBottom = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
  probe.remove();
  return safeBottom;
}

export interface ComposerOptions {
  /** Whether the native field is wanted at all (the phone, on iOS). */
  on: boolean;
  /** The page's own composer, which the field stands over across. */
  anchor: RefObject<HTMLElement | null>;
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onAction: (id: string) => void;
  placeholder?: string;
  enabled?: boolean;
  leading?: FieldItem[];
  trailing?: FieldItem[];
  /** Above the screen's foot with the keyboard down. */
  bottom: number;
  /** Above the keyboard when it is up. */
  lift?: number;
  /** Held down (a panel being dragged, still arriving). */
  hidden?: boolean;
  /** Takes the keyboard once it is up. */
  focus?: boolean;
}

const ID = 'composer';
export const COMPOSER_LINE = 46;

/** Puts the composer up while `on`; answers with whether it is, and how tall
 *  it stands, for the page's own row to keep that room. */
export function useNativeComposer(o: ComposerOptions) {
  const active = o.on && onIOS;
  const [height, setHeight] = useState(COMPOSER_LINE);
  const latest = useRef(o);
  latest.current = o;
  /** The text the field has, as far as the page knows. */
  const known = useRef<string | null>(null);
  const [moving, setMoving] = useState(false);
  const focused = useRef(false);
  const lastKey = useRef('');

  // Out of the way while the page slides: a back swipe, the drawer.
  useEffect(() => {
    if (!active) return;
    const check = () => setMoving(backProgress.get() > 0.001 || drawerProgress.get() > 0.001);
    const a = backProgress.on('change', check);
    const b = drawerProgress.on('change', check);
    return () => {
      a();
      b();
    };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const off = onNativeField((e) => {
      if (e.id !== ID) return;
      const l = latest.current;
      if (e.kind === 'change' && e.value != null) {
        known.current = e.value;
        l.onChange(e.value);
      } else if (e.kind === 'submit') {
        l.onSubmit(e.value ?? l.value);
      } else if (e.kind === 'action' && e.action) {
        l.onAction(e.action);
      } else if (e.kind === 'height' && e.height) {
        setHeight(e.height);
      }
    });
    return () => {
      off.then((x) => x.unregister()).catch(() => {});
      removeNativeField(ID);
      known.current = null;
      focused.current = false;
      lastKey.current = '';
    };
  }, [active]);

  const visible = !o.hidden && !moving;
  /** Whether a sheet or the like is laid over the page's composer row:
   *  UIKit's field sits over everything, so it goes down under one. */
  const covered = () => {
    const el = o.anchor.current;
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return !uncovered(el, r.left + r.width / 2, r.top + r.height / 2);
  };
  const place = useRef<(fromRender: boolean) => void>(() => {});
  place.current = (fromRender) => {
    if (!active) return;
    const el = o.anchor.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // Only a render speaks for the page's text: between a keystroke and the
    // render it causes, `o.value` is a word behind what the field has.
    const sendValue = fromRender && known.current !== o.value;
    if (fromRender) known.current = o.value;
    const focus = !!o.focus && visible && !focused.current;
    if (focus) focused.current = true;
    const args: NativeFieldArgs = {
      id: ID,
      x: r.left,
      width: r.width,
      bottom: o.bottom,
      lift: o.lift ?? 8,
      height: COMPOSER_LINE,
      maxHeight: 140,
      radius: COMPOSER_LINE / 2,
      placeholder: o.placeholder ?? '',
      value: sendValue ? o.value : undefined,
      multiline: true,
      returnKey: 'send',
      leading: o.leading,
      trailing: o.trailing,
      enabled: o.enabled !== false,
      visible: visible && !covered(),
      focus,
    };
    // The page re-renders on every word of an answer; UIKit only hears of
    // a change.
    const key = JSON.stringify({ ...args, value: undefined });
    if (!sendValue && key === lastKey.current) return;
    lastKey.current = key;
    placeNativeField(args);
  };
  useEffect(() => place.current(true));
  /* And again while it is up: the row was measured as the page last
     rendered, which can be part way through its slide in (a transform), and
     nothing renders the page again once the slide ends. Measured then, the
     field stood off to the right of the row until the next keystroke. */
  useEffect(() => {
    if (!active) return;
    const every = window.setInterval(() => place.current(false), 250);
    return () => window.clearInterval(every);
  }, [active]);

  return { active, height };
}

export const focusComposer = () => focusNativeField(ID, true);
export const blurComposer = () => focusNativeField(ID, false);

export interface SearchOptions {
  on: boolean;
  id: string;
  /** Where the field stands: an empty slot in the page's pinned head. */
  slot: RefObject<HTMLElement | null>;
  /** Where the button it grows out of stood. */
  from: () => { x: number; y: number; width: number; height: number } | null;
  /** The button it goes back into. */
  to: () => HTMLElement | null;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  /** Done with it: Return, or the field let go of. */
  onBlur: (value: string) => void;
  onClear: () => void;
}

/** A search field in Liquid Glass that grows out of its button at the top of
 *  a page and goes back into it (the ledger's). Up while `on`; placed where
 *  `slot` is, checked every 300ms as the other glass is, and down while
 *  anything covers it or the page is moving. */
export function useNativeSearch(o: SearchOptions) {
  const active = o.on && onIOS;
  const latest = useRef(o);
  latest.current = o;
  const known = useRef<string | null>(null);
  const lastKey = useRef('');
  const placed = useRef(false);
  const tick = useRef<() => void>(() => {});

  tick.current = () => {
    const l = latest.current;
    const el = l.slot.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const moving = backProgress.get() > 0.001 || drawerProgress.get() > 0.001;
    // UIKit draws the field over the whole web view, so any sheet open over
    // the page (Filters, a transaction) puts it away rather than under it.
    const sheetUp = !!document.querySelector('.sheet');
    const visible = !moving && !sheetUp && r.width > 40 && uncovered(el, r.left + r.width / 2, r.top + r.height / 2);
    const sendValue = known.current !== l.value;
    known.current = l.value;
    let from: { x: number; y: number; width: number; height: number } | null = null;
    const first = !placed.current;
    if (first) {
      const b = l.from();
      if (b && b.width > 0) from = b;
    }
    const args: NativeFieldArgs = {
      id: l.id,
      x: r.left,
      y: r.top,
      width: r.width,
      height: r.height,
      radius: r.height / 2,
      placeholder: l.placeholder,
      value: sendValue ? l.value : undefined,
      multiline: false,
      returnKey: 'search',
      icon: 'magnifyingglass',
      // Always there: the way to put the search away, text or none.
      trailing: [{ id: 'clear', symbol: 'xmark.circle.fill' }],
      visible,
      focus: first && !l.value,
      fromX: from?.x,
      fromY: from?.y,
      fromWidth: from?.width,
      fromHeight: from?.height,
    };
    const key = JSON.stringify({ ...args, focus: false, fromX: 0, fromY: 0, fromWidth: 0, fromHeight: 0 });
    if (!first && key === lastKey.current) return;
    lastKey.current = key;
    placed.current = true;
    placeNativeField(args);
  };

  useEffect(() => {
    if (!active) return;
    const off = onNativeField((e) => {
      const l = latest.current;
      if (e.id !== l.id) return;
      if (e.kind === 'change' && e.value != null) {
        known.current = e.value;
        l.onChange(e.value);
      } else if (e.kind === 'blur') {
        l.onBlur(e.value ?? l.value);
      } else if (e.kind === 'action' && e.action === 'clear') {
        known.current = '';
        l.onClear();
      }
    });
    // After the slot has been laid out.
    const first = window.requestAnimationFrame(() => tick.current());
    const every = window.setInterval(() => tick.current(), 300);
    const a = backProgress.on('change', () => tick.current());
    const b = drawerProgress.on('change', () => tick.current());
    return () => {
      window.cancelAnimationFrame(first);
      window.clearInterval(every);
      a();
      b();
      off.then((x) => x.unregister()).catch(() => {});
      const btn = latest.current.to()?.getBoundingClientRect();
      removeNativeField(
        latest.current.id,
        btn && btn.width > 0 ? { x: btn.left, y: btn.top, width: btn.width, height: btn.height } : undefined,
      );
      placed.current = false;
      known.current = null;
      lastKey.current = '';
    };
  }, [active]);

  // The page's changes (a filter cleared the search) reach the field now.
  useEffect(() => {
    if (active && placed.current) tick.current();
  });

  return active;
}
