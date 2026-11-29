import { createContext, useContext, type ReactNode } from 'react';
import { Icon } from './Icon';

/**
 * A back button at the head of a page, on the title's line. Drawn the way a
 * page's floating + is (`.glass-back` in mobile.css), so the two glass
 * circles on a page are one family.
 */
export function GlassBack({ onBack, label = 'Back' }: { onBack: () => void; label?: string }) {
  return (
    <button type="button" className="glass-back" onClick={onBack} aria-label={label} title={label}>
      <Icon name="chevron-left" size={22} strokeWidth={2.4} />
    </button>
  );
}

/**
 * Where back goes from the page on screen, or null when it has nowhere to go
 * (a tab's own page, or the Mac). Set by the shell, read by `PageTitle`.
 */
export const PageBackContext = createContext<(() => void) | null>(null);

/** The back button for the page on screen, when it has one. */
export function HeadBack() {
  const back = useContext(PageBackContext);
  return back ? <GlassBack onBack={back} /> : null;
}

/**
 * A page's title, with the back button before it on the same line when the
 * page has one: one row, centred on the title, part of the page's own head —
 * so it lines up and scrolls with the title on every page alike.
 */
export function PageTitle({ children }: { children: ReactNode }) {
  return (
    <div className="head-title">
      <HeadBack />
      <h1>{children}</h1>
    </div>
  );
}
