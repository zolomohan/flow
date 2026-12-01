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
 * UIKit can't follow a sheet frame by frame, so the glass goes down the
 * moment the head moves (arriving, dragged, settling, the keyboard lifting
 * it) and comes back once it has held still for one look.
 */
import { useEffect } from 'react';
import { onGlassButton, placeSheetButton, removeGlassButton } from './nativeTabs';

const HEADS = '.sheet > .sheet-head, .select-screen-head, .add-chat-bar';
const IDS = ['sheet-leading', 'sheet-trailing'] as const;
/** On the root while the glass is in charge, so the page's own head buttons
 *  step back (mobile.css). */
const CLASS = 'has-sheet-glass';

interface Slot { el: HTMLElement; symbol: string; prominent?: boolean; disabled?: boolean }

/** The head on top: the last one whose middle is not under anything else. */
function topHead(): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>(HEADS))
    .filter((h) => h.getClientRects().length > 0);
  for (const head of all.reverse()) {
    const r = head.getBoundingClientRect();
    if (r.width < 100 || r.bottom < 0 || r.top > innerHeight) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (hit && head.contains(hit)) return head;
  }
  return null;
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
    trailing = { el: confirm, symbol: 'checkmark', prominent: true, disabled: confirm.disabled };
  } else {
    // A head with its close at the right (the record picker).
    const close = head.querySelector<HTMLElement>(':scope > .icon-btn[aria-label="Close"]');
    if (close) trailing = { el: close, symbol: 'xmark' };
  }
  return { leading, trailing };
}

/** Keeps the glass on the top sheet's head while `on` (the phone, on iOS). */
export function useSheetGlass(on: boolean) {
  useEffect(() => {
    if (!on) return;
    document.documentElement.classList.add(CLASS);
    const last: Record<string, string> = {};
    const els: Record<string, HTMLElement | null> = {};
    let lastRect = '';
    let lastHead: HTMLElement | null = null;

    const put = (id: string, slot: Slot | null, still: boolean) => {
      const r = slot?.el.getBoundingClientRect();
      const spot = slot && r && r.width > 20 && still ? r : null;
      els[id] = spot ? slot!.el : null;
      const key = spot && slot
        ? `${Math.round(spot.left)},${Math.round(spot.top)},${Math.round(spot.width)},${slot.symbol},${slot.prominent},${slot.disabled}`
        : 'none';
      const prev = last[id];
      if (key === prev) return;
      last[id] = key;
      if (spot && slot) {
        placeSheetButton({
          id, symbol: slot.symbol, x: spot.left, y: spot.top, size: spot.width, visible: true,
          prominent: slot.prominent, disabled: slot.disabled,
        });
      } else if (prev !== undefined) {
        placeSheetButton({ id, symbol: slot?.symbol ?? 'xmark', x: 0, y: 0, size: 40, visible: false });
      }
    };

    const tick = () => {
      const head = topHead();
      const r = head?.getBoundingClientRect();
      const rect = r ? `${r.left.toFixed(1)},${r.top.toFixed(1)},${r.width.toFixed(1)}` : '';
      // Still: the same head where it was at the last look, and nothing on
      // its way in or out around it.
      const animating = !!head?.closest('.sheet, .select-screen, .add-chat-carrier')
        ?.getAnimations({ subtree: false }).length;
      const still = !!head && head === lastHead && rect === lastRect && !animating;
      lastHead = head;
      lastRect = rect;
      const { leading, trailing } = head ? slotsOf(head) : { leading: null, trailing: null };
      put('sheet-leading', leading, still);
      put('sheet-trailing', trailing, still);
    };

    tick();
    const every = window.setInterval(tick, 90);
    const off = onGlassButton((id) => {
      if (id === 'sheet-leading' || id === 'sheet-trailing') els[id]?.click();
    });
    return () => {
      window.clearInterval(every);
      off.then((x) => x.unregister()).catch(() => {});
      for (const id of IDS) removeGlassButton(id);
      document.documentElement.classList.remove(CLASS);
    };
  }, [on]);
}
