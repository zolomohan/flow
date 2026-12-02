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
 * With every paired Mac in turn, once its first round has run (pairing
 * starts that one straight away, and it is the one that combines the two
 * books). The Mac never runs this; it listens.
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

/** The Macs to sync with on their own: every one that has synced once.
 *  None on the Mac, which only answers. */
function due(status: WifiStatus) {
  if (!status.auto || status.listening !== null) return [];
  return status.peers.filter((p) => p.lastSync !== null);
}

/** A round with every paired Mac, one after another; quiet when one can't
 *  be reached. The report is the last one that worked. */
export async function autoSync(): Promise<WifiReport | null> {
  if (!isDesktop || running) return running ?? null;
  running = (async () => {
    try {
      const status = await api.wifiStatus();
      const macs = due(status);
      if (macs.length === 0) return null;
      listeners.forEach((f) => f());
      let last: WifiReport | null = null;
      for (const mac of macs) {
        try {
          last = await api.wifiSync(mac.id);
        } catch {
          // Off the network, or that Mac is asleep: the next round tries
          // again, and Settings shows what went wrong.
        }
      }
      return last;
    } catch {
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
