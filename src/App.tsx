import { useSheetGlass } from './lib/sheetGlass';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type MutableRefObject, type ReactNode,
} from 'react';
import type { CSSProperties } from 'react';
import {
  AnimatePresence, motion, useIsPresent, useMotionValue, useTransform,
  type MotionValue, type Transition, type Variants,
} from 'motion/react';
import { INVESTMENT_TABS, Sidebar, isInvestmentRoute, type Route } from './components/Sidebar';
import { MoreSheet, PhoneDrawer, TabBar } from './components/MobileChrome';
import {
  backFade, backProgress, bindDrawerLayer, drawerOut, useDrawer,
} from './lib/drawer';
import {
  NATIVE_TAB_ROUTES, allowGlassButtons, nativeTabsExpected, holdNativeTabs, onNativeAdd, onNativeAddLong, onNativeTab, selectNativeTab,
  showNativeTabs,
  type NativeTab,
} from './lib/nativeTabs';
import { api, isDesktop } from './lib/api';
import { listen } from '@tauri-apps/api/event';
import { newChat } from './lib/chat';
import { CommandPalette } from './components/CommandPalette';
import {
  TransactionSheet, type SplitFocus, type TxDraft,
} from './components/TransactionSheet';
import { AccountSheet } from './components/AccountSheet';
import { DebtSheet, DebtPaymentSheet, type DebtMovement } from './components/DebtSheet';
import { HoldingSheet, LotSheet } from './components/HoldingSheet';
import { PlanSheet, type PlanDraft } from './components/PlanSheet';
import { PlanLinkSheet } from './components/PlanLinkSheet';
import { Toasts } from './components/Toasts';
import { Button, Empty } from './components/ui';
import { Overview } from './screens/Overview';
import { Transactions } from './screens/Transactions';
import { CaptureReview, Siri } from './screens/Siri';
import { Ask } from './screens/Ask';
import { Planned } from './screens/Planned';
import { Accounts } from './screens/Accounts';
import { Cards } from './screens/Cards';
import { Taxes } from './screens/Taxes';
import { Debts } from './screens/Debts';
import type { DebtPerson } from './lib/debts';
import { Investments } from './screens/Investments';
import { Portfolio } from './screens/Portfolio';
import { AddChat } from './components/AddChat';
import { Categories } from './screens/Categories';
import { Folders } from './screens/Folders';
import { Labels } from './screens/Labels';
import { Templates } from './screens/Templates';
import { Settings } from './screens/Settings';
import { TransactionDetail } from './screens/TransactionDetail';
import { StoreProvider, useStore } from './lib/store';
import { useMail } from './lib/mail';
import { useSharedInbox } from './lib/shared';
import { PHONE, usePhone } from './lib/media';
import { UnderContext, popStackPage, useOverlayUp, useStacked } from './lib/stack';
import { PageBackContext } from './components/GlassBack';
import { KEYBOARD_RIDE, rideKeyboard, screenVariants } from './lib/motion';
import { useStillWhenShort } from './lib/stillWhenShort';
import { useNativeGlass, PAGE_GLASS } from './lib/nativeGlass';
import { usePinnedHeads } from './lib/pinnedHead';
import { useGlassBar } from './lib/glassBar';
import type {
  Account,
  Capture,
  Debt,
  DebtPayment,
  DebtDirection,
  Holding,
  HoldingKind,
  InvestmentTab,
  InvestmentLot,
  Plan,
  Transaction,
  TxKind,
  TxTemplate,
} from './lib/types';

/** Whether a route has the tab bar: a tab's own page, or one of the three
 *  sleeves the Investments tab opens onto. */
/* Only a tab's own page shows the tab bar. The Investments tab's sleeves
   (funds, gold, deposits) are pages stacked over it, as a holding is over
   them, and take the whole screen like any other page a step in. */
const tabRoute = (route: Route) => NATIVE_TAB_ROUTES.has(route);

const ROUTE_KEYS: Route[] = [
  'overview',
  'transactions',
  'siri',
  'planned',
  'accounts',
  'cards',
  'taxes',
  'debts',
  'funds',
  'settings',
];

/** How far back the trail is kept. Long enough that nobody reaches the end
    of it in a session, short enough that nothing grows without bound. */
const HISTORY_MAX = 60;

/** One stop on the trail. The id is what tells two visits to the same screen
 *  apart, so each keeps its own place on the page. */
interface Stop {
  id: number;
  route: Route;
}

/**
 * Where you have been, and where you were before you came back. The trail is
 * a list of screens with a finger on the one being looked at: going somewhere
 * new cuts off whatever was ahead, which is what forward means once you have
 * taken a different turn.
 *
 * It also remembers how far down each stop was read. Coming back to a ledger
 * you were halfway through and being handed the top of it is the app losing
 * your place, not you.
 */
type Move = 'push' | 'back' | 'swipe';

function useHistory(initial: Route) {
  const seq = useRef(0);
  const [trail, setTrail] = useState<{ stack: Stop[]; at: number }>(() => ({
    stack: [{ id: 0, route: initial }],
    at: 0,
  }));
  // Where each stop was scrolled to, by its id. A ref rather than state: it
  // changes as you scroll away from a screen, and nothing on screen depends
  // on it until you come back to one.
  const marks = useRef(new Map<number, number>());
  /* How the last move was made, which is how the phone animates it: a page
     pushed comes in from the right, one gone back to is uncovered from
     under it, and one already dragged off by the back swipe just goes. */
  const move = useRef<Move>('push');

  const navigate = useCallback((next: Route) => {
    move.current = 'push';
    setTrail((t) => {
      if (t.stack[t.at].route === next) return t;
      const stack = [...t.stack.slice(0, t.at + 1), { id: ++seq.current, route: next }];
      const trimmed = stack.slice(-HISTORY_MAX);
      // What was ahead is gone, and so is the far end of a trail this long.
      // Their places go with them rather than sitting in the map forever.
      const kept = new Set(trimmed.map((stop) => stop.id));
      for (const stop of t.stack) {
        if (!kept.has(stop.id)) marks.current.delete(stop.id);
      }
      return { stack: trimmed, at: trimmed.length - 1 };
    });
  }, []);

  const back = useCallback(() => {
    move.current = 'back';
    setTrail((t) => (t.at > 0 ? { ...t, at: t.at - 1 } : t));
  }, []);

  /** Back, by the edge swipe: the page is already off the screen. */
  const swipedBack = useCallback(() => {
    move.current = 'swipe';
    setTrail((t) => (t.at > 0 ? { ...t, at: t.at - 1 } : t));
  }, []);

  const forward = useCallback(() => {
    move.current = 'push';
    setTrail((t) => (t.at < t.stack.length - 1 ? { ...t, at: t.at + 1 } : t));
  }, []);

  const stop = trail.stack[trail.at];
  return {
    route: stop.route,
    stop: stop.id,
    /** The stop back would go to, if there is one. */
    prev: trail.at > 0 ? trail.stack[trail.at - 1] : null,
    marks,
    navigate,
    back,
    swipedBack,
    forward,
    move: move.current,
    canBack: trail.at > 0,
    canForward: trail.at < trail.stack.length - 1,
  };
}

