import { useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent, useTransform } from 'motion/react';
import { backProgress } from '../lib/drawer';
import { UnderContext, registerOverlay } from '../lib/stack';
import { useStillWhenShort } from '../lib/stillWhenShort';

/**
 * A page one level in, drawn as a layer over the list it was opened from
 * rather than in its place: the list stays mounted under it, scrolled where
 * it was, and is what shows as the layer slides in, slides out, or is dragged
 * off by the back swipe. Phone only; elsewhere the page replaces the list.
 */
export function StackOverlay({ open, children }: { open: boolean; children: ReactNode }) {
  // The page keeps its last content while it slides out.
  const last = useRef<ReactNode>(children);
  if (open) last.current = children;
  /* A fresh layer for every opening. Reusing one key let a page opened
     while the last was still leaving take over that leaving layer — hidden
     by the swipe that sent it off — so it never showed. */
  const opened = useRef(0);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) opened.current += 1;
  wasOpen.current = open;
  return (
    <AnimatePresence initial={false}>
      {open && <Layer key={opened.current}>{last.current}</Layer>}
    </AnimatePresence>
  );
}

function Layer({ children }: { children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  const unregister = useRef<(() => void) | null>(null);
  const under = useContext(UnderContext);
  useLayoutEffect(() => {
    if (under) return;
    if (el.current) unregister.current = registerOverlay(el.current);
    return () => {
      unregister.current?.();
      unregister.current = null;
    };
  }, [under]);
  const x = useTransform(backProgress, (v) => v * (window.innerWidth || 1));
  const inner = useRef<HTMLDivElement>(null);
  useStillWhenShort(inner);
  // On its way out it takes no touches: the list under it is live at once.
  const present = useIsPresent();
  useLayoutEffect(() => {
    if (present || !el.current) return;
    el.current.style.pointerEvents = 'none';
    // Ask the glass under it to paint again now rather than lazily later.
    document.querySelectorAll<HTMLElement>('.glass-back').forEach((b) => {
      b.style.opacity = '0.999';
      requestAnimationFrame(() => { b.style.opacity = ''; });
    });
    // Leaving, it is no longer the page the swipe would take back.
    unregister.current?.();
    unregister.current = null;
  }, [present]);
  return (
    <motion.div
      ref={el}
      className="stack-overlay"
      /* `transform` rather than `x`: motion hands a whole transform to the
         browser, which runs it on the compositor (the spring as a `linear()`
         curve), where `x` was stepped from JavaScript on every frame — and
         stalled on the very frames the page arriving is being drawn. Home,
         no transform at all, so what is fixed inside is placed against the
         screen. */
      initial={{ transform: 'translateX(100%)' }}
      animate={{ transform: 'translateX(0%)', transitionEnd: { transform: 'none' } }}
      exit={{ transform: 'translateX(100%)' }}
      transition={{ type: 'spring', stiffness: 420, damping: 42, mass: 0.9 }}
    >
      <motion.div ref={inner} className="stack-overlay-inner" style={{ x }}>
        {children}
      </motion.div>
    </motion.div>
  );
}
