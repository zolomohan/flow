import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  startTransition,
  useState,
  type ReactNode,
} from 'react';
import { listen } from '@tauri-apps/api/event';
import { MotionConfig } from 'motion/react';
import { api, isDesktop } from './api';
import { monthKey, setAmountsHidden, setNumberStyle, setWeekStart } from './format';
import {
  applyDisplay, loadDisplay, MACHINE, msToNextFlip, resolveMode, resolveTheme, saveDisplay, SYSTEM_DARK,
  type Display, type Theme,
} from './display';
import { isDeposit } from './types';
import { onIOS, setNativeGround } from './nativeTabs';
import { refreshPeople } from './contacts';
import { nudgeWifiSync, useWifiAutoSync } from './wifiSync';
import type {
  Account,
  BulkResult,
  Capture,
  CaptureAsked,
  CaptureImage,
  CaptureIngested,
  CaptureSync,
  SignalField,
  AccountInput,
  Category,
  CategoryDeleteOptions,
  CardTerm,
  CardTermChange,
  CategoryInput,
  Debt,
  DebtInput,
  DebtAdditionInput,
  DebtPaymentInput,
  PersonRepaymentInput,
  Holding,
  HoldingInput,
  ImportCommitRow,
  ImportResult,
  InvestmentLotInput,
  Folder,
  FolderInput,
  Label,
  LabelInput,
  Person,
  PersonInput,
  Overview,
  Plan,
  PlanInput,
  Transaction,
  TransactionInput,
  TransactionPatch,
  TransactionQuery,
  TransactionSummary,
  TxTemplate,
  TxTemplateInput,
} from './types';

/**
 * Settings the book keeps for itself, by the key they are stored under. They
 * live here rather than on the screen that toggles them: the screens that
 * obey a setting have no business importing the one that sets it.
 */
export const REQUIRE_NOTE = 'require_note';

/**
 * Whether every figure comes out hidden. A book left open on a desk shows
 * what you have to whoever walks past, and a shared screen shows it to the
 * room: with this on, an amount prints as the shape of itself — ₹•,••,••• —
 * and the words around it are left alone. Nothing in the book changes; this
 * is about what the screen says, not what it holds.
 */
export const HIDE_AMOUNTS = 'hide_amounts';

/**
 * Whose book this is. The sidebar wears it in place of the app's own name,
 * and the Data screen is where it is changed. Blank falls back to the app's
 * name rather than leaving the corner empty.
 */
export const OWNER_NAME = 'owner_name';
export const OWNER_FALLBACK = 'flow';

/**
 * Whether the Inbox logs what Siri, Shortcuts and the share sheet send in on
 * its own when Claude is sure of it. Read by the Rust side too
 * (`capture::AUTO_SETTING`); unset counts as on.
 */
export const CAPTURE_AUTO = 'capture_auto';

/** Whether a clear match between a capture and an entry is linked without
 *  asking (`signals::LINK_SETTING`). Off until it is turned on. */
export const SIGNAL_LINK = 'signal_link_auto';

/** The person's own rules for Claude, one a line (`ai::RULES_SETTING`).
 *  Sent with every reading, chat and statement. */
export const CLAUDE_RULES = 'claude_rules';

/** Which Claude reads what is said to the Watch, a `ClaudeModel`
 *  (`ai::WATCH_MODEL_SETTING`). Unset is Haiku. */
export const WATCH_MODEL = 'claude_watch_model';

/** Indian grouping (1,23,456 and L/Cr) or international (123,456 and K/M). */
export const NUMBER_FORMAT = 'number_format';

/** Which day a calendar's week starts on: `mon` (unset) or `sun`. */
export const WEEK_START = 'week_start';

/**
 * Whether amounts start hidden every time flow opens, whatever they were
 * left as. Hide amounts itself is then the switch for this sitting.
 */
export const HIDE_ON_OPEN = 'hide_on_open';

export type { Theme } from './display';

export interface Toast {
  id: number;
  message: string;
  /** busy: something is under way; it stays up until it is replaced. */
  tone: 'ok' | 'error' | 'busy';
  /** Optional single-shot undo, wired up by whoever raised the toast. */
  undo?: () => void;
  /** A button of its own, such as Review on a capture that waits. */
  action?: { label: string; run: () => void };
}