/** How long to keep asking for an offset a screen cannot reach yet. */
const RESTORE_FRAMES = 60;

/**
 * The page itself: one scrolling box per stop on the trail, which puts back
 * the place that stop was left at and hands it back on the way out.
 *
 * A screen fills in as its reads come back, so the box is usually shorter
 * when it mounts than it will be a moment later — asking once would land you
 * partway down, or at the bottom of a page that had nothing in it yet. So the
 * offset is asked for again each frame until the page is long enough to hold
 * it, and given up on if it never is.
 */
/** How far the grain moves for each pixel the page does. */
const GROUND_DRIFT = 0.35;

/** The phone's page on show: the top card if one is pushed, else the tab's. */
function currentPage(shell: HTMLElement): HTMLElement | null {
  const cards = shell.querySelectorAll<HTMLElement>('.phone-stack .stack-card .main-scroll');
  return cards[cards.length - 1] ?? shell.querySelector<HTMLElement>('.phone-stack .tab-pane.is-active .main-scroll');
}

/** Tells the grain how far the page on show can scroll (`--ground-max`). */
function measureGround(shell: HTMLElement) {
  const node = currentPage(shell);
  if (!node || !node.clientHeight) return;
  shell.style.setProperty('--ground-max', `${Math.max(0, node.scrollHeight - node.clientHeight)}px`);
}

function ScrollPane({
  stop, marks, children, still,
}: {
  stop: number;
  marks: MutableRefObject<Map<number, number>>;
  children: ReactNode;
  /** Moved by whatever holds it rather than animating in on its own. */
  still?: boolean;
}) {
  const pane = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = pane.current;
    if (!node) return;
    const want = marks.current.get(stop) ?? 0;
    let frame = 0;
    let raf = 0;
    const settle = () => {
      if (!pane.current) return;
      pane.current.scrollTop = want;
      // Short of it because the page is still short: ask again next frame.
      if (pane.current.scrollTop < want - 0.5 && frame++ < RESTORE_FRAMES) {
        raf = requestAnimationFrame(settle);
      }
    };
    settle();
    return () => {
      cancelAnimationFrame(raf);
      // On the way out — after the screen has animated away, since that is
      // when React lets go of it — remember where it was left.
      marks.current.set(stop, node.scrollTop);
    };
  }, [stop, marks]);

  /* The paper's grain is painted on the shell, behind the page. It follows
     the page as it scrolls, but at a fraction of the speed, so the ground
     reads as a layer further back. Written straight to a custom property on
     the shell, once a frame at most: a re-render per scroll event would be
     the whole page redrawn to move a texture. */
  /* Not on a phone. iOS scrolls on the compositor, a frame or more ahead of
     anything JavaScript hears about it, so a texture moved from here trails
     the page and is still settling after the thumb has stopped. There the
     drift is a scroll-driven animation (`mobile.css`), and all it needs from
     here is how far the page can scroll — told when the page changes size,
     never per scroll. */
  const phone = usePhone();
  // A page whose rows all fit above the tab bar doesn't scroll at all.
  useStillWhenShort(pane, phone);
  useEffect(() => {
    const node = pane.current;
    const shell = node?.closest<HTMLElement>('.app');
    if (!node || !shell || !phone) return;
    // Only the page on top speaks for the grain: the tabs underneath stay
    // laid out (see `.tab-pane` in mobile.css) and would otherwise talk over it.
    const measure = () => {
      if (node === currentPage(shell)) measureGround(shell);
    };
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    for (const child of Array.from(node.children)) watch.observe(child);
    measure();
    return () => watch.disconnect();
  }, [phone]);
  useEffect(() => {
    const node = pane.current;
    const shell = node?.closest<HTMLElement>('.app');
    if (!node || !shell || phone) return;
    let raf = 0;
    const paint = () => {
      raf = 0;
      shell.style.setProperty('--ground-y', `${-node.scrollTop * GROUND_DRIFT}px`);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(paint);
    };
    paint();
    node.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      node.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
    };
  }, [phone]);

  return (
    <motion.div
      ref={pane}
      variants={still ? undefined : screenVariants}
      initial={still ? undefined : 'initial'}
      animate={still ? undefined : 'animate'}
      exit={still ? undefined : 'exit'}
      className="main-scroll"
    >
      {children}
    </motion.div>
  );
}

/* How long the splash stays: 140ms before the first stroke, 1150ms writing,
   then a beat to read it. Kept in step with the keyframes in index.html. */
const SPLASH_MS = 1850;
const SPLASH_EXIT_MS = 420;

