import { useOpensAtTop } from '../lib/detailScroll';
import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { GlassBack } from '../components/GlassBack';
import { Icon } from '../components/Icon';
import { useStackPage } from '../lib/stack';
import { BigMoney } from '../components/Money';
import { RecordPicker } from '../components/RecordPicker';
import { SwipeRow } from '../components/SwipeRow';
import { TransactionRow } from '../components/TransactionRow';
import { Donut, SplitBar } from '../components/charts';
import { Button, Card, CardHead, Confirm, Empty, GlassMenu } from '../components/ui';
import { useStore } from '../lib/store';
import { usePhone } from '../lib/media';
import {
  countedAmount,
  isCashbackCredit,
  compactMoney, dateRangeLabel, effectiveAmount, dayKey, dayLabel, daySpan, money,
} from '../lib/format';
import { itemVariants, listVariants } from '../lib/motion';
import type { Folder, Paise, Transaction } from '../lib/types';

/** A day's in less its out, read the way the ledger's day bands read it. */
const dayNet = (items: Transaction[]) =>
  items.reduce(
    (sum, tx) =>
      isCashbackCredit(tx)
        ? sum
        : sum + (tx.kind === 'income' ? tx.amount : tx.kind === 'expense' ? -effectiveAmount(tx) : 0),
    0,
  );

/** One slice of what a folder was spent on. */
interface Slice {
  id: string;
  label: string;
  color: string;
  value: Paise;
}

/**
 * One folder, whole: what it came to, and everything in it.
 *
 * The figures at the top are the folder's own — read off the ledger by the
 * book, so they net refunds the way every other total does. The shape of it
 * is worked out here from the postings themselves, which is the only place
 * that knows a split bill was three categories rather than one.
 */
