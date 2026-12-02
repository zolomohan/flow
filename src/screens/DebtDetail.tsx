import { useOpensAtTop } from '../lib/detailScroll';
import { PersonAvatar } from '../components/People';
import { useMemo, useState } from 'react';
import { DebtTimeline, debtEvents, useDebtEntries } from '../components/DebtTimeline';
import { motion } from 'motion/react';
import { GlassBack } from '../components/GlassBack';
import { Icon } from '../components/Icon';
import { useStackPage } from '../lib/stack';
import { BigMoney } from '../components/Money';
import { AddMenu, Card, CardHead, Confirm, GlassMenu, type AddMenuItem } from '../components/ui';
import { useStore } from '../lib/store';
import { dayLabel, debtProgress, isShareOfBill, money } from '../lib/format';
import type { Debt, DebtAddition, DebtPayment, Transaction } from '../lib/types';

/** Days between now and a date, said the way you would say it. */
function since(day: string) {
  const days = Math.floor((Date.now() - new Date(day).getTime()) / 86_400_000);
  if (days < 1) return 'today';
  if (days < 31) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  const months = Math.round(days / 30.44);
  if (months < 24) return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  return `${(days / 365.25).toFixed(1)} years ago`;
}

/**
 * One debt, whole: what is left of it, what has come back, and everything in
 * the ledger that named the person — which for a debt written against years
 * of hand-offs is the only place the money itself can be read.
 */
