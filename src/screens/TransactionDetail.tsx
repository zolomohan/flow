import { useEffect, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { PageTitle } from '../components/GlassBack';
import { Icon } from '../components/Icon';
import { AccountMark, MerchantLogo } from '../components/MerchantLogo';
import { PersonAvatar } from '../components/People';
import { BigMoney } from '../components/Money';
import { Button, Confirm, Empty, GlassMenu, type MenuItem } from '../components/ui';
import { api } from '../lib/api';
import { usePhone } from '../lib/media';
import { useStore } from '../lib/store';
import { dayLabel, money, timeLabel } from '../lib/format';
import { itemVariants, listVariants } from '../lib/motion';
import type { Transaction } from '../lib/types';

const KIND_LABEL = { expense: 'Spent', income: 'Came in', transfer: 'Moved' } as const;

/**
 * One transaction, to look at rather than to edit: what it was, where the
 * money went, the parts a bill was split into and who else was in on it.
 * Edit opens the same sheet the ledger does; the page follows whatever is
 * saved there.
 *
 * Opened from a toast's View after something was logged, and from the
 * Inbox's history, where what was read became a posting.
 */
export function TransactionDetail({
  id, onEdit, onSplit, onOwe, onRefund, onOpen, onDeleted,
}: {
  id: string | null;
  onEdit: (tx: Transaction) => void;
  onSplit: (tx: Transaction) => void;
  onOwe: (tx: Transaction) => void;
  onRefund: (tx: Transaction) => void;
  /** Opens another transaction here: the one a refund gives back. */
  onOpen: (id: string) => void;
  /** It was deleted from here: the page has nothing left to show. */
  onDeleted: () => void;
}) {
  const phone = usePhone();
  const { revision, deleteTransaction, toast, accounts } = useStore();
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [tx, setTx] = useState<Transaction | null | undefined>(undefined);

  useEffect(() => {
    if (!id) return setTx(null);
    let live = true;
    api
      .transaction(id)
      .then((t) => live && setTx(t))
      .catch(() => live && setTx(null));
    return () => {
      live = false;
    };
  }, [id, revision]);

  if (tx === undefined) return <div className="screen" />;
  if (tx === null) {
    return (
      <div className="screen">
        <header className="screen-head">
          <PageTitle>Transaction</PageTitle>
        </header>
        <Empty art="receipt" title="This transaction is gone" body="It was deleted, or it never made it into the ledger." />
      </div>
    );
  }

  const tint = tx.categoryColor ?? (tx.kind === 'income' ? 'var(--green)' : tx.kind === 'transfer' ? 'var(--transfer)' : 'var(--ink-3)');
  const icon = tx.categoryIcon ?? (tx.kind === 'transfer' ? 'arrow-left-right' : tx.kind === 'income' ? 'arrow-down-left' : 'receipt');
  const title = tx.merchant || tx.categoryName || (tx.kind === 'transfer' ? 'Transfer' : 'Transaction');
  const category = tx.splits.length
    ? `Split ${tx.splits.length} ways`
    : tx.categoryGroupName && tx.categoryGroupName !== tx.categoryName
      ? `${tx.categoryGroupName} › ${tx.categoryName}`
      : tx.categoryName;
  const shared = tx.shares.reduce((sum, s) => sum + s.amount, 0);
  const visibleLabels = tx.labels.filter((l) => !l.silent);

  const menu: MenuItem[] = [
    { icon: 'pencil', label: 'Edit', onClick: () => onEdit(tx) },
    ...(tx.kind === 'expense'
      ? [
          { icon: 'heart-handshake', label: 'Split with people', onClick: () => onSplit(tx) },
          { icon: 'link', label: 'Someone owes all of it', onClick: () => onOwe(tx) },
          { icon: 'corner-up-left', label: 'Record a refund', onClick: () => onRefund(tx) },
        ]
      : []),
    { icon: 'trash-2', label: 'Delete transaction', danger: true, onClick: () => setAsking(true) },
  ];

  const remove = async () => {
    setDeleting(true);
    try {
      await deleteTransaction(tx.id);
      setAsking(false);
      toast('Transaction deleted');
      onDeleted();
    } catch {
      /* the store has already said what went wrong */
    } finally {
      setDeleting(false);
    }
  };

  const account = accounts.find((a) => a.id === tx.accountId);
  const toAccount = tx.toAccountId ? accounts.find((a) => a.id === tx.toAccountId) : undefined;
  const when = new Date(tx.occurredAt);
  const day = Number.isNaN(when.getTime())
    ? dayLabel(tx.occurredAt)
    : when.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const time = timeLabel(tx.occurredAt);

  // The rest of what there is to know, one line each, with a mark of its own.
  const rows: { label: string; value: string; icon: string; mark?: ReactNode; onClick?: () => void }[] = [
    {
      label: tx.kind === 'transfer' ? 'From' : tx.kind === 'income' ? 'Into' : 'Paid from',
      value: tx.accountName,
      icon: 'credit-card',
      mark: account ? <AccountMark account={account} size={15} /> : undefined,
    },
    ...(tx.kind === 'transfer' && tx.toAccountName
      ? [{
          label: 'To',
          value: tx.toAccountName,
          icon: 'arrow-right',
          mark: toAccount ? <AccountMark account={toAccount} size={15} /> : undefined,
        }]
      : []),
    ...(tx.cashback > 0 ? [{ label: 'Cashback', value: money(tx.cashback), icon: 'gift' }] : []),
    ...(tx.refunded > 0 ? [{ label: 'Refunded', value: money(tx.refunded), icon: 'corner-up-left' }] : []),
    ...(tx.refundOf
      ? [{
          label: 'Refund of',
          value: [tx.refundOfMerchant, tx.refundOfAmount != null ? money(tx.refundOfAmount) : null]
            .filter(Boolean)
            .join(' · ') || 'A purchase',
          icon: 'receipt',
          onClick: () => onOpen(tx.refundOf!),
        }]
      : []),
    ...(tx.folders.length
      ? [{ label: tx.folders.length > 1 ? 'Folders' : 'Folder', value: tx.folders.map((f) => f.name).join(', '), icon: 'folder' }]
      : []),
  ];
  const settled = tx.shares.reduce((sum, x) => sum + (x.settled ? x.amount : Math.min(x.paid, x.amount)), 0);
  const items = [...tx.splits].sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className="screen tx-detail txd">
      <header className="screen-head detail-head">
        <PageTitle>Transaction</PageTitle>
        {phone ? (
          <div className="head-actions">
            <GlassMenu label="Transaction actions" items={menu} />
          </div>
        ) : (
          <div className="head-actions">
            {tx.kind === 'expense' && (
              <>
                <Button icon="heart-handshake" onClick={() => onSplit(tx)}>Split</Button>
                <Button icon="corner-up-left" onClick={() => onRefund(tx)}>Refund</Button>
              </>
            )}
            <Button icon="trash-2" onClick={() => setAsking(true)}>Delete</Button>
            <Button tone="primary" icon="pencil" onClick={() => onEdit(tx)}>Edit</Button>
          </div>
        )}
      </header>
      <Confirm
        open={asking}
        title="Delete this transaction?"
        busy={deleting}
        onCancel={() => setAsking(false)}
        onConfirm={() => void remove()}
      >
        {money(tx.amount)}
        {tx.merchant ? ` at ${tx.merchant}` : ''} goes from the ledger. This can’t be undone.
      </Confirm>

      <section className="txd-hero" style={{ ['--tint' as any]: tint }}>
        <span className="txd-glow" aria-hidden />
        <MerchantLogo merchant={tx.merchant} icon={icon} tint={tint} size={68} glyphSize={30} className="txd-logo" />
        <h1 className="txd-name">{title}</h1>
        {category && tx.kind !== 'transfer' ? (
          <span className="txd-chip">
            <Icon name={icon} size={13} />
            {category}
          </span>
        ) : (
          <span className={`txd-chip is-${tx.kind}`}>{KIND_LABEL[tx.kind]}</span>
        )}
        <div className={`txd-amount is-${tx.kind}`}>
          <span className="txd-sign">{tx.kind === 'income' ? '+' : tx.kind === 'expense' ? '−' : ''}</span>
          <BigMoney value={tx.amount} className="hero-amount" />
        </div>
        <p className="txd-when">
          {day} · {time}
        </p>
        {tx.note && <p className="txd-note">{tx.note}</p>}
        {visibleLabels.length > 0 && (
          <div className="txd-labels">
            {visibleLabels.map((l) => (
              <span key={l.id} className="txd-label" style={{ ['--tint' as any]: l.color }}>
                {l.name}
              </span>
            ))}
          </div>
        )}
      </section>

      <motion.section className="txd-group" variants={listVariants} initial="initial" animate="animate">
        {rows.map((r) => {
          const inner = (
            <>
              <span className="txd-row-mark">{r.mark ?? <Icon name={r.icon} size={15} />}</span>
              <span className="txd-row-label">{r.label}</span>
              <strong className="txd-row-value">{r.value}</strong>
              {r.onClick && <Icon name="chevron-right" size={14} className="txd-row-go" />}
            </>
          );
          return (
            <motion.div key={r.label} variants={itemVariants}>
              {r.onClick ? (
                <button type="button" className="txd-row is-link" onClick={r.onClick}>{inner}</button>
              ) : (
                <div className="txd-row">{inner}</div>
              )}
            </motion.div>
          );
        })}
      </motion.section>

      {items.length > 0 && (
        <section className="txd-receipt">
          <header className="txd-head">
            <span>Items</span>
            <span>{items.length}</span>
          </header>
          <ul className="txd-items">
            {items.map((x) => (
              <li key={x.id}>
                <span className="txd-item-dot" style={{ ['--tint' as any]: x.categoryColor ?? 'var(--ink-3)' }}>
                  <Icon name={x.categoryIcon ?? 'receipt'} size={13} />
                </span>
                <span className="txd-item-what">
                  <strong>{x.note || x.categoryName || 'Uncategorised'}</strong>
                  {x.note && <span>{x.categoryName ?? 'Uncategorised'}</span>}
                </span>
                <span className="txd-item-amount">{money(x.amount)}</span>
              </li>
            ))}
          </ul>
          <div className="txd-total">
            <span>Total</span>
            <strong>{money(tx.amount)}</strong>
          </div>
        </section>
      )}

      {tx.shares.length > 0 && (
        <section className="txd-group">
          <header className="txd-head">
            <span>Shared with</span>
            <span>{money(shared)} of {money(tx.amount)}</span>
          </header>
          {tx.shares.map((x) => (
            <div key={x.debtId} className="txd-row txd-person">
              <PersonAvatar name={x.counterparty} className="txd-avatar" />
              <span className="txd-item-what">
                <strong>{x.counterparty}</strong>
                <span>
                  {x.direction === 'lent' ? 'Owes you' : 'You owe'}
                  {x.settled ? ' · settled' : x.paid > 0 ? ` · ${money(x.outstanding)} left` : ''}
                </span>
              </span>
              <span className={`txd-item-amount ${x.settled ? 'is-settled' : ''}`}>{money(x.amount)}</span>
            </div>
          ))}
          {shared > 0 && (
            <div className="txd-progress" aria-label={`${money(settled)} of ${money(shared)} settled`}>
              <span style={{ width: `${Math.min(100, Math.round((settled / shared) * 100))}%` }} />
            </div>
          )}
        </section>
      )}

      <p className="txd-foot">
        Added {dayLabel(tx.createdAt)} at {timeLabel(tx.createdAt)}
      </p>
    </div>
  );
}