interface Store {
  ready: boolean;
  fatal: string | null;
  accounts: Account[];
  categories: Category[];
  /** Transactions filed under each category id; missing means none. */
  categoryUsage: Record<string, number>;
  debts: Debt[];
  holdings: Holding[];
  /** Every label in the book, with how many postings carry each. */
  labels: Label[];
  /** Everyone the phone's Contacts has told the book about, by name. */
  people: Person[];
  savePerson: (input: PersonInput) => Promise<Person>;
  savePeople: (inputs: PersonInput[]) => Promise<Person[]>;
  deletePerson: (id: string) => Promise<void>;
  /** Brings people level with the iPhone's Contacts; answers how many
   *  changed. Nothing anywhere but the phone. */
  refreshContacts: () => Promise<number>;
  /** Every folder, with what it holds already added up. */
  folders: Folder[];
  /** Saved transaction templates, what you reach for most first. */
  templates: TxTemplate[];
  /** Every planned payment, soonest due first. */
  plans: Plan[];
  overview: Overview | null;
  /** Last month of the period in view. */
  month: string;
  setMonth: (m: string) => void;
  /** How many months that period covers — 1 for a month, 12 for a year. */
  span: number;
  setSpan: (n: number) => void;
  /** The theme drawn right now, worked out from `display`. */
  theme: Theme;
  /** How this device draws the app; see `lib/display`. */
  display: Display;
  setDisplay: (patch: Partial<Display>) => void;
  /** Light ↔ the chosen dark, for the sidebar switch. Leaves Auto. */
  toggleTheme: () => void;
  /** The book's own preferences, as they are stored: strings, keyed. */
  settings: Record<string, string>;
  saveSetting: (key: string, value: string) => Promise<void>;
  toasts: Toast[];
  /** Returns the toast's id, for a busy one to be taken down later. */
  toast: (message: string, tone?: Toast['tone'], undo?: () => void, action?: Toast['action']) => number;
  dismissToast: (id: number) => void;
  /** A capture to open in the Inbox, asked for from elsewhere (a toast's
   *  Review); the Inbox opens it and clears this. */
  reviewCapture: string | null;
  setReviewCapture: (id: string | null) => void;
  /** A capture to talk over with Claude on the phone, in the quick chat,
   *  before it goes in. The shell opens the chat and clears this. */
  discussCapture: string | null;
  setDiscussCapture: (id: string | null) => void;
  /** A capture to open straight in the form (the chat's Manual). */
  editCapture: string | null;
  setEditCapture: (id: string | null) => void;
  /** A transaction to open, asked for from elsewhere (a toast's View). */
  viewTransaction: string | null;
  setViewTransaction: (id: string | null) => void;
  /** Says what became of a capture in a toast, with Review or View. */
  sayIngested: (done: CaptureIngested) => void;
  saveAccount: (input: AccountInput) => Promise<Account>;
  deleteAccount: (id: string) => Promise<void>;
  setAccountArchived: (id: string, archived: boolean) => Promise<void>;
  /** The days a card's terms changed, oldest first. */
  cardTerms: (accountId: string) => Promise<CardTerm[]>;
  saveCardTerm: (
    accountId: string,
    effectiveOn: string,
    terms: CardTermChange,
  ) => Promise<CardTerm>;
  deleteCardTerm: (id: string) => Promise<void>;
  saveCategory: (input: CategoryInput) => Promise<Category>;
  /** Writes a new order for one kind's categories, flattened parent-then-children. */
  reorderCategories: (ids: string[]) => Promise<void>;
  reassignCategory: (from: string, to: string, includeChildren: boolean) => Promise<number>;
  deleteCategory: (id: string, options?: CategoryDeleteOptions) => Promise<void>;
  saveDebt: (input: DebtInput) => Promise<void>;
  deleteDebt: (id: string) => Promise<void>;
  saveDebtPayment: (input: DebtPaymentInput) => Promise<void>;
  deleteDebtPayment: (id: string) => Promise<void>;
  /** One repayment over everything a person owes on one side. */
  savePersonRepayment: (input: PersonRepaymentInput) => Promise<void>;
  deletePersonRepayment: (spreadId: string) => Promise<void>;
  saveDebtAddition: (input: DebtAdditionInput) => Promise<void>;
  deleteDebtAddition: (id: string) => Promise<void>;
  saveHolding: (input: HoldingInput) => Promise<void>;
  deleteHolding: (id: string) => Promise<void>;
  saveLot: (input: InvestmentLotInput) => Promise<void>;
  deleteLot: (id: string) => Promise<void>;
  /** Fetches live prices. Resolves either way — failures land as a toast. */
  refreshPrices: () => Promise<void>;
  pricesRefreshing: boolean;
  saveTransaction: (input: TransactionInput) => Promise<Transaction>;
  deleteTransaction: (id: string) => Promise<void>;
  /** One change over many postings. Resolves with what it actually did. */
  updateTransactions: (ids: string[], patch: TransactionPatch) => Promise<BulkResult>;
  deleteTransactions: (ids: string[]) => Promise<number>;
  listTransactions: (query?: TransactionQuery) => Promise<Transaction[]>;
  transactionSummary: (query?: TransactionQuery) => Promise<TransactionSummary>;
  /** Posts a statement's agreed rows into one account. */
  commitStatementImport: (accountId: string, rows: ImportCommitRow[]) => Promise<ImportResult>;
  /** Marks postings as verified: Triage off, their filing remembered. */
  confirmTriage: (ids: string[]) => Promise<number>;
  /** Pins one label across a selection, or takes it off. */
  labelTransactions: (ids: string[], labelId: string, on: boolean) => Promise<number>;
  /** What has been said to a phone and is still waiting for a person. */
  captures: Capture[];
  /** Everything said out loud that made it into the ledger, newest first. */
  captureHistory: Capture[];
  /** What the last read of the drop file did, and where it looked. Null
   *  until the first read, which happens as the book opens. */
  lastCaptureSync: CaptureSync | null;
  /** Reads the drop file again. Resolves either way — a missing folder is
   *  the ordinary state of a book nobody has dictated to yet. */
  syncCaptures: () => Promise<void>;
  /** Reads the book again after something wrote to it outside `mutate`, and
   *  lets the other devices know. */
  reload: () => void;
  /** Ties a waiting capture to the entry it is about, or to none of them. */
  linkSignal: (id: string, transactionId: string) => Promise<void>;
  apartSignal: (id: string) => Promise<void>;
  /** Takes a linked capture off its entry, putting back what it wrote. */
  unlinkSignal: (id: string) => Promise<void>;
  /** Takes one thing it says over what the entry has. */
  takeSignal: (id: string, field: SignalField) => Promise<void>;
  /** Writes one waiting capture into the ledger, wearing Triage. */
  postCapture: (id: string, input: TransactionInput) => Promise<Transaction>;
  dismissCapture: (id: string) => Promise<void>;
  /** Claude reads one capture; it is posted or left in the Inbox, and the
   *  outcome is said in a toast. */
  logCapture: (
    text: string | null,
    image: CaptureImage | null,
    account?: string | null,
    asked?: CaptureAsked | null,
  ) => Promise<CaptureIngested>;
  /** Claude reads a picture or PDF shared to Flow from another app, the
   *  same way; the outcome is said in a toast. */
  logSharedFile: (
    path: string,
    note: string | null,
    account?: string | null,
    asked?: CaptureAsked | null,
  ) => Promise<CaptureIngested>;
  saveLabel: (input: LabelInput) => Promise<Label>;
  deleteLabel: (id: string) => Promise<void>;
  saveFolder: (input: FolderInput) => Promise<Folder>;
  /** The folder goes; every posting it held stays where it was. */
  deleteFolder: (id: string) => Promise<void>;
  /** Puts postings in a folder, saying how many were not already in it. */
  addToFolder: (folderId: string, ids: string[]) => Promise<number>;
  removeFromFolder: (folderId: string, ids: string[]) => Promise<void>;
  savePlan: (input: PlanInput) => Promise<Plan>;
  deletePlan: (id: string) => Promise<void>;
  setPlanArchived: (id: string, archived: boolean) => Promise<void>;
  /** Lets the cycle now due go by unpaid. */
  skipPlan: (id: string) => Promise<Plan>;
  /** Writes the posting a cycle describes and points the plan at it. */
  /** Saves the reviewed posting for a plan's cycle and links it. The sheet
   *  doing the reviewing says what happened, as it does for any save. */
  payPlan: (id: string, input: TransactionInput) => Promise<Transaction>;
  /** Says these postings belong to this plan. Resolves with how many. */
  linkPlanPostings: (planId: string, ids: string[]) => Promise<number>;
  /** Takes one back off. The posting itself stays where it is. */
  unlinkPlanPosting: (planId: string, transactionId: string) => Promise<void>;
  saveTemplate: (input: TxTemplateInput) => Promise<TxTemplate>;
  deleteTemplate: (id: string) => Promise<void>;
  /** Counts one posting written from a template. Quiet: it changes nothing
   *  of yours, only where the template sits in the list. */
  markTemplateUsed: (id: string) => Promise<void>;
  resetAll: () => Promise<void>;
  /** Files a category under a tax head; null puts it back on the undecided
   *  pile. Quiet: the tab redraws, and a toast per tag would drown it. */
  setTaxTag: (categoryId: string, tag: string | null) => Promise<void>;
  /** Bumped after every write so screens can re-run their own queries. */
  revision: number;
}

