import { useEffect, useMemo, useState } from 'react';
import { PersonAvatar } from './People';
import { Icon } from './Icon';
import { AccountMark, MerchantLogo, accountTint } from './MerchantLogo';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { debtProgress, isShareOfBill, monthKey, monthLabel, money, shortDayLabel } from '../lib/format';
import type { Account, Debt, DebtAddition, DebtPayment, Paise, Transaction } from '../lib/types';

/**
 * Everything a debt — or every debt with one person — is made of, as one
 * history: each hand-off, each bill split with them (and how it was split),
 * each top-up, each repayment and anything forgiven, in the order it
 * happened, with what was left after every one of them.
 *
 * It used to be a list of bills on one page and a list of postings on
 * another, and a split bill read as the whole bill's figure beside a share
 * that was a third of it. Here every row says what it did to the balance.
 */

export type DebtEventKind = 'opened' | 'handoff' | 'added' | 'repaid' | 'forgiven';

export interface DebtEvent {
  key: string;
  /** ISO — a day, or a moment when a posting is behind it. */
  day: string;
  kind: DebtEventKind;
  debt: Debt;
  /** What changed hands, always positive. */
  amount: Paise;
  /** What it did to what is owed: up for money handed over, down for money back. */
  delta: Paise;
  tx: Transaction | null;
  payment?: DebtPayment;
  addition?: DebtAddition;
  /** How many debts one repayment was laid over, when it was spread. */
  spreadOver?: number;
  /** What was left once this had happened. Absent when the postings filed
   *  against a debt do not add up to it, and a running figure would lie. */
  balance?: Paise;
}

/** The postings behind each debt, read from the book by its links. */
export function useDebtEntries(debts: Debt[]) {
  const { revision } = useStore();
  const ids = debts.map((d) => d.id).join(',');
  const [entries, setEntries] = useState<Map<string, Transaction[]> | null>(null);
  useEffect(() => {
    let live = true;
    const list = ids ? ids.split(',') : [];
    Promise.all(
      list.map((id) =>
        api
          .debtEntries(id)
          .then((rows) => [id, rows] as const)
          .catch(() => [id, [] as Transaction[]] as const),
      ),
    ).then((pairs) => live && setEntries(new Map(pairs)));
    return () => {
      live = false;
    };
  }, [ids, revision]);
  return entries;
}

const ORDER: Record<DebtEventKind, number> = {
  opened: 0, handoff: 1, added: 2, repaid: 3, forgiven: 4,
};

/**
 * The history, oldest first, each event carrying what was left after it.
 * With `mergeSpread`, the pieces of a repayment laid over several debts are
 * the one repayment that changed hands.
 */
