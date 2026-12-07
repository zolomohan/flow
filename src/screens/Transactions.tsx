import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Icon } from '../components/Icon';
import { TransactionRow } from '../components/TransactionRow';
import { SwipeRow, type SwipeAction } from '../components/SwipeRow';
import { bringTransactions, refreshChats, useChat } from '../lib/chat';
import { QuickChat } from '../components/QuickChat';
import {
  Button, Card, Chip, Confirm, Empty, IconButton, Segmented, Select, Sheet, TextInput,
  type SegmentOption, type SelectOption,
} from '../components/ui';
import { MonthNav, periodLabel } from '../components/MonthNav';
import { useStore } from '../lib/store';
import { PHONE, useMediaQuery } from '../lib/media';
import {
  dayKey, dayLabel, effectiveAmount, shortDayLabel, isCashbackCredit, money, monthWindowBounds,
} from '../lib/format';
import { itemVariants, listVariants, popover, spring } from '../lib/motion';
import type {
  Folder, Transaction, TransactionPatch, TransactionSummary, TxKind,
} from '../lib/types';
import { accountLogo, accountTint } from '../components/MerchantLogo';
import { GLASS_RESTORE, holdNativeTabs, nativeHaptic, onIOS } from '../lib/nativeTabs';
import { useNativeSearch } from '../lib/nativeField';
import { useNativeDock } from '../lib/nativeDock';

type KindFilter = 'all' | TxKind;
/** The windows the strip names outright. */
type NamedRange = 'month' | 'quarter' | 'year' | 'all';
/** …plus the one it grows when a breakdown arrives on a period none of them
 *  name — the dashboard can be set to any number of months. */
type Range = NamedRange | 'window';
type Side = 'either' | 'from' | 'to';

/** Which end of a posting the chosen accounts sit on. Only transfers have two. */
const SIDES: SegmentOption<Side>[] = [
  { value: 'either', label: 'Either way' },
  { value: 'from', label: 'Out of', icon: 'arrow-up-right' },
  { value: 'to', label: 'Into', icon: 'arrow-down-left' },
];

/** Whether the picked categories are what the ledger shows or what it hides. */
type CategoryMode = 'only' | 'hide';
const CATEGORY_MODES: SegmentOption<CategoryMode>[] = [
  { value: 'only', label: 'Show only' },
  { value: 'hide', label: 'Hide', icon: 'eye-off' },
];

/** Who paid: you, out of an account of yours, or a friend who covered it. */
type PaidBy = 'anyone' | 'me' | 'others';
const PAID_BY: SegmentOption<PaidBy>[] = [
  { value: 'anyone', label: 'Anyone' },
  { value: 'me', label: 'Me' },
  { value: 'others', label: 'Someone else' },
];

const KIND_FILTERS: SegmentOption<KindFilter>[] = [
  { value: 'all', label: 'All' },
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
];

const RANGES: SegmentOption<Range>[] = [
  { value: 'month', label: 'Month' },
  { value: 'quarter', label: '3 months' },
  { value: 'year', label: 'Year' },
  { value: 'all', label: 'All time' },
];

/** How many months each named range covers. Zero means unbounded. */
const RANGE_SPAN: Record<NamedRange, number> = { month: 1, quarter: 3, year: 12, all: 0 };

/** Which range a window of `span` months goes by, when one of them names it.
 *  No span at all is a question about the whole book. */
function rangeFor(span: number | undefined): Range {
  if (!span) return 'all';
  const named = (Object.keys(RANGE_SPAN) as NamedRange[]).find((r) => RANGE_SPAN[r] === span);
  return named ?? 'window';
}

/**
 * Rows loaded at a time. Each one animates in on a stagger, so a whole six-year
 * ledger arriving at once would spend minutes doing it — the page is what keeps
 * the list quick, not a cap on what you can reach.
 */
const PAGE = 300;

/**
 * Past a certain length the stagger stops being a flourish and becomes a wait —
 * five thousand rows at 28ms apart is over two minutes of animation. Long lists
 * simply appear.
 */
const STAGGER_UP_TO = 120;
/** The Ask Claude menu's first choice, as against a saved chat's id. */
const PLAIN_LIST = { initial: {}, animate: { transition: { staggerChildren: 0 } } };

