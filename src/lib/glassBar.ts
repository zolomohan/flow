/**
 * Liquid Glass behind the page's pinned head, the way an iOS navigation bar
 * does it: nothing while the page is at its top, and glass that comes in
 * once the page scrolls under the head and goes again at the top.
 *
 * The glass is UIKit's (`set_bar`), laid over the web view, so whatever of
 * the head is still the page's would be under it, blurred. The glass buttons
 * on the head are UIKit's already and sit above the bar. The title is drawn
 * on the glass from a picture the page takes of its own head
 * (`paintHead.ts`), and while the bar is up the page's head hides its title
 * and its paper (`is-under-glass`), so the page scrolls under the glass
 * rather than under paper.
 *
 * The bar is down whenever the page is moving (sliding in, being swiped
 * back, the drawer opening) or covered (a sheet), and comes back up once it
 * is still again, if its page is still scrolled.
 */
import { useEffect } from 'react';
import { backProgress, drawerProgress } from './drawer';
import { paneOf, uncovered } from './nativeGlass';
import { GLASS_RESTORE, glassTint, setGlassBar, type GlassBarArgs } from './nativeTabs';
import { paintRegion } from './paintHead';

const UNDER = 'is-under-glass';
const HEADS = '.app.is-phone .screen > .screen-head';
/**
 * How the bar is drawn, tunable here without rebuilding the app.
 *
 * `clear` or `regular`: a slab of UIKit's Liquid Glass down to `edge` points
 * from the head's foot, square (`radius` 0). Clear is the lighter of the two:
 * the page shows through it far more, and is what Raj settled on in every
 * theme (`styleByTheme` can set one apart), unless Settings → Accessibility
 * asks for Regular (`data-liquid`). Untinted in the light theme; in a dark
 * one tinted with the page's own ground, as the tab bar is (`glassTint`), so
 * it reads as dark glass rather than a pale pane over a dark page.
 *
 * `soft`: not glass but a plain blur (`blur`) washed in the page's own ground
 * (`wash`, its strength), fading out over `fade` points under the head. Tried
 * and turned down: it read as a blur, not Liquid Glass.
 */
type Style = 'clear' | 'regular' | 'soft';
const LOOK: {
  style: Style; styleByTheme: Record<string, Style>; blur: GlassBarArgs['blur']; wash: number; edge: number;
  fade: number; radius: number;
} = {
  style: 'clear', styleByTheme: {},
  blur: 'ultraThin', wash: 0.7, edge: 6, fade: 20, radius: 0,
};

const hexAlpha = (a: number) => Math.round(a * 255).toString(16).padStart(2, '0');

/** What the native bar is told of `LOOK`, with the theme's ground. */
function lookArgs(): GlassBarArgs {
  const ground = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  const known = /^#[0-9a-f]{6}$/i.test(ground);
  const root = document.documentElement;
  const chosen: Style = root.dataset.liquid === 'regular' ? 'regular' : LOOK.style;
  const style = LOOK.styleByTheme[root.dataset.theme ?? ''] ?? chosen;
  const soft = style === 'soft';
  // The soft bar fades from the page's ground; the glass is tinted with it
  // only in a dark theme, as the tab bar's is (`glassTint`).
  const tint = soft ? (known ? `${ground}${hexAlpha(LOOK.wash)}` : '') : glassTint();
  return {
    shown: true,
    style,
    blur: LOOK.blur,
    fade: LOOK.fade,
    radius: LOOK.radius,
    tint,
  };
}
/** What UIKit draws on the head itself, so isn't in its picture. */
const NATIVE = '.glass-back, .glass-menu, .glass-group[data-glass-id], .glass-segmented[data-glass-id]';

const skip = (el: Element) => {
  if (el.matches(NATIVE)) return true;
  // A title stepped aside for a search field (the ledger's): gone, even
  // while it is still fading out, and never on the glass.
  if (el.classList.contains('is-away')) return true;
  // The floating + of a page without a tab bar: UIKit's too, and not on the
  // head's line anyway.
  return el.classList.contains('btn') && !!el.querySelector(':scope > svg.lucide-plus')
    && getComputedStyle(el).position === 'fixed';
};