const Ctx = createContext<Store | null>(null);

export function useStore() {
  const store = useContext(Ctx);
  if (!store) throw new Error('useStore must be used inside <StoreProvider>');
  return store;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryUsage, setCategoryUsage] = useState<Record<string, number>>({});
  const [debts, setDebts] = useState<Debt[]>([]);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [captureHistory, setCaptureHistory] = useState<Capture[]>([]);
  const [lastCaptureSync, setLastCaptureSync] = useState<CaptureSync | null>(null);
  const [templates, setTemplates] = useState<TxTemplate[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [pricesRefreshing, setPricesRefreshing] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [month, setMonth] = useState(monthKey());
  const [span, setSpan] = useState(1);
  const [revision, setRevision] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [display, setDisplayState] = useState<Display>(loadDisplay);
  const [theme, setTheme] = useState<Theme>(() => resolveTheme(display));
  const toastSeq = useRef(0);
  const opened = useRef(false);

  // Put on the root, and kept there as the device's own settings and the
  // clock move under it: Auto follows the device's light or dark, or a pair
  // of times; the three asks follow the device until turned on here.
  useEffect(() => {
    let timer: number | undefined;
    const apply = () => {
      applyDisplay(display);
      setTheme(resolveTheme(display));
      // The glass UIKit draws follows the app's light or dark, and the
      // phone's only while the app does (Auto, following the device).
      setNativeGround(
        display.mode === 'auto' && display.follow === 'system' ? 'system' : resolveMode(display),
      );
      window.clearTimeout(timer);
      const wait = msToNextFlip(display);
      if (wait !== null) timer = window.setTimeout(apply, wait);
    };
    apply();
    const queries = [SYSTEM_DARK, MACHINE.contrast, MACHINE.motion, MACHINE.glass]
      .map((q) => window.matchMedia?.(q))
      .filter((q): q is MediaQueryList => !!q);
    queries.forEach((q) => q.addEventListener('change', apply));
    // A phone that slept through the switch-over wakes on the wrong side of it.
    const onVisible = () => document.visibilityState === 'visible' && apply();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      queries.forEach((q) => q.removeEventListener('change', apply));
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [display]);

  const setDisplay = useCallback((patch: Partial<Display>) => {
    setDisplayState((was) => {
      const next = { ...was, ...patch };
      saveDisplay(next);
      return next;
    });
  }, []);

  // Whether figures print hidden, handed to the formatter as this renders
  // rather than in an effect: everything below reads it on this very pass,
  // and an effect would set it after the amounts had already been drawn.
  // The number style and the week's first day go the same way.
  setAmountsHidden(settings[HIDE_AMOUNTS] === '1');
  setNumberStyle(settings[NUMBER_FORMAT] === 'international' ? 'international' : 'indian');
  setWeekStart(settings[WEEK_START] === 'sun' ? 0 : 1);

  // The sidebar's switch is a switch: it says light or dark outright, so
  // Auto, which would only flip it back at the next boundary, is left.
  const toggleTheme = useCallback(() => {
    setDisplayState((was) => {
      const next = { ...was, mode: (theme === 'light' ? 'dark' : 'light') as Display['mode'] };
      saveDisplay(next);
      return next;
    });
  }, [theme]);

  const [reviewCapture, setReviewCapture] = useState<string | null>(null);
  const [discussCapture, setDiscussCapture] = useState<string | null>(null);
  const [editCapture, setEditCapture] = useState<string | null>(null);
  const [viewTransaction, setViewTransaction] = useState<string | null>(null);

  const dismissToast = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (message: string, tone: Toast['tone'] = 'ok', undo?: () => void, action?: Toast['action']) => {
      const id = ++toastSeq.current;
      setToasts((list) => [...list.slice(-2), { id, message, tone, undo, action }]);
      if (tone !== 'busy') window.setTimeout(() => dismissToast(id), undo || action ? 6500 : 3200);
      return id;
    },
    [dismissToast],
  );

  /** Says what became of a capture. One that waits gets a Review button
   *  that opens it in the Inbox. */
  const sayIngested = useCallback(
    (done: CaptureIngested) => {
      if (done.status === 'pending') {
        toast(done.summary, 'ok', undefined, { label: 'Review', run: () => setReviewCapture(done.id) });
      } else if (done.status === 'posted' && done.transactionId) {
        const id = done.transactionId;
        toast(done.summary, 'ok', undefined, { label: 'View', run: () => setViewTransaction(id) });
      } else {
        toast(done.summary);
      }
    },
    [toast],
  );

  const refresh = useCallback(
    async (forMonth: string, forSpan: number) => {
      // eslint-disable-next-line prefer-const
      let [
        nextAccounts, nextCategories, nextUsage, nextDebts, nextHoldings, nextOverview,
        nextSettings, nextLabels, nextTemplates, nextPlans, nextCaptures, nextSpoken,
        nextFolders, nextPeople,
      ] = await Promise.all([
        api.listAccounts(),
        api.listCategories(),
        api.categoryUsage(),
        api.listDebts(),
        api.listHoldings(),
        api.overview(forMonth, forSpan),
        api.listSettings(),
        api.listLabels(),
        api.listTemplates(),
        api.listPlans(),
        api.listCaptures(),
        api.captureHistory(),
        api.listFolders(),
        // Faces are a nicety: a book that can't list them still opens.
        api.listPeople().catch(() => [] as Person[]),
      ]);
      // After the first read, a transition: the redraw of everything that
      // reads the book is broken up and gives way to whatever is moving, a
      // sheet sliding out as its save lands above all. The first read is
      // applied at once, since the app shows itself as soon as it returns.
      const apply = opened.current ? startTransition : (f: () => void) => f();
      apply(() => {
      setAccounts(nextAccounts);
      setCategories(nextCategories);
      setCategoryUsage(nextUsage);
      setDebts(nextDebts);
      setHoldings(nextHoldings);
      setOverview(nextOverview);
      // Hidden on open: the first read of the book this launch puts the veil
      // back on, whatever the last sitting left it as.
      if (!opened.current) {
        opened.current = true;
        if (nextSettings[HIDE_ON_OPEN] === '1' && nextSettings[HIDE_AMOUNTS] !== '1') {
          nextSettings = { ...nextSettings, [HIDE_AMOUNTS]: '1' };
          api.setSetting(HIDE_AMOUNTS, '1').catch(() => {});
        }
      }
      setSettings(nextSettings);
      setLabels(nextLabels);
      setPeople(nextPeople);
      setFolders(nextFolders);
      setTemplates(nextTemplates);
      setPlans(nextPlans);
      setCaptures(nextCaptures);
      setCaptureHistory(nextSpoken);
      });
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await refresh(month, span);
        if (!cancelled) {
          setFatal(null);
          setReady(true);
        }
      } catch (err) {
        if (!cancelled) {
          setFatal(err instanceof Error ? err.message : String(err));
          setReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [month, span, refresh, revision]);

  // Changes applied from the Ask screen are written in Rust, outside
  // `mutate`; it says so, and every screen reading the book reads it again.
  useEffect(() => {
    if (!isDesktop) return;
    const off = listen('book-changed', () => setRevision((r) => r + 1));
    return () => {
      void off.then((f) => f());
    };
  }, []);

  /** Runs a write, surfaces failures as a toast, and refreshes derived state. */
  const mutate = useCallback(
    async <T,>(run: () => Promise<T>, success?: string): Promise<T> => {
      try {
        const result = await run();
        setRevision((r) => r + 1);
        // On the phone, a change goes to the Mac once things go quiet.
        nudgeWifiSync();
        if (success) toast(success);
        return result;
      } catch (err) {
        toast(err instanceof Error ? err.message : String(err), 'error');
        throw err;
      }
    },
    [toast],
  );

  const reload = useCallback(() => {
    setRevision((r) => r + 1);
    nudgeWifiSync();
  }, []);

  // Fetching prices writes nothing of yours, so it sits outside `mutate`: a
  // failed refresh should say so once, not read like a failed save.
  const refreshPrices = useCallback(async () => {
    setPricesRefreshing(true);
    try {
      await api.refreshPrices();
      setRevision((r) => r + 1);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setPricesRefreshing(false);
    }
  }, [toast]);

  // Reading the drop file writes nothing of yours until a capture resolves
  // cleanly, and a missing folder is not a failure worth a toast — so this
  // sits outside `mutate` and stays quiet unless something actually landed.
  const syncCaptures = useCallback(async () => {
    try {
      const result = await api.syncCaptures();
      setLastCaptureSync(result);
      if (result.found > 0) {
        setRevision((r) => r + 1);
        const posted = result.posted === 1 ? '1 transaction added' : `${result.posted} transactions added`;
        toast(
          result.pending > 0
            ? `${posted}, ${result.pending} waiting in the Inbox`
            : posted,
        );
      }
    } catch (err) {
      // Said once, on the screen that cares: a drop file that cannot be read
      // is a setup problem, not something to interrupt the day with.
      setLastCaptureSync(null);
      console.warn('captures', err);
    }
  }, [toast]);

  // What the phone said while you were away. Read as the book opens, and
  // again whenever you come back to the window — iCloud delivers on its own
  // schedule, and the moment you look is the moment it matters.
  //
  // Two events, not one. `focus` is what a window regains on the Mac; on iOS
  // there is no window to focus and WKWebView fires it unreliably, so the app
  // coming back to the foreground arrives as `visibilitychange` instead. Both
  // are listened for and the sync is idempotent, so a platform that sends
  // both costs one extra read of a file that is usually empty.
  useEffect(() => {
    if (!ready) return;
    void syncCaptures();
    const onFocus = () => void syncCaptures();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncCaptures();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ready, syncCaptures]);

  // Wi-Fi sync with the Mac, on the phone: on open, on coming back to the
  // front, and every few minutes. Does nothing on the Mac or until paired.
  useWifiAutoSync(ready);

  // Today's backup, if it hasn't been taken. The app takes it itself at
  // launch and checks every minute while open, but iOS freezes that check
  // while the app is in the background, so a midnight slept through is caught
  // here the moment the app comes back to the front.
  useEffect(() => {
    const due = () => {
      if (document.visibilityState === 'visible') {
        api.backupIfDue().catch((err) => console.warn('backup', err));
      }
    };
    window.addEventListener('focus', due);
    document.addEventListener('visibilitychange', due);
    return () => {
      window.removeEventListener('focus', due);
      document.removeEventListener('visibilitychange', due);
    };
  }, []);

  // Prices go stale overnight, so top them up once after the book loads. Doing
  // it here rather than inside the screen keeps the Overview's net worth right
  // even when the Investments screen is never opened.
  // On the phone, people are read again from Contacts once a launch: a new
  // photo or number, and names in the book that match a contact exactly.
  // Never asks for access; Settings › Contacts does that.
  const peopleRef = useRef(people);
  peopleRef.current = people;
  const debtsRef = useRef(debts);
  debtsRef.current = debts;
  const refreshContacts = useCallback(async () => {
    if (!onIOS) return 0;
    const merchants = await api.knownMerchants().catch(() => [] as string[]);
    const names = [...debtsRef.current.map((d) => d.counterparty), ...merchants];
    return refreshPeople(peopleRef.current, names, async (inputs) => {
      await api.savePeople(inputs);
      setRevision((r) => r + 1);
      nudgeWifiSync();
    });
  }, []);
  const contactsRead = useRef(false);
  useEffect(() => {
    if (!ready || contactsRead.current || !onIOS) return;
    contactsRead.current = true;
    refreshContacts().catch(() => {});
  }, [ready, refreshContacts]);

  const primed = useRef(false);
  useEffect(() => {
    if (!ready || primed.current || !holdings.length) return;
    primed.current = true;
    const today = new Date().toISOString().slice(0, 10);
    // Only what the market prices. A deposit earns at a rate written into its
    // own terms — it has no NAV to go stale, and asking after one meant every
    // book holding nothing but deposits went to the network on every launch.
    const priced = holdings.filter((h) => !isDeposit(h.kind));
    if (priced.some((h) => !h.priceAsOf || h.priceAsOf < today)) void refreshPrices();
  }, [ready, holdings, refreshPrices]);

  const value = useMemo<Store>(
    () => ({
      ready,
      fatal,
      accounts,
      categories,
      categoryUsage,
      debts,
      holdings,
      labels,
      people,
      savePerson: (input) => mutate(() => api.savePerson(input)),
      savePeople: (inputs) => mutate(() => api.savePeople(inputs)),
      deletePerson: (id) => mutate(() => api.deletePerson(id)),
      refreshContacts,
      folders,
      templates,
      plans,
      overview,
      month,
      setMonth,
      span,
      setSpan,
      theme,
      display,
      setDisplay,
      toggleTheme,
      settings,
      // Kept locally as well as written down, so a toggle answers at once
      // rather than after a round trip through the book.
      saveSetting: async (key, value) => {
        setSettings((was) => ({ ...was, [key]: value }));
        await api.setSetting(key, value);
      },
      toasts,
      toast,
      dismissToast,
      reviewCapture,
      setReviewCapture,
      discussCapture,
      setDiscussCapture,
      editCapture,
      setEditCapture,
      viewTransaction,
      setViewTransaction,
      sayIngested,
      revision,
      saveAccount: (input) =>
        mutate(
          () => api.saveAccount(input),
          input.id ? 'Account updated' : 'Account added',
        ),
      deleteAccount: (id) =>
        mutate(() => api.deleteAccount(id), 'Account deleted'),
      setAccountArchived: (id, archived) =>
        mutate(
          () => api.setAccountArchived(id, archived),
          archived ? 'Account archived' : 'Account restored',
        ),
      cardTerms: (accountId) => api.cardTerms(accountId),
      saveCardTerm: (accountId, effectiveOn, terms) =>
        mutate(() => api.saveCardTerm(accountId, effectiveOn, terms), 'Change recorded'),
      deleteCardTerm: (id) => mutate(() => api.deleteCardTerm(id), 'Change removed'),
      saveCategory: (input) =>
        mutate(
          () => api.saveCategory(input),
          input.id ? 'Category updated' : 'Category added',
        ),
      reorderCategories: (ids) => mutate(() => api.reorderCategories(ids), 'Order saved'),
      reassignCategory: (from, to, includeChildren) =>
        mutate(() => api.reassignCategory(from, to, includeChildren), 'Transactions moved'),
      deleteCategory: (id, options) =>
        mutate(
          () =>
            api.deleteCategory(
              id,
              options?.reassignTo ?? null,
              options?.deleteChildren ?? false,
            ),
          'Category deleted',
        ),
      saveDebt: (input) =>
        mutate(() => api.saveDebt(input), input.id ? 'Debt updated' : 'Debt added'),
      deleteDebt: (id) => mutate(() => api.deleteDebt(id), 'Debt deleted'),
      saveDebtPayment: (input) =>
        mutate(() => api.saveDebtPayment(input), 'Repayment recorded'),
      deleteDebtPayment: (id) =>
        mutate(() => api.deleteDebtPayment(id), 'Repayment removed'),
      savePersonRepayment: (input) =>
        mutate(
          async () => {
            await api.savePersonRepayment(input);
          },
          input.spreadId ? 'Repayment updated' : 'Repayment recorded',
        ),
      deletePersonRepayment: (id) =>
        mutate(() => api.deletePersonRepayment(id), 'Repayment removed'),
      saveDebtAddition: (input) =>
        mutate(() => api.saveDebtAddition(input), input.id ? 'Debt updated' : 'Added to the debt'),
      deleteDebtAddition: (id) =>
        mutate(() => api.deleteDebtAddition(id), 'Taken off the debt'),
      saveHolding: (input) =>
        mutate(
          () => api.saveHolding(input),
          input.id ? 'Holding updated' : 'Holding added',
        ),
      deleteHolding: (id) => mutate(() => api.deleteHolding(id), 'Holding deleted'),
      saveLot: (input) =>
        mutate(
          () => api.saveInvestmentLot(input),
          input.kind === 'buy' ? 'Purchase recorded' : 'Sale recorded',
        ),
      deleteLot: (id) => mutate(() => api.deleteInvestmentLot(id), 'Entry removed'),
      refreshPrices,
      pricesRefreshing,
      saveTransaction: (input) => mutate(() => api.saveTransaction(input)),
      deleteTransaction: (id) => mutate(() => api.deleteTransaction(id)),
      updateTransactions: (ids, patch) => mutate(() => api.updateTransactions(ids, patch)),
      deleteTransactions: (ids) => mutate(() => api.deleteTransactions(ids)),
      listTransactions: (query) => api.listTransactions(query),
      transactionSummary: (query) => api.transactionSummary(query),
      commitStatementImport: (accountId, rows) =>
        mutate(() => api.commitStatementImport(accountId, rows)),
      confirmTriage: (ids) => mutate(() => api.confirmTriage(ids)),
      labelTransactions: (ids, labelId, on) =>
        mutate(() => api.labelTransactions(ids, labelId, on)),
      captures,
      captureHistory,
      lastCaptureSync,
      syncCaptures,
      postCapture: (id, input) => mutate(() => api.postCapture(id, input), 'Added to the ledger'),
      dismissCapture: (id) => mutate(() => api.dismissCapture(id), 'Capture dismissed'),
      reload,
      linkSignal: (id, transactionId) => mutate(() => api.signalLink(id, transactionId), 'Added to that payment'),
      apartSignal: (id) => mutate(() => api.signalApart(id), 'Kept apart'),
      unlinkSignal: (id) => mutate(() => api.signalUnlink(id), 'Taken off, and waiting in the Inbox'),
      takeSignal: (id, field) => mutate(() => api.signalTake(id, field)),
      logCapture: async (text, image, account, asked) => {
        const done = await mutate(() => api.captureIngest(text, image, undefined, account ?? null, asked ?? null));
        sayIngested(done);
        return done;
      },
      logSharedFile: async (path, note, account, asked) => {
        const done = await mutate(() => api.sharedLogFile(path, note, account ?? null, asked ?? null));
        sayIngested(done);
        return done;
      },
      saveLabel: (input) =>
        mutate(() => api.saveLabel(input), input.id ? 'Label updated' : 'Label added'),
      deleteLabel: (id) => mutate(() => api.deleteLabel(id), 'Label deleted'),
      saveFolder: (input) =>
        mutate(() => api.saveFolder(input), input.id ? 'Folder updated' : 'Folder added'),
      deleteFolder: (id) => mutate(() => api.deleteFolder(id), 'Folder deleted'),
      // What it says is what actually changed: gathering a run you have
      // already gathered should not claim to have put it somewhere twice.
      addToFolder: (folderId, ids) =>
        mutate(async () => {
          const added = await api.addToFolder(folderId, ids);
          return added;
        }).then((added) => {
          const name = folders.find((f) => f.id === folderId)?.name;
          toast(
            added === 0
              ? `Already in ${name ?? 'the folder'}`
              : `${added} ${added === 1 ? 'entry' : 'entries'} into ${name ?? 'the folder'}`,
          );
          return added;
        }),
      removeFromFolder: (folderId, ids) =>
        mutate(
          () => api.removeFromFolder(folderId, ids),
          ids.length === 1 ? 'Taken out of the folder' : `${ids.length} taken out`,
        ),
      savePlan: (input) =>
        mutate(() => api.savePlan(input), input.id ? 'Plan updated' : 'Plan added'),
      deletePlan: (id) => mutate(() => api.deletePlan(id), 'Plan removed'),
      setPlanArchived: (id, archived) =>
        mutate(
          () => api.setPlanArchived(id, archived),
          archived ? 'Plan put away' : 'Plan brought back',
        ),
      skipPlan: (id) => mutate(() => api.skipPlan(id), 'Skipped this one'),
      payPlan: (id, input) => mutate(() => api.payPlan(id, input)),
      linkPlanPostings: (planId, ids) =>
        mutate(
          () => api.linkPlanPostings(planId, ids),
          ids.length === 1 ? 'Payment linked' : `${ids.length} payments linked`,
        ),
      unlinkPlanPosting: (planId, transactionId) =>
        mutate(() => api.unlinkPlanPosting(planId, transactionId), 'Payment unlinked'),
      saveTemplate: (input) =>
        mutate(
          () => api.saveTemplate(input),
          input.id ? 'Template updated' : 'Template saved',
        ),
      deleteTemplate: (id) => mutate(() => api.deleteTemplate(id), 'Template deleted'),
      // No toast and no error of its own: a count that failed to go up is
      // nothing the person writing a transaction needs to hear about.
      markTemplateUsed: async (id) => {
        try {
          await api.useTemplate(id);
          setRevision((r) => r + 1);
        } catch {
          /* the posting is written, which is the part that mattered */
        }
      },
      resetAll: () => mutate(() => api.resetAll(), 'Everything cleared'),
      setTaxTag: (categoryId, tag) => mutate(() => api.setTaxTag(categoryId, tag)),
    }),
    [
      ready,
      fatal,
      accounts,
      categories,
      categoryUsage,
      debts,
      holdings,
      labels,
      people,
      refreshContacts,
      folders,
      templates,
      plans,
      overview,
      month,
      span,
      theme,
      display,
      setDisplay,
      toggleTheme,
      settings,
      toasts,
      toast,
      dismissToast,
      reviewCapture,
      setReviewCapture,
      discussCapture,
      setDiscussCapture,
      editCapture,
      setEditCapture,
      viewTransaction,
      setViewTransaction,
      sayIngested,
      revision,
      mutate,
      refreshPrices,
      pricesRefreshing,
      captures,
      captureHistory,
      lastCaptureSync,
      syncCaptures,
    ],
  );

  // Less motion turns off the springs motion draws as well as the CSS ones.
  return (
    <Ctx.Provider value={value}>
      <MotionConfig reducedMotion={display.motion === 'on' ? 'always' : 'user'}>
        {children}
      </MotionConfig>
    </Ctx.Provider>
  );
}
