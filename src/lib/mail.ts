/**
 * Email, checked on its own: as the book opens, as the app comes back to the
 * front, and every quarter of an hour while it stays open. iOS gives an app
 * no dependable time in the background, so there is no other time to look.
 *
 * Only the device that holds the book reads mail; anywhere else, and until a
 * mailbox and a sender are set up, a check answers at once with nothing.
 * See docs/signals.md.
 */
import { useEffect, useRef } from 'react';
import { api, isDesktop } from './api';
import { useStore } from './store';
import type { MailChecked } from './types';

const EVERY_MS = 15 * 60_000;
/** Coming back to the front sooner than this after a check isn't worth another. */
const SOONEST_MS = 5 * 60_000;

let last = 0;
let running = false;
const listeners = new Set<() => void>();

/** Called as a check ends, for Settings to redraw. */
export function onMailCheck(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

/** Looks through the mailboxes. Null when it isn't time, or a look is
 *  already under way; `asked` skips the wait. */
export async function checkMail(asked = false): Promise<MailChecked | null> {
  if (!isDesktop || running || (!asked && Date.now() - last < SOONEST_MS)) return null;
  running = true;
  last = Date.now();
  try {
    return await api.mailCheck();
  } finally {
    running = false;
    listeners.forEach((f) => f());
  }
}

/** Runs the checks while the book is open. Says something only when there is
 *  something to say: a mailbox that can't be reached shows in Settings. */
export function useMail(ready: boolean, openInbox: () => void) {
  const { reload, toast } = useStore();
  const latest = useRef({ reload, toast, openInbox });
  latest.current = { reload, toast, openInbox };

  useEffect(() => {
    if (!ready || !isDesktop) return;
    const look = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const done = await checkMail();
        if (!done?.read) return;
        latest.current.reload();
        if (done.asking) {
          latest.current.toast(
            `${done.asking} ${done.asking === 1 ? 'receipt' : 'receipts'} from email to check`,
            'ok',
            undefined,
            { label: 'Inbox', run: () => latest.current.openInbox() },
          );
        } else if (done.filed) {
          latest.current.toast(`${done.filed} ${done.filed === 1 ? 'receipt' : 'receipts'} filed from email`);
        }
      } catch (err) {
        console.warn('mail', err);
      }
    };
    void look();
    const on = () => void look();
    const timer = window.setInterval(on, EVERY_MS);
    window.addEventListener('focus', on);
    document.addEventListener('visibilitychange', on);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', on);
      document.removeEventListener('visibilitychange', on);
    };
  }, [ready]);
}
