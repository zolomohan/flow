import { useEffect, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { HeadBack, PageTitle } from '../components/GlassBack';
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
import type { SignalField, SignalSource, Transaction } from '../lib/types';

const KIND_LABEL = { expense: 'Expense', income: 'Income', transfer: 'Transfer' } as const;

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
  // A split bill's category is its biggest part's, with how many others
  // there are: what it mostly was, rather than how many ways it was cut.
  const biggest = [...tx.splits].sort((a, b) => b.amount - a.amount)[0];
  const otherKinds = new Set(tx.splits.map((x) => x.categoryId ?? x.categoryName)).size - 1;
  const category = biggest
    ? `${biggest.categoryName ?? 'Uncategorised'}${otherKinds > 0 ? ` +${otherKinds}` : ''}`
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
          { icon: 'link', label: 'Paid on someone’s behalf', onClick: () => onOwe(tx) },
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
  const dayOf = (at: string) => {
    const when = new Date(at);
    return Number.isNaN(when.getTime())
      ? dayLabel(at)
      : when.toLocaleDateString('en-IN', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          ...(when.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
        });
  };
  const day = dayOf(tx.occurredAt);
  const time = timeLabel(tx.occurredAt);
  // A transfer has two dates: when it left, and when it landed. Most land the
  // moment they leave, and say so rather than repeating the date.
  const transfer = tx.kind === 'transfer';
  const received = tx.receivedAt;
  const arrived = received
    ? `${received.slice(0, 10) === tx.occurredAt.slice(0, 10) ? '' : `${dayOf(received)} · `}${timeLabel(received)}`
    : 'Same day';

  // The rest of what there is to know, one line each, with a mark of its own.
  // Where it was paid from is on the hero; a transfer's other side is here.
  const rows: { label: string; value: string; icon: string; mark?: ReactNode; onClick?: () => void }[] = [
    ...(tx.kind === 'transfer' && tx.toAccountName
      ? [{
          label: 'To',
          value: tx.toAccountName,
          icon: 'arrow-right',
          mark: toAccount ? <AccountMark account={toAccount} size={15} /> : undefined,
        }]
      : []),
    // Beside where it went: when it got there.
    ...(transfer ? [{ label: 'Received', value: arrived, icon: 'calendar-days' }] : []),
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
      {/* A slim bar rather than a page title: back, what kind of money it was, and
          the ⋯. The hero under it is the real head of the page. */}
      <header className="screen-head detail-head txd-bar">
        <div className="txd-bar-lead">
          <HeadBack />
        </div>
        <div className="txd-bar-mid">
          <strong>{KIND_LABEL[tx.kind]}</strong>
        </div>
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

      <section className={`txd-hero is-${tx.kind}`} style={{ ['--tint' as any]: tint }}>
        <div className="txd-id">
          <MerchantLogo merchant={tx.merchant} icon={icon} tint={tint} size={52} glyphSize={24} className="txd-logo" />
          <div className="txd-id-text">
            <h1 className="txd-name">{title}</h1>
            {/* What it was filed under, said plainly under the name. */}
            <span className="txd-category">
              {category && tx.kind !== 'transfer' ? category : KIND_LABEL[tx.kind]}
            </span>
          </div>
        </div>

        <div className={`txd-amount is-${tx.kind}`}>
          <span className="txd-sign">{tx.kind === 'income' ? '+' : tx.kind === 'expense' ? '−' : ''}</span>
          <BigMoney value={tx.amount} className="hero-amount" />
        </div>

        {/* When and from where, as three cells along the foot of the card. */}
        <dl className="txd-facts">
          <div>
            <dt>{transfer ? 'Sent' : 'When'}</dt>
            <dd>{day} · {time}</dd>
          </div>

          <div>
            <dt>{tx.kind === 'income' ? 'Into' : 'From'}</dt>
            <dd className="txd-fact-account">
              {account && <AccountMark account={account} size={13} />}
              <span>{tx.accountName}</span>
            </dd>
          </div>
        </dl>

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

      {rows.length > 0 && (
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
      )}

      {items.length > 0 && (
        <section className="txd-receipt">
          <header className="txd-head">
            <span>Items</span>
            <span className="txd-count">{items.length}</span>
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

      <Sources tx={tx} />

      <p className="txd-foot">
        Added {dayLabel(tx.createdAt)} at {timeLabel(tx.createdAt)}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------ the sources */

const SOURCE: Record<string, { label: string; icon: string }> = {
  siri: { label: 'Siri', icon: 'mic' },
  share: { label: 'Shared to flow', icon: 'paperclip' },
  sms: { label: 'Bank SMS', icon: 'messages-square' },
  image: { label: 'Photo', icon: 'receipt' },
  voice: { label: 'Voice', icon: 'mic' },
  typed: { label: 'Typed', icon: 'pencil' },
  email: { label: 'Email', icon: 'mail' },
};

const FILLED: Record<SignalField, string> = {
  merchant: 'the name', category: 'the category', note: 'the note', amount: 'the amount', splits: 'the items',
};

const OFFER: Record<SignalField, (says: string) => string> = {
  merchant: (s) => `Use the name ${s}`,
  category: (s) => `File under ${s}`,
  note: (s) => `Use the note “${s}”`,
  amount: (s) => `Change the amount to ${s}`,
  splits: (s) => `Split into ${s}`,
};

/**
 * Where the entry came from: every message, photo and email about this one
 * payment, what each filled in, and what it says that the entry doesn't.
 * Nothing it says is ever written over what you typed; it is a tap to take.
 */
function Sources({ tx }: { tx: Transaction }) {
  const { revision, unlinkSignal, takeSignal } = useStore();
  const [sources, setSources] = useState<SignalSource[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .signalSources(tx.id)
      .then((all) => live && setSources(all))
      .catch(() => live && setSources([]));
    return () => {
      live = false;
    };
  }, [tx.id, revision]);

  if (sources.length === 0) return null;
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch {
      /* the store has already said what went wrong */
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="txd-group txd-sources">
      <header className="txd-head">
        <span>Where this came from</span>
        <span>{sources.length > 1 ? sources.length : ''}</span>
      </header>
      {sources.map((s) => {
        const about = SOURCE[s.source] ?? { label: 'Shortcut', icon: 'pencil' };
        const filled = s.filled.map((f) => FILLED[f]);
        return (
          <div key={s.id} className="txd-source">
            <span className="txd-row-mark"><Icon name={about.icon} size={15} /></span>
            <div className="txd-source-body">
              <span className="txd-item-what">
                <strong>{about.label}</strong>
                <span>
                  {dayLabel(s.capturedAt)}, {timeLabel(s.capturedAt)}
                  {s.linked && s.auto ? ' · linked by flow' : ''}
                </span>
              </span>
              {s.said && <p className="txd-source-said">{s.said}</p>}
              {filled.length > 0 && (
                <p className="txd-source-note">
                  Filled in {filled.length > 1 ? `${filled.slice(0, -1).join(', ')} and ${filled[filled.length - 1]}` : filled[0]}
                </p>
              )}
              {s.offers.some((o) => o.field === 'splits') && (
                <ul className="txd-source-items">
                  {s.items.map((x, i) => (
                    <li key={i}>
                      <span>{x.note || 'Item'}</span>
                      <span>{money(x.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {(s.offers.length > 0 || s.link || s.linked) && (
                <div className="txd-source-acts">
                  {s.offers.map((o) => (
                    <button key={o.field} type="button" disabled={busy} onClick={() => void run(() => takeSignal(s.id, o.field))}>
                      {OFFER[o.field](o.says)}
                    </button>
                  ))}
                  {s.link && (
                    <button type="button" className="is-quiet" onClick={() => void openUrl(s.link)}>Open the email</button>
                  )}
                  {s.linked && (
                    <button type="button" className="is-quiet" disabled={busy} onClick={() => void run(() => unlinkSignal(s.id))}>
                      Not this payment
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
