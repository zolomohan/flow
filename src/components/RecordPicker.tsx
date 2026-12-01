import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Button, IconButton, Sheet } from './ui';
import { Icon } from './Icon';
import { MerchantLogo } from './MerchantLogo';
import { Transactions } from '../screens/Transactions';
import { sheetBackdrop, stackedPanel } from '../lib/motion';
import { usePhone } from '../lib/media';
import { useStore } from '../lib/store';
import { money, shortDayLabel } from '../lib/format';
import type { Transaction } from '../lib/types';

/**
 * Picking a record to attach something to — a fund purchase, a repayment, a
 * run of payments against a plan — from the whole ledger rather than a
 * shortlist. It is the Transactions screen itself inside a modal, so the
 * search, the filters, the day headers and the date ranges are the ones
 * already learned rather than a cut-down copy of them that drifts.
 */
export function RecordPicker({
  open, onClose, onPick, onPickMany, pickLabel = 'Link', search, title, subtitle,
}: {
  open: boolean;
  onClose: () => void;
  /** Picking one, which is what attaching a repayment or a lot wants. */
  onPick?: (tx: Transaction) => void;
  /** Picking several — a run of past payments to hang on a plan. Given
   *  this, rows tick instead of choosing and the ledger's own selection
   *  does the work. */
  onPickMany?: (ids: string[]) => void;
  /** What the button over a multiple selection says. */
  pickLabel?: string;
  /** What the search box starts on, when the picker is opened about
   *  something in particular. */
  search?: string;
  title: string;
  subtitle?: string;
}) {
  const phone = usePhone();
  if (phone) {
    return (
      <PhoneRecordPicker
        open={open} onClose={onClose} onPick={onPick} onPickMany={onPickMany}
        pickLabel={pickLabel} search={search} title={title} subtitle={subtitle}
      />
    );
  }
  return (
    <DeskRecordPicker
      open={open} onClose={onClose} onPick={onPick} onPickMany={onPickMany}
      pickLabel={pickLabel} search={search} title={title} subtitle={subtitle}
    />
  );
}

type PickerProps = Parameters<typeof RecordPicker>[0];

function DeskRecordPicker({
  open, onClose, onPick, onPickMany, pickLabel = 'Link', search, title, subtitle,
}: PickerProps) {
  useEffect(() => {
    if (!open) return;
    // Captured, so Escape closes this and stops there. The sheet underneath
    // listens on the same document and would otherwise close along with it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  // Through a portal, like every other layer that opens over a sheet. Left in
  // the sheet's own tree it is a fixed box inside a transformed, briefly
  // clipped ancestor: the panel is anchored to the sheet rather than to the
  // window, and the moment the sheet animates its own height the picker is
  // cut out of the page — which is what made closing it look like a
  // disappearance rather than an exit.
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="scrim is-stacked"
          variants={sheetBackdrop}
          initial="initial"
          animate="animate"
          exit="exit"
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <motion.div
            className="sheet record-picker"
            variants={stackedPanel}
            initial="initial"
            animate="animate"
            exit="exit"
            role="dialog"
            aria-modal="true"
            aria-label={title}
          >
            <header className="sheet-head">
              {/* The heading takes the row, so the close button ends up where
                  every other sheet keeps it — hard right. */}
              <div className="sheet-heading">
                <h2 className="sheet-title">{title}</h2>
                {subtitle && <p className="sheet-sub">{subtitle}</p>}
              </div>
              <IconButton icon="x" label="Close" onClick={onClose} />
            </header>
            <div className="record-picker-body">
              <Transactions
                picking
                initialSearch={search}
                pickMany={
                  onPickMany ? { label: pickLabel, onConfirm: onPickMany } : undefined
                }
                onOpenTransaction={(tx) => onPick?.(tx)}
              />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/**
 * The picker on the phone: a sheet of its own (so it has the same glass
 * head as every other) holding a search field and the rows it finds, rather
 * than the whole ledger screen nested in a modal, which was slow to open,
 * cramped, and fell over when its search was cleared. A tap picks a row;
 * picking several, it ticks them and the head's ✓ links them all.
 */
function PhoneRecordPicker({
  open, onClose, onPick, onPickMany, pickLabel = 'Link', search, title, subtitle,
}: PickerProps) {
  const { listTransactions, revision } = useStore();
  const [query, setQuery] = useState(search ?? '');
  const [debounced, setDebounced] = useState(search ?? '');
  const [rows, setRows] = useState<Transaction[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const many = !!onPickMany;

  // Each opening starts over, on what it was opened about.
  useEffect(() => {
    if (!open) return;
    setQuery(search ?? '');
    setDebounced(search ?? '');
    setPicked([]);
  }, [open, search]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query.trim()), 220);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setRows(null);
    listTransactions({ search: debounced || null, limit: 150 })
      .then((found) => live && setRows(found))
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, [open, debounced, listTransactions, revision]);

  const pickedSet = useMemo(() => new Set(picked), [picked]);
  const tap = (tx: Transaction) => {
    if (!many) return onPick?.(tx);
    setPicked((now) => (now.includes(tx.id) ? now.filter((id) => id !== tx.id) : [...now, tx.id]));
  };

  return createPortal(
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      footer={
        many ? (
          <div className="foot-actions">
            <Button tone="primary" disabled={picked.length === 0} onClick={() => onPickMany?.(picked)}>
              {pickLabel}
              {picked.length ? ` ${picked.length}` : ''}
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="rp">
        <label className="rp-search">
          <Icon name="search" size={17} />
          <input
            type="search"
            value={query}
            placeholder="Search merchant, note, account…"
            onChange={(e) => setQuery(e.target.value)}
            enterKeyHint="search"
            autoCorrect="off"
            autoCapitalize="off"
          />
          {query && (
            <button
              type="button"
              className="rp-clear"
              aria-label="Clear search"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setQuery('')}
            >
              <Icon name="x" size={13} strokeWidth={2.6} />
            </button>
          )}
        </label>
        {many && (
          <p className="rp-hint">
            {picked.length
              ? `${picked.length} picked · tap ✓ to ${pickLabel.toLowerCase()}`
              : 'Tap the ones that belong'}
          </p>
        )}
        {rows === null ? (
          <div className="rp-loading" aria-busy />
        ) : rows.length === 0 ? (
          <p className="rp-empty">{debounced ? `Nothing matches “${debounced}”.` : 'No transactions yet.'}</p>
        ) : (
          <ul className="rp-list">
            {rows.map((tx) => {
              const on = pickedSet.has(tx.id);
              return (
                <li key={tx.id}>
                  <button type="button" className={`rp-row ${on ? 'is-on' : ''}`} onClick={() => tap(tx)}>
                    {many && (
                      <span className="rp-tick" aria-hidden>
                        {on && <Icon name="check" size={13} strokeWidth={3} />}
                      </span>
                    )}
                    <MerchantLogo
                      merchant={tx.merchant}
                      icon={tx.categoryIcon ?? 'circle-dashed'}
                      tint={tx.categoryColor ?? 'var(--ink-3)'}
                      size={36}
                    />
                    <span className="rp-main">
                      <span className="rp-title">{tx.merchant || tx.categoryName || 'Untitled'}</span>
                      <span className="rp-sub">
                        {shortDayLabel(tx.occurredAt.slice(0, 10))} · {tx.accountName}
                      </span>
                    </span>
                    <span className={`rp-amount ${tx.kind === 'income' ? 'is-in' : ''}`}>
                      {money(tx.amount)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Sheet>,
    document.body,
  );
}
