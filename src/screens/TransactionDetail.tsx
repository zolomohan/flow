import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { PageTitle } from '../components/GlassBack';
import { Icon } from '../components/Icon';
import { MerchantLogo } from '../components/MerchantLogo';
import { BigMoney } from '../components/Money';
import { Button, Card, Confirm, Empty, GlassMenu, type MenuItem } from '../components/ui';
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
  const { revision, deleteTransaction, toast } = useStore();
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

  const rows: { label: string; value: string; icon?: string; onClick?: () => void }[] = [
    { label: 'When', value: `${dayLabel(tx.occurredAt)} · ${timeLabel(tx.occurredAt)}` },
    tx.kind === 'transfer'
      ? { label: 'From', value: tx.accountName }
      : { label: tx.kind === 'income' ? 'Into' : 'Paid from', value: tx.accountName },
    ...(tx.kind === 'transfer' && tx.toAccountName ? [{ label: 'To', value: tx.toAccountName }] : []),
    ...(category && tx.kind !== 'transfer' ? [{ label: 'Category', value: category }] : []),
    ...(tx.cashback > 0 ? [{ label: 'Cashback', value: money(tx.cashback) }] : []),
    ...(tx.refunded > 0 ? [{ label: 'Refunded', value: money(tx.refunded) }] : []),
    ...(tx.refundOf
      ? [{
          label: 'Refund of',
          value: [tx.refundOfMerchant, tx.refundOfAmount != null ? money(tx.refundOfAmount) : null]
            .filter(Boolean)
            .join(' · ') || 'A purchase',
          onClick: () => onOpen(tx.refundOf!),
        }]
      : []),
    ...(tx.folders.length ? [{ label: tx.folders.length > 1 ? 'Folders' : 'Folder', value: tx.folders.map((f) => f.name).join(', ') }] : []),
  ];

  return (
    <div className="screen tx-detail">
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

      <Card className="tx-detail-hero">
        <MerchantLogo merchant={tx.merchant} icon={icon} tint={tint} size={52} glyphSize={24} />
        <div className="tx-detail-what">
          <h2>{title}</h2>
          <span className={`tx-detail-kind is-${tx.kind}`}>{KIND_LABEL[tx.kind]}</span>
        </div>
        <BigMoney value={tx.amount} className={`hero-amount tx-detail-amount is-${tx.kind}`} />
        {tx.note && <p className="tx-detail-note">{tx.note}</p>}
        {visibleLabels.length > 0 && (
          <div className="tx-detail-labels">
            {visibleLabels.map((l) => (
              <span key={l.id} className="tx-detail-label" style={{ ['--tint' as any]: l.color }}>
                {l.name}
              </span>
            ))}
          </div>
        )}
        {phone && (
          <Button tone="primary" icon="pencil" block onClick={() => onEdit(tx)} className="tx-detail-edit">
            Edit
          </Button>
        )}
      </Card>

      <Card padded={false} className="tx-detail-card">
        <ul className="tx-detail-rows">
          {rows.map((r) => (
            <li key={r.label}>
              {r.onClick ? (
                <button type="button" className="tx-detail-row is-link" onClick={r.onClick}>
                  <span>{r.label}</span>
                  <strong>{r.value}</strong>
                  <Icon name="chevron-right" size={14} />
                </button>
              ) : (
                <div className="tx-detail-row">
                  <span>{r.label}</span>
                  <strong>{r.value}</strong>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>

      {tx.splits.length > 0 && (
        <Card padded={false} className="tx-detail-card">
          <header className="tx-detail-section">
            <span>Items</span>
            <span>{tx.splits.length} parts</span>
          </header>
          <motion.ul className="tx-detail-parts" variants={listVariants} initial="initial" animate="animate">
            {[...tx.splits].sort((a, b) => a.sortOrder - b.sortOrder).map((s) => (
              <motion.li key={s.id} variants={itemVariants} className="tx-detail-part">
                <MerchantLogo
                  icon={s.categoryIcon ?? 'receipt'}
                  tint={s.categoryColor ?? 'var(--ink-3)'}
                  size={32}
                  glyphSize={15}
                />
                <span className="tx-detail-part-what">
                  <strong>{s.note || s.categoryName || 'Uncategorised'}</strong>
                  {s.note && <span>{s.categoryName ?? 'Uncategorised'}</span>}
                </span>
                <span className="tx-detail-part-amount">{money(s.amount)}</span>
              </motion.li>
            ))}
          </motion.ul>
        </Card>
      )}

      {tx.shares.length > 0 && (
        <Card padded={false} className="tx-detail-card">
          <header className="tx-detail-section">
            <span>Shared with</span>
            <span>{money(shared)} of {money(tx.amount)}</span>
          </header>
          <ul className="tx-detail-parts">
            {tx.shares.map((s) => (
              <li key={s.debtId} className="tx-detail-part">
                <span className="tx-detail-person">{s.counterparty.slice(0, 1).toUpperCase()}</span>
                <span className="tx-detail-part-what">
                  <strong>{s.counterparty}</strong>
                  <span>
                    {s.direction === 'lent' ? 'Owes you' : 'You owe'}
                    {s.settled ? ' · settled' : s.paid > 0 ? ` · ${money(s.outstanding)} left` : ''}
                  </span>
                </span>
                <span className="tx-detail-part-amount">{money(s.amount)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