export function Transactions({
  onOpenTransaction, onSplitTransaction, onOweTransaction, onRefundTransaction,
  onAddTransaction, accountFocus, categoryFocus, labelFocus, onFocusUsed,
  picking, pickMany, initialSearch, onAskAbout, onQuickAsk,
}: {
  onOpenTransaction: (tx: Transaction) => void;
  /** Opens a row straight into its split editor. Absent while picking. */
  onSplitTransaction?: (tx: Transaction) => void;
  /** Makes the whole of a row a debt in someone's name. Absent while picking. */
  onOweTransaction?: (tx: Transaction) => void;
  /** Opens a new posting that gives a row back. Absent while picking. */
  onRefundTransaction?: (tx: Transaction) => void;
  onAddTransaction?: () => void;
  /** Set when arriving from an account elsewhere in the app. */
  accountFocus?: { ids: string[]; token: number };
  /** Set when arriving from a category on a breakdown. `span` is how many
   *  months that breakdown was about, when it was about a period at all. */
  categoryFocus?: { ids: string[]; token: number; span?: number };
  /** Set when arriving from a label on the Labels screen. */
  labelFocus?: { ids: string[]; token: number };
  /**
   * Says the focus has been acted on, so it is not handed over again. A focus
   * is an instruction given on the way here, not a setting: without this, a
   * filter you cleared comes back every time you leave the ledger and return,
   * because the screen remounts and reads the same instruction afresh.
   */
  onFocusUsed?: () => void;
  /**
   * Rendered inside the link-a-record modal. The screen's own title and the
   * running totals belong to the page rather than the task, and choosing a row
   * picks it instead of opening it for editing — everything else, the search,
   * the filters and the date ranges, works exactly as it does on the page.
   */
  picking?: boolean;
  /**
   * Picking several at once rather than one — attaching a run of payments to
   * a planned payment, say. The ledger's own selection does the work, so
   * shift-ranges, the day headers and the filters all behave as they do on
   * the page; only what sits in the bar at the bottom changes. The selection
   * outlives a change of search, so a run can be gathered a few at a time.
   */
  pickMany?: { label: string; onConfirm: (ids: string[]) => void };
  /** What the search box starts with, for a picker opened about something. */
  initialSearch?: string;
  /** Goes to Ask, once picked rows have been brought into a chat there. */
  onAskAbout?: () => void;
  /** The phone's way to ask about picked rows: the same chat panel the +
   *  opens, about these, rather than a box of its own over the ledger. */
  onQuickAsk?: (ids: string[], known: Transaction[]) => void;
}) {
  const {
    accounts, categories, labels, folders, addToFolder, removeFromFolder, labelTransactions,
    month, setMonth, listTransactions, transactionSummary,
    revision, updateTransactions, deleteTransactions, confirmTriage, toast,
  } = useStore();
  const [search, setSearch] = useState(initialSearch ?? '');
  /* Search is a button until it is wanted: tapping it brings the field in
     with the cursor in it, and finishing — Escape, the close, or leaving it
     empty — puts it away again. A search still in force when the field goes
     leaves the button lit, so the list never looks whole when it is not. */
  const [searchOpen, setSearchOpen] = useState(Boolean(initialSearch));
  const closeSearch = (clear: boolean) => {
    if (clear) setSearch('');
    setSearchOpen(false);
  };
  const [debounced, setDebounced] = useState(initialSearch ?? '');
  const [kind, setKind] = useState<KindFilter>('all');
  // Picking a run of past payments is nearly always about more than the
  // month in view, so that picker opens on the whole book.
  // On a phone the ledger is one long list, loaded as it scrolls: it opens
  // on everything, and a period is a filter you set (Filters, Dates).
  const [range, setRange] = useState<Range>(
    pickMany || window.matchMedia(PHONE).matches ? 'all' : 'month',
  );
  // How many months the unnamed window covers, when the strip is on it.
  const [windowSpan, setWindowSpan] = useState(1);
  // The period Dates goes back to when switched from All time to Period.
  const lastPeriod = useRef<Range>('month');
  if (range !== 'all') lastPeriod.current = range;
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [side, setSide] = useState<Side>('either');
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [categoryMode, setCategoryMode] = useState<CategoryMode>('only');
  const [paidBy, setPaidBy] = useState<PaidBy>('anyone');
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const [showFilters, setShowFilters] = useState(false);
  /** The phone's filter sheet: which long list is open, one at a time. */
  const [fold, setFold] = useState<string | null>(null);
  const toggleFold = (id: string) => setFold((now) => (now === id ? null : id));
  const phone = useMediaQuery(PHONE);
  /* On a phone the tick boxes stand only while choosing: Select in the head,
     or a long press on a row, puts them up, and Done takes them away. */
  const [selecting, setSelecting] = useState(false);
  const [rows, setRows] = useState<Transaction[]>([]);
  const [summary, setSummary] = useState<TransactionSummary | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [loading, setLoading] = useState(true);
  // Rows picked out for one change over all of them. Held by id, so a row
  // stays picked while the list re-queries underneath it.
  const [picked, setPicked] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const filterAnchor = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search), 160);
    return () => window.clearTimeout(timer);
  }, [search]);

  // Arriving from an account card: apply its filter. The chips under the
  // toolbar say the list is narrowed rather than mysteriously short.
  useEffect(() => {
    if (!accountFocus?.token) return;
    setAccountIds(accountFocus.ids);
    onFocusUsed?.();
  }, [accountFocus?.token]);

  // Arriving from a breakdown. One that was about a period — the dashboard's
  // — is asking "what was in here in August", so the ledger opens on that same
  // window; one that stands for the whole book sends no period, and every
  // entry filed under the category is the answer.
  useEffect(() => {
    if (!categoryFocus?.token) return;
    setCategoryIds(categoryFocus.ids);
    setCategoryMode('only');
    if (categoryFocus.span) setWindowSpan(categoryFocus.span);
    setRange(rangeFor(categoryFocus.span));
    // Whatever the ledger was last narrowed by is not part of the question
    // being asked, and would quietly leave entries out of the answer.
    setKind('all');
    setAccountIds([]);
    setPaidBy('anyone');
    setSearch('');
    setDebounced('');
    onFocusUsed?.();
  }, [categoryFocus?.token]);

  // Arriving from a label: the same idea, over all time and with nothing
  // else narrowing what wears it.
  useEffect(() => {
    if (!labelFocus?.token) return;
    setLabelIds(labelFocus.ids);
    setRange('all');
    setKind('all');
    setAccountIds([]);
    setCategoryIds([]);
    setPaidBy('anyone');
    setSearch('');
    setDebounced('');
    onFocusUsed?.();
  }, [labelFocus?.token]);

  // A selected group stands for itself plus every category filed under it.
  const expandedCategoryIds = useMemo(() => {
    if (!categoryIds.length) return null;
    const out = new Set(categoryIds);
    for (const c of categories) {
      if (c.parentId && categoryIds.includes(c.parentId)) out.add(c.id);
    }
    return [...out];
  }, [categoryIds, categories]);

  // How many months the ledger is looking at. Zero is all of time.
  const months = range === 'window' ? windowSpan : RANGE_SPAN[range];

  // The strip only offers the window it arrived on while it is on it: a
  // "6 months" button that nothing on the page put there would be a mystery.
  const ranges = useMemo<SegmentOption<Range>[]>(
    () =>
      range === 'window'
        ? [...RANGES.slice(0, 3), { value: 'window', label: `${windowSpan} months` }, RANGES[3]]
        : RANGES,
    [range, windowSpan],
  );

  useEffect(() => {
    setShown(PAGE);
  }, [
    debounced, kind, months, accountIds, side, expandedCategoryIds, categoryMode, paidBy, labelIds,
    month,
  ]);

  useEffect(() => {
    const bounds = monthWindowBounds(months, month);
    setLoading(true);
    const query = {
      search: debounced || null,
      kinds: kind === 'all' ? null : [kind],
      accountIds: accountIds.length ? accountIds : null,
      accountSide: accountIds.length ? side : null,
      categoryIds: categoryMode === 'only' ? expandedCategoryIds : null,
      excludeCategoryIds: categoryMode === 'hide' ? expandedCategoryIds : null,
      paidBy: paidBy === 'anyone' ? null : paidBy,
      labelIds: labelIds.length ? labelIds : null,
      from: bounds.from,
      to: bounds.to,
    };
    // The totals and the count come from the filter, not from the page: they
    // have to describe the whole match even when only part of it is on screen.
    Promise.all([
      listTransactions({ ...query, limit: shown }),
      transactionSummary(query),
    ])
      .then(([nextRows, nextSummary]) => {
        setRows(nextRows);
        setSummary(nextSummary);
      })
      .catch(() => {
        setRows([]);
        setSummary(null);
      })
      .finally(() => setLoading(false));
  }, [
    debounced, kind, months, accountIds, side, expandedCategoryIds, categoryMode, paidBy, labelIds,
    month, shown, listTransactions, transactionSummary, revision,
  ]);


  /** Where each row sits in the whole list, so the cascade can run across
   *  the day groups rather than restarting inside each one. */
  const orderOf = useMemo(() => {
    const at = new Map<string, number>();
    rows.forEach((tx, i) => at.set(tx.id, i));
    return at;
  }, [rows]);

  // Day buckets, each with its own net, so the list reads like a statement.
  const days = useMemo(() => {
    const map = new Map<string, Transaction[]>();
    for (const tx of rows) {
      // A transfer into the account being read sits on the day it arrived.
      const key = dayKey(tx.ledgerAt ?? tx.occurredAt);
      const bucket = map.get(key);
      if (bucket) bucket.push(tx);
      else map.set(key, [tx]);
    }
    // Within a day, the one added most recently first.
    for (const items of map.values()) items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return [...map.entries()].map(([key, items]) => ({
      key,
      items,
      // A purchase counts for what it cost once the card's cashback is off
      // it, so the credit that later pays that cashback out adds nothing.
      net: items.reduce(
        (sum, tx) =>
          isCashbackCredit(tx)
            ? sum
            : sum +
              (tx.kind === 'income'
                ? tx.amount
                : tx.kind === 'expense'
                  ? -effectiveAmount(tx)
                  : 0),
        0,
      ),
    }));
  }, [rows]);

  // The tree, narrowed by the category search. A group survives if it matches
  // or if any of its children do, and then only the matching children show.
  const visibleGroups = useMemo(
    () =>
      categories
        .filter((c) => !c.parentId)
        .map((group) => ({ group, children: categories.filter((c) => c.parentId === group.id) })),
    [categories],
  );

  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  // Only what is actually on screen can stay picked: narrowing the filters
  // until a row is gone should not leave it in a change you make afterwards.
  const pickedSet = useMemo(() => {
    const here = new Set(rows.map((r) => r.id));
    return new Set(picked.filter((id) => here.has(id)));
  }, [picked, rows]);

  const pick = (tx: Transaction, range: boolean) => {
    // Shift picks the run between the last one and this, which is how a
    // month of one merchant gets filed in a single go.
    if (range && anchor) {
      const from = rows.findIndex((r) => r.id === anchor);
      const to = rows.findIndex((r) => r.id === tx.id);
      if (from >= 0 && to >= 0) {
        const [a, b] = from < to ? [from, to] : [to, from];
        const run = rows.slice(a, b + 1).map((r) => r.id);
        setPicked((was) => [...new Set([...was, ...run])]);
        setAnchor(tx.id);
        return;
      }
    }
    setPicked((was) => toggle(was, tx.id));
    setAnchor(tx.id);
  };

  // Only the side of the ledger the picked rows are on: filing an expense
  // under an income category is not a thing that can be meant.
  const bulkCategories = useMemo<SelectOption[]>(() => {
    const kinds = new Set(
      rows.filter((r) => pickedSet.has(r.id) && r.kind !== 'transfer').map((r) => r.kind),
    );
    const wanted = kinds.size === 1 ? [...kinds][0] : null;
    return categories
      .filter((c) => !wanted || c.kind === wanted)
      .map((c) => ({
        value: c.id,
        label: c.name,
        icon: c.icon,
        color: c.color,
        child: !!c.parentId,
        // A group names what is under it; things are filed on the leaves.
        heading: !c.parentId && categories.some((k) => k.parentId === c.id),
        under: c.parentId
          ? categories.find((p) => p.id === c.parentId)?.name ?? undefined
          : undefined,
      }));
  }, [categories, rows, pickedSet]);

  const bulkAccounts = useMemo<SelectOption[]>(
    () =>
      accounts
        .filter((a) => !a.archived)
        .map((a) => ({
          value: a.id,
          label: a.name,
          hint: a.institution ?? undefined,
          icon: a.icon,
          logo: accountLogo(a) ?? undefined,
          tile: true,
          color: accountTint(a),
        })),
    [accounts],
  );

  // Clearing the picks is leaving select mode: the card going is the way out.
  const clearPicked = () => {
    setPicked([]);
    setAnchor(null);
    setSelecting(false);
  };

  // The popup dismisses like any other: a click elsewhere, or Escape. Only
  // the window's popup: on a phone the filters are a sheet, every tap in
  // which is "elsewhere" to the button, and closed the sheet under the
  // finger (Only / Hide, the first tap many made).
  useEffect(() => {
    if (!showFilters || (phone && !picking)) return;
    const onDown = (e: MouseEvent) => {
      if (!filterAnchor.current?.contains(e.target as Node)) setShowFilters(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setShowFilters(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showFilters, phone, picking]);

  const clearFilters = () => {
    setAccountIds([]);
    setCategoryIds([]);
    setCategoryMode('only');
    setPaidBy('anyone');
    setLabelIds([]);
    setSide('either');
  };

  // Escape drops a selection, the way it dismisses everything else. ⌘A takes
  // the whole ledger as it currently reads — the filters and the search are
  // how you say what "all" means, and taking everything the book holds
  // regardless would ignore what you just typed.
  //
  // Not while the cursor is in a field: ⌘A there is select-all-text, and
  // stealing it would be taking a key back off the person using it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && picked.length) return clearPicked();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        const at = document.activeElement;
        const typing =
          at instanceof HTMLInputElement ||
          at instanceof HTMLTextAreaElement ||
          (at instanceof HTMLElement && at.isContentEditable);
        if (typing || !rows.length) return;
        e.preventDefault();
        setPicked(rows.map((r) => r.id));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [picked.length, rows]);

  // What a change can be applied to, which is not always everything picked:
  // a transfer has no category, and a split bill takes its own from its parts.
  const chosen = rows.filter((r) => pickedSet.has(r.id));

  // Picked rows can be taken to Ask: into a new chat, or into a saved one
  // whose conversation they are then asked about alongside.
  const { chats } = useChat();
  const someonePicked = pickedSet.size > 0;
  useEffect(() => {
    if (someonePicked && onAskAbout) void refreshChats();
  }, [someonePicked, onAskAbout]);
  const [quick, setQuick] = useState<{ ids: string[]; known: Transaction[] } | null>(null);
  const openQuick = () => {
    if (chosen.length && onQuickAsk) {
      onQuickAsk(chosen.map((r) => r.id), chosen);
      return;
    }
    if (chosen.length) setQuick({ ids: chosen.map((r) => r.id), known: chosen });
  };
  // "/" asks about what is picked, right here.
  useEffect(() => {
    if (!onAskAbout || pickMany || !someonePicked || quick) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const at = document.activeElement;
      if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement || (at instanceof HTMLElement && at.isContentEditable)) return;
      e.preventDefault();
      openQuick();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  const askAbout = async (chatId: string | null) => {
    await bringTransactions(chosen.map((r) => r.id), chosen, chatId);
    onAskAbout?.();
  };
  const categorisable = chosen.filter((r) => r.kind !== 'transfer' && !r.splits.length).length;

  // Where a run of rows can be gathered to. A folder holds names rather than
  // money, so this is the one bulk action that changes nothing about the rows
  // it is applied to.
  // Newest first: by when it was made or last had something put in it.
  const foldersByRecency = useMemo(
    () => [...folders].sort((a, b) => folderRecency(b).localeCompare(folderRecency(a))),
    [folders],
  );
  const bulkFolders = useMemo<SelectOption[]>(
    () =>
      foldersByRecency
        .map((f) => ({
        value: f.id,
        label: f.name,
        icon: f.icon,
        color: f.color,
        hint: f.count ? `${f.count} in it` : 'empty',
      })),
    [foldersByRecency],
  );

  // Pins, on and off. Only labels something in the selection already wears
  // can be taken off — offering the whole list would be offering to do
  // nothing, dressed up as an action.
  const bulkLabels = useMemo<SelectOption[]>(
    () =>
      labels.map((l) => ({
        value: l.id,
        label: l.name,
        color: l.color,
        hint: l.count ? `on ${l.count}` : 'unused',
      })),
    [labels],
  );
  const wornByChosen = useMemo<SelectOption[]>(() => {
    const counts = new Map<string, number>();
    for (const row of chosen) {
      for (const label of row.labels) {
        counts.set(label.id, (counts.get(label.id) ?? 0) + 1);
      }
    }
    return labels
      .filter((l) => counts.has(l.id))
      .map((l) => ({
        value: l.id,
        label: l.name,
        color: l.color,
        hint: `on ${counts.get(l.id)} of ${chosen.length}`,
      }));
  }, [labels, chosen]);

  const pinLabel = async (labelId: string, on: boolean) => {
    setWorking(true);
    try {
      const name = labels.find((l) => l.id === labelId)?.name ?? 'Label';
      const changed = await labelTransactions([...pickedSet], labelId, on);
      toast(
        changed === 0
          ? on
            ? `Every one already wore ${name}`
            : `None of them wore ${name}`
          : `${name} ${on ? 'pinned on' : 'taken off'} ${changed}`,
      );
      clearPicked();
    } catch {
      /* the store has already said what went wrong */
    } finally {
      setWorking(false);
    }
  };

  const fileInFolder = async (folderId: string) => {
    setWorking(true);
    try {
      await addToFolder(folderId, [...pickedSet]);
      clearPicked();
    } catch {
      /* the store has already said what went wrong */
    } finally {
      setWorking(false);
    }
  };

  const applyToPicked = async (patch: TransactionPatch, said: string) => {
    setWorking(true);
    try {
      const done = await updateTransactions([...pickedSet], patch);
      toast(
        done.skipped
          ? `${said} · ${done.skipped} left alone`
          : `${said}`,
      );
      clearPicked();
    } catch {
      /* the store has already said what went wrong */
    } finally {
      setWorking(false);
    }
  };

  // A bulk delete is the one action here with no way back, so it is asked
  // for twice: once on the toolbar, once in a dialog that says how many.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  /* A delete asked for by swiping one row: it borrows the selection to say
     which, and gives it back if the answer is no. */
  const [swipeDelete, setSwipeDelete] = useState(false);
  /* The labels and folders of one row, opened by swiping it right. The
     sets are the sheet's own copy, so a tick shows at once. */
  const [tagging, setTagging] = useState<{
    tx: Transaction; labels: Set<string>; folders: Set<string>;
    /** Which swipe opened it: Label shows the labels, Folder the folders. */
    showing: 'labels' | 'folders';
  } | null>(null);
  const openTags = (tx: Transaction, showing: 'labels' | 'folders') =>
    setTagging({
      tx,
      showing,
      labels: new Set(tx.labels.map((l) => l.id)),
      folders: new Set(tx.folders.map((f) => f.id)),
    });
  const toggleTag = async (which: 'labels' | 'folders', id: string) => {
    if (!tagging) return;
    const on = !tagging[which].has(id);
    const next = new Set(tagging[which]);
    if (on) next.add(id);
    else next.delete(id);
    setTagging({ ...tagging, [which]: next });
    try {
      if (which === 'labels') await labelTransactions([tagging.tx.id], id, on);
      else if (on) await addToFolder(id, [tagging.tx.id]);
      else await removeFromFolder(id, [tagging.tx.id]);
    } catch {
      /* the store has already said what went wrong */
    }
  };
  /* Swiping right (the left edge) is for changing the row itself: Delete at
     the outside, then Owed and Split. Swiping left (the right edge) is for
     filing it and asking about it: Folder, Label, and Ask AI at the end. */
  const askAboutOne = (tx: Transaction) => {
    if (onQuickAsk) onQuickAsk([tx.id], [tx]);
    else setQuick({ ids: [tx.id], known: [tx] });
  };
  const swipeActions = (tx: Transaction): { leading: SwipeAction[]; trailing: SwipeAction[] } => ({
    leading: [
      {
        icon: 'trash-2',
        label: 'Delete',
        tone: 'red',
        onClick: () => {
          setPicked([tx.id]);
          setSwipeDelete(true);
          setConfirmingDelete(true);
        },
      },
      ...(onOweTransaction
        ? [{ icon: 'user-round', label: 'Someone else', tone: 'gray' as const, onClick: () => onOweTransaction(tx) }]
        : []),
      ...(onSplitTransaction && tx.kind !== 'transfer'
        ? [{ icon: 'split', label: 'Split', tone: 'green' as const, onClick: () => onSplitTransaction(tx) }]
        : []),
    ],
    trailing: [
      { icon: 'folder', label: 'Folder', tone: 'blue', onClick: () => openTags(tx, 'folders') },
      { icon: 'bookmark', label: 'Label', tone: 'purple', onClick: () => openTags(tx, 'labels') },
      ...(onAskAbout || onQuickAsk
        ? [{ icon: 'sparkles', label: 'Ask Claude', tone: 'orange' as const, onClick: () => askAboutOne(tx) }]
        : []),
    ],
  });

  const removePicked = async () => {
    setConfirmingDelete(false);
    setWorking(true);
    try {
      const gone = await deleteTransactions([...pickedSet]);
      toast(`${gone} ${gone === 1 ? 'entry' : 'entries'} deleted`);
      clearPicked();
      setSwipeDelete(false);
    } catch {
      /* the store has already said what went wrong */
    } finally {
      setWorking(false);
    }
  };

  // "These are filed right" — Triage comes off, and how each was filed is
  // remembered against its counterparty for the next import.
  const reviewable =
    chosenHaveTriage(rows, pickedSet) && pickedSet.size > 0;
  const confirmPicked = async () => {
    setWorking(true);
    try {
      const done = await confirmTriage([...pickedSet]);
      toast(`${done} reviewed · how they're filed is remembered`);
      clearPicked();
    } catch {
      /* the store has already said what went wrong */
    } finally {
      setWorking(false);
    }
  };

  const activeFilters =
    accountIds.length + categoryIds.length + labelIds.length + (side === 'either' ? 0 : 1) +
    (paidBy === 'anyone' ? 0 : 1);
  const total = summary?.count ?? rows.length;
  const remaining = Math.max(total - rows.length, 0);

  // Infinite scroll: when the foot of the list comes within a screen or so
  // of view, the next page is asked for. Observed afresh after every load,
  // so a foot still in view after one page asks for the next straight away.
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const foot = moreRef.current;
    if (!foot || loading || remaining <= 0) return;
    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          seen.disconnect();
          setShown((n) => n + PAGE);
        }
      },
      { rootMargin: '0px 0px 900px 0px' },
    );
    seen.observe(foot);
    return () => seen.disconnect();
  }, [loading, remaining, rows.length]);
  const listing = rows.length > STAGGER_UP_TO ? PLAIN_LIST : listVariants;
  // Closed accounts keep their history, and some of it is the only history
  // there is — the Wallet import parks orphaned transfer legs against an
  // archived "Unlinked" account. Leaving them out made those unfindable.
  const live = accounts.filter((a) => !a.archived && !a.system);
  const closed = accounts.filter((a) => a.archived);

  const phoneLedger = phone && !picking;
  /* On the iPhone, Search grows out of its glass button into a Liquid Glass
     field across the top of the page, and stays there while it holds a
     search; cleared, or let go of empty, it goes back into the button. */
  const nativeSearch = phoneLedger && onIOS;
  const searchShown = searchOpen || search !== '';
  const searchUp = nativeSearch && searchShown;
  const searchSlot = useRef<HTMLDivElement>(null);
  /** Where the search button stood when it was pressed: gone from the
   *  capsule by the time the field is placed, it is what the field grows
   *  out of. */
  const searchFrom = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  // The capsule loses (or gets back) its search button now, not on the
  // glass's next look round.
  useEffect(() => {
    if (nativeSearch) window.dispatchEvent(new Event(GLASS_RESTORE));
  }, [searchUp, nativeSearch]);
  useNativeSearch({
    on: searchUp,
    id: 'ledger-search',
    slot: searchSlot,
    from: () => searchFrom.current,
    to: () => ledgerHead.current?.querySelector<HTMLElement>('[data-glass-item="search"]') ?? null,
    value: search,
    placeholder: 'Search merchant, note, account…',
    onChange: setSearch,
    onBlur: (v) => {
      if (!v.trim()) closeSearch(true);
      else setSearchOpen(false);
    },
    onClear: () => closeSearch(true),
  });

  /* On the phone select mode is the card: unpick the last row and both go,
     rather than leaving a mode with nothing on screen to leave it by. */
  useEffect(() => {
    if (phoneLedger && selecting && picked.length === 0) setSelecting(false);
  }, [phoneLedger, selecting, picked.length]);

  /* On the phone what is picked is changed from a toolbar in the tab bar's
     place, as Mail and Photos do it: UIKit's bar steps down for as long as
     anything is picked. */
  const dock = phoneLedger && !pickMany && pickedSet.size > 0;
  const [dockMenu, setDockMenu] = useState(false);
  const unlabelRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  /* On iOS the toolbar is UIKit's Liquid Glass (lib/nativeDock), standing
     where the page's own lays out, hidden, below it. The capsule's glyphs
     in the page's order, and ⋯'s menu as a native one. */
  const dockTools = [
    { id: 'category', symbol: 'square.on.circle' },
    { id: 'account', symbol: 'wallet.bifold' },
    { id: 'folder', symbol: 'folder' },
    ...(labels.length > 0 ? [{ id: 'label', symbol: 'tag' }] : []),
    ...(onAskAbout ? [{ id: 'ask', symbol: 'sparkles' }] : []),
  ];
  const removeLabel = () =>
    unlabelRef.current?.querySelector<HTMLButtonElement>('.select-trigger')?.click();
  const dockMenuItems = [
    ...(pickedSet.size < rows.length
      ? [{ id: 'all', title: `Select All ${rows.length.toLocaleString('en-IN')}`, symbol: 'checkmark.circle',
          run: () => setPicked(rows.map((r) => r.id)) }]
      : []),
    ...(reviewable
      ? [{ id: 'reviewed', title: 'Mark Reviewed', symbol: 'checkmark.seal', run: () => void confirmPicked() }]
      : []),
    ...(wornByChosen.length > 0
      ? [{ id: 'unlabel', title: 'Remove a Label', symbol: 'tag.slash', run: removeLabel }]
      : []),
    { id: 'delete', title: `Delete ${pickedSet.size}`, symbol: 'trash', destructive: true,
      run: () => setConfirmingDelete(true) },
  ];
  const dockLive = useNativeDock({
    on: dock,
    root: dockRef,
    count: pickedSet.size,
    disabled: working,
    tools: dockTools,
    menu: dockMenuItems,
    onDone: clearPicked,
    onTool: (id) => {
      const slot = dockRef.current?.querySelectorAll<HTMLElement>('.dock-tools > *')[
        dockTools.findIndex((t) => t.id === id)
      ];
      (slot?.querySelector<HTMLElement>('.select-trigger') ?? slot)?.click();
    },
  });
  useEffect(() => {
    if (!dock) setDockMenu(false);
  }, [dock]);
  // The tab bar steps down while the toolbar stands in its place.
  useEffect(() => {
    if (!dockLive) return;
    holdNativeTabs(true, { barOnly: true });
    return () => holdNativeTabs(false, { barOnly: true });
  }, [dockLive]);
  // The menu goes at a touch anywhere outside it, as iOS's does.
  useEffect(() => {
    if (!dockMenu) return;
    const away = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest?.('.dock-menu, .dock-more-trigger')) setDockMenu(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [dockMenu]);

  const selectable = !(picking && !pickMany) && (!phoneLedger || selecting || pickedSet.size > 0);
  /* Whether the boxes have stood at all on this visit: only then is their
     going a slide (`.was-selectable` in mobile.css), not the ledger opening. */
  const everSelectable = useRef(selectable);
  if (selectable) everSelectable.current = true;
  // The kind strip lives in the sheet on a phone, so it counts as a filter.
  const phoneFilterCount = activeFilters + (kind === 'all' ? 0 : 1) + (range === 'all' ? 0 : 1);
  const accountChips = (
        <div className="chip-row">
          {live.map((a) => (
            <Chip
              key={a.id}
              color={a.color}
              active={accountIds.includes(a.id)}
              onClick={() => setAccountIds((l) => toggle(l, a.id))}
            >
              {a.name}
            </Chip>
          ))}
          {closed.length > 0 && (
            <span className="chip-closed">
              {closed.map((a) => (
                <Chip
                  key={a.id}
                  color={a.color}
                  active={accountIds.includes(a.id)}
                  onClick={() => setAccountIds((l) => toggle(l, a.id))}
                >
                  {a.name}
                  <em>closed</em>
                </Chip>
              ))}
            </span>
          )}
        </div>
  );
  const categoryTree = (
          <div className="chip-tree">
            {/* Categories with nothing under them — income is a
                flat list — share one row rather than a line each. */}
            {visibleGroups.some(({ children }) => children.length === 0) && (
              <div className="chip-row">
                {visibleGroups
                  .filter(({ children }) => children.length === 0)
                  .map(({ group }) => (
                    <Chip
                      key={group.id}
                      color={group.color}
                      active={categoryIds.includes(group.id)}
                      onClick={() => setCategoryIds((l) => toggle(l, group.id))}
                    >
                      {group.name}
                    </Chip>
                  ))}
              </div>
            )}
            {visibleGroups.filter(({ children }) => children.length > 0).map(({ group, children }) => {
              const groupOn = categoryIds.includes(group.id);
              return (
                <div key={group.id} className="cat-branch">
                  <Chip
                    color={group.color}
                    active={groupOn}
                    onClick={() => setCategoryIds((l) => toggle(l, group.id))}
                  >
                    {group.name}
                  </Chip>
                  {children.length > 0 && (
                    <div className="cat-children">
                      {children.map((child) => (
                        <Chip
                          key={child.id}
                          color={child.color}
                          active={groupOn || categoryIds.includes(child.id)}
                          onClick={() =>
                            // Picking one out of a selected group narrows
                            // to it, rather than adding a redundant filter.
                            setCategoryIds((l) =>
                              groupOn
                                ? [...l.filter((id) => id !== group.id), child.id]
                                : toggle(l, child.id),
                            )
                          }
                        >
                          {child.name}
                        </Chip>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
  );
  const labelChips = (
          <div className="chip-row">
            {labels.map((label) => (
              <Chip
                key={label.id}
                color={label.color}
                count={label.count}
                active={labelIds.includes(label.id)}
                onClick={() => setLabelIds((l) => toggle(l, label.id))}
              >
                {/* A silent label is offered here and drawn nowhere
                    else, so the glyph says which is which. */}
                {label.silent && (
                  <Icon name="eye-off" size={10.5} strokeWidth={2.2} className="chip-quiet" />
                )}
                {label.name}
              </Chip>
            ))}
          </div>
  );
  // The same groups, hung off the button on a window and in a sheet on a
  // phone, where a popup over the list has nowhere to sit.
  const filterGroups = (
    <>
      <div className="filter-group">
        <div className="filter-head">
          <span>Accounts</span>
          {accountIds.length > 0 && !phoneLedger && (
            <Segmented
              options={SIDES}
              value={side}
              onChange={setSide}
              name="tx-side"
              size="sm"
            />
          )}
        </div>
        {accountChips}
        {accountIds.length > 0 && side !== 'either' && (
          <p className="filter-note">
            {side === 'from' ? 'Money leaving' : 'Money arriving in'}{' '}
            {accountIds.length === 1 ? 'that account' : 'those accounts'}, which only
            narrows transfers, since income and expenses touch one side.
          </p>
        )}
      </div>

      <div className="filter-group">
        <span>Paid by</span>
        <Segmented
          options={PAID_BY}
          value={paidBy}
          onChange={setPaidBy}
          name="tx-paid-by"
          size="sm"
        />
        {paidBy !== 'anyone' && (
          <p className="filter-note">
            {paidBy === 'others'
              ? 'Bills a friend paid, where your share is what you owe them. None of your accounts moved for them.'
              : 'Everything that went through an account of yours, leaving out the bills a friend paid.'}
          </p>
        )}
      </div>

      {kind === 'transfer' ? (
        <div className="filter-group">
          <span>Categories</span>
          <p className="filter-note">
            Transfers move money between your own accounts, so they are never
            categorised. Filter them by account instead.
          </p>
        </div>
      ) : (
        <div className="filter-group">
          <div className="filter-head">
            <span>Categories</span>
            <div className="filter-head-tools">
              <Segmented
                options={CATEGORY_MODES}
                value={categoryMode}
                onChange={setCategoryMode}
                name="tx-category-mode"
                size="sm"
              />
            </div>
          </div>
          {categoryMode === 'hide' && (
            <p className="filter-note">
              {categoryIds.length
                ? 'Entries filed under the ones picked are left out, along with any bill split across them.'
                : 'Pick the categories to leave out of the list.'}
            </p>
          )}
          {categoryTree}
        </div>
      )}

      {labels.length > 0 && (
        <div className="filter-group">
          <span>Labels</span>
          {labelChips}
        </div>
      )}

      {activeFilters > 0 && (
        <button className="filter-clear" onClick={clearFilters}>
          <Icon name="x" size={13} /> Clear filters
        </button>
      )}
    </>
  );

  /* The head is pinned while the days scroll under it; each day's own head
     sticks just below it, so the page is told how tall it is. */
  const ledgerHead = useRef<HTMLElement>(null);
  useEffect(() => {
    const head = ledgerHead.current;
    const screen = head?.closest<HTMLElement>('.screen');
    if (!head || !screen) return;
    const set = () => screen.style.setProperty('--ledger-head-h', `${head.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(head);
    return () => {
      ro.disconnect();
      screen.style.removeProperty('--ledger-head-h');
    };
  }, [phoneLedger]);

  return (
    <div className={`screen ${picking ? 'is-picking' : ''}`}>
      {phoneLedger ? (
        /* A phone's head: the title, with search and filters beside it as
           one glass capsule. No period under it: the list is the whole book,
           loaded as it scrolls, and a period is one of the filters. Adding is
           the + beside the tab bar; selecting is a long press on a row. */
        <header className="screen-head phone-ledger-head" ref={ledgerHead}>
          <div className={`phone-head-row ${searchUp ? 'is-searching' : ''}`}>
            {/* Searching, the title steps aside for the field, which grows
                out of the search button to stand beside the filter. */}
            <h1 className={searchUp ? 'is-away' : undefined} aria-hidden={searchUp || undefined}>Ledger</h1>
            {searchUp && <div className="phone-head-search" ref={searchSlot} />}
            {/* Finding and narrowing, as one glass capsule at the top right
                (on iOS UIKit's own, laid over this one: lib/nativeGlass). */}
            <div className="phone-head-tools">
              <div className={`glass-group ${searchUp ? 'is-single' : ''}`} data-glass-id="ledger-tools">
                {!searchUp && (
                <span
                  className={`head-search ${search && !searchOpen ? 'is-on' : ''}`}
                  data-glass-item="search"
                  data-symbol="magnifyingglass"
                  data-symbol-on="magnifyingglass.circle.fill"
                >
                  <IconButton
                    icon="search"
                    label={search ? `Search: ${search}` : 'Search'}
                    size={36}
                    onClick={(e) => {
                      if (nativeSearch) {
                        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        searchFrom.current = { x: r.left, y: r.top, width: r.width, height: r.height };
                        setSearchOpen(true);
                      } else setSearchOpen((o) => !o);
                    }}
                  />
                </span>
                )}
                <span
                  className={`head-filter ${phoneFilterCount > 0 ? 'is-on' : ''}`}
                  data-glass-item="filter"
                  data-symbol="line.3.horizontal.decrease"
                  data-symbol-on="line.3.horizontal.decrease.circle.fill"
                >
                  <IconButton icon="list-filter" label="Filters" size={36} onClick={() => setShowFilters(true)} />
                  {phoneFilterCount > 0 && <span className="head-filter-count">{phoneFilterCount}</span>}
                </span>
              </div>
            </div>
          </div>
        </header>
      ) : (
      <header className="screen-head">
        {picking ? (
          <p className="picking-count">
            {total} {total === 1 ? 'entry' : 'entries'}
            {months ? ` · ${periodLabel(month, months)}` : ' · all time'}
          </p>
        ) : (
          <div>
            <h1>Ledger</h1>
            <p>
              {total} {total === 1 ? 'entry' : 'entries'}
              {months ? ` · ${periodLabel(month, months)}` : ' · all time'}
            </p>
          </div>
        )}
        <div className="head-actions">
          {months > 0 && <MonthNav month={month} onChange={setMonth} span={months} />}
          <span className={`head-search ${search && !searchOpen ? 'is-on' : ''}`}>
            <IconButton
              icon="search"
              label={search ? `Search: ${search}` : 'Search'}
              tone="secondary"
              size={36}
              onClick={() => setSearchOpen((o) => !o)}
            />
          </span>
          {!picking && (
            <>
              <Button tone="primary" icon="plus" onClick={onAddTransaction}>
                Add transaction
              </Button>
            </>
          )}
        </div>
      </header>
      )}

      <div className="tx-toolbar">
        <AnimatePresence initial={false}>
          {searchOpen && !nativeSearch && (
            <motion.div
              key="search"
              className="search-box"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
            >
              <Icon name="search" size={16} />
              <TextInput
                autoFocus
                value={search}
                placeholder="Search merchant, note, account or category…"
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    closeSearch(false);
                  }
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
                onBlur={() => {
                  if (!search.trim()) closeSearch(true);
                  else setSearchOpen(false);
                }}
              />
              <button
                className="search-clear"
                // Before the input's blur, so the tap lands as a close.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => closeSearch(true)}
                aria-label="Clear and close search"
              >
                <Icon name="x" size={14} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        {!phoneLedger && <>
        <Segmented options={KIND_FILTERS} value={kind} onChange={setKind} name="tx-filter" size="sm" />
        <Segmented options={ranges} value={range} onChange={setRange} name="tx-range" size="sm" />
        <div className="filter-anchor" ref={filterAnchor}>
          <Button
            tone={showFilters || activeFilters ? 'primary' : 'secondary'}
            size="sm"
            icon="list-filter"
            onClick={() => setShowFilters((s) => !s)}
          >
            {activeFilters ? `Filters · ${activeFilters}` : 'Filters'}
          </Button>

          {/* The filters live in a popup off the button rather than a tray in
              the page, so opening them doesn't shove the ledger around. */}
          <AnimatePresence>
            {showFilters && (
              <motion.div
                className="filter-pop"
                variants={popover}
                initial="initial"
                animate="animate"
                exit="exit"
              >
                {filterGroups}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        </>}
      </div>

      {phoneLedger && (
        <Sheet
          open={showFilters}
          onClose={() => setShowFilters(false)}
          title="Filters"
          footer={
            <>
              <div className="foot-lead">
                <Button
                  tone="ghost"
                  icon="undo-2"
                  onClick={() => {
                    clearFilters();
                    setKind('all');
                    setRange('all');
                  }}
                  disabled={phoneFilterCount === 0}
                >
                  Reset filters
                </Button>
              </div>
              <div className="foot-actions">
                <Button tone="primary" onClick={() => setShowFilters(false)}>
                  {loading ? 'Show' : `Show ${total.toLocaleString('en-IN')}`}
                </Button>
              </div>
            </>
          }
        >
          <div className="filter-sheet fs">
            <div className="filter-group">
              <span>Type</span>
              <Segmented options={KIND_FILTERS} value={kind} onChange={setKind} name="tx-filter-m" size="sm" />
            </div>
            {/* All time unless asked. A period is the full picker: a month,
                a quarter, a year or any run of months, stepped back and forth
                by the arrows either side. */}
            {/* One picker for the dates: All time is its first choice, and
                what it says when nothing narrower is picked. */}
            <div className="filter-group">
              <span>Dates</span>
              <MonthNav
                month={month}
                onChange={(m) => {
                  setMonth(m);
                  if (range === 'all') setRange(lastPeriod.current);
                }}
                span={months || 1}
                onSpanChange={(n) => {
                  const r = rangeFor(n);
                  if (r === 'window') setWindowSpan(n);
                  setRange(r);
                }}
                allTime={range === 'all'}
                onAllTime={() => setRange('all')}
              />
            </div>
            <div className="filter-group">
              <span>Paid by</span>
              <Segmented options={PAID_BY} value={paidBy} onChange={setPaidBy} name="tx-paid-by-m" size="sm" />
            </div>
            {/* The long lists fold, one open at a time, each saying on its
                row what is picked in it. */}
            <div className="fs-group">
              <FilterFold
                id="accounts"
                icon="wallet"
                title="Accounts"
                summary={
                  accountIds.length === 0
                    ? 'All'
                    : accountIds.length === 1
                      ? accounts.find((a) => a.id === accountIds[0])?.name ?? '1 account'
                      : `${accountIds.length} accounts`
                }
                open={fold === 'accounts'}
                onToggle={toggleFold}
              >
                {accountChips}
              </FilterFold>
              <FilterFold
                id="categories"
                icon="shapes"
                title="Categories"
                summary={
                  kind === 'transfer'
                    ? 'Not for transfers'
                    : categoryIds.length === 0
                      ? 'All'
                      : `${categoryMode === 'hide' ? 'Hiding ' : ''}${
                          categoryIds.length === 1
                            ? categories.find((c) => c.id === categoryIds[0])?.name ?? '1'
                            : `${categoryIds.length}`
                        }${categoryIds.length === 1 ? '' : ' categories'}`
                }
                open={fold === 'categories'}
                onToggle={toggleFold}
                disabled={kind === 'transfer'}
              >
                <Segmented
                  options={CATEGORY_MODES}
                  value={categoryMode}
                  onChange={setCategoryMode}
                  name="tx-category-mode-m"
                  size="sm"
                />
                {categoryTree}
              </FilterFold>
              {labels.length > 0 && (
                <FilterFold
                  id="labels"
                  icon="tag"
                  title="Labels"
                  summary={
                    labelIds.length === 0
                      ? 'Any'
                      : labelIds.length === 1
                        ? labels.find((l) => l.id === labelIds[0])?.name ?? '1 label'
                        : `${labelIds.length} labels`
                  }
                  open={fold === 'labels'}
                  onToggle={toggleFold}
                >
                  {labelChips}
                </FilterFold>
              )}
            </div>
          </div>
        </Sheet>
      )}

      {/* With the popup closed, what the list is narrowed by stays in view —
          one chip per filter, and any of them a click to lift off. */}
      {(phoneLedger || !showFilters) &&
        (activeFilters > 0 || (phoneLedger && (kind !== 'all' || range !== 'all'))) && (
        <div className="filter-summary">
          {phoneLedger && range !== 'all' && (
            <Chip active onClick={() => setRange('all')}>
              <Icon name="calendar" size={12} />
              {periodLabel(month, months)}
              <Icon name="x" size={11} />
            </Chip>
          )}
          {phoneLedger && kind !== 'all' && (
            <Chip active onClick={() => setKind('all')}>
              {KIND_FILTERS.find((k) => k.value === kind)?.label}
              <Icon name="x" size={11} />
            </Chip>
          )}
          {side !== 'either' && (
            <Chip active onClick={() => setSide('either')}>
              <Icon name={side === 'from' ? 'arrow-up-right' : 'arrow-down-left'} size={12} />
              {side === 'from' ? 'Out of' : 'Into'}
              <Icon name="x" size={11} />
            </Chip>
          )}
          {accountIds.map((id) => {
            const a = accounts.find((x) => x.id === id);
            return a && (
              <Chip
                key={id}
                color={a.color}
                active
                onClick={() => setAccountIds((l) => l.filter((x) => x !== id))}
              >
                {a.name}
                <Icon name="x" size={11} />
              </Chip>
            );
          })}
          {paidBy !== 'anyone' && (
            <Chip active onClick={() => setPaidBy('anyone')}>
              <Icon name={paidBy === 'others' ? 'handshake' : 'user-round'} size={12} />
              {paidBy === 'others' ? 'Paid by someone else' : 'Paid by me'}
              <Icon name="x" size={11} />
            </Chip>
          )}
          {categoryIds.map((id) => {
            const c = categories.find((x) => x.id === id);
            return c && (
              <Chip
                key={id}
                color={c.color}
                active
                onClick={() => setCategoryIds((l) => l.filter((x) => x !== id))}
              >
                {/* Hidden rather than shown: the chip says which. */}
                {categoryMode === 'hide' && <Icon name="eye-off" size={11} />}
                {categoryMode === 'hide' ? `Not ${c.name}` : c.name}
                <Icon name="x" size={11} />
              </Chip>
            );
          })}
          {labelIds.map((id) => {
            const label = labels.find((x) => x.id === id);
            return label && (
              <Chip
                key={id}
                color={label.color}
                active
                onClick={() => setLabelIds((l) => l.filter((x) => x !== id))}
              >
                {label.name}
                <Icon name="x" size={11} />
              </Chip>
            );
          })}
          <button className="filter-clear" onClick={clearFilters}>
            <Icon name="x" size={13} /> Clear filters
          </button>
        </div>
      )}


      {!picking && !phoneLedger && <div className="totals-strip">
        <Total label="Money in" value={summary?.income ?? 0} tone="in" />
        <Total label="Money out" value={summary?.expense ?? 0} tone="out" />
        <Total
          label="Net"
          value={(summary?.income ?? 0) - (summary?.expense ?? 0)}
          tone="net"
          signed
        />
      </div>}

      {loading && rows.length === 0 ? (
        <Card padded={false} className="ledger">
          <div className="skeletons">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton-row" style={{ animationDelay: `${i * 60}ms` }} />
            ))}
          </div>
        </Card>
      ) : days.length === 0 ? (
        <Empty
          screen
          art="search"
          tone="ink"
          title="Nothing matches"
          body={
            months
              ? `Nothing in ${periodLabel(month, months)} fits these filters.`
              : 'Nothing here fits those filters.'
          }
          action={
            <div className="welcome-actions">
              {months > 0 && (
                <Button tone="primary" onClick={() => setRange('all')}>
                  Search all time
                </Button>
              )}
              <Button
                tone="secondary"
                onClick={() => {
                  setSearch(''); setKind('all'); setRange('all');
                  setAccountIds([]); setCategoryIds([]); setLabelIds([]);
                }}
              >
                Clear filters
              </Button>
            </div>
          }
        />
      ) : (
        <Card padded={false} className="ledger">
          <motion.div
            // Rows that can be ticked get a column for their boxes, which the
            // day heads and the split strips line up with.
            className={`ledger-days ${selectable ? 'is-selectable' : everSelectable.current ? 'was-selectable' : ''}`}
            variants={listing}
            initial="initial"
            animate="animate"
          >
            {days.map((day) => (
              <section key={day.key} className="day-group">
                <header className="day-head">
                  <span>{dayLabel(day.key)}</span>
                  <span className={`day-net ${day.net >= 0 ? 'is-up' : ''}`}>
                    {money(day.net, { sign: day.net > 0 })}
                  </span>
                </header>
                <motion.div
                  className={`tx-list ${pickedSet.size ? 'is-picking' : ''}`}
                  variants={listing}
                >
                  {day.items.map((tx) => {
                    const rowEl = (
                      <TransactionRow
                        key={tx.id}
                        tx={tx}
                        onClick={
                          // While rows are being picked — select mode on the
                          // phone, or anything ticked already — a tap picks the
                          // row; it only opens it when nothing is being picked.
                          pickMany || selecting || pickedSet.size > 0
                            ? () => pick(tx, false)
                            : () => onOpenTransaction(tx)
                        }
                        onSplit={
                          picking || !onSplitTransaction
                            ? undefined
                            : () => onSplitTransaction(tx)
                        }
                        onDebt={
                          picking || !onOweTransaction
                            ? undefined
                            : () => onOweTransaction(tx)
                        }
                        onRefund={
                          picking || !onRefundTransaction
                            ? undefined
                            : () => onRefundTransaction(tx)
                        }
                        selected={pickedSet.has(tx.id)}
                        enterDelay={
                          // Long lists simply appear; past a point the stagger
                          // stops being a flourish and becomes a wait.
                          rows.length > STAGGER_UP_TO
                            ? 0
                            : (orderOf.get(tx.id) ?? 0) * 0.028
                        }
                        onSelect={selectable || (phoneLedger && !picking) ? (range) => pick(tx, range) : undefined}
                      />
                    );
                    if (!phoneLedger) return rowEl;
                    const { leading, trailing } = swipeActions(tx);
                    return (
                      <SwipeRow
                        key={tx.id}
                        leading={leading}
                        trailing={trailing}
                        disabled={selectable && (selecting || pickedSet.size > 0) && !swipeDelete}
                        onLongPress={() => {
                          nativeHaptic();
                          setSelecting(true);
                          pick(tx, false);
                        }}
                      >
                        {rowEl}
                      </SwipeRow>
                    );
                  })}
                </motion.div>
              </section>
            ))}
          </motion.div>
        </Card>
      )}

      {/* The rest arrives as the list's end comes near: a page more each
          time, well before the last row is reached. */}
      {remaining > 0 && (
        <div ref={moreRef} className="ledger-more" aria-live="polite">
          <span>
            {loading
              ? 'Loading more…'
              : `Showing ${rows.length.toLocaleString('en-IN')} of ${total.toLocaleString('en-IN')}`}
          </span>
        </div>
      )}

      {/* One change over everything picked out. It floats over the ledger
          rather than sitting in it, so the rows underneath stay where they
          were while you decide. */}
      <AnimatePresence>
        {pickedSet.size > 0 && (
          <motion.div
            ref={dockRef}
            className={`bulk-bar ${dock ? 'is-dock' : ''}`}
            // The phone's toolbar rises from where the tab bar went down;
            // on iOS UIKit's glass does the rising, so the page's is in place.
            initial={dock && onIOS ? false : dock ? { opacity: 0, y: 40, scale: 0.94 } : { opacity: 0, y: 16 }}
            animate={dock ? { opacity: 1, y: 0, scale: 1 } : { opacity: 1, y: 0 }}
            exit={dock ? { opacity: 0, y: 40, scale: 0.94 } : { opacity: 0, y: 12 }}
            transition={spring}
          >
            {pickMany ? (
              <>
            <span className="bulk-count">
              <strong>{pickedSet.size}</strong>
              selected
            </span>
              <div className="bulk-actions">
                <Button size="sm" tone="ghost" onClick={() => setPicked([])}>
                  Clear
                </Button>
                <Button
                  size="sm"
                  tone="primary"
                  icon="link"
                  // The whole selection, not the visible part of it: picking
                  // across two searches is the ordinary way a run of
                  // payments gets gathered, and `chosen` only ever holds the
                  // rows still on screen.
                  onClick={() => pickMany.onConfirm([...pickedSet])}
                >
                  {pickMany.label} {pickedSet.size}
                </Button>
              </div>
              </>
            ) : (
              <>
            {phoneLedger ? (
              /* The phone's selection toolbar, the way Mail and Photos have
                 it in iOS 26: the tab bar steps down and a row of Liquid
                 Glass takes its place. A circle on the left leaves select
                 mode and says how many are picked, one capsule holds the
                 changes made most, and the rest sit behind ⋯ in a menu. */
              <>
                <button
                  type="button"
                  className="dock-glass dock-done"
                  onClick={clearPicked}
                  disabled={working}
                  aria-label="Clear selection"
                >
                  <Icon name="x" size={20} strokeWidth={2.4} />
                </button>
                <div className="dock-glass dock-tools">
                  <Select
                    options={bulkCategories}
                    value={null}
                    onChange={(id) =>
                      id &&
                      applyToPicked(
                        { categoryId: id },
                        `Filed under ${categories.find((c) => c.id === id)?.name ?? 'category'}`,
                      )
                    }
                    icon="shapes"
                    placeholder="Category"
                    title={
                      categorisable === pickedSet.size
                        ? `Category for ${pickedSet.size}`
                        : `Category for ${categorisable} of ${pickedSet.size}`
                    }
                    searchable
                    searchPlaceholder="Find a category"
                    disabled={working || categorisable === 0}
                  />
                  <Select
                    options={bulkAccounts}
                    value={null}
                    onChange={(id) =>
                      id &&
                      applyToPicked(
                        { accountId: id },
                        `Moved to ${accounts.find((a) => a.id === id)?.name ?? 'account'}`,
                      )
                    }
                    icon="wallet"
                    placeholder="Account"
                    title={`Move ${pickedSet.size} to`}
                    searchable
                    searchPlaceholder="Find an account"
                    disabled={working}
                  />
                  <Select
                    options={bulkFolders}
                    value={null}
                    onChange={(id) => id && void fileInFolder(id)}
                    icon="folder"
                    placeholder="Folder"
                    title={`Put ${pickedSet.size} in a folder`}
                    searchable
                    searchPlaceholder="Find a folder"
                    disabled={working || folders.length === 0}
                  />
                  {labels.length > 0 && (
                    <Select
                      options={bulkLabels}
                      value={null}
                      onChange={(id) => id && void pinLabel(id, true)}
                      icon="tag"
                      placeholder="Label"
                      title={`Label ${pickedSet.size}`}
                      searchable
                      searchPlaceholder="Find a label"
                      disabled={working}
                    />
                  )}
                  {onAskAbout && (
                    <button
                      type="button"
                      className="dock-tool is-ask"
                      onClick={openQuick}
                      disabled={working}
                      aria-label="Ask AI about these"
                    >
                      <Icon name="sparkles" size={21} />
                    </button>
                  )}
                </div>
                <div className="dock-more">
                  <button
                    type="button"
                    className={`dock-glass dock-more-trigger ${dockMenu ? 'is-open' : ''}`}
                    onClick={() => setDockMenu((o) => !o)}
                    disabled={working}
                    aria-label="More actions"
                    aria-expanded={dockMenu}
                  >
                    <Icon name="more-horizontal" size={21} strokeWidth={2.2} />
                  </button>
                  {/* Take a label off opens from the menu: its list lives
                      here, out of sight, and the menu presses its trigger. */}
                  {wornByChosen.length > 0 && (
                    <div className="dock-hidden" ref={unlabelRef} aria-hidden>
                      <Select
                        options={wornByChosen}
                        value={null}
                        onChange={(id) => id && void pinLabel(id, false)}
                        placeholder="Remove a label"
                        title={`Take a label off ${pickedSet.size}`}
                        searchable
                        searchPlaceholder="Find a label"
                        disabled={working}
                      />
                    </div>
                  )}
                </div>
                <AnimatePresence>
                  {dockMenu && (
                      <motion.div
                        className="dock-menu"
                        role="menu"
                        initial={{ opacity: 0, scale: 0.6, y: 12 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.7, y: 8 }}
                        transition={{ type: 'spring', stiffness: 520, damping: 34 }}
                      >
                        {pickedSet.size < rows.length && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setDockMenu(false);
                              setPicked(rows.map((r) => r.id));
                            }}
                          >
                            <span>Select all {rows.length.toLocaleString('en-IN')}</span>
                            <Icon name="check-circle-2" size={19} />
                          </button>
                        )}
                        {reviewable && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setDockMenu(false);
                              void confirmPicked();
                            }}
                          >
                            <span>Mark reviewed</span>
                            <Icon name="check-check" size={19} />
                          </button>
                        )}
                        {wornByChosen.length > 0 && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setDockMenu(false);
                              removeLabel();
                            }}
                          >
                            <span>Remove a label</span>
                            <Icon name="tags" size={19} />
                          </button>
                        )}
                        <div className="dock-menu-gap" />
                        <button
                          type="button"
                          role="menuitem"
                          className="is-danger"
                          onClick={() => {
                            setDockMenu(false);
                            setConfirmingDelete(true);
                          }}
                        >
                          <span>Delete {pickedSet.size}</span>
                          <Icon name="trash-2" size={19} />
                        </button>
                      </motion.div>
                  )}
                </AnimatePresence>
              </>
            ) : (
              <>
            <span className="bulk-count">
              <strong>{pickedSet.size}</strong>
              selected
            </span>
            <div className="bulk-fields">
              <Select
                options={bulkCategories}
                value={null}
                onChange={(id) =>
                  id &&
                  applyToPicked(
                    { categoryId: id },
                    `Filed under ${categories.find((c) => c.id === id)?.name ?? 'category'}`,
                  )
                }
                placeholder={
                  phoneLedger
                    ? 'Category'
                    : categorisable === pickedSet.size
                      ? 'Change category'
                      : `Change category · ${categorisable} of ${pickedSet.size}`
                }
                searchable
                searchPlaceholder="Find a category"
                disabled={working || categorisable === 0}
              />
              <Select
                options={bulkAccounts}
                value={null}
                onChange={(id) =>
                  id &&
                  applyToPicked(
                    { accountId: id },
                    `Moved to ${accounts.find((a) => a.id === id)?.name ?? 'account'}`,
                  )
                }
                placeholder={phoneLedger ? 'Account' : 'Change account'}
                searchable
                searchPlaceholder="Find an account"
                disabled={working}
              />
              <Select
                options={bulkFolders}
                value={null}
                onChange={(id) => id && void fileInFolder(id)}
                placeholder={phoneLedger ? 'Folder' : folders.length ? 'Into a folder' : 'No folders yet'}
                menuWidth={440}
                searchable
                searchPlaceholder="Find a folder"
                disabled={working || folders.length === 0}
              />
              {labels.length > 0 && (
                <Select
                  options={bulkLabels}
                  value={null}
                  onChange={(id) => id && void pinLabel(id, true)}
                  placeholder={phoneLedger ? 'Label' : 'Pin a label'}
                  searchable
                  searchPlaceholder="Find a label"
                  disabled={working}
                />
              )}
              {wornByChosen.length > 0 && (
                <Select
                  options={wornByChosen}
                  value={null}
                  onChange={(id) => id && void pinLabel(id, false)}
                  placeholder={phoneLedger ? 'Unlabel' : 'Take a label off'}
                  searchable
                  searchPlaceholder="Find a label"
                  disabled={working}
                />
              )}
            </div>

            <div className="bulk-actions">
              {reviewable && (
                <Button
                  size="sm"
                  tone="primary"
                  icon="check-check"
                  onClick={confirmPicked}
                  disabled={working}
                >
                  Mark reviewed
                </Button>
              )}
              {pickedSet.size < rows.length && (
                <Button
                  size="sm"
                  tone="ghost"
                  onClick={() => setPicked(rows.map((r) => r.id))}
                  disabled={working}
                >
                  All {rows.length.toLocaleString('en-IN')}
                </Button>
              )}
              {/* The two that need no naming: a bin and a cross, where six
                  controls are already competing for the width. Deleting still
                  asks first, so the glyph alone cannot lose anything. */}
              {onAskAbout && (
                <div className="bulk-ask">
                  <button
                    className="bulk-ask-button"
                    onClick={openQuick}
                    disabled={working}
                    aria-label="Quick ask about these"
                    title="Quick ask about these  /"
                  >
                    <Icon name="sparkles" size={15} />
                  </button>
                  {/* Hover for the other ways in: a chat in Ask, new or saved. */}
                  {!working && (
                    <div className="bulk-ask-menu" role="menu">
                      <button role="menuitem" onClick={openQuick}>
                        <Icon name="sparkles" size={14} />
                        <span>Quick ask</span>
                        <kbd>/</kbd>
                      </button>
                      <button role="menuitem" onClick={() => void askAbout(null)}>
                        <Icon name="plus" size={14} />
                        <span>New chat in Ask</span>
                      </button>
                      {chats.length > 0 && <div className="bulk-ask-label">Add to a chat</div>}
                      <div className="bulk-ask-chats">
                        {chats.map((c) => (
                          <button key={c.id} role="menuitem" onClick={() => void askAbout(c.id)} title={c.title}>
                            <Icon name="messages-square" size={14} />
                            <span>{c.title}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
              <IconButton
                icon="trash-2"
                label={`Delete ${pickedSet.size}`}
                tone="danger"
                size={30}
                onClick={() => setConfirmingDelete(true)}
                disabled={working}
              />
              <IconButton
                icon="x"
                label="Clear selection"
                size={30}
                onClick={clearPicked}
                disabled={working}
              />
            </div>
              </>
            )}
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {quick && (
          <QuickChat
            ids={quick.ids}
            known={quick.known}
            onClose={() => setQuick(null)}
            onDone={(what) => {
              setQuick(null);
              toast(what || 'Done');
            }}
          />
        )}
      </AnimatePresence>

      {phoneLedger && (
        <Sheet
          open={!!tagging}
          onClose={() => setTagging(null)}
          title={tagging?.showing === 'folders' ? 'Folders' : 'Labels'}
          subtitle={tagging?.tx.merchant || undefined}
        >
          {tagging && (
            <div className="filter-sheet">
              {tagging.showing === 'labels' && (
              <div className="filter-group">
                {labels.filter((l) => l.name !== 'Triage').length === 0 ? (
                  <p className="filter-note">No labels yet. Make one under Labels.</p>
                ) : (
                  <div className="chip-row">
                    {labels.filter((l) => l.name !== 'Triage').map((label) => (
                      <Chip
                        key={label.id}
                        color={label.color}
                        active={tagging.labels.has(label.id)}
                        onClick={() => void toggleTag('labels', label.id)}
                      >
                        {label.name}
                      </Chip>
                    ))}
                  </div>
                )}
              </div>
              )}
              {tagging.showing === 'folders' && (
                folders.length === 0 ? (
                  <p className="filter-note">No folders yet. Make one under Folders.</p>
                ) : (
                  /* One row a folder, the one used last at the top: the
                     folder a posting goes into is nearly always the one
                     the last few went into. */
                  <ul className="folder-pick">
                    {foldersByRecency.map((folder) => {
                      const on = tagging.folders.has(folder.id);
                      const last = folderRecency(folder);
                      return (
                        <li key={folder.id}>
                          <button
                            type="button"
                            className={`folder-pick-row ${on ? 'is-on' : ''}`}
                            aria-pressed={on}
                            onClick={() => void toggleTag('folders', folder.id)}
                          >
                            <span className="folder-pick-tile" style={{ background: folder.color }}>
                              <Icon name={folder.icon || 'folder'} size={17} strokeWidth={2.2} />
                            </span>
                            <span className="folder-pick-text">
                              <span className="folder-pick-name">{folder.name}</span>
                              <span className="folder-pick-sub">
                                {folder.count
                                  ? `${folder.count} ${folder.count === 1 ? 'entry' : 'entries'} · latest ${whenLabel(last)}`
                                  : `Empty · made ${whenLabel(last)}`}
                              </span>
                            </span>
                            <span className="folder-pick-check" aria-hidden>
                              {on && <Icon name="check" size={14} strokeWidth={3} />}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )
              )}
            </div>
          )}
        </Sheet>
      )}

      <Confirm
        open={confirmingDelete}
        title={
          pickedSet.size === 1
            ? 'Delete this entry?'
            : `Delete ${pickedSet.size.toLocaleString('en-IN')} entries?`
        }
        confirmLabel={pickedSet.size === 1 ? 'Delete' : `Delete ${pickedSet.size}`}
        busy={working}
        onConfirm={removePicked}
        onCancel={() => {
          setConfirmingDelete(false);
          if (swipeDelete) {
            setPicked([]);
            setSwipeDelete(false);
          }
        }}
      >
        {pickedSet.size === 1
          ? 'This cannot be undone.'
          : 'They go together, and this cannot be undone.'}
      </Confirm>

    </div>
  );
}

/** Whether everything picked still wears the Triage label — the only rows
 *  "Mark reviewed" is a sensible thing to say about. */
function chosenHaveTriage(rows: Transaction[], pickedSet: Set<string>) {
  const chosen = rows.filter((r) => pickedSet.has(r.id));
  return (
    chosen.length > 0 &&
    chosen.every((r) => r.labels.some((l) => l.name === 'Triage'))
  );
}

function Total({
  label, value, tone, signed,
}: { label: string; value: number; tone: string; signed?: boolean }) {
  return (
    <motion.div
      className={`total total-${tone}`}
      variants={itemVariants}
      initial="initial"
      animate="animate"
    >
      <span>{label}</span>
      <strong>{money(value, { sign: signed && value > 0 })}</strong>
    </motion.div>
  );
}

/** "today", "yesterday", else "7 Aug". */
function whenLabel(day: string): string {
  const label = dayLabel(`${day}T12:00:00`);
  return label === 'Today' || label === 'Yesterday' ? label.toLowerCase() : shortDayLabel(`${day}T12:00:00`);
}

/** When a folder was last in use: made, or the newest posting put in it. */
function folderRecency(f: Folder): string {
  const made = f.createdAt.slice(0, 10);
  return f.lastAt && f.lastAt.slice(0, 10) > made ? f.lastAt.slice(0, 10) : made;
}

/** One of the phone filter sheet's long lists, folded under a row that says
 *  what is picked in it: tapped, it opens (and any other one shuts). */
function FilterFold({
  id, icon, title, summary, open, onToggle, disabled, children,
}: {
  id: string;
  icon: string;
  title: string;
  summary: string;
  open: boolean;
  onToggle: (id: string) => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className={`fs-fold ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        className="fs-row"
        onClick={() => onToggle(id)}
        disabled={disabled}
        aria-expanded={open}
      >
        <span className="fs-icon"><Icon name={icon} size={16} /></span>
        <span className="fs-title">{title}</span>
        <span className={`fs-summary ${summary === 'All' || summary === 'Any' ? '' : 'is-set'}`}>{summary}</span>
        <Icon name="chevron-down" size={16} className="fs-chevron" />
      </button>
      {open && <div className="fs-body">{children}</div>}
    </section>
  );
}
