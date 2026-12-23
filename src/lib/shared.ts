import { useEffect, useRef } from 'react';
import { api, isDesktop } from './api';
import { attach, newChat, prefill } from './chat';
import { useStore } from './store';
import type { CaptureAsked, SharedItem } from './types';

/** What a capture can read: pictures and PDFs, as themselves. */
const LOGGABLE = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf'];
const loggable = (path: string) => LOGGABLE.includes(path.split('.').pop()?.toLowerCase() ?? '');

/**
 * Takes in what was shared to Flow from other apps while it was away.
 *
 * The share extension only drops files in the App Group folder (see
 * `src-tauri/src/shared.rs`); this picks them up as the book opens and
 * whenever the app comes back to the front, and does what each share asked:
 *
 * - `log`: Claude reads each picture or PDF, or the shared words, as a
 *   capture, the way the Inbox's Attach does. It is posted or waits in the
 *   Inbox, and a toast says which.
 * - `ask`: the files are attached to a new chat in Ask, with whatever was
 *   typed in the sheet waiting in the box, and Ask opens.
 *
 * A share that fails (Claude unreachable is not a failure: it waits in the
 * Inbox; a companion phone that can't log is) stays where it is and is tried
 * again next launch, not on every trip to the front.
 */
export function useSharedInbox(ready: boolean, openAsk: () => void) {
  const { logCapture, logSharedFile, toast, dismissToast } = useStore();
  const busy = useRef(false);
  const tried = useRef(new Set<string>());
  const latest = useRef({ logCapture, logSharedFile, openAsk, toast, dismissToast });
  latest.current = { logCapture, logSharedFile, openAsk, toast, dismissToast };

  useEffect(() => {
    if (!ready || !isDesktop) return;

    const askWith = async (share: SharedItem) => {
      const paths = await api.sharedClaim(share.id);
      newChat();
      if (paths.length) attach(paths);
      const words = [share.note, share.text].map((w) => w.trim()).filter(Boolean).join('\n\n');
      if (words) prefill(words);
      latest.current.openAsk();
    };

    const logIt = async (share: SharedItem) => {
      const files = share.files.filter(loggable);
      // Whether to split it into its line items is Claude's call, unless
      // Split into items was turned on: then it is asked for in words. An
      // account picked in the sheet is the account, whatever the picture says.
      const splitAsk = share.split ? 'Split this bill into its line items.' : '';
      const words = [share.note, share.text, splitAsk]
        .map((w) => w.trim())
        .filter(Boolean)
        .join('\n\n');
      const account = share.account?.trim() || null;
      // Date, Hold for review, Folder and Labels: kept with the capture.
      const asked: CaptureAsked = {
        when: share.when?.trim() || null,
        hold: !!share.hold,
        folderId: share.folderId?.trim() || null,
        labelIds: share.labelIds ?? [],
        source: share.source === 'sms' || share.source === 'watch' ? share.source : null,
      };
      // A spreadsheet or a CSV isn't a capture: it goes to Ask, which reads it.
      if (share.files.length > files.length || (files.length === 0 && !words)) {
        return askWith(share);
      }
      // Said while Claude reads it, in the same toast the outcome then takes
      // the place of, with Review or View on it.
      const reading = latest.current.toast(
        files.length > 1 ? `Reading ${files.length} things you shared…` : 'Reading what you shared…',
        'busy',
      );
      try {
        if (files.length === 0) {
          await latest.current.logCapture(words, null, account, asked);
        } else {
          for (const path of files) await latest.current.logSharedFile(path, words || null, account, asked);
        }
      } finally {
        latest.current.dismissToast(reading);
      }
      await api.sharedDone(share.id);
    };

    const take = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const shares = await api.sharedList();
        for (const share of shares) {
          if (tried.current.has(share.id)) continue;
          tried.current.add(share.id);
          try {
            await (share.intent === 'ask' ? askWith(share) : logIt(share));
          } catch (err) {
            // Already said in a toast by the store; the share stays put.
            console.warn('share', share.id, err);
          }
        }
      } catch (err) {
        console.warn('shares', err);
      } finally {
        busy.current = false;
      }
    };

    void take();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void take();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ready]);
}