function Shell() {
  const { ready, fatal, accounts, toast } = useStore();
  const {
    route, stop, prev, marks, move, navigate: setRoute, back, swipedBack, forward, canBack, canForward,
  } = useHistory('overview');
  // Receipts, screenshots and statements shared to Flow from other apps.
  // On the phone, Ask is the quick chat, carried on with what was shared.
  useSharedInbox(ready, () => (phone ? openChatAsIs() : setRoute('ask')));
  // Receipts and bank alerts out of the mailboxes added in Settings.
  useMail(ready, () => setRoute('siri'));
  // Flow dev looks just like the real one, so it says which it is.
  const [dev, setDev] = useState(false);
  useEffect(() => {
    if (isDesktop) void api.isDev().then(setDev, () => {});
  }, []);
  // A toast's Review button opens one capture (`CaptureReview`, mounted
  // below), over whatever page is up.
  const { viewTransaction, setViewTransaction } = useStore();
  /* The tab under the pages pushed over it on the phone: the last one shown.
     Back from a page lands on it whenever the trail goes back to it. */
  const lastTabRef = useRef<Route>('overview');
  if (NATIVE_TAB_ROUTES.has(route)) lastTabRef.current = route;
  const lastTab = lastTabRef.current;
  // Which shell is drawing: a sidebar down the side, or a bar top and bottom.
  const phone = usePhone();
  const [moreOpen, setMoreOpen] = useState(false);

  /* On iOS the tab bar is UIKit's (see `lib/nativeTabs`), and this is the
     height it covers once it is up; null while it is not, and always on the
     Mac or in a browser, where the page draws its own. */
  const [nativeTabsH, setNativeTabsH] = useState<number | null>(null);
  /* The phone's sidebar: every destination without a tab, lying under the
     screen. A swipe right from anywhere slides the screen off it; a swipe
     from the very edge is back instead, when there is somewhere to go back
     to. See `lib/drawer`. */
  const shellRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const stackedEarly = useStacked();
  const { open: drawerOpen, setOpen: setDrawer } = useDrawer({
    page: mainRef,
    enabled: phone,
    // Every page stacked over a tab can be swiped back off it; a tab's own
    // page is the bottom of its stack and has nothing to go back to. With
    // nothing behind it in the trail, back is where it would have come from.
    // A page stacked inside the one on screen (a holding over its sleeve, a
    // card over Cards) goes back to that page first, as its back button does.
    canBack: !NATIVE_TAB_ROUTES.has(route) || stackedEarly,
    /* Whether what the swipe has been uncovering is where back goes: the
       page before this one held under it, or the tab it was opened over.
       Then the swipe just ends there, with no fade across the hand-over. */
    seamless:
      canBack && prev !== null && (!NATIVE_TAB_ROUTES.has(prev.route) || prev.route === lastTab),
    onBack: () => {
      if (popStackPage()) return;
      if (canBack) swipedBack();
      else setRoute(isInvestmentRoute(route) ? 'investments' : 'overview');
    },
    // The drawer opens from every tab's own page (Dashboard, Assets, Cards,
    // the Ledger), as on the Dashboard; a page stacked over a tab, or one
    // from the drawer, has back there instead. A ledger row's own sideways
    // swipe still wins (`data-no-swipe` on SwipeRow).
    canOpen: NATIVE_TAB_ROUTES.has(route) && !stackedEarly,
  });
  /* Pages reached through the drawer are a step aside from the tabs, not a
     tab of their own: they take the whole screen, and back (the edge swipe)
     is the way out. */
  // So is any page stacked over a tab's own (a holding, a folder, a person).
  const stacked = useStacked();
  const tabless = phone && (!tabRoute(route) || stacked);
  const pageBack = useMemo(
    () => (phone && tabless && !stacked
      ? () => (canBack ? back() : setRoute(isInvestmentRoute(route) ? 'investments' : 'overview'))
      : null),
    [phone, tabless, stacked, canBack, back, setRoute, route],
  );
  /* The screen rides right off the panel, rounding the edge it leaves by.
     `lib/drawer` moves it, and rounds it, straight on the element: the slide
     runs on the compositor, and nothing of it renders the shell again. */
  // After every render, since the shell is not there yet on the first one.
  useLayoutEffect(() => {
    bindDrawerLayer('screen', phone ? mainRef.current : null);
  });
  useEffect(() => () => bindDrawerLayer('screen', null), []);
  // The page inside follows a back swipe off the right edge.
  const pageX = useTransform(backProgress, (v) => v * (mainRef.current?.clientWidth || window.innerWidth));
  /* The phone's +: a chat panel rather than the form (see `AddChat`). The
     tab bar steps away while it is up, half or full. */
  const [addChat, setAddChat] = useState(false);
  /* The ledger's picked rows, when the panel was opened to ask about them
     rather than by the +: the same panel, about these. */
  const [chatAbout, setChatAbout] = useState<{ ids: string[]; known: Transaction[] } | null>(null);
  /* A capture from the Inbox, when the panel was opened to review it with
     Claude: what it read, why it is waiting, and room to say more. */
  const [chatReview, setChatReview] = useState<Capture | null>(null);
  /* Opened on the chat as it stands (something shared to Flow, rows the
     ledger brought over) rather than a new one. */
  const [chatResume, setChatResume] = useState(false);
  const openChatAsIs = () => {
    setChatAbout(null);
    setChatReview(null);
    setChatResume(true);
    setAddChat(true);
  };
  const { captures, discussCapture, setDiscussCapture, setEditCapture } = useStore();
  useEffect(() => {
    if (!discussCapture) return;
    setDiscussCapture(null);
    const capture = captures.find((c) => c.id === discussCapture);
    if (!capture) return;
    setChatAbout(null);
    setChatReview(capture);
    setAddChat(true);
  }, [discussCapture, setDiscussCapture, captures]);
  // Whether it is on its way out, which gives the tab bar back at once.
  const [addChatLeaving, setAddChatLeaving] = useState(false);
  const addChatUp = addChat && !addChatLeaving;
  useEffect(() => {
    if (!addChat) {
      setAddChatLeaving(false);
      setChatAbout(null);
      setChatReview(null);
      setChatResume(false);
    }
  }, [addChat]);
  /* Opened to somewhere: the Lock Screen's Log an expense (`flowapp://quick`)
     opens quick chat, ready to say or type it. Asked on coming forward, which
     covers a cold launch, and on the link event while already open. */
  useEffect(() => {
    if (!phone || !isDesktop) return;
    let live = true;
    const take = () => {
      void api.takeOpenUrl().then((url) => {
        if (!live || !url) return;
        if (url.startsWith('flowapp://quick')) {
          setDrawer(false);
          setAddChat(true);
        } else if (url.startsWith('flowapp://capture')) {
          // The Dynamic Island, tapped: the transaction it logged, or the
          // capture waiting in the Inbox when it couldn't be logged.
          const q = new URLSearchParams(url.split('?')[1] ?? '');
          const tx = q.get('tx');
          const id = q.get('id');
          setDrawer(false);
          if (tx) {
            setViewTransaction(tx);
          } else {
            setRoute('siri');
            if (id) setEditCapture(id);
          }
        } else if (url.startsWith('flowapp://inbox')) {
          // A notification's Open Inbox, or the Open flow Inbox shortcut.
          setDrawer(false);
          setRoute('siri');
        }
      }).catch(() => {});
    };
    take();
    const onVisible = () => document.visibilityState === 'visible' && take();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', take);
    const off = listen('open-url', take);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', take);
      void off.then((f) => f());
    };
  }, [phone, setDrawer, setRoute, setViewTransaction, setEditCapture]);
  /* A long press on + is the manual form. A ref, because the listener is set
     up once and `newTransaction` is declared further down. */
  const newTransactionRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (nativeTabsH === null || !addChatUp) return;
    holdNativeTabs(true);
    return () => holdNativeTabs(false);
  }, [nativeTabsH, addChatUp]);
  /* Whether index.html's splash is still on screen. UIKit draws the bar over
     the web view, splash and all, so it is not put up until the splash has
     gone. False from the start when there is none — a live reload. */
  const [splashUp, setSplashUp] = useState(() => !!document.getElementById('splash'));
  useEffect(() => {
    if (!phone || splashUp) return;
    let live = true;
    showNativeTabs().then((h) => live && setNativeTabsH(h));
    return () => {
      live = false;
    };
  }, [phone, splashUp]);
  useEffect(() => {
    if (nativeTabsH === null) return;
    const listeners = [
      onNativeTab((tab) => {
        setDrawer(false);
        setAddChat(false);
        setRoute(tab);
      }),
      onNativeAdd(() => setAddChat(true)),
      onNativeAddLong(() => {
        setAddChat(false);
        newTransactionRef.current();
      }),
    ];
    return () => {
      for (const l of listeners) l.then((x) => x.unregister()).catch(() => {});
    };
  }, [nativeTabsH, setRoute]);
  // The lit tab follows the page, however the page got there.
  useEffect(() => {
    if (nativeTabsH === null) return;
    selectNativeTab(
      isInvestmentRoute(route) ? 'investments' : NATIVE_TAB_ROUTES.has(route) ? (route as NativeTab) : 'none',
    );
  }, [nativeTabsH, route]);
  /* The bar rides with the screen in spirit: UIKit cannot follow a finger
     frame by frame, so it steps down the moment the screen starts to move
     and comes back once the screen is home. */
  useEffect(() => {
    let held = false;
    const hold = (out: boolean) => {
      if (out === held) return;
      held = out;
      holdNativeTabs(out);
    };
    hold(drawerOut.get());
    const off = drawerOut.on('change', hold);
    return () => {
      off();
      hold(false);
    };
  }, []);
  /* The glass UIKit draws into a page's head belongs to that page alone:
     anything another page left up comes down the moment the route moves. */
  useEffect(() => {
    if (nativeTabsH === null) return;
    // Ours (`PAGE_GLASS`) stay allowed: lib/nativeGlass is set up once and
    // moves them itself, so the back button holds still across pages.
    allowGlassButtons(PAGE_GLASS);
  }, [nativeTabsH, route, stacked]);
  /* Except the floating + and the back button, which are UIKit's own
     Liquid Glass laid over the page's (lib/nativeGlass). After the effect
     above, so they are allowed again on every route. */
  useNativeGlass(nativeTabsH !== null, `${route}:${stacked}`);
  useGlassBar(nativeTabsH !== null, `${route}:${stacked}`);
  // And every sheet's and panel's head buttons (lib/sheetGlass).
  useSheetGlass(nativeTabsH !== null);
  // Every page's head is pinned on the phone; the bands under it need its height.
  usePinnedHeads(phone);
  // UIKit's bar steps down on a drawer page the same way it does for a sheet.
  useEffect(() => {
    if (nativeTabsH === null || !tabless) return;
    // The bar only: the page's own glass buttons stay with the page.
    holdNativeTabs(true, { barOnly: true });
    return () => holdNativeTabs(false, { barOnly: true });
  }, [nativeTabsH, tabless]);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [txOpen, setTxOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [draft, setDraft] = useState<TxDraft | undefined>();
  const [splitFocus, setSplitFocus] = useState<SplitFocus | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [debtOpen, setDebtOpen] = useState(false);
  const [editingDebt, setEditingDebt] = useState<Debt | null>(null);
  const [debtDirection, setDebtDirection] = useState<DebtDirection | undefined>('lent');
  // The repayment sheet's subject: whose debt, which way the money went —
  // back, or more of it handed over — and which entry when one is being
  // changed rather than added.
  const [paying, setPaying] = useState<{
    debt: Debt;
    kind: DebtMovement;
    payment: DebtPayment | null;
    /** Set when the repayment is laid over everything a person owes. */
    person?: DebtPerson;
  } | null>(null);
  // The plan sheet's subject: the one being changed, or nothing when a new
  // one is being written.
  const [planOpen, setPlanOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<Plan | null>(null);
  const [planDraft, setPlanDraft] = useState<PlanDraft | undefined>();
  // The plan whose payments are being picked out of the ledger.
  const [linkingPlan, setLinkingPlan] = useState<Plan | null>(null);
  const [holdingOpen, setHoldingOpen] = useState(false);
  const [editingHolding, setEditingHolding] = useState<Holding | null>(null);
  const [holdingKind, setHoldingKind] = useState<HoldingKind>('fund');
  // One target for both paths: the holding a new entry belongs to, and the
  // existing entry when one is being corrected.
  const [lotTarget, setLotTarget] = useState<{
    holding: Holding;
    lot: InvestmentLot | null;
    kind?: 'buy' | 'sell';
  } | null>(null);
  // A token rather than the ids alone, so clicking the same account twice
  // re-applies the filter even after it has been cleared by hand.
  const [accountFocus, setAccountFocus] = useState<{ ids: string[]; token: number }>({
    ids: [],
    token: 0,
  });
  // The same trick for a category picked off a breakdown. `span` is how many
  // months the breakdown was about: a dashboard asking "where did August go"
  // should answer in August, while a list that stands for the whole book
  // leaves it unset and the ledger opens over all time.
  const [categoryFocus, setCategoryFocus] = useState<{
    ids: string[];
    token: number;
    span?: number;
  }>({ ids: [], token: 0 });
  // And the same again for a label picked off the Labels screen.
  const [labelFocus, setLabelFocus] = useState<{ ids: string[]; token: number }>({
    ids: [],
    token: 0,
  });

  const newTransaction = useCallback((next?: TxDraft) => {
    setEditingTx(null);
    setDraft(next);
    setSplitFocus(null);
    setTxOpen(true);
  }, []);
  newTransactionRef.current = () => newTransaction();

  // A transaction on a page of its own, to look at before anything is
  // changed: what was logged, its items, who was in on it. Edit is on it.
  const [viewingTx, setViewingTx] = useState<string | null>(null);
  const viewTransactionPage = useCallback((id: string) => {
    setViewingTx(id);
    setRoute('transaction');
  }, [setRoute]);

  // A toast's View button: the logged transaction opens on its page.
  useEffect(() => {
    if (!viewTransaction) return;
    setViewTransaction(null);
    viewTransactionPage(viewTransaction);
  }, [viewTransaction, setViewTransaction, viewTransactionPage]);

  const openTransaction = useCallback((tx: Transaction) => {
    setDraft(undefined);
    setEditingTx(tx);
    setSplitFocus(null);
    setTxOpen(true);
  }, []);

  /* Tapping a transaction anywhere shows it on its own page first; Edit and
     Delete are on that page (its ⋯ on the phone). The sheet itself opens
     straight away only from that page's Edit. */
  const showTransaction = useCallback((tx: Transaction) => viewTransactionPage(tx.id), [viewTransactionPage]);
  const showTransactionById = useCallback((id: string) => {
    setPaying(null);
    setDebtOpen(false);
    viewTransactionPage(id);
  }, [viewTransactionPage]);

  // Splitting is the same sheet, opened with its people panel already down.
  const splitTransaction = useCallback((tx: Transaction) => {
    setDraft(undefined);
    setEditingTx(tx);
    setSplitFocus('people');
    setTxOpen(true);
  }, []);

  // The whole of a posting owed by one person: the same sheet again, opened
  // on its people page with nobody's share reserved.
  const oweTransaction = useCallback((tx: Transaction) => {
    setDraft(undefined);
    setEditingTx(tx);
    setSplitFocus('debt');
    setTxOpen(true);
  }, []);

  // Giving a posting back. A new one — the money coming home is its own entry
  // in the ledger — opened as the other side of what it undoes.
  const refundTransaction = useCallback((tx: Transaction) => {
    setEditingTx(null);
    setDraft({ refund: tx });
    setSplitFocus(null);
    setTxOpen(true);
  }, []);

  // Paying a plan is a new transaction too, opened as the plan describes the
  // cycle — and written only once somebody has checked it against what was
  // actually paid.
  const payPlan = useCallback(
    (plan: Plan) => {
      newTransaction({ plan });
    },
    [newTransaction],
  );

  // A template is a new transaction with the form already filled in — the
  // same sheet, opened on a shape somebody kept.
  const useTemplate = useCallback(
    (template: TxTemplate) => {
      newTransaction({ template });
    },
    [newTransaction],
  );

  const newAccount = useCallback(() => {
    setEditingAccount(null);
    setAccountOpen(true);
  }, []);

  const openAccountTransactions = useCallback((accountId: string) => {
    setAccountFocus((f) => ({ ids: [accountId], token: f.token + 1 }));
    setRoute('transactions');
  }, [setRoute]);

  const openCategoryTransactions = useCallback((categoryId: string, span?: number) => {
    setCategoryFocus((f) => ({ ids: [categoryId], token: f.token + 1, span }));
    setRoute('transactions');
  }, [setRoute]);

  // A focus is an instruction given on the way to a screen, not a setting the
  // screen holds. Once the ledger has acted on one it is dropped, so coming
  // back later opens on the filters you left rather than on the ones you were
  // sent with — and cleared before that.
  const forgetFocus = useCallback(() => {
    const spend = (f: { token: number }) => f.token !== 0;
    setAccountFocus((f) => (spend(f) ? { ids: [], token: 0 } : f));
    setCategoryFocus((f) => (spend(f) ? { ids: [], token: 0 } : f));
    setLabelFocus((f) => (spend(f) ? { ids: [], token: 0 } : f));
  }, []);

  const openLabelTransactions = useCallback((labelId: string) => {
    setLabelFocus((f) => ({ ids: [labelId], token: f.token + 1 }));
    setRoute('transactions');
  }, [setRoute]);

  // Each sleeve is a route of its own, so arriving from a gold card lands on
  // gold and the sidebar says so.
  const openInvestments = useCallback(
    (kind: InvestmentTab) => {
      setRoute(kind === 'gold' ? 'gold' : kind === 'deposit' ? 'deposits' : 'funds');
    },
    [setRoute],
  );

  const newDebt = useCallback((direction?: DebtDirection) => {
    setEditingDebt(null);
    setDebtDirection(direction);
    setDebtOpen(true);
  }, []);

  const editDebt = useCallback((debt: Debt) => {
    setEditingDebt(debt);
    setDebtOpen(true);
  }, []);

  const newPlan = useCallback((next?: PlanDraft) => {
    setEditingPlan(null);
    setPlanDraft(next);
    setPlanOpen(true);
  }, []);

  const editPlan = useCallback((plan: Plan) => {
    setPlanDraft(undefined);
    setEditingPlan(plan);
    setPlanOpen(true);
  }, []);

  const newHolding = useCallback((kind: HoldingKind) => {
    setEditingHolding(null);
    setHoldingKind(kind);
    setHoldingOpen(true);
  }, []);

  const editHolding = useCallback((holding: Holding) => {
    setEditingHolding(holding);
    setHoldingOpen(true);
  }, []);

  const editAccount = useCallback((account: Account) => {
    setEditingAccount(account);
    setAccountOpen(true);
  }, []);

  // Global keys. Anything typed into a field is left alone.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      // ⌘[ and ⌘] , and the arrows Safari and Finder answer to as well.
      if ((e.metaKey || e.ctrlKey) && (e.key === '[' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        back();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && (e.key === ']' || e.key === 'ArrowRight')) {
        e.preventDefault();
        forward();
        return;
      }
      // ⌘⇧O, a new chat in Ask from anywhere.
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        newChat();
        setRoute('ask');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) {
        e.preventDefault();
        setRoute(ROUTE_KEYS[Number(e.key) - 1]);
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        newTransaction();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newTransaction, setRoute, back, forward]);

  /* How much of the window the keyboard is sitting on, published as `--kb`.
     WKWebView does not resize the viewport when the keyboard comes up — the
     page keeps its full height and the bottom of it is simply covered — so a
     sheet's footer, and the field being typed into, end up underneath it.
     `visualViewport` is the only thing that knows, and this is the only place
     that has to ask. */
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    // iOS scrolls the whole page up to show a field the keyboard is about to
    // cover — which, at the moment it decides, is every field near the
    // bottom, since the layout has not been lifted yet. Once it has, the page
    // goes back to the top: on a phone only the panes inside it scroll, and
    // a page left scrolled carries the header off the top of the screen.
    // So on a phone the keyboard's height is measured as if the page were at
    // the top, which is where it is about to be put: measured against where
    // iOS had scrolled it, the keyboard came out as nothing at all. And it is
    // measured again once the page is there, since putting it there is not
    // always reported as a move of the viewport.
    let settle: number | undefined;
    const measure = () => {
      const phoneNow = window.matchMedia(PHONE).matches;
      const covered = window.innerHeight - vv.height - (phoneNow ? 0 : vv.offsetTop);
      root.style.setProperty('--kb', `${Math.max(0, Math.round(covered))}px`);
      return phoneNow;
    };
    // The iOS app says it outright, as the keyboard starts to move, and holds
    // the page still itself: from then on its word is the one taken.
    let native = false;
    const onNative = (e: Event) => {
      native = true;
      window.clearTimeout(settle);
      const { height, duration } = (e as CustomEvent<{ height: number; duration: number }>).detail;
      /* What rides on the keyboard — a sheet, the + panel — is laid out for
         it in one step, and then slid from where it was to there as a
         transform, on the keyboard's own timing. The compositor runs that;
         eased as a layout (a padding, a height) it was the panel laid out
         again on every frame, and it jittered against the keyboard. */
      // (The + panel does the same for itself: `AddChat`.)
      const riders = [...document.querySelectorAll<HTMLElement>('.sheet')];
      const before = riders.map((el) => el.getBoundingClientRect().top);
      for (const el of riders) for (const a of el.getAnimations()) if (a.id === KEYBOARD_RIDE) a.cancel();
      root.style.setProperty('--kb-ms', `${duration}ms`);
      root.style.setProperty('--kb', `${height}px`);
      if (!duration) return;
      riders.forEach((el, i) => rideKeyboard(el, before[i] - el.getBoundingClientRect().top, duration));
    };
    window.addEventListener('native-keyboard', onNative);
    const sync = () => {
      if (native || !measure()) return;
      window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        if (window.scrollY !== 0 || vv.offsetTop !== 0) window.scrollTo(0, 0);
        requestAnimationFrame(() => measure());
      }, 60);
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      window.removeEventListener('native-keyboard', onNative);
      window.clearTimeout(settle);
      root.style.removeProperty('--kb');
    };
  }, []);

  /* The splash painted by index.html hands over to the app. The book usually
     opens faster than the wordmark finishes writing itself, so the splash is
     held to its full length rather than cut off mid-stroke. It is dismissed on
     `fatal` too, so an error is never left sitting behind it. */
  useEffect(() => {
    if (!ready && !fatal) return;
    const splash = document.getElementById('splash');
    if (!splash) return;

    /* performance.now() is time since the document loaded, which is when the
       splash first painted — so it is the elapsed time without a global. */
    const wait = Math.max(0, SPLASH_MS - performance.now());
    let bail = 0;
    const done = () => {
      splash.remove();
      setSplashUp(false);
    };

    const leave = window.setTimeout(() => {
      splash.classList.add('is-gone');
      splash.addEventListener('transitionend', done, { once: true });
      bail = window.setTimeout(done, SPLASH_EXIT_MS + 200);
    }, wait);

    return () => {
      window.clearTimeout(leave);
      window.clearTimeout(bail);
    };
  }, [ready, fatal]);

  if (!ready) {
    return (
      <div className="boot">
        <span className="boot-mark">flow</span>
      </div>
    );
  }

  if (fatal) {
    return (
      <div className="boot boot-failed">
        <div className="boot-error">
          <Empty art="fail" tone="red" title="flow could not open your book" body={fatal} />
        </div>
      </div>
    );
  }

  /** Whether the Dashboard is on show under UIKit's tab bar: its switch
      then lives in the bar's accessory. */
  const dashboardShowing = nativeTabsH !== null && route === 'overview';
  /** The screen for a route. One place, so the phone can keep its tabs
      mounted side by side and stack the rest, and the Mac can show one. */
  const pageFor = (route: Route) =>
    accounts.length === 0 && route !== 'settings' ? (
      <div className="screen">
        <div className="welcome">
          <Empty
            art="wallet"
            title="Welcome to flow"
            body="A bank, a card, a wallet: wherever your money sits."
            action={
              <div className="welcome-actions">
                <Button tone="primary" icon="plus" onClick={newAccount}>
                  Create an account
                </Button>
              </div>
            }
          />
        </div>
      </div>
    ) : route === 'overview' ? (
      <Overview
        onOpenTransaction={showTransaction}
        onAddTransaction={() => newTransaction()}
        onGoTransactions={() => setRoute('transactions')}
        onOpenAccount={openAccountTransactions}
        onOpenCategory={openCategoryTransactions}
        onGoInvestments={openInvestments}
        onGoDebts={() => setRoute('debts')}
        onGoAccounts={() => setRoute('accounts')}
        onGoPlanned={() => setRoute('planned')}
        onOpenInbox={() => setRoute('siri')}
        showing={dashboardShowing}
      />
    ) : route === 'transactions' ? (
      <Transactions
        onOpenTransaction={showTransaction}
        onSplitTransaction={splitTransaction}
        onOweTransaction={oweTransaction}
        onRefundTransaction={refundTransaction}
        onAddTransaction={() => newTransaction()}
        accountFocus={accountFocus}
        categoryFocus={categoryFocus}
        labelFocus={labelFocus}
        onFocusUsed={forgetFocus}
        onAskAbout={() => (phone ? openChatAsIs() : setRoute('ask'))}
        onQuickAsk={phone ? (ids, known) => {
          setChatAbout({ ids, known });
          setAddChat(true);
        } : undefined}
      />
    ) : route === 'planned' ? (
      <Planned
        onNewPlan={newPlan}
        onEditPlan={editPlan}
        onLinkPlan={setLinkingPlan}
        onPayPlan={payPlan}
        onOpenTransaction={showTransactionById}
      />
    ) : route === 'accounts' ? (
      <Accounts
        onEditAccount={editAccount}
        onAddAccount={newAccount}
      />
    ) : route === 'cards' ? (
      <Cards
        onOpenAccount={openAccountTransactions}
        onEditAccount={editAccount}
        onAddAccount={newAccount}
        onOpenCategory={openCategoryTransactions}
        onOpenTransaction={showTransaction}
      />
    ) : route === 'taxes' ? (
      <Taxes onOpenTransaction={showTransaction} />
    ) : route === 'debts' ? (
      <Debts
        onNewDebt={newDebt}
        onEditDebt={editDebt}
        onRecordPayment={(debt) => setPaying({ debt, kind: 'repayment', payment: null })}
        onEditPayment={(debt, payment) => setPaying({ debt, kind: 'repayment', payment })}
        onAddMore={(debt) => setPaying({ debt, kind: 'addition', payment: null })}
        onEditAddition={(debt, addition) =>
          setPaying({ debt, kind: 'addition', payment: addition })
        }
        onRepayPerson={(person, payment) =>
          setPaying({
            debt: person.debts[person.debts.length - 1],
            kind: 'repayment',
            payment,
            person,
          })
        }
        onOpenTransaction={showTransaction}
      />
    ) : isInvestmentRoute(route) ? (
      <Investments
        tab={INVESTMENT_TABS[route]}
        onNewHolding={newHolding}
        onEditHolding={editHolding}
        onAddLot={(holding, kind) => setLotTarget({ holding, lot: null, kind })}
        onEditLot={(holding, lot) => setLotTarget({ holding, lot })}
      />
    ) : route === 'investments' ? (
      <Portfolio onOpenSleeve={openInvestments} />
    ) : route === 'ask' ? (
      <Ask onOpenSettings={() => setRoute('settings')} />
    ) : route === 'siri' ? (
      <Siri onOpenTransaction={viewTransactionPage} />
    ) : route === 'categories' ? (
      <Categories onOpenCategory={openCategoryTransactions} />
    ) : route === 'labels' ? (
      <Labels onOpenLabel={openLabelTransactions} />
    ) : route === 'folders' ? (
      <Folders
        onOpenTransaction={showTransaction}
        onSplitTransaction={splitTransaction}
        onOweTransaction={oweTransaction}
        onRefundTransaction={refundTransaction}
      />
    ) : route === 'templates' ? (
      <Templates onUseTemplate={useTemplate} />
    ) : route === 'transaction' ? (
      <TransactionDetail
        id={viewingTx}
        onEdit={openTransaction}
        onSplit={splitTransaction}
        onOwe={oweTransaction}
        onRefund={refundTransaction}
        onOpen={setViewingTx}
        onDeleted={() => (canBack ? back() : setRoute('transactions'))}
      />
    ) : (
      <Settings />
    );

  return (
    <div
      ref={shellRef}
      className={`app ${phone ? 'is-phone' : ''} ${nativeTabsH !== null || nativeTabsExpected ? 'has-native-tabs' : ''} ${drawerOpen ? 'is-nav-open' : ''} ${tabless ? 'is-tabless' : ''}`}
      style={nativeTabsH !== null ? ({ '--tabs-h': `${nativeTabsH}px` } as CSSProperties) : undefined}
    >
      {/* A phone has no bar across the top: the page starts under the
          status bar, back is the edge swipe, and the tab bar does the rest. */}
      {!phone && (
        <Sidebar
          route={route}
          onNavigate={setRoute}
          onBack={back}
          onForward={forward}
          canBack={canBack}
          canForward={canForward}
          onAdd={() => newTransaction()}
          onSearch={() => setPaletteOpen(true)}
        />
      )}

      {phone && (
        <PhoneDrawer
          route={route}
          onNavigate={(next) => {
            setRoute(next);
            setDrawer(false);
          }}
        />
      )}

      {/* On a phone this is the screen itself: it sits above the drawer and
          slides off it, so the panel is revealed rather than covered. On a
          window the transforms stay off — any transform would make this the
          containing block for the fixed things inside a screen. */}
      {/* Every page reached from the drawer — anything that is not a tab's
          own page — is a step aside from the tabs, and its title says so
          with the glass back button before it (`PageTitle`). Pages stacked
          over one (a folder, a holding) draw their own, so this is null
          while one is up. */}
      <PageBackContext.Provider value={pageBack}>
      <main ref={mainRef} className="main">
        {/* A strip the window is dragged by, which a phone has no use for —
            and which would otherwise sit over the top of every screen
            swallowing the taps meant for it. */}
        {!phone && <div className="titlebar-drag main-drag" data-tauri-drag-region />}

        {/* While the screen is out it stops taking taps and becomes the way
            back to it. */}
        {phone && (
          <button
            type="button"
            className="nav-scrim"
            aria-label="Close sidebar"
            tabIndex={drawerOpen ? 0 : -1}
            onClick={() => setDrawer(false)}
          />
        )}
        {phone ? (
          <PhoneStack
            route={route}
            stop={stop}
            prev={prev}
            tab={lastTab}
            marks={marks}
            move={move}
            pageFor={pageFor}
            pageX={pageX}
          />
        ) : (
          <div className="page-track">
            <AnimatePresence mode="wait">
              <ScrollPane key={stop} stop={stop} marks={marks}>
                {pageFor(route)}
              </ScrollPane>
            </AnimatePresence>
          </div>
        )}
      </main>
      </PageBackContext.Provider>

      <TransactionSheet
        open={txOpen}
        onClose={() => setTxOpen(false)}
        editing={editingTx}
        draft={draft}
        splitFocus={splitFocus}
      />
      <AccountSheet
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        editing={editingAccount}
      />
      <DebtSheet
        open={debtOpen}
        onClose={() => setDebtOpen(false)}
        editing={editingDebt}
        seedDirection={debtDirection}
        onOpenTransaction={showTransactionById}
      />
      <DebtPaymentSheet
        open={!!paying}
        onClose={() => setPaying(null)}
        debt={paying?.debt ?? null}
        person={paying?.person ?? null}
        kind={paying?.kind}
        editing={paying?.payment ?? null}
        onOpenTransaction={showTransactionById}
      />
      <PlanLinkSheet
        open={!!linkingPlan}
        onClose={() => setLinkingPlan(null)}
        plan={linkingPlan}
      />
      <PlanSheet
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        editing={editingPlan}
        draft={planDraft}
      />
      <HoldingSheet
        open={holdingOpen}
        onClose={() => setHoldingOpen(false)}
        editing={editingHolding}
        seedKind={holdingKind}
      />
      <LotSheet
        open={!!lotTarget}
        onClose={() => setLotTarget(null)}
        holding={lotTarget?.holding ?? null}
        editing={lotTarget?.lot}
        seedKind={lotTarget?.kind}
      />
      {phone && (
        <>
          {nativeTabsH === null && !nativeTabsExpected && !tabless && !addChatUp && <TabBar
            route={route}
            onNavigate={(next) => {
              setMoreOpen(false);
              setAddChat(false);
              setRoute(next);
            }}
            onAdd={() => setAddChat(true)}
            onAddLong={() => newTransaction()}
            moreOpen={moreOpen}
          />}
          {addChat && (
            <AddChat
              key={chatReview?.id ?? 'chat'}
              about={chatAbout}
              review={chatReview}
              resume={chatResume}
              onDone={(what) => toast(what || 'Done')}
              onClose={() => setAddChat(false)}
              onLeaving={() => setAddChatLeaving(true)}
              onManual={() => {
                setAddChat(false);
                // Reviewing a capture, Manual is the form on that capture.
                if (chatReview) setEditCapture(chatReview.id);
                else newTransaction();
              }}
            />
          )}
          <MoreSheet
            open={moreOpen}
            onClose={() => setMoreOpen(false)}
            route={route}
            onNavigate={setRoute}
          />
        </>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={setRoute}
        onNewTransaction={(kind: TxKind) => newTransaction({ kind })}
        onUseTemplate={useTemplate}
        onOpenTransaction={showTransaction}
      />
      <CaptureReview />
      {/* "N captures to review" only on the Dashboard, once the splash has
          gone and nothing is up over it. */}
      {dev && <span className="dev-mark" aria-hidden>DEV</span>}
      <Toasts />
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  );
}

/** The tabs the phone keeps mounted, in the bar's order. */
const PHONE_TABS: Route[] = ['overview', 'investments', 'cards', 'transactions'];

/** How far the page underneath slides left while one is pushed over it. */
const UNDER = 'translateX(-28%)';
const UNDER_SHARE = -0.28;
const HOME = 'translateX(0%)';
const PUSH: Transition = { type: 'spring', stiffness: 340, damping: 38, mass: 0.9 };
const NONE: Transition = { duration: 0 };

/* A pushed page's way in and out, by how the move was made. The page going
   back is the one on top, so it is lifted over the one it uncovers.

   Whole `transform`s rather than `x`: motion gives a transform to the
   browser to run (WAAPI, the spring baked into its easing), off the main
   thread, where `x` is stepped from JavaScript a frame at a time — and a
   push is exactly when the main thread is busy, drawing the page arriving. */
const cardVariants: Variants = {
  initial: (move: Move) =>
    move === 'push'
      ? { transform: 'translateX(100%)', zIndex: 2 }
      : move === 'back'
        ? { transform: UNDER, zIndex: 1 }
        : { transform: HOME, zIndex: 1 },
  /* Settled, the transform comes off altogether: a page with any transform
     at all, even a zero one, would be what the fixed things on it (the
     floating +, a sheet) are placed against, rather than the screen. */
  animate: (move: Move) => ({
    transform: HOME, zIndex: 2, transition: move === 'swipe' ? NONE : PUSH, transitionEnd: { transform: 'none' },
  }),
  /* The page back would go to, held under the one on top when it is a page
     of its own rather than a tab: eased left with it, as the tabs are. */
  under: (move: Move) => ({
    transform: UNDER, zIndex: 1, transition: move === 'swipe' ? NONE : PUSH,
  }),
  exit: (move: Move) =>
    move === 'back'
      ? { transform: 'translateX(100%)', zIndex: 3, transition: PUSH }
      : move === 'swipe'
        ? { transform: HOME, opacity: 0, transition: NONE }
        : { transform: UNDER, zIndex: 1, transition: PUSH },
};

/**
 * The phone's pages, the way iOS keeps them. The four tabs stay mounted side
 * by side — switching between them shows one already drawn, with its data and
 * its place, under a quick fade. Everything else is a card pushed over them:
 * in from the right, the page beneath easing left under it, and off to the
 * right again on the way back. The back swipe drags the top card itself.
 */
/** A card's page is the one on screen only while its card is on top and
 *  staying: under another, or on its way out, nothing in it is up. */
function CardPresence({ top, children }: { top: boolean; children: ReactNode }) {
  const present = useIsPresent();
  return <UnderContext.Provider value={!top || !present}>{children}</UnderContext.Provider>;
}

function PhoneStack({
  route, stop, prev, tab, marks, move, pageFor, pageX,
}: {
  route: Route;
  stop: number;
  /** The stop back would go to. */
  prev: Stop | null;
  /** The tab beneath a stacked page: the last one shown. */
  tab: Route;
  marks: MutableRefObject<Map<number, number>>;
  move: Move;
  pageFor: (route: Route) => ReactNode;
  pageX: MotionValue<number>;
}) {
  const root = NATIVE_TAB_ROUTES.has(route);
  const stacked = !root;
  /* The cards up: the one on top, and under it the page back goes to when
     that is a page rather than a tab. Kept mounted, it is what the back
     swipe uncovers, and going back brings that same card to the top rather
     than drawing the page again — the swipe used to uncover the tab beneath
     (the Dashboard, usually) and only then put the right page back. */
  const cards: { id: number; route: Route; top: boolean }[] = [];
  if (stacked && prev && !NATIVE_TAB_ROUTES.has(prev.route)) cards.push({ ...prev, top: false });
  if (stacked) cards.push({ id: stop, route, top: true });

  /* Where the tabs sit: eased a little left while a page is over them (the
     layer's own transform, run by the browser like the cards'), and drawn
     back with the back swipe by the layer inside it — `pageX` is how far the
     top page has been dragged, and the tabs travel the same distance scaled
     to theirs. The shade over them works the same way: faded in and out
     with the push, and thinned by the swipe, the two opacities multiplying. */
  /* A page up as a layer over its list moves alone under the swipe: the
     card and the tabs beneath it stay where they are. */
  const overlayUp = useOverlayUp();
  const still = useMotionValue(0);
  const cardX = overlayUp ? still : pageX;
  const swipeX = useTransform(cardX, (p) => -UNDER_SHARE * p);
  const swipeShade = useTransform(cardX, (p) => 1 - p / (window.innerWidth || 1));
  const shift = move === 'swipe' ? NONE : PUSH;
  /* A tab coming back to the front, or a card going, changes which page the
     grain follows without either changing size, so nothing else would ask.
     Again once the push has settled and the card leaving is gone. */
  const track = useRef<HTMLDivElement>(null);
  /* The end of a back swipe that uncovered where it was going: the page it
     dragged off is hidden (`hideTopCard`), and the page now on top is drawn
     where the swipe left it — which is home. The offset goes back to nothing
     before anything is painted, with the transforms put home by hand so no
     frame shows the old offset against the new place, or the other way. */
  useLayoutEffect(() => {
    if (backProgress.get() === 0 && pageX.get() === 0) return;
    /* Any other move with the swipe's offset still standing (a swipe that
       went nowhere, cut short by a tap on back) clears it at once: it
       belongs to no page now. */
    const home = (v: MotionValue<number>) => (move === 'swipe' ? v.set(0) : v.jump(0));
    home(backProgress);
    /* `pageX` follows the swipe through a subscription the shell takes again
       on every render, and the shell's is taken after this one runs: the
       change above, made during the commit, never reached it. The tabs
       stayed drawn where the swipe had left them, a quarter of the screen
       right of home, until something else happened to redraw the shell. */
    home(pageX);
    if (move !== 'swipe') return;
    const root = track.current;
    if (!root) return;
    const settled = stacked
      ? root.querySelectorAll<HTMLElement>('.stack-card.is-top, .stack-card.is-top > .stack-card-inner')
      : root.querySelectorAll<HTMLElement>('.tab-layer, .tab-follow');
    settled.forEach((el) => { el.style.transform = 'none'; });
  }, [stop, move, stacked]);
  useEffect(() => {
    const shell = track.current?.closest<HTMLElement>('.app');
    if (!shell) return;
    measureGround(shell);
    const later = window.setTimeout(() => measureGround(shell), 450);
    return () => window.clearTimeout(later);
  }, [tab, stop, stacked]);

  return (
    <motion.div ref={track} className="page-track phone-stack" style={{ opacity: backFade }}>
      <motion.div
        className="tab-layer"
        initial={false}
        animate={{
          transform: stacked ? UNDER : HOME,
          transition: shift,
          // Home, no transform at all (see `cardVariants`).
          transitionEnd: stacked ? undefined : { transform: 'none' },
        }}
      >
        <motion.div className="tab-follow" style={{ x: swipeX }}>
          {PHONE_TABS.map((t) => (
            <div key={t} className={`tab-pane ${t === tab ? 'is-active' : ''}`} aria-hidden={t !== tab}>
              <ScrollPane stop={-1 - PHONE_TABS.indexOf(t)} marks={marks} still>
                {pageFor(t)}
              </ScrollPane>
            </div>
          ))}
          <motion.div
            className="tab-shade"
            initial={false}
            animate={{ opacity: stacked ? 1 : 0, transition: shift }}
          >
            <motion.div className="tab-shade-fill" style={{ opacity: swipeShade }} />
          </motion.div>
        </motion.div>
      </motion.div>
      <AnimatePresence initial={false} custom={move}>
        {cards.map((card) => (
          <motion.div
            key={card.id}
            className={`stack-card ${card.top ? 'is-top' : 'is-under'}`}
            custom={move}
            variants={cardVariants}
            initial={card.top ? 'initial' : 'under'}
            animate={card.top ? 'animate' : 'under'}
            exit="exit"
            aria-hidden={!card.top}
          >
            <motion.div className="stack-card-inner" style={{ x: card.top ? cardX : swipeX }}>
              <CardPresence top={card.top}>
                <ScrollPane stop={card.id} marks={marks} still>
                  {pageFor(card.route)}
                </ScrollPane>
              </CardPresence>
              {!card.top && (
                <motion.div className="tab-shade-fill stack-card-shade" style={{ opacity: swipeShade }} />
              )}
            </motion.div>
          </motion.div>
        ))}
      </AnimatePresence>
    </motion.div>
  );
}

