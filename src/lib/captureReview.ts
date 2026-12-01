/**
 * Whether the capture review panel is up, shared by what opens it (the
 * persistent "to review" toast) and the panel itself (`CaptureReview`).
 */
import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();

export function setCaptureReviewOpen(next: boolean) {
  if (open === next) return;
  open = next;
  for (const l of listeners) l();
}

export function useCaptureReviewOpen() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
  );
}
