import { AnimatePresence, motion } from 'motion/react';
import { Icon } from './Icon';
import { useStore } from '../lib/store';
import { spring } from '../lib/motion';
import { useEffect, useRef, useState } from 'react';
import { ACCESSORY_CHANGED, onIOS, onNativeToast, setNativeToasts } from '../lib/nativeTabs';

/** A length the shell keeps in a custom property (`--tabs-h`), resolved. */
function measure(css: string): number {
  const host = document.querySelector('.app') ?? document.body;
  const probe = document.createElement('div');
  probe.style.cssText = `position:absolute;visibility:hidden;height:0;width:${css}`;
  host.appendChild(probe);
  const w = probe.getBoundingClientRect().width;
  probe.remove();
  return w;
}

/* What waits in the Inbox has no toast of its own: the Dashboard's Inbox
   button carries the count. */
export function Toasts() {
  const { toasts, dismissToast } = useStore();
  if (onIOS) return <NativeToasts />;
  return (
    <div className="toasts">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout
            className={`toast toast-${toast.tone}`}
            initial={{ opacity: 0, y: 20, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={spring}
          >
            {toast.tone === 'busy' ? (
              <span className="toast-spin" aria-hidden />
            ) : (
              <Icon name={toast.tone === 'ok' ? 'check' : 'alert-circle'} size={15} />
            )}
            <span className="toast-text">{toast.message}</span>
            {toast.action && (
              <button
                className="toast-action"
                onClick={() => {
                  toast.action?.run();
                  dismissToast(toast.id);
                }}
              >
                {toast.action.label}
              </button>
            )}
            {toast.undo && (
              <button
                onClick={() => {
                  toast.undo?.();
                  dismissToast(toast.id);
                }}
              >
                Undo
              </button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/** On the iPhone the toasts are UIKit's, real Liquid Glass capsules over
 *  everything, stacked just above the tab bar (or the home indicator on a
 *  page without one), as wide as the bar's glass. */
function NativeToasts() {
  const { toasts, dismissToast } = useStore();
  const latest = useRef(toasts);
  latest.current = toasts;
  // The tab bar's accessory going up or down moves the foot of the stack.
  const [lift, setLift] = useState(0);
  useEffect(() => {
    const bump = () => setLift((n) => n + 1);
    window.addEventListener(ACCESSORY_CHANGED, bump);
    return () => window.removeEventListener(ACCESSORY_CHANGED, bump);
  }, []);
  useEffect(() => {
    setNativeToasts({
      toasts: toasts.map((t) => ({
        id: String(t.id),
        tone: t.tone,
        message: t.message,
        button: t.action?.label ?? (t.undo ? 'Undo' : undefined),
      })),
      bottom: measure('calc(var(--tabs-h, 0px) + var(--tab-acc-h, 0px))') + 10,
      left: measure('var(--tabs-left, 12px)'),
      width: measure('var(--tabs-w, calc(100vw - 24px))'),
    });
  }, [toasts, lift]);
  useEffect(() => {
    const off = onNativeToast((id) => {
      const toast = latest.current.find((t) => String(t.id) === id);
      if (!toast) return;
      if (toast.action) toast.action.run();
      else toast.undo?.();
      dismissToast(toast.id);
    });
    return () => {
      off.then((x) => x.unregister()).catch(() => {});
      setNativeToasts({ toasts: [], bottom: 0 });
    };
  }, [dismissToast]);
  return null;
}