/** The head of the page on screen, with the pane that scrolls under it, if
 *  the bar may stand behind it now: the page still, nothing over it. */
function findHead(): { head: HTMLElement; pane: HTMLElement } | null {
  if (backProgress.get() > 0.001 || drawerProgress.get() > 0.001) return null;
  const all = Array.from(document.querySelectorAll<HTMLElement>(HEADS))
    .filter((h) => h.getClientRects().length > 0 && !h.closest('.tab-pane:not(.is-active)'));
  for (const head of all.reverse()) {
    const r = head.getBoundingClientRect();
    if (r.width < 40 || r.bottom <= 0 || r.top > 200) continue;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (!uncovered(head, x, y)) continue;
    // A sheet's scrim over the whole screen: the bar goes, and the head
    // shows its own title again under the tint.
    if (document.elementFromPoint(x, y)?.closest('.scrim')) return null;
    // Ask keeps a head of its own, and the ledger opened to pick entries
    // sits on its sheet: neither is pinned under a bar.
    if (head.classList.contains('ask-head') || head.closest('.screen.is-picking')) return null;
    const pane = paneOf(head);
    if (!pane) return null;
    // Sliding in or out: its pane is not yet where it rests.
    const p = pane.getBoundingClientRect();
    if (Math.abs(p.left) > 0.5) return null;
    return { head, pane };
  }
  return null;
}

const scrolled = (pane: HTMLElement) => pane.scrollTop > 0.5;

/** Puts the glass bar up behind the pinned head while its page scrolls
 *  under it, while `on` (the phone, on iOS). */
