/**
 * Wi-Fi sync on its own, on the phone.
 *
 * The phone always starts a round and the Mac always answers (iOS stops an
 * app's sockets in the background, so the phone can't wait to be called).
 * So it is the phone that decides when: as the app opens or comes back to
 * the front, a few seconds after you change something, and every few
 * minutes while it stays open. Each round is cheap when nothing has
 * changed: a manifest each way and nothing else.
 *
 * Only once a round has worked by hand (Sync now in Settings): before then
 * the two devices may both hold a book, and that is a question for a person,
 * not for a timer. The Mac never runs this; it listens.
 */
import { useEffect } from 'react';
import { api, isDesktop } from './api';
import type { WifiReport, WifiStatus } from './types';

/** After a change, how long to wait for the next one before syncing. */
const AFTER_EDIT_MS = 5_000;
/** How often while the app stays open. */
const EVERY_MS = 3 * 60_000;

let editTimer: number | undefined;
let running: Promise<WifiReport | null> | null = null;
const listeners = new Set<() => void>();

/** Called when a round starts or ends, for Settings to redraw. */
export function onWifiRound(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

function ready(status: WifiStatus) {
  return status.auto && status.listening === null && status.peers.some((p) => p.lastSync !== null);
}

/** One round if this device syncs on its own; quiet when it can't. */
export async function autoSync(): Promise<WifiReport | null> {
  if (!isDesktop || running) return running ?? null;
  running = (async () => {
    try {
      const status = await api.wifiStatus();
      if (!ready(status)) return null;
      listeners.forEach((f) => f());
      return await api.wifiSync();
    } catch {
      // Off the network, or the Mac is asleep: the next round tries again,
      // and Settings shows what went wrong.
      return null;
    } finally {
      running = null;
      listeners.forEach((f) => f());
    }
  })();
  return running;
}

/** Something changed: sync once things go quiet. */
export function nudgeWifiSync() {
  if (!isDesktop) return;
  window.clearTimeout(editTimer);
  editTimer = window.setTimeout(() => void autoSync(), AFTER_EDIT_MS);
}

/** Runs the timers while the book is open. */
export function useWifiAutoSync(open: boolean) {
  useEffect(() => {
    if (!open || !isDesktop) return;
    void autoSync();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void autoSync();
    };
    const every = window.setInterval(() => {
      if (document.visibilityState === 'visible') void autoSync();
    }, EVERY_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(every);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [open]);
}