export function debtEvents(
  debts: Debt[],
  entries: Map<string, Transaction[]>,
  { mergeSpread = false }: { mergeSpread?: boolean } = {},
): DebtEvent[] {
  const events: DebtEvent[] = [];
  const spread = new Map<string, DebtEvent>();
  let expected = 0;

  for (const debt of debts) {
    const txs = entries.get(debt.id) ?? [];
    const byId = new Map(txs.map((t) => [t.id, t]));
    const linked = new Set<string>(
      [
        debt.transactionId,
        ...debt.payments.map((p) => p.transactionId),
        ...debt.additions.map((a) => a.transactionId),
      ].filter((id): id is string => !!id),
    );
    const bar = debtProgress(debt);
    expected += debt.principal - debt.paid - bar.forgivenAmount;

    // How it opened: a posting, a run of hand-offs filed against it, or
    // money that never went through the ledger.
    if (debt.transactionId) {
      const tx = byId.get(debt.transactionId) ?? null;
      events.push({
        key: `open:${debt.id}`,
        day: tx?.occurredAt ?? debt.openedOn,
        kind: 'opened',
        debt,
        amount: debt.opening,
        delta: debt.opening,
        tx,
      });
    } else {
      const handoffs = txs.filter((t) => !linked.has(t.id));
      let filed = 0;
      for (const tx of handoffs) {
        filed += tx.amount;
        events.push({
          key: `hand:${debt.id}:${tx.id}`,
          day: tx.occurredAt,
          kind: 'handoff',
          debt,
          amount: tx.amount,
          delta: tx.amount,
          tx,
        });
      }
      const rest = debt.opening - filed;
      if (rest > 0) {
        events.push({
          key: `open:${debt.id}`,
          day: debt.openedOn,
          kind: 'opened',
          debt,
          amount: rest,
          delta: rest,
          tx: null,
        });
      }
    }

    for (const addition of debt.additions) {
      events.push({
        key: `add:${addition.id}`,
        day: addition.occurredAt,
        kind: 'added',
        debt,
        amount: addition.amount,
        delta: addition.amount,
        tx: addition.transactionId ? byId.get(addition.transactionId) ?? null : null,
        addition,
      });
    }

    for (const payment of debt.payments) {
      const tx = payment.transactionId ? byId.get(payment.transactionId) ?? null : null;
      if (mergeSpread && payment.spreadId) {
        const whole = spread.get(payment.spreadId);
        if (whole) {
          whole.amount += payment.amount;
          whole.delta -= payment.amount;
          whole.payment = { ...whole.payment!, amount: whole.amount };
          whole.spreadOver = (whole.spreadOver ?? 1) + 1;
          whole.tx = whole.tx ?? tx;
          continue;
        }
        const event: DebtEvent = {
          key: `pay:${payment.spreadId}`,
          day: payment.occurredAt,
          kind: 'repaid',
          debt,
          amount: payment.amount,
          delta: -payment.amount,
          tx,
          payment: { ...payment },
          spreadOver: 1,
        };
        spread.set(payment.spreadId, event);
        events.push(event);
        continue;
      }
      events.push({
        key: `pay:${payment.id}`,
        day: payment.occurredAt,
        kind: 'repaid',
        debt,
        amount: payment.amount,
        delta: -payment.amount,
        tx,
        payment,
      });
    }

    if (debt.settled && bar.forgivenAmount > 0) {
      const last = [debt.openedOn, ...debt.payments.map((p) => p.occurredAt)].sort().pop()!;
      events.push({
        key: `forgive:${debt.id}`,
        day: debt.settledAt ?? last,
        kind: 'forgiven',
        debt,
        amount: bar.forgivenAmount,
        delta: -bar.forgivenAmount,
        tx: null,
      });
    }
  }

  // A day with no time sorts as the start of that day, so a bill and the
  // money that came back for it the same evening still read in order.
  events.sort(
    (a, b) =>
      a.day.slice(0, 10).localeCompare(b.day.slice(0, 10)) ||
      ORDER[a.kind] - ORDER[b.kind] ||
      a.day.localeCompare(b.day),
  );
  let balance = 0;
  for (const event of events) {
    balance += event.delta;
    event.balance = balance;
  }
  if (balance !== expected) for (const event of events) event.balance = undefined;
  return events;
}

/** What a debt was for, in a few words. */
export function debtTitle(debt: Debt) {
  if (isShareOfBill(debt)) return `Share of ${debt.transactionLabel ?? 'a split bill'}`;
  return debt.note ?? debt.transactionLabel ?? (debt.direction === 'lent' ? 'Lent' : 'Borrowed');
}

/**
 * The history drawn as the ledger draws postings: a band for each month,
 * newest first, each row what happened, what it did to the balance, and
 * what was left after it. A split bill unfolds what was on it and who it
 * was split between, with where each of them stands.
 */