export function useGlassBar(on: boolean, routeKey: string) {
  useEffect(() => {
    if (!on) return;
    let head: HTMLElement | null = null;
    let pane: HTMLElement | null = null;
    /** Whether the bar should be up, as last decided. */
    let want = false;
    /** Whether UIKit has been told it is. */
    let up = false;
    /** Every decision, so a picture that comes back late acts on nothing. */
    let turn = 0;
    let sentTitle = '';
    let sentBottom = NaN;
    let sentLook = '';
    /** Pictures of heads already taken, by what they showed. */
    const pictures = new Map<string, Promise<string | null>>();

    const boxOf = (h: HTMLElement) => {
      const r = h.getBoundingClientRect();
      return { r, box: new DOMRect(0, r.top - 2, innerWidth, r.height + 4) };
    };
    // Where the head itself stands across the screen too: a head slid aside
    // (the drawer open, a page coming in) is pictured where it is then, and
    // that picture is not the one for the head at rest.
    const keyOf = (h: HTMLElement, box: DOMRect) =>
      [
        h.textContent ?? '',
        // The same words with the title stepped aside are another picture.
        h.querySelector('.is-away') ? 'away' : '',
        h.getBoundingClientRect().left.toFixed(1),
        box.top.toFixed(1), box.width.toFixed(1), box.height.toFixed(1),
        document.documentElement.dataset.theme ?? '',
        document.documentElement.dataset.liquid ?? '',
        matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
      ].join('|');
    const pictureOf = (h: HTMLElement, box: DOMRect, key: string) => {
      let png = pictures.get(key);
      if (!png) {
        png = paintRegion(h, box, {
          skip,
          // The head's own title is hidden while the bar is up: shown again
          // for the moment the picture is taken, which no frame sees.
          prepare: () => {
            const had = h.classList.contains(UNDER);
            if (had) h.classList.remove(UNDER);
            return () => {
              if (had) h.classList.add(UNDER);
            };
          },
        }).catch(() => null);
        pictures.set(key, png);
        if (pictures.size > 16) pictures.delete(pictures.keys().next().value as string);
      }
      return png;
    };

    /** The page's head back as it was, at once. */
    const lift = () => {
      for (const el of Array.from(document.querySelectorAll(`.${UNDER}`))) el.classList.remove(UNDER);
    };

    const lower = (animated: boolean) => {
      turn++;
      want = false;
      lift();
      if (up) {
        up = false;
        void setGlassBar({ shown: false, animated });
      }
    };

    /** Up, or the title and edge brought up to date while it is. */
    const raise = async (h: HTMLElement, animated: boolean) => {
      const mine = ++turn;
      const { r, box } = boxOf(h);
      const key = keyOf(h, box);
      const png = await pictureOf(h, box, key);
      if (mine !== turn) return;
      const bottom = Math.round((r.bottom + LOOK.edge) * 2) / 2;
      const args: GlassBarArgs = { shown: true, animated };
      if (bottom !== sentBottom || !up) args.bottom = bottom;
      const look = lookArgs();
      const lookKey = JSON.stringify(look);
      if (lookKey !== sentLook) Object.assign(args, look, { shown: true, animated });
      if (key !== sentTitle) {
        Object.assign(args, {
          title: png ?? '',
          titleX: box.left, titleY: box.top, titleWidth: box.width, titleHeight: box.height,
          scale: window.devicePixelRatio || 2,
        });
      }
      if (up && args.bottom === undefined && args.title === undefined && lookKey === sentLook) return;
      up = true;
      sentBottom = bottom;
      sentTitle = key;
      sentLook = lookKey;
      await setGlassBar(args);
      if (mine !== turn) return;
      // Only now: the title on the glass is up, over the page's own.
      lift();
      h.classList.add(UNDER);
    };

    /** Puts the bar up or down for what is on screen; answers with the
     *  head that may have a bar now, if any. */
    const decide = (animated = true) => {
      const found = findHead();
      const wanted = !!found && scrolled(found.pane);
      if (!wanted) {
        if (want || up) lower(animated);
        if (found) {
          head = found.head;
          pane = found.pane;
        }
        return found;
      }
      const moved = found.head !== head;
      head = found.head;
      pane = found.pane;
      if (!want || moved) {
        // A different head under a bar already up: its title, at once.
        const swap = moved && up;
        if (swap) lift();
        want = true;
        void raise(found.head, animated && !swap);
      }
      return found;
    };

    /** Every 300ms: what is on screen, and whether its head changed. */
    const tick = () => {
      const found = decide();
      if (want && up && head) {
        const { box } = boxOf(head);
        if (keyOf(head, box) !== sentTitle) void raise(head, true);
      } else if (!want && found) {
        // Taken ahead of time, so the bar's first coming in waits on nothing;
        // only of a head at rest, never one the drawer has slid aside.
        const { box } = boxOf(found.head);
        void pictureOf(found.head, box, keyOf(found.head, box));
      }
    };

    // Scrolling under the head, or back to the top: straight away.
    const onScroll = (e: Event) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (target === pane) {
        if (scrolled(target) === want) return;
      } else if (!target.matches('.main-scroll, .stack-overlay-inner')) return;
      decide();
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });

    // A page pushed, a layer or sheet put up: look again on the next frame,
    // before the page has moved far under a bar that should be down.
    let frame = 0;
    const root = document.querySelector('.app') ?? document.body;
    const changes = new MutationObserver(() => {
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          decide(false);
        });
      }
    });
    changes.observe(root, { childList: true, subtree: true });

    // A back swipe or the drawer moves the page: down the moment it starts.
    const moving = (v: number) => {
      if (v > 0.001) {
        if (want || up) lower(false);
      } else decide();
    };
    const unBack = backProgress.on('change', moving);
    const unDrawer = drawerProgress.on('change', moving);
    const restore = () => decide();
    window.addEventListener(GLASS_RESTORE, restore);

    // A tab arrived on already scrolled has its bar at once, as iOS's own
    // tabs do; a page uncovered by one sliding away brings it in (`settle`).
    decide(false);
    const settle = window.setTimeout(tick, 380);
    const every = window.setInterval(tick, 300);
    return () => {
      window.clearTimeout(settle);
      window.clearInterval(every);
      cancelAnimationFrame(frame);
      changes.disconnect();
      document.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener(GLASS_RESTORE, restore);
      unBack();
      unDrawer();
      turn++;
      lift();
      if (up) void setGlassBar({ shown: false, animated: false });
    };
  }, [on, routeKey]);
}