export function FolderDetail({
  folder, onBack, onEdit, onOpenTransaction, onSplitTransaction, onOweTransaction,
  onRefundTransaction,
}: {
  folder: Folder;
  onBack: () => void;
  onEdit: () => void;
  onOpenTransaction: (tx: Transaction) => void;
  onSplitTransaction: (tx: Transaction) => void;
  onOweTransaction: (tx: Transaction) => void;
  onRefundTransaction: (tx: Transaction) => void;
}) {
  useStackPage(true, onBack);
  const topRef = useOpensAtTop<HTMLDivElement>(folder.id);
  const { listTransactions, revision, deleteFolder, addToFolder, removeFromFolder } = useStore();
  const [rows, setRows] = useState<Transaction[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const phone = usePhone();

  // Everything in it, in one read. A folder is a hand-gathered run rather
  // than a whole ledger, so it is asked for entire — the figures below are
  // about all of it, and half of it would make them lies.
  useEffect(() => {
    let live = true;
    setRows(null);
    listTransactions({ folderIds: [folder.id] })
      .then((next) => live && setRows(next))
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, [folder.id, revision, listTransactions]);

  const net = folder.income - folder.expense;
  // Which way the folder runs: a trip is what it cost, a folder of invoices
  // is what came in. Whichever side is larger is the one the page is about.
  const outward = folder.expense >= folder.income;
  const total = outward ? folder.expense : folder.income;
  const days = daySpan(folder.firstAt, folder.lastAt);

  // A folder of invoices is read the way a folder of a trip is, in the
  // direction it actually runs: the tiles below are about whichever side of
  // it carries the money, so an income folder is not four zeroes.
  const stats = useMemo(() => {
    const kind = outward ? 'expense' : 'income';
    // A refund is not money of its own: it comes off the posting it gives
    // back, exactly as the ledger's own totals read it. Nor is a card's
    // cashback credit, which the purchases already count.
    const side = (rows ?? []).filter((t) => t.kind === kind && !t.refundOf && !isCashbackCredit(t));
    const left = countedAmount;
    const slices = new Map<string, Slice>();
    for (const t of side) {
      // A split bill belongs to every category it was filed under, in the
      // proportions it was cut into — and to whatever is left of it, so a
      // partly refunded bill counts for what it actually cost.
      const parts = t.splits.length
        ? t.splits.map((p) => ({
            id: p.categoryId ?? 'none',
            label: p.categoryName ?? 'Uncategorised',
            color: p.categoryColor ?? 'var(--ink-4)',
            value: t.amount ? Math.round(left(t) * (p.amount / t.amount)) : 0,
          }))
        : [{
            id: t.categoryId ?? 'none',
            label: t.categoryName ?? 'Uncategorised',
            color: t.categoryColor ?? 'var(--ink-4)',
            value: left(t),
          }];
      for (const part of parts) {
        const already = slices.get(part.id);
        if (already) already.value += part.value;
        else slices.set(part.id, { ...part });
      }
    }
    // What was paid for other people on the folder's bills, and how much of
    // it has come back since. Their shares are debts, not the folder's cost,
    // so they are counted here instead of in it.
    const lentShares = (rows ?? [])
      .filter((t) => t.kind === 'expense' && !t.refundOf)
      .flatMap((t) => t.shares)
      .filter((share) => share.direction === 'lent');
    const forOthers = lentShares.reduce((sum, share) => sum + share.amount, 0);
    const repaid = lentShares.reduce((sum, share) => sum + Math.min(share.paid, share.amount), 0);
    const people = new Set(lentShares.map((share) => share.counterparty.trim().toLowerCase())).size;
    return {
      count: side.length,
      forOthers,
      repaid,
      people,
      slices: [...slices.values()].sort((a, b) => b.value - a.value),
    };
  }, [rows, outward]);

  // A run that went on for months is better read as a rate than as a total,
  // and a fortnight's trip is not.
  const perMonth = days > 45 ? Math.round(total / (days / 30.44)) : 0;

  const grouped = useMemo(() => {
    const map = new Map<string, Transaction[]>();
    for (const tx of rows ?? []) {
      const key = dayKey(tx.occurredAt);
      const bucket = map.get(key);
      if (bucket) bucket.push(tx);
      else map.set(key, [tx]);
    }
    return [...map.entries()].map(([key, items]) => ({ key, items }));
  }, [rows]);

  const span =
    folder.firstAt && folder.lastAt
      ? dateRangeLabel(folder.firstAt, folder.lastAt)
      : 'nothing in it yet';

  return (
    <div ref={topRef} className="screen folder-screen">
      <header className="screen-head detail-head">
        <div className="detail-id">
          <GlassBack onBack={onBack} label="Back to Folders" />
          <span className="folder-glyph is-large" style={{ ['--tint' as any]: folder.color }}>
            <Icon name={folder.icon} size={20} strokeWidth={2} />
          </span>
          <div>
            <h1>{folder.name}</h1>
            {/* The count and the dates are on the summary right below; only
                what it cannot say is said here. */}
            {folder.note && <p>{folder.note}</p>}
          </div>
        </div>
        <div className="head-actions">
          <Button tone="ghost" icon="trash-2" onClick={() => setConfirming(true)}>
            Delete
          </Button>
          <Button icon="pencil" onClick={onEdit}>Edit</Button>
          <Button tone="primary" icon="plus" onClick={() => setAdding(true)}>
            Add entries
          </Button>
        </div>
        {/* On the phone: Edit and Delete behind a glass ⋯ across from the
            back button, and Add entries as the floating glass + every page
            without a tab bar has. */}
        {phone && (
          <>
            <GlassMenu
              label="Folder actions"
              items={[
                { icon: 'pencil', label: 'Edit', onClick: onEdit },
                { icon: 'trash-2', label: 'Delete', danger: true, onClick: () => setConfirming(true) },
              ]}
            />
            <Button icon="plus" aria-label="Add entries" onClick={() => setAdding(true)} />
          </>
        )}
      </header>

      {/* On the phone the folder opens on a hero of its own colour: what it
          is, what it came to and over how long, with its actions on it.
          Then where the money went as one bar and its rows, then what was
          paid for other people, then everything in it. */}
      {phone && (
        <section className="fd-hero" style={{ ['--hero-tint' as any]: folder.color }}>
          <div className="fd-hero-id">
            <span className="fd-hero-glyph">
              <Icon name={folder.icon} size={20} strokeWidth={2} />
            </span>
            <div>
              <h2>{folder.name}</h2>
              {folder.note && <p>{folder.note}</p>}
            </div>
          </div>
          {folder.count > 0 ? (
            <>
              <span className="fd-hero-label">{outward ? 'Spent' : 'Received'}</span>
              <strong className="fd-hero-total">{money(total)}</strong>
              <span className="fd-hero-sub">
                {[
                  `${folder.count} ${folder.count === 1 ? 'entry' : 'entries'}`,
                  span,
                  perMonth ? `${money(perMonth)} a month` : null,
                ].filter(Boolean).join(' · ')}
              </span>
              {folder.income > 0 && folder.expense > 0 && (
                <div className="fd-hero-split">
                  <div className="fd-hero-split-bar">
                    <i style={{ flex: folder.income }} />
                    <i style={{ flex: folder.expense }} />
                  </div>
                  <div className="fd-hero-split-keys">
                    <span>In {money(folder.income)}</span>
                    <span>
                      {money(Math.abs(net))} {net >= 0 ? 'ahead' : 'out of pocket'}
                    </span>
                    <span>Out {money(folder.expense)}</span>
                  </div>
                </div>
              )}
            </>
          ) : (
            <span className="fd-hero-sub">Nothing in it yet</span>
          )}
        </section>
      )}

      {phone && stats.slices.length > 0 && (
        <Card className="fd-card">
          <CardHead title="Where it went" hint={`${stats.slices.length} ${stats.slices.length === 1 ? 'category' : 'categories'}`} />
          <div className="fd-stack" aria-hidden>
            {stats.slices.map((slice) => (
              <i key={slice.id} style={{ flex: Math.max(slice.value, 1), background: slice.color }} />
            ))}
          </div>
          <ul className="fd-cats">
            {stats.slices.slice(0, 6).map((slice) => {
              const pct = total ? Math.round((slice.value / total) * 100) : 0;
              return (
                <li key={slice.id}>
                  <i style={{ background: slice.color }} />
                  <span className="fd-cat-name">{slice.label}</span>
                  <span className="fd-cat-pct">{pct}%</span>
                  <strong>{money(slice.value)}</strong>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {phone && stats.forOthers > 0 && (
        <Card className="fd-card">
          <CardHead
            title="Paid for others"
            hint={`${stats.people} ${stats.people === 1 ? 'person' : 'people'}`}
          />
          <div className="fd-owed">
            <div className="fd-owed-figures">
              <div>
                <span>Lent</span>
                <strong>{money(stats.forOthers)}</strong>
              </div>
              <div>
                <span>Back</span>
                <strong>{money(stats.repaid)}</strong>
              </div>
              <div>
                <span>Still owed</span>
                <strong className={stats.forOthers - stats.repaid > 0 ? 'is-owed' : ''}>
                  {money(Math.max(0, stats.forOthers - stats.repaid))}
                </strong>
              </div>
            </div>
            <div className="fd-owed-bar">
              <i style={{ width: `${Math.min(100, (stats.repaid / stats.forOthers) * 100)}%` }} />
            </div>
          </div>
        </Card>
      )}

      {phone && rows && rows.length > 0 && (
        <div className="fd-list-head">
          <h3>Entries</h3>
          <span>{rows.length}</span>
        </div>
      )}

      {!phone && folder.count > 0 && (
        <Card className="folder-summary" padded={false}>
          <div className="folder-hero">
            <div>
              <span className="figure-label">{outward ? 'Spent' : 'Received'}</span>
              <BigMoney value={total} className="folder-hero-total" />
              <p className="folder-hero-sub">
                {folder.income > 0 && folder.expense > 0
                  ? `${money(Math.abs(net))} ${net >= 0 ? 'ahead' : 'out of pocket'} on it`
                  : days > 1
                    ? `over ${days} days`
                    : 'in a single day'}
              </p>
            </div>
            {folder.income > 0 && folder.expense > 0 && (
              <div className="folder-split">
                <SplitBar income={folder.income} expense={folder.expense} />
                <div className="folder-split-legend">
                  <span><i className="is-in" />In {money(folder.income)}</span>
                  <span><i className="is-out" />Out {money(folder.expense)}</span>
                </div>
              </div>
            )}
          </div>

          <div className="figure-row">
            <div className="figure">
              <span className="figure-label">Entries</span>
              <strong className="figure-value">{folder.count}</strong>
              <span className="figure-hint">
                {stats.count} {outward ? 'spent' : 'in'}
                {folder.transferred > 0 && ` · ${money(folder.transferred)} moved`}
              </span>
            </div>
            <div className="figure">
              <span className="figure-label">For others</span>
              <strong className="figure-value">{money(stats.forOthers)}</strong>
              <span className="figure-hint">
                {stats.people
                  ? `owed by ${stats.people} ${stats.people === 1 ? 'person' : 'people'}`
                  : 'nothing split'}
              </span>
            </div>
            <div className="figure">
              <span className="figure-label">Repaid</span>
              <strong className="figure-value">{money(stats.repaid)}</strong>
              <span className="figure-hint">
                {!stats.forOthers
                  ? '—'
                  : stats.repaid >= stats.forOthers
                    ? 'all of it back'
                    : `${money(stats.forOthers - stats.repaid)} still owed`}
              </span>
            </div>
            <div className="figure">
              <span className="figure-label">{perMonth ? 'A month' : 'Span'}</span>
              <strong className="figure-value">
                {perMonth ? money(perMonth) : days ? `${days}d` : '—'}
              </strong>
              <span className="figure-hint">{span}</span>
            </div>
          </div>

          {stats.slices.length > 0 && (
            <div className="folder-breakdown">
              <Donut
                slices={stats.slices.slice(0, 8).map((s) => ({
                  id: s.id,
                  label: s.label,
                  value: s.value,
                  color: s.color,
                }))}
                size={150}
                thickness={18}
                centerLabel={outward ? 'Spent' : 'In'}
                centerValue={compactMoney(total)}
              />
              <ul className="folder-slices">
                {stats.slices.slice(0, 6).map((slice) => (
                  <li key={slice.id}>
                    <i style={{ background: slice.color }} />
                    <span className="folder-slice-name">{slice.label}</span>
                    <span className="folder-slice-bar">
                      <i
                        style={{
                          background: slice.color,
                          width: `${total ? (slice.value / total) * 100 : 0}%`,
                        }}
                      />
                    </span>
                    <strong>{money(slice.value)}</strong>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}

      <Card padded={false} className={phone ? 'ledger fd-ledger' : ''}>
        {!phone && (
          <div className="card-pad card-head-only">
            <CardHead
              title="What is in it"
              hint={
                rows === null
                  ? 'Reading the ledger'
                  : `${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}`
              }
              action={
                rows && rows.length > 0 ? (
                  <Button size="sm" icon="plus" onClick={() => setAdding(true)}>
                    Add entries
                  </Button>
                ) : undefined
              }
            />
          </div>
        )}

        {rows === null ? (
          <div className="plan-history-loading" />
        ) : rows.length === 0 ? (
          <div className="card-pad">
            <Empty
              art="folder"
              tone="violet"
              title="Nothing in this folder yet"
              body="Add transactions from anywhere in your ledger. They stay where they are."
            />
          </div>
        ) : (
          <motion.div
            className="ledger-days"
            variants={listVariants}
            initial="initial"
            animate="animate"
          >
            {grouped.map((day) => (
              <motion.section key={day.key} className="day-group" variants={itemVariants}>
                <header className="day-head">
                  <span>{dayLabel(day.key)}</span>
                  {phone && <span className="day-net">{money(dayNet(day.items), { sign: true })}</span>}
                </header>
                <div className="tx-list">
                  {day.items.map((tx) => {
                    const row = (
                    <TransactionRow
                      key={tx.id}
                      tx={tx}
                      hideFolder={folder.id}
                      onClick={() => onOpenTransaction(tx)}
                      onSplit={() => onSplitTransaction(tx)}
                      onDebt={() => onOweTransaction(tx)}
                      onRefund={() => onRefundTransaction(tx)}
                      extraActions={[
                        {
                          icon: 'folder-minus',
                          label: 'Take out of folder',
                          hint: 'the transaction itself is untouched',
                          onClick: () => void removeFromFolder(folder.id, [tx.id]),
                        },
                      ]}
                    />
                    );
                    // On the phone a row's actions are swiped to, as in the
                    // ledger, rather than kept behind a glyph on every row.
                    return phone ? (
                      <SwipeRow
                        key={tx.id}
                        trailing={[
                          ...(tx.kind !== 'transfer'
                            ? [{ icon: 'split', label: 'Split', tone: 'orange' as const, onClick: () => onSplitTransaction(tx) }]
                            : []),
                          { icon: 'user-round', label: 'Owed', tone: 'gray' as const, onClick: () => onOweTransaction(tx) },
                          {
                            icon: 'folder-minus',
                            label: 'Remove',
                            tone: 'red' as const,
                            onClick: () => void removeFromFolder(folder.id, [tx.id]),
                          },
                        ]}
                      >
                        {row}
                      </SwipeRow>
                    ) : (
                      row
                    );
                  })}
                </div>
              </motion.section>
            ))}
          </motion.div>
        )}
      </Card>

      <RecordPicker
        open={adding}
        onClose={() => setAdding(false)}
        title={`Add to ${folder.name}`}
        subtitle="Search your ledger and tick anything you want in this folder"
        pickLabel="Add"
        onPickMany={async (ids) => {
          setAdding(false);
          await addToFolder(folder.id, ids).catch(() => {});
        }}
      />

      <Confirm
        open={confirming}
        title={`Delete ${folder.name}?`}
        onConfirm={async () => {
          setConfirming(false);
          await deleteFolder(folder.id).catch(() => {});
          onBack();
        }}
        onCancel={() => setConfirming(false)}
      >
        {folder.count > 0
          ? `The ${folder.count} ${
              folder.count === 1 ? 'entry' : 'entries'
            } in it stay in the ledger exactly as they are. A folder holds names, not money.`
          : 'Nothing is in it.'}
      </Confirm>
    </div>
  );
}
