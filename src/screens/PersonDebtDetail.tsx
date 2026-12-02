import { useMemo } from 'react';
import { useOpensAtTop } from '../lib/detailScroll';
import { DebtTimeline, debtEvents, useDebtEntries } from '../components/DebtTimeline';
import { motion } from 'motion/react';
import { GlassBack } from '../components/GlassBack';
import { useStackPage } from '../lib/stack';
import { PHONE, useMediaQuery } from '../lib/media';
import { BigMoney } from '../components/Money';
import { Button, Card, CardHead } from '../components/ui';
import type { DebtPerson } from '../lib/debts';
import { dayLabel, debtProgress, initials, isShareOfBill, money } from '../lib/format';
import { Figure } from './DebtDetail';
import type { Debt, DebtAddition, DebtPayment, Transaction } from '../lib/types';

/**
 * Everybody's debts with one person, on one side, as the one running tab they
 * are: what is left across all of it, each bill it is made of, and what has
 * come back. A repayment from here is laid over the bills oldest first.
 */
export function PersonDebtDetail({
  person, onBack, onOpenDebt, onRecordPayment, onEditPayment, onAddMore, onEditAddition,
  onOpenTransaction,
}: {
  person: DebtPerson;
  onBack: () => void;
  onOpenDebt: (debt: Debt) => void;
  onRecordPayment: () => void;
  /** Opens one of the repayments — a spread one as its whole amount. */
  onEditPayment: (debt: Debt, payment: DebtPayment) => void;
  /** More handed over, on top of the newest debt still open. */
  onAddMore: () => void;
  /** Opens one of the top-ups to change or remove it. */
  onEditAddition: (debt: Debt, addition: DebtAddition) => void;
  /** Opens a posting filed against one of the debts. */
  onOpenTransaction: (tx: Transaction) => void;
}) {
  useStackPage(true, onBack);
  const phone = useMediaQuery(PHONE);
  const topRef = useOpensAtTop<HTMLDivElement>(person.counterparty);
  const lent = person.direction === 'lent';
  const open = person.debts.filter((d) => !d.settled);
  const live = open.length > 0;
  // The figures are what is still running when anything is; once all of it is
  // squared up, they are the whole history with this person.
  const counted = live ? open : person.debts;
  const principal = counted.reduce((s, d) => s + d.principal, 0);
  const paid = counted.reduce((s, d) => s + Math.min(d.paid, d.principal), 0);
  const outstanding = open.reduce((s, d) => s + d.outstanding, 0);
  const forgiven = live ? 0 : counted.reduce((s, d) => s + debtProgress(d).forgivenAmount, 0);
  const bar = debtProgress({ principal, paid, settled: !live });
  const entries = useDebtEntries(person.debts);
  const events = useMemo(
    () => (entries ? debtEvents(person.debts, entries, { mergeSpread: true }) : null),
    [entries, person.debts],
  );
  // The whole history with them, in three figures.
  const everHanded = person.debts.reduce((s, d) => s + d.principal, 0);
  const everBack = person.debts.reduce((s, d) => s + d.paid, 0);
  const everForgiven = person.debts.reduce((s, d) => s + debtProgress(d).forgivenAmount, 0);
  const shares = person.debts.filter(isShareOfBill).length;

  const addMore = lent ? 'Lend more' : 'Borrow more';
  const addIcon = lent ? 'arrow-up-right' : 'arrow-down-left';

  const addButton = <Button icon={addIcon} onClick={onAddMore}>{addMore}</Button>;

  return (
    <div ref={topRef} className="screen" style={{ ['--tint' as any]: lent ? 'var(--green)' : 'var(--amber)' }}>
      <header className="screen-head detail-head">
        <div className="detail-id">
          <GlassBack onBack={onBack} label="Back to Debts" />
          <span className="debt-avatar">{initials(person.counterparty)}</span>
          <div>
            <h1>{person.counterparty}</h1>
            <p>
              {person.debts.length} {person.debts.length === 1 ? 'debt' : 'debts'}
              {` · since ${dayLabel(person.openedOn)}`}
              {!live && ' · settled'}
            </p>
          </div>
        </div>
        {live && (
          <div className="head-actions">
            {!phone && addButton}
            <Button tone="primary" icon="plus" onClick={onRecordPayment}>
              Repayment
            </Button>
          </div>
        )}
      </header>
      {/* On the phone the + floats, as on every pushed page; lending more
          sits just under the pinned head, where the glass bar can't blur it. */}
      {phone && live && <div className="head-below">{addButton}</div>}

      <Card className="detail-summary">
        <div className="detail-top">
          <div className="detail-hero-main">
            <span className="detail-label">
              {!live
                ? forgiven > 0
                  ? 'Forgiven'
                  : 'Repaid in full'
                : lent
                  ? 'Still owed to you'
                  : 'You still owe'}
            </span>
            <BigMoney
              value={live ? outstanding : forgiven > 0 ? forgiven : principal}
              className="hero-amount"
            />
            <p className="detail-hero-sub">
              {paid > 0
                ? `${money(paid)} of ${money(principal)} back`
                : `nothing repaid against ${money(principal)}`}
              {live && ` · across ${open.length} ${open.length === 1 ? 'debt' : 'debts'}`}
            </p>
          </div>
        </div>

        <div className="debt-bar detail-bar">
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
            label={lent ? 'Lent' : 'Borrowed'}
            value={money(everHanded)}
            hint={`${person.debts.length} ${person.debts.length === 1 ? 'debt' : 'debts'}${shares ? `, ${shares} split ${shares === 1 ? 'bill' : 'bills'}` : ''}`}
          />
          <Figure label="Paid back" value={money(everBack)} hint={live ? `${open.length} still open` : 'all of it closed'} />
          {everForgiven > 0 ? (
            <Figure label={lent ? 'Forgiven' : 'Written off'} value={money(everForgiven)} tone="red" />
          ) : (
            <Figure label="Left" value={money(outstanding)} hint={outstanding ? 'still to come' : 'all square'} />
          )}
          <Figure label="Since" value={dayLabel(person.openedOn)} hint={`${person.debts.length - open.length} settled`} />
        </div>
      </Card>

      {/* Every bill, hand-off and repayment with them, as the one history it
          is: a split bill shows what was on it and who it was split between,
          and every row says what was left after it. */}
      <Card padded={false} className="ledger detail-lots debt-history">
        <div className="card-pad">
          <CardHead
            title="History"
            hint={
              events === null
                ? 'reading the ledger'
                : `${events.length} ${events.length === 1 ? 'entry' : 'entries'} · ${person.debts.length} ${person.debts.length === 1 ? 'debt' : 'debts'}`
            }
          />
        </div>
        <DebtTimeline
          events={events}
          counterparty={person.counterparty}
          showDebt={person.debts.length > 1}
          onOpen={(event) => {
            if (event.kind === 'repaid' && event.payment) onEditPayment(event.debt, event.payment);
            else if (event.kind === 'added' && event.addition) onEditAddition(event.debt, event.addition);
            else if (event.kind === 'handoff' && event.tx) onOpenTransaction(event.tx);
            else onOpenDebt(event.debt);
          }}
        />
      </Card>
    </div>
  );
}