export function DebtDetail({
  debt, onBack, onEdit, onRecordPayment, onEditPayment, onAddMore, onEditAddition,
  onOpenTransaction,
}: {
  debt: Debt;
  onBack: () => void;
  onEdit: () => void;
  onRecordPayment: () => void;
  /** Opens one of the repayments to change or remove it. */
  onEditPayment: (payment: DebtPayment) => void;
  /** More handed over on top of what is already owed. */
  onAddMore: () => void;
  /** Opens one of the additions to change or remove it. */
  onEditAddition: (addition: DebtAddition) => void;
  onOpenTransaction: (tx: Transaction) => void;
}) {
  useStackPage(true, onBack);
  const topRef = useOpensAtTop<HTMLDivElement>(debt.id);
  const { deleteDebt, saveDebt } = useStore();
  // Getting rid of the debt belongs where the debt is, beside the way in to
  // changing it — not buried at the foot of the form for editing it.
  const [confirming, setConfirming] = useState(false);
  // Closing a debt nobody is going to settle. It is the same flag as settling
  // one, read differently: what is left unpaid becomes what was given up.
  const [forgiving, setForgiving] = useState(false);

  // What the debt is actually made of — the posting that opened it, the ones
  // that repaid it, and whatever else was filed against it — as one history.
  const entries = useDebtEntries(useMemo(() => [debt], [debt]));
  const events = useMemo(() => (entries ? debtEvents([debt], entries) : null), [entries, debt]);

  const lent = debt.direction === 'lent';
  const bar = debtProgress(debt);
  const share = isShareOfBill(debt);

  const overdue =
    !debt.settled && !!debt.dueOn && debt.dueOn < new Date().toISOString().slice(0, 10);
  // Only worth offering while something is still outstanding: a debt paid to
  // the last rupee has nothing left to forgive.
  const canForgive = !debt.settled && debt.outstanding > 0;
  // What deleting it takes with it, said in full.
  const recorded = [
    debt.payments.length &&
      `${debt.payments.length} ${debt.payments.length === 1 ? 'repayment' : 'repayments'}`,
    debt.additions.length &&
      `${debt.additions.length} ${debt.additions.length === 1 ? 'top-up' : 'top-ups'}`,
  ]
    .filter(Boolean)
    .join(' and ');
  const addMore = lent ? 'Lend more' : 'Borrow more';
  const addIcon = lent ? 'arrow-up-right' : 'arrow-down-left';

  const forgive = async () => {
    setForgiving(false);
    await saveDebt({
      id: debt.id,
      direction: debt.direction,
      counterparty: debt.counterparty,
      // What it opened at: the additions are their own rows, and stay so.
      principal: debt.opening,
      openedOn: debt.openedOn,
      dueOn: debt.dueOn,
      note: debt.note,
      transactionId: debt.transactionId,
      settled: true,
    });
  };

  // Everything but the adds, behind the glass ⋯: changing the debt, letting
  // it go, getting rid of it.
  const menu = [
    { icon: 'pencil', label: 'Edit', onClick: onEdit },
    ...(canForgive
      ? [{ icon: 'heart-handshake', label: lent ? 'Forgive' : 'Write off', onClick: () => setForgiving(true) }]
      : []),
    { icon: 'trash-2', label: 'Delete', danger: true, onClick: () => setConfirming(true) },
  ];
  // The + does the two things a debt still open takes: more money out, and
  // money back.
  const adds: AddMenuItem[] = [
    { label: addMore, icon: addIcon, symbol: lent ? 'arrow.up.right' : 'arrow.down.left', onClick: onAddMore },
    { label: 'Repayment', icon: 'undo-2', symbol: 'arrow.uturn.backward', onClick: onRecordPayment },
  ];

  return (
    <div ref={topRef} className="screen" style={{ ['--tint' as any]: lent ? 'var(--green)' : 'var(--amber)' }}>
      <Confirm
        open={confirming}
        title="Delete this debt?"
        onConfirm={async () => {
          setConfirming(false);
          await deleteDebt(debt.id);
          onBack();
        }}
        onCancel={() => setConfirming(false)}
      >
        {recorded
          ? `${money(debt.principal)} with ${debt.counterparty}, and the ${recorded} against it. The transactions in your ledger stay. This cannot be undone.`
          : `${money(debt.principal)} with ${debt.counterparty}. The transactions in your ledger stay. This cannot be undone.`}
      </Confirm>

      <Confirm
        open={forgiving}
        title={lent ? 'Forgive what is left?' : 'Write off what is left?'}
        confirmLabel={lent ? 'Forgive' : 'Write it off'}
        icon="heart-handshake"
        tone="primary"
        onConfirm={forgive}
        onCancel={() => setForgiving(false)}
      >
        {lent
          ? `${money(debt.outstanding)} of ${money(debt.principal)} never came back. The debt closes with that much given up rather than repaid, and your ledger is left exactly as it is.`
          : `${money(debt.outstanding)} of ${money(debt.principal)} is no longer being asked of you. The debt closes with that much written off rather than repaid, and your ledger is left exactly as it is.`}
      </Confirm>

      <header className="screen-head detail-head">
        <div className="detail-id">
          <GlassBack onBack={onBack} label="Back to Debts" />
          <PersonAvatar name={debt.counterparty} />
          <div>
            <h1>{debt.counterparty}</h1>
            <p>
              {lent ? 'Lent' : 'Borrowed'} {dayLabel(debt.openedOn)} · {since(debt.openedOn)}
              {debt.settled && ' · settled'}
            </p>
          </div>
        </div>
        <div className="head-actions">
          <GlassMenu label="Debt actions" items={menu} />
          {!debt.settled && <AddMenu label="Add to this debt" items={adds} />}
        </div>
      </header>

      <Card className="detail-summary">
        <div className="detail-top">
          <div className="detail-hero-main">
            <span className="detail-label">
              {debt.settled
                ? bar.forgivenAmount > 0
                  ? 'Forgiven'
                  : 'Repaid in full'
                : lent
                  ? 'Still owed to you'
                  : 'You still owe'}
            </span>
            <BigMoney
              value={
                debt.settled
                  ? bar.forgivenAmount > 0
                    ? bar.forgivenAmount
                    : debt.principal
                  : debt.outstanding
              }
              className="hero-amount"
            />
            <p className="detail-hero-sub">
              {debt.paid > 0
                ? `${money(debt.paid)} of ${money(debt.principal)} back`
                : `nothing repaid against ${money(debt.principal)}`}
              {debt.dueOn && ` · due ${dayLabel(debt.dueOn)}`}
            </p>
          </div>
          <div className="debt-tags">
            {debt.settled && (
              <span className={`debt-tag ${bar.forgivenAmount > 0 ? 'is-forgiven' : 'is-done'}`}>
                {bar.forgivenAmount > 0 ? 'Forgiven' : 'Settled'}
              </span>
            )}
            {overdue && <span className="debt-tag is-late">Overdue</span>}
            {share && (
              <span className="debt-tag is-link">
                <Icon name="split" size={11} />
                Share of {debt.transactionLabel ?? 'a split bill'}
              </span>
            )}
          </div>
        </div>

        {/* Settled fills it either way: the red is the part nobody paid. */}
        <div className={`debt-bar detail-bar ${bar.repaid + bar.forgiven > 0 ? '' : 'is-empty'}`}>
          <motion.span
            className="debt-bar-paid"
            initial={{ width: 0 }}
            animate={{ width: `${Math.min(100, bar.repaid)}%` }}
            transition={{ duration: 0.7, ease: [0.06, 0.94, 0.67, 1.01] }}
          />
          <motion.span
            className="debt-bar-forgiven"
            initial={{ width: 0 }}
            animate={{ width: `${Math.min(100, bar.forgiven)}%` }}
            transition={{ duration: 0.7, delay: 0.08, ease: [0.06, 0.94, 0.67, 1.01] }}
          />
        </div>

        <div className="detail-figures">
          <Figure
            label="Principal"
            value={money(debt.principal)}
            hint={
              debt.additions.length
                ? `${money(debt.opening)}, then ${debt.additions.length} more`
                : lent ? 'you handed over' : 'they handed over'
            }
          />
          <Figure label="Repaid" value={money(debt.paid)} hint={`${debt.payments.length} ${debt.payments.length === 1 ? 'payment' : 'payments'}`} />
          <Figure
            label={debt.settled ? 'Forgiven' : 'Outstanding'}
            value={money(debt.settled ? bar.forgivenAmount : debt.outstanding)}
            hint={debt.settled ? 'written off, not chased' : 'still to come'}
            tone={debt.settled && bar.forgivenAmount > 0 ? 'red' : undefined}
          />
          <Figure label="Opened" value={dayLabel(debt.openedOn)} hint={since(debt.openedOn)} />
        </div>

        {/* On the phone the hero ends on one strip of two figures, as the
            investment heroes do, in place of the four-figure grid. */}
        <div className="detail-foot">
          <span>
            <small>{lent ? 'Lent' : 'Borrowed'}</small>
            <strong>{money(debt.principal)}</strong>
          </span>
          <span className="is-right">
            <small>{debt.settled && bar.forgivenAmount > 0 ? 'Forgiven' : 'Repaid'}</small>
            <strong>{money(debt.settled && bar.forgivenAmount > 0 ? bar.forgivenAmount : debt.paid)}</strong>
          </span>
        </div>

        {debt.note && !(share && debt.note.startsWith('Share of')) && <p className="detail-note">{debt.note}</p>}
      </Card>

      {/* One history, not two lists. Everything the debt is made of, in the
          order it happened: the bill it came off and how that was split, the
          money handed over, and what came back, each with what was left. */}
      <Card padded={false} className="ledger detail-lots debt-history">
        <div className="card-pad">
          <CardHead
            title="History"
            hint={
              events === null
                ? 'reading the ledger'
                : `${events.length} ${events.length === 1 ? 'entry' : 'entries'} · ${money(debt.principal)} out, ${money(debt.paid)} back`
            }
          />
        </div>
        <DebtTimeline
          events={events}
          counterparty={debt.counterparty}
          onOpen={(event) => {
            if (event.kind === 'repaid' && event.payment) onEditPayment(event.payment);
            else if (event.kind === 'added' && event.addition) onEditAddition(event.addition);
            else if (event.tx) onOpenTransaction(event.tx);
            else onEdit();
          }}
        />
      </Card>
    </div>
  );
}

export function Figure({
  label, value, hint, tone,
}: { label: string; value: string; hint?: string; tone?: 'red' }) {
  return (
    <div className="detail-figure">
      <span>{label}</span>
      <strong className={tone === 'red' ? 'is-down' : undefined}>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}
