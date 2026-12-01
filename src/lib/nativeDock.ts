/**
 * The ledger's selection toolbar on the iPhone, drawn by UIKit as real
 * Liquid Glass in the tab bar's place: a capsule with ✕ and the count, a
 * capsule of the changes made most, and ⋯ opening a native menu.
 *
 * The page lays out its own toolbar (`.bulk-bar.is-dock`) and hides it under
 * the native one, as it does every other piece of glass: the native pieces
 * stand where the page's do, and a tap on one does what the page's would.
 * Off iOS the page's own toolbar is what shows.
 *
 * Whether the toolbar is "live" (its page the one on screen, not a tab laid
 * out underneath another or a page pushed over it) is answered for every
 * platform, since it is also what holds the tab bar down.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  GLASS_RESTORE, onGlassButton, onIOS, placeGlassButton, removeGlassButton, type GlassMenuItem,
} from './nativeTabs';

export interface DockTool { id: string; symbol: string }
export interface DockMenuItem extends GlassMenuItem { run: () => void }

const IDS = ['dock-done', 'dock-tools', 'dock-more'] as const;

function liveIn(root: HTMLElement | null) {
  if (!root || root.getClientRects().length === 0) return false;
  if (root.closest('.tab-pane:not(.is-active)')) return false;
  const r = root.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  // A page pushed over the ledger covers it; a sheet doesn't count, since
  // the native glass already steps down under every sheet.
  return !hit?.closest('.stack-overlay, .stack-card') || !!hit.closest('.bulk-bar');
}

export function useNativeDock(args: {
  on: boolean;
  root: RefObject<HTMLElement | null>;
  count: number;
  disabled: boolean;
  tools: DockTool[];
  menu: DockMenuItem[];
  onDone: () => void;
  onTool: (id: string) => void;
}): boolean {
  const latest = useRef(args);
  latest.current = args;
  const [live, setLive] = useState(false);
  const tickNow = useRef<() => void>(() => {});

  useEffect(() => {
    if (!args.on) {
      setLive(false);
      return;
    }
    const last: Record<string, string> = {};
    const take = (id: string) => {
      if (last[id] === 'none') return;
      last[id] = 'none';
      removeGlassButton(id);
    };
    const put = (id: string, key: string, place: () => void) => {
      if (last[id] === key) return;
      last[id] = key;
      place();
    };
    const tick = () => {
      const a = latest.current;
      const root = a.root.current;
      const isLive = liveIn(root);
      setLive(isLive);
      if (!onIOS) return;
      if (!isLive || !root) return IDS.forEach(take);
      const box = (sel: string) => root.querySelector<HTMLElement>(sel)?.getBoundingClientRect() ?? null;
      const done = box('.dock-done');
      const tools = box('.dock-tools');
      const more = box('.dock-more-trigger');
      const at = (r: DOMRect) => `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
      if (done) {
        put('dock-done', `${at(done)}|${a.count}|${a.disabled}`, () =>
          placeGlassButton({
            id: 'dock-done', symbol: 'xmark', title: a.count.toLocaleString('en-IN'),
            x: done.left, y: done.top, size: done.height, width: done.width, visible: true, disabled: a.disabled,
          }));
      } else take('dock-done');
      if (tools && a.tools.length) {
        put('dock-tools', `${at(tools)}|${a.tools.map((t) => t.id).join()}`, () =>
          placeGlassButton({
            id: 'dock-tools', symbol: '', x: tools.left, y: tools.top, size: tools.height, width: tools.width,
            visible: true, items: a.tools.map((t) => ({ id: t.id, symbol: t.symbol, on: false })),
          }));
      } else take('dock-tools');
      const menu = a.menu.map(({ id, title, symbol, destructive }) => ({ id, title, symbol, destructive }));
      if (more && menu.length) {
        put('dock-more', `${at(more)}|${a.disabled}|${JSON.stringify(menu)}`, () =>
          placeGlassButton({
            id: 'dock-more', symbol: 'ellipsis', x: more.left, y: more.top, size: more.height,
            visible: true, menu, disabled: a.disabled,
          }));
      } else take('dock-more');
    };
    tickNow.current = tick;
    tick();
    const soon = window.setTimeout(tick, 60);
    const every = window.setInterval(tick, 300);
    // A cover lifting, or the route's glass coming back: measure again.
    const restore = () => {
      for (const id of IDS) delete last[id];
      tick();
    };
    window.addEventListener(GLASS_RESTORE, restore);
    const off = onIOS
      ? onGlassButton((id, action) => {
          const a = latest.current;
          if (id === 'dock-done') a.onDone();
          else if (id === 'dock-tools' && action) a.onTool(action);
          else if (id === 'dock-more' && action) a.menu.find((m) => m.id === action)?.run();
        })
      : null;
    return () => {
      window.clearTimeout(soon);
      window.clearInterval(every);
      window.removeEventListener(GLASS_RESTORE, restore);
      off?.then((x) => x.unregister()).catch(() => {});
      tickNow.current = () => {};
      if (onIOS) IDS.forEach(removeGlassButton);
    };
  }, [args.on]);

  // A change of count, menu or tools is drawn now, not on the next look round.
  const menuKey = args.menu.map((m) => `${m.id}:${m.title}`).join();
  const toolKey = args.tools.map((t) => t.id).join();
  useEffect(() => {
    if (args.on) tickNow.current();
  }, [args.on, args.count, args.disabled, menuKey, toolKey]);

  return live;
}