export function DebtTimeline({
  events, counterparty, onOpen, showDebt = false,
}: {
  events: DebtEvent[] | null;
  /** Whose debts these are: their share of a bill is the one picked out. */
  counterparty: string;
  onOpen: (event: DebtEvent) => void;
  /** Several debts in the one history: each bill says where it stands. */
  showDebt?: boolean;
}) {
  const { accounts } = useStore();
  const months = useMemo(() => {
    const groups: { key: string; events: DebtEvent[] }[] = [];
    for (const event of [...(events ?? [])].reverse()) {
      const key = monthKey(new Date(event.day));
      const last = groups[groups.length - 1];
      if (last?.key === key) last.events.push(event);
      else groups.push({ key, events: [event] });
    }
    return groups;
  }, [events]);

  if (events === null) return <p className="debt-timeline-empty">Reading the ledger…</p>;
  if (events.length === 0)
    return <p className="debt-timeline-empty">Nothing has been recorded against this yet.</p>;

  return (
    <div className="ledger-days debt-timeline">
      {months.map((month) => (
        <section key={month.key} className="day-group">
          <header className="day-head">
            <span>{monthLabel(month.key, true)}</span>
            {month.events[0].balance !== undefined && (
              <span className="day-net">
                {month.events[0].balance === 0 ? 'all square' : `${money(month.events[0].balance)} left`}
              </span>
            )}
          </header>
          <div className="tx-list">
            {month.events.map((event) => (
              <DebtEventRow
                key={event.key}
                event={event}
                accounts={accounts}
                counterparty={counterparty}
                showDebt={showDebt}
                onOpen={() => onOpen(event)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function DebtEventRow({
  event, accounts, counterparty, showDebt, onOpen,
}: {
  event: DebtEvent;
  accounts: Account[];
  counterparty: string;
  showDebt: boolean;
  onOpen: () => void;
}) {
  const { debt, tx, kind } = event;
  const lent = debt.direction === 'lent';
  const share = isShareOfBill(debt);
  const accountOf = (id: string | null | undefined) =>
    id ? accounts.find((a) => a.id === id) ?? null : null;

  // Where the money moved through: the posting's own account, or the one a
  // repayment wrote itself into. The book's Debts account is nobody's.
  const via = (() => {
    if (tx) {
      const from = accountOf(tx.accountId);
      const to = accountOf(tx.toAccountId);
      if (kind === 'repaid') return lent ? (to && !to.system ? to : from) : from;
      return from && !from.system ? from : to && !to.system ? to : null;
    }
    const cash = accountOf(event.payment?.cashAccountId ?? event.addition?.cashAccountId);
    return cash && !cash.system ? cash : null;
  })();

  const label = {
    // A split bill says so by unfolding who it was split between; a tag
    // over it as well was the same thing said twice.
    opened: share ? null : lent ? 'Lent' : 'Borrowed',
    handoff: lent ? 'Lent' : 'Borrowed',
    added: lent ? 'Lent more' : 'Borrowed more',
    repaid: lent ? 'Paid back' : 'You paid',
    forgiven: lent ? 'Forgiven' : 'Written off',
  }[kind];
  const tone =
    kind === 'repaid' ? 'is-back' : kind === 'forgiven' ? 'is-gone' : 'is-out';

  const same = (a: string | null | undefined) =>
    !!a && a.trim().toLowerCase() === counterparty.trim().toLowerCase();
  const named = (text: string | null | undefined) => (same(text) ? null : text);
  const title =
    kind === 'repaid'
      ? event.payment?.note || named(tx?.merchant) || named(event.payment?.transactionLabel) ||
        (lent ? 'Repayment' : 'You paid them')
      : kind === 'forgiven'
        ? lent ? 'Let go of what was left' : 'No longer asked of you'
        : kind === 'added'
          ? event.addition?.note || named(tx?.merchant) || named(event.addition?.transactionLabel) ||
            (lent ? 'Lent more' : 'Borrowed more')
          : named(tx?.merchant) || (kind === 'opened' ? debt.note : null) || tx?.categoryName ||
            (kind === 'opened' ? named(debt.transactionLabel) : null) ||
            (lent ? 'Money lent' : 'Money borrowed');

  // The bill a share came off, said in figures: the whole of it, and the
  // part that is theirs.
  const bill = kind === 'opened' && tx && share && tx.amount !== event.amount ? tx : null;
  const sub = [
    shortDayLabel(event.day),
    bill ? `${money(bill.amount)} bill` : null,
    via ? via.name : kind === 'repaid' || kind === 'added' ? 'cash' : null,
    event.spreadOver && event.spreadOver > 1 ? `over ${event.spreadOver} debts` : null,
    showDebt && (kind === 'repaid' || kind === 'added') && !(event.spreadOver && event.spreadOver > 1)
      ? `for ${share ? debt.transactionLabel ?? 'a split bill' : debtTitle(debt)}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const note =
    kind === 'opened' || kind === 'handoff'
      ? [tx?.note, kind === 'opened' ? debt.note : null].find((n) => n && n !== title) ?? null
      : null;

  const glyph =
    kind === 'repaid'
      ? lent ? 'arrow-down-left' : 'arrow-up-right'
      : kind === 'forgiven'
        ? 'heart-handshake'
        : share
          ? 'split'
          : tx?.categoryIcon ?? (lent ? 'arrow-up-right' : 'arrow-down-left');
  const tint =
    kind === 'repaid'
      ? 'var(--blue)'
      : kind === 'forgiven'
        ? 'var(--red)'
        : tx?.categoryColor ?? (lent ? 'var(--green)' : 'var(--amber)');
  const avatar =
    kind === 'repaid' && via ? (
      <span className="tx-avatar has-logo" style={{ color: accountTint(via) }}>
        <AccountMark account={via} size={17} />
      </span>
    ) : (
      <MerchantLogo
        merchant={kind === 'opened' || kind === 'handoff' || kind === 'added' ? tx?.merchant : null}
        icon={glyph}
        tint={tint}
      />
    );

  // The bill's parts, and who it was split between, when there is more to
  // it than one person owing the whole of it.
  const parts = kind === 'opened' && tx ? billParts(tx, debt) : null;

  // On a history of several debts, the bill says where it stands.
  const standing =
    showDebt && kind !== 'repaid' && kind !== 'forgiven' && kind !== 'added'
      ? debt.settled
        ? debtProgress(debt).forgivenAmount > 0
          ? lent ? 'forgiven' : 'written off'
          : 'settled'
        : debt.paid > 0
          ? `${money(debt.outstanding)} of ${money(debt.principal)} left`
          : null
      : null;

  return (
    <div className={`tx-bill debt-event ${parts ? 'is-open' : ''}`}>
      <button type="button" className="tx-row" onClick={onOpen}>
        {avatar}
        <span className="tx-main">
          <span className="tx-title">{title}</span>
          <span className="tx-sub">
            {label && <span className={`debt-event-tag ${tone}`}>{label}</span>}
            {sub}
          </span>
          {standing && (
            <span className={`debt-event-standing ${debt.settled ? 'is-done' : ''}`}>
              {standing}
            </span>
          )}
          {note && <span className="tx-note">{note}</span>}
        </span>
        <span className="tx-right">
          <span className={`amount debt-event-amount ${tone}`}>
            {event.delta > 0 ? '+' : '−'}
            {money(event.amount)}
          </span>
          {event.balance !== undefined && (
            <span className="debt-event-balance">
              {event.balance === 0 ? 'all square' : `${money(event.balance)} left`}
            </span>
          )}
        </span>
        <span className="tx-chevron">
          <Icon name="chevron-right" size={16} />
        </span>
      </button>

      {parts && (
        <div className="tx-parts">
          <div className="tx-parts-inner" onClick={onOpen}>
            {parts.items.length > 0 && (
              <>
                <span className="debt-parts-label">On the bill</span>
                {parts.items.map((part) => (
                  <div key={part.id} className="tx-part">
                    <MerchantLogo
                      merchant={null}
                      icon={part.categoryIcon ?? 'circle-dashed'}
                      tint={part.categoryColor ?? 'var(--ink-4)'}
                      size={28}
                      glyphSize={14}
                    />
                    <span className="tx-part-main">
                      <span className="tx-part-name">{part.categoryName ?? 'Uncategorised'}</span>
                      {part.note && <span className="tx-part-note">{part.note}</span>}
                    </span>
                    <span className="tx-part-amount">{money(part.amount)}</span>
                  </div>
                ))}
              </>
            )}
            {parts.people.length > 0 && (
              <>
                <span className="debt-parts-label">
                  Split {parts.people.length} {parts.people.length === 1 ? 'way' : 'ways'}
                </span>
                {parts.people.map((person) => {
                  const mine =
                    !person.you &&
                    (person.debtId === debt.id ||
                      person.name.trim().toLowerCase() === counterparty.trim().toLowerCase());
                  return (
                    <div
                      key={person.debtId ?? 'you'}
                      className={`tx-part is-share ${mine ? 'is-this' : ''} ${
                        person.you ? 'is-you' : ''
                      }`}
                    >
                      <PersonAvatar name={person.name} className="tx-part-mark" label={person.you ? 'You' : undefined} />
                      <span className="tx-part-main">
                        <span className="tx-part-name">{person.you ? 'Your part' : person.name}</span>
                        {person.status && <span className="tx-part-sub">{person.status}</span>}
                      </span>
                      <span className="tx-part-amount">{money(person.amount)}</span>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface BillPerson {
  debtId: string | null;
  name: string;
  amount: Paise;
  you: boolean;
  status: string | null;
}

/** What a bill was cut into, and who it was split between. Null when it is
 *  one person owing the whole of a posting — there is nothing to unfold. */
function billParts(tx: Transaction, debt: Debt) {
  const owed = tx.shares.reduce((s, share) => s + share.amount, 0);
  const lent = debt.direction === 'lent';
  const yours = lent ? tx.amount - owed : 0;
  const people: BillPerson[] = [];
  if (tx.shares.length > 0 && (tx.shares.length > 1 || yours > 0)) {
    if (yours > 0) people.push({ debtId: null, name: 'You', amount: yours, you: true, status: 'paid the bill' });
    for (const share of tx.shares) {
      people.push({
        debtId: share.debtId,
        name: share.counterparty,
        amount: share.amount,
        you: false,
        status: share.settled
          ? share.paid >= share.amount ? 'paid back' : lent ? 'forgiven' : 'written off'
          : share.paid > 0
            ? `${money(share.paid)} back · ${money(share.outstanding)} left`
            : `${money(share.outstanding)} left`,
      });
    }
  }
  if (!tx.splits.length && !people.length) return null;
  return { items: tx.splits, people };
}
