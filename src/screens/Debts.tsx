import { BigMoney } from '../components/Money';
import { useMemo, useState } from 'react';
import { PersonAvatar } from '../components/People';
import { PHONE, useMediaQuery } from '../lib/media';
import { AnimatePresence, motion } from 'motion/react';
import { Icon } from '../components/Icon';
import { Button, Empty, Segmented, type SegmentOption, AddMenu } from '../components/ui';
import { useStore } from '../lib/store';
import { DebtDetail } from './DebtDetail';
import { PersonDebtDetail } from './PersonDebtDetail';
import { StackOverlay } from '../components/StackOverlay';
import {
  groupByPerson, personKey, personOf, personRepayments, type DebtPerson,
} from '../lib/debts';
import { dayLabel, debtProgress, isShareOfBill, money } from '../lib/format';
import { itemVariants, listVariants, spring } from '../lib/motion';
import type { Debt, DebtAddition, DebtDirection, DebtPayment, Transaction } from '../lib/types';
import { PageTitle } from '../components/GlassBack';
import { Card } from '../components/ui';
import { SwipeRow } from '../components/SwipeRow';

/** Which side of the ledger you are looking at. What is done with is not a
 *  third place to look — it is folded under the side it happened on. */
type DebtTab = DebtDirection;

export function Debts({
  onNewDebt, onEditDebt, onRecordPayment, onEditPayment, onAddMore, onEditAddition,
  onRepayPerson, onOpenTransaction,
}: {
  /** Without a direction, the sheet asks which way the money went. */
  onNewDebt: (direction?: DebtDirection) => void;
  onEditDebt: (debt: Debt) => void;
  onRecordPayment: (debt: Debt) => void;
  /** Opens one of a debt's repayments to change or remove it. */
  onEditPayment: (debt: Debt, payment: DebtPayment) => void;
  /** More handed over on top of a debt already open. */
  onAddMore: (debt: Debt) => void;
  /** Opens one of a debt's additions to change or remove it. */
  onEditAddition: (debt: Debt, addition: DebtAddition) => void;
  /** A repayment over everything a person owes, or one being changed. */
  onRepayPerson: (person: DebtPerson, payment: DebtPayment | null) => void;
  /** Opens one of the entries behind a debt, from the debt itself. */
  onOpenTransaction: (tx: Transaction) => void;
}) {
  const { debts } = useStore();
  // Held by id, not by object: the store hands back fresh debts after every
  // write, and the open page should follow them.
  const [openId, setOpenId] = useState<string | null>(null);
  // The person whose debts are open, by key. A debt opened from their page
  // goes back to it.
  const [openPerson, setOpenPerson] = useState<string | null>(null);

  const open = useMemo(() => debts.filter((d) => !d.settled), [debts]);
  // Newest first: what was squared up last week is worth more than what was
  // squared up in 2021.
  const settled = useMemo(
    () =>
      debts
        .filter((d) => d.settled)
        .sort((a, b) => (b.settledAt ?? b.openedOn).localeCompare(a.settledAt ?? a.openedOn)),
    [debts],
  );
  const [tab, setTab] = useState<DebtTab>('lent');
  const phone = useMediaQuery(PHONE);
  const lent = open.filter((d) => d.direction === 'lent');
  const borrowed = open.filter((d) => d.direction === 'borrowed');
  const owedToYou = lent.reduce((s, d) => s + d.outstanding, 0);
  const youOwe = borrowed.reduce((s, d) => s + d.outstanding, 0);
  // Every bill split with somebody is a debt of its own, but it is the
  // person who owes: the screen shows one card for each.
  const lentPeople = useMemo(() => groupByPerson(lent), [lent]);
  const borrowedPeople = useMemo(() => groupByPerson(borrowed), [borrowed]);

  // Everything with one person on one side, settled or not.
  const everythingWith = (key: string) =>
    debts.filter((d) => personKey(d.direction, d.counterparty) === key);
  const personFor = (debt: Debt) => {
    const key = personKey(debt.direction, debt.counterparty);
    return personOf(key, everythingWith(key));
  };
  // A new repayment goes over what is still open; anything settled has
  // nothing left for it to clear.
  const repayPerson = (person: DebtPerson) => {
    const open = person.debts.filter((d) => !d.settled);
    onRepayPerson(open.length ? personOf(person.key, open) : person, null);
  };
  // A piece of a spread repayment opens as the whole of it.
  const editPayment = (debt: Debt, payment: DebtPayment) => {
    if (!payment.spreadId) return onEditPayment(debt, payment);
    const person = personFor(debt);
    const whole =
      personRepayments(person.debts).find((p) => p.spreadId === payment.spreadId) ?? payment;
    onRepayPerson(person, whole);
  };
  // More handed over goes on the newest debt still open.
  const addMoreTo = (person: DebtPerson) => {
    const open = person.debts.filter((d) => !d.settled);
    const newest = open[open.length - 1];
    if (newest) onAddMore(newest);
  };

  // Two sides, two tabs. What is done with is not a third place to look: it
  // belongs to the side it happened on, folded away under it.
  const tabs: SegmentOption<DebtTab>[] = [
    {
      value: 'lent',
      label: `Lent${lentPeople.length ? ` · ${lentPeople.length}` : ''}`,
      icon: 'arrow-up-right',
      accent: 'var(--green)',
    },
    {
      value: 'borrowed',
      label: `Borrowed${borrowedPeople.length ? ` · ${borrowedPeople.length}` : ''}`,
      icon: 'arrow-down-left',
      accent: 'var(--amber)',
    },
  ];
  const showing = tab === 'lent' ? lentPeople : borrowedPeople;
  const past = settled.filter((d) => d.direction === tab);

  const viewing = openId ? debts.find((d) => d.id === openId) ?? null : null;
  const debtPage = viewing ? (
    <DebtDetail
      debt={viewing}
      onBack={() => setOpenId(null)}
      onEdit={() => onEditDebt(viewing)}
      onRecordPayment={() => onRecordPayment(viewing)}
      onEditPayment={(payment) => editPayment(viewing, payment)}
      onAddMore={() => onAddMore(viewing)}
      onEditAddition={(addition) => onEditAddition(viewing, addition)}
      onOpenTransaction={onOpenTransaction}
    />
  ) : null;
  if (debtPage && !phone) return debtPage;

  const personDebts = openPerson ? everythingWith(openPerson) : [];
  const person = openPerson && personDebts.length ? personOf(openPerson, personDebts) : null;
  const personPage = person ? (
    <PersonDebtDetail
      person={person}
      onBack={() => setOpenPerson(null)}
      onOpenDebt={(debt) => setOpenId(debt.id)}
      onRecordPayment={() => repayPerson(person)}
      onEditPayment={editPayment}
      onAddMore={() => addMoreTo(person)}
      onEditAddition={onEditAddition}
      onOpenTransaction={onOpenTransaction}
    />
  ) : null;
  if (personPage && !phone) return personPage;

  /* On the phone a person and a debt are layers over this list (a debt over
     the person it was opened from), each uncovering the page it goes back to
     as it is swiped away. */
  const list = (
    <div className="screen debt-screen">
      <header className="screen-head">
        <div>
          <PageTitle>Debts</PageTitle>
          {/* The two figures, in a line. They used to want a card apiece. */}
          <p>
            {open.length
              ? `${money(owedToYou)} owed to you · ${money(youOwe)} you owe`
              : 'Money you have lent out, and money you owe.'}
          </p>
        </div>
        {/* On the phone, one + like every other page, for the side the
            switch is on: the sheet then asks nothing about which way. */}
        {phone ? (
          /* Both sides are on the one list now, so the sheet asks which. */
          <div className="head-actions">
            <AddMenu
              label="New debt"
              items={[
                { label: 'I lent money', icon: 'arrow-up-right', symbol: 'arrow.up.right', onClick: () => onNewDebt('lent') },
                { label: 'I borrowed money', icon: 'arrow-down-left', symbol: 'arrow.down.left', onClick: () => onNewDebt('borrowed') },
              ]}
            />
          </div>
        ) : (
          <div className="head-actions debt-adds">
            <Button icon="arrow-down-left" onClick={() => onNewDebt('borrowed')}>
              I borrowed
            </Button>
            <Button tone="primary" icon="arrow-up-right" onClick={() => onNewDebt('lent')}>
              I lent
            </Button>
          </div>
        )}
      </header>
      {debts.length === 0 ? (
        <Empty
          screen
          art="debts"
          title="No debts tracked"
          body="Money you have lent or borrowed, tracked until it is settled."
        />
      ) : phone ? (
        <PhoneDebts
          owedToYou={owedToYou}
          youOwe={youOwe}
          lentPeople={lentPeople}
          borrowedPeople={borrowedPeople}
          settled={settled}
          onOpenDebt={setOpenId}
          onOpenPerson={setOpenPerson}
          onRepay={(person) =>
            person.debts.length === 1 ? onRecordPayment(person.debts[0]) : repayPerson(person)
          }
          onAddMore={addMoreTo}
        />
      ) : (
        <>
          {!phone && (
            <div className="screen-tabs">
              <Segmented options={tabs} value={tab} onChange={setTab} name="debt-tab" />
            </div>
          )}

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              className="tab-panel"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
            >
              {showing.length === 0 ? (
                <Empty
                  screen
                  art="debts"
                  tone="green"
                  title={
                    tab === 'lent'
                      ? 'Nobody owes you anything'
                      : 'You owe nobody anything'
                  }
                  body="Add one and it stays here until it is settled."
                />
              ) : (
                <motion.div
                  className="debt-grid"
                  variants={listVariants}
                  initial="initial"
                  animate="animate"
                >
                  {showing.map((person) =>
                    person.debts.length === 1 ? (
                      <DebtCard
                        key={person.key}
                        debt={person.debts[0]}
                        onOpen={() => setOpenId(person.debts[0].id)}
                        onRecordPayment={() => onRecordPayment(person.debts[0])}
                        onAddMore={() => onAddMore(person.debts[0])}
                      />
                    ) : (
                      <PersonCard
                        key={person.key}
                        person={person}
                        onOpen={() => setOpenPerson(person.key)}
                        onRecordPayment={() => repayPerson(person)}
                        onAddMore={() => addMoreTo(person)}
                      />
                    ),
                  )}
                </motion.div>
              )}

              {/* What is done with, on the side it happened on. Shut, because
                  a debt that is squared up is a debt you have stopped
                  thinking about — but there, because it is the only place the
                  history of this side can be read. */}
              <SettledSection
                debts={past}
                onOpen={setOpenId}
                onOpenPerson={setOpenPerson}
              />
            </motion.div>
          </AnimatePresence>
        </>
      )}
    </div>
  );

  return (
    <>
      {list}
      {phone && <StackOverlay open={Boolean(personPage)}>{personPage}</StackOverlay>}
      {phone && <StackOverlay open={Boolean(debtPage)}>{debtPage}</StackOverlay>}
    </>
  );
}

/**
 * The side's own history, folded away. What it all came to, how much was let
 * go, and the debts themselves — opened only when somebody asks for them.
 */
function SettledSection({
  debts, onOpen, onOpenPerson,
}: {
  debts: Debt[];
  onOpen: (id: string) => void;
  onOpenPerson: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const people = useMemo(() => groupByPerson(debts), [debts]);

  if (!debts.length) return null;
  const principal = debts.reduce((sum, d) => sum + d.principal, 0);
  const forgiven = debts.reduce((sum, d) => sum + debtProgress(d).forgivenAmount, 0);

  return (
    <>
      {/* The empty page between the list and the fold, held as a flex item of
          its own rather than as an auto margin. Shut, it takes whatever space
          is going and holds the fold at the foot of the screen; opening winds
          it back to nothing, which walks the row up to the end of the list
          above. The negative margin pays back the column's own gap, so a
          spacer at no height leaves no trace of itself. */}
      <motion.div
        className="debt-past-gap"
        initial={false}
        animate={{ flexGrow: open ? 0 : 1 }}
        transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
        aria-hidden
      />

      <section className="debt-past">
        <button
          type="button"
          className={`debt-past-head ${open ? 'is-open' : ''}`}
          onClick={() => setOpen((was) => !was)}
          aria-expanded={open}
        >
          <motion.span animate={{ rotate: open ? 90 : 0 }} transition={spring}>
            <Icon name="chevron-right" size={15} />
          </motion.span>
          <strong>Settled</strong>
          <span className="debt-past-count">
            {debts.length} {debts.length === 1 ? 'debt' : 'debts'}
          </span>
          <em>
            {money(principal)}
            {forgiven > 0 ? ` · ${money(forgiven)} forgiven` : ' · all of it back'}
          </em>
        </button>

        <motion.div
          className="debt-past-body"
          initial={false}
          // The list is in the page either way, so `auto` is a height that
          // can actually be measured when the fold is asked to open.
          animate={{ height: open ? 'auto' : 0 }}
          transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
          // Shut, it is still in the page: nothing inside it should answer a
          // Tab or be read out to anyone.
          aria-hidden={!open}
          inert={!open}
        >
          <div className="debt-past-inner">
            {/* Each card is told when to arrive rather than inheriting it
                from the list: these ones are mounted the whole time, and a
                variant handed down a tree that never remounts is a variant
                nothing acts on. */}
            <div className="debt-grid">
              {people.map((person, i) =>
                person.debts.length === 1 ? (
                  <DebtCard
                    key={person.key}
                    debt={person.debts[0]}
                    reveal={open}
                    delay={0.08 + i * 0.05}
                    onOpen={() => onOpen(person.debts[0].id)}
                    onRecordPayment={() => {}}
                    onAddMore={() => {}}
                  />
                ) : (
                  <PersonCard
                    key={person.key}
                    person={person}
                    reveal={open}
                    delay={0.08 + i * 0.05}
                    onOpen={() => onOpenPerson(person.key)}
                    onRecordPayment={() => {}}
                    onAddMore={() => {}}
                  />
                ),
              )}
            </div>
          </div>
        </motion.div>
      </section>
    </>
  );
}

/**
 * What came back, and what was let go. A settled debt fills the bar either
 * way — the red is the part of it nobody paid.
 */
function DebtBar({ bar }: { bar: ReturnType<typeof debtProgress> }) {
  return (
    <div className="debt-bar">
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
  );
}

/** How a card comes in: with its list, or on its own when a fold opens. */
function cardMotion(reveal: boolean | undefined, delay: number) {
  return reveal === undefined
    ? { variants: itemVariants }
    : {
        initial: false as const,
        animate: reveal ? { opacity: 1, y: 0 } : { opacity: 0, y: 12 },
        transition: {
          duration: 0.34,
          delay: reveal ? delay : 0,
          ease: [0.22, 1, 0.36, 1] as const,
        },
      };
}

/**
 * Somebody with several debts on one side, as the one card they are. What is
 * left across all of it, and the bills it is made of a tap away.
 */
function PersonCard({
  person, onOpen, onRecordPayment, onAddMore, reveal, delay = 0,
}: {
  person: DebtPerson;
  onOpen: () => void;
  onRecordPayment: () => void;
  onAddMore: () => void;
  reveal?: boolean;
  delay?: number;
}) {
  const lent = person.direction === 'lent';
  const settled = person.debts.every((d) => d.settled);
  const forgiven = person.debts.reduce((s, d) => s + debtProgress(d).forgivenAmount, 0);
  const paid = person.debts.reduce((s, d) => s + Math.min(d.paid, d.principal), 0);
  const bar = debtProgress({ principal: person.principal, paid, settled });
  const shares = person.debts.filter(isShareOfBill).length;
  const today = new Date().toISOString().slice(0, 10);
  const overdue = !settled && person.debts.some((d) => !d.settled && !!d.dueOn && d.dueOn < today);
  const repayments = personRepayments(person.debts).length;

  return (
    <motion.article
      className={`debt-card ${settled ? 'is-settled' : ''}`}
      {...cardMotion(reveal, delay)}
      style={{ ['--tint' as any]: lent ? 'var(--green)' : 'var(--amber)' }}
    >
      <button className="debt-head" onClick={onOpen}>
        <PersonAvatar name={person.counterparty} />
        <span className="debt-who">
          <strong>{person.counterparty}</strong>
          <span>
            {person.debts.length} debts · since {dayLabel(person.openedOn)}
          </span>
        </span>
        <span className="debt-amount">
          <strong>{money(settled ? person.principal : person.outstanding)}</strong>
          <span>
            {settled
              ? forgiven > 0
                ? `${money(forgiven)} forgiven`
                : 'repaid in full'
              : `of ${money(person.principal)}`}
          </span>
        </span>
      </button>

      <DebtBar bar={bar} />

      <div className="debt-meta">
        <span className="debt-tags">
          {settled && (
            <span className={`debt-tag ${forgiven > 0 ? 'is-forgiven' : 'is-done'}`}>
              {forgiven > 0 ? 'Forgiven' : 'Settled'}
            </span>
          )}
          {overdue && <span className="debt-tag is-late">Overdue</span>}
          {shares > 0 && (
            <span className="debt-tag is-link">
              <Icon name="split" size={11} />
              {shares} split {shares === 1 ? 'bill' : 'bills'}
            </span>
          )}
          {repayments > 0 && (
            <span className="debt-tag">
              {repayments} {repayments === 1 ? 'repayment' : 'repayments'}
            </span>
          )}
        </span>
        {!settled && (
          <span className="debt-actions">
            <button className="debt-repay" onClick={onAddMore}>
              <Icon name={lent ? 'arrow-up-right' : 'arrow-down-left'} size={13} strokeWidth={2.4} />
              {lent ? 'Lend more' : 'Borrow more'}
            </button>
            <button className="debt-repay" onClick={onRecordPayment}>
              <Icon name="plus" size={13} strokeWidth={2.4} />
              Repayment
            </button>
          </span>
        )}
      </div>
    </motion.article>
  );
}

function DebtCard({
  debt, onOpen, onRecordPayment, onAddMore, reveal, delay = 0,
}: {
  debt: Debt;
  onOpen: () => void;
  onRecordPayment: () => void;
  onAddMore: () => void;
  /** Set inside a fold, which says when the card is on show. Left off in a
   *  plain list, where the list itself brings its cards in. */
  reveal?: boolean;
  delay?: number;
}) {
  const bar = debtProgress(debt);
  const lent = debt.direction === 'lent';
  const share = isShareOfBill(debt);
  const overdue =
    !debt.settled && !!debt.dueOn && debt.dueOn < new Date().toISOString().slice(0, 10);

  return (
    <motion.article
      className={`debt-card ${debt.settled ? 'is-settled' : ''}`}
      {...cardMotion(reveal, delay)}
      style={{ ['--tint' as any]: lent ? 'var(--green)' : 'var(--amber)' }}
    >
      {/* The card says where it stands; the page behind it says how it got
          there — the repayments, and everything in the ledger naming them. */}
      <button className="debt-head" onClick={onOpen}>
        <PersonAvatar name={debt.counterparty} />
        <span className="debt-who">
          <strong>{debt.counterparty}</strong>
          <span>
            {lent ? 'Lent' : 'Borrowed'} {dayLabel(debt.openedOn)}
            {debt.note ? ` · ${debt.note}` : ''}
          </span>
        </span>
        <span className="debt-amount">
          <strong>{money(debt.settled ? debt.principal : debt.outstanding)}</strong>
          <span>
            {debt.settled
              ? bar.forgivenAmount > 0
                ? `${money(bar.forgivenAmount)} forgiven`
                : 'repaid in full'
              : `of ${money(debt.principal)}`}
          </span>
        </span>
      </button>

      <DebtBar bar={bar} />

      <div className="debt-meta">
        <span className="debt-tags">
          {debt.settled && (
            <span className={`debt-tag ${bar.forgivenAmount > 0 ? 'is-forgiven' : 'is-done'}`}>
              {bar.forgivenAmount > 0 ? 'Forgiven' : 'Settled'}
            </span>
          )}
          {overdue && <span className="debt-tag is-late">Overdue</span>}
          {debt.dueOn && !debt.settled && !overdue && (
            <span className="debt-tag">Due {dayLabel(debt.dueOn)}</span>
          )}
          {debt.additions.length > 0 && (
            <span className="debt-tag">
              {debt.additions.length} {debt.additions.length === 1 ? 'top-up' : 'top-ups'}
            </span>
          )}
          {debt.payments.length > 0 && (
            <span className="debt-tag">
              {debt.payments.length} {debt.payments.length === 1 ? 'repayment' : 'repayments'}
            </span>
          )}
          {debt.transactionId && (
            <span className="debt-tag is-link">
              <Icon name={share ? 'split' : 'arrow-left-right'} size={11} />
              {share
                ? `Share of ${debt.transactionLabel ?? 'a split bill'}`
                : (debt.transactionLabel ?? 'Linked')}
            </span>
          )}
        </span>
        {!debt.settled && (
          <span className="debt-actions">
            <button className="debt-repay" onClick={onAddMore}>
              <Icon name={lent ? 'arrow-up-right' : 'arrow-down-left'} size={13} strokeWidth={2.4} />
              {lent ? 'Lend more' : 'Borrow more'}
            </button>
            <button className="debt-repay" onClick={onRecordPayment}>
              <Icon name="plus" size={13} strokeWidth={2.4} />
              Repayment
            </button>
          </span>
        )}
      </div>
    </motion.article>
  );
}

/* ------------------------------------------------------------------ phone */

/**
 * Debts on a phone. One card for where you stand (owed to you against what
 * you owe), then both sides on one list set like the ledger: each side a
 * band held at the top with its total, each person a row set like a posting,
 * what is left where the amount sits and a thin bar of what has come back.
 * A repayment is a swipe from the left, more lent or borrowed one from the
 * right; the row opens the person or the debt. Settled is the last band.
 */
function PhoneDebts({
  owedToYou, youOwe, lentPeople, borrowedPeople, settled, onOpenDebt, onOpenPerson, onRepay,
  onAddMore,
}: {
  owedToYou: number;
  youOwe: number;
  lentPeople: DebtPerson[];
  borrowedPeople: DebtPerson[];
  settled: Debt[];
  onOpenDebt: (id: string) => void;
  onOpenPerson: (key: string) => void;
  onRepay: (person: DebtPerson) => void;
  onAddMore: (person: DebtPerson) => void;
}) {
  const [showSettled, setShowSettled] = useState(false);
  const settledPeople = useMemo(() => groupByPerson(settled), [settled]);
  const total = owedToYou + youOwe;
  const open = (person: DebtPerson) =>
    person.debts.length === 1 ? onOpenDebt(person.debts[0].id) : onOpenPerson(person.key);

  const side = (label: string, people: DebtPerson[], sum: number, lent: boolean) =>
    people.length > 0 && (
      <section className={`day-group ${lent ? 'is-lent' : 'is-borrowed'}`}>
        <header className="day-head">
          <span>{label}</span>
          <span className="day-net">{money(sum)}</span>
        </header>
        <div className="tx-list">
          {people.map((person) => (
            <SwipeRow
              key={person.key}
              leading={[{ icon: 'plus', label: 'Repaid', tone: 'green', onClick: () => onRepay(person) }]}
              trailing={[{
                icon: lent ? 'arrow-up-right' : 'arrow-down-left',
                label: lent ? 'Lend more' : 'Borrow more',
                tone: 'blue',
                onClick: () => onAddMore(person),
              }]}
            >
              <DebtRow person={person} onOpen={() => open(person)} />
            </SwipeRow>
          ))}
        </div>
      </section>
    );

  return (
    <>
      <Card className="debt-hero">
        {/* One figure, like every hero: the larger side as the headline,
            the other named on the line under it. */}
        {(() => {
          const lentLeads = owedToYou >= youOwe;
          const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
          return (
            <div className="debt-hero-main">
              <span className="debt-hero-label">{lentLeads ? 'Owed to you' : 'You owe'}</span>
              <BigMoney value={lentLeads ? owedToYou : youOwe} className="hero-amount" />
              <p className="debt-hero-sub">
                {lentLeads
                  ? `${people(lentPeople.length)} · you owe ${money(youOwe)}`
                  : `${people(borrowedPeople.length)} · owed to you ${money(owedToYou)}`}
              </p>
            </div>
          );
        })()}
        {total > 0 && (
          <div className="debt-hero-bar" aria-hidden>
            {owedToYou > 0 && <i className="is-lent" style={{ flexGrow: owedToYou }} />}
            {youOwe > 0 && <i className="is-borrowed" style={{ flexGrow: youOwe }} />}
          </div>
        )}
      </Card>

      {(lentPeople.length > 0 || borrowedPeople.length > 0 || settledPeople.length > 0) && (
        <Card padded={false} className="ledger debt-ledger">
          <motion.div variants={listVariants} initial="initial" animate="animate">
            {side('They owe you', lentPeople, owedToYou, true)}
            {side('You owe', borrowedPeople, youOwe, false)}
            {settledPeople.length > 0 && (
              <section className="day-group is-settled">
                <button
                  type="button"
                  className="day-head debt-settled-head"
                  onClick={() => setShowSettled((was) => !was)}
                  aria-expanded={showSettled}
                >
                  <span>
                    <motion.span
                      className="debt-settled-caret"
                      animate={{ rotate: showSettled ? 90 : 0 }}
                      transition={spring}
                    >
                      <Icon name="chevron-right" size={15} />
                    </motion.span>
                    Settled
                  </span>
                  <span className="day-net">
                    {settledPeople.length} {settledPeople.length === 1 ? 'person' : 'people'}
                  </span>
                </button>
                <AnimatePresence initial={false}>
                  {showSettled && (
                    <motion.div
                      className="tx-list"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                      style={{ overflow: 'hidden' }}
                    >
                      {settledPeople.map((person) => (
                        <DebtRow key={person.key} person={person} onOpen={() => open(person)} />
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </section>
            )}
          </motion.div>
        </Card>
      )}
    </>
  );
}

/** A person on the phone's list, set like a posting. */
function DebtRow({ person, onOpen }: { person: DebtPerson; onOpen: () => void }) {
  const lent = person.direction === 'lent';
  const settled = person.debts.every((d) => d.settled);
  const forgiven = person.debts.reduce((s, d) => s + debtProgress(d).forgivenAmount, 0);
  const paid = person.debts.reduce((s, d) => s + Math.min(d.paid, d.principal), 0);
  const bar = debtProgress({ principal: person.principal, paid, settled });
  const today = new Date().toISOString().slice(0, 10);
  const live = person.debts.filter((d) => !d.settled);
  const overdue = live.some((d) => !!d.dueOn && d.dueOn < today);
  const due = live.map((d) => d.dueOn).filter((d): d is string => !!d).sort()[0];
  const shares = person.debts.filter(isShareOfBill).length;
  const single = person.debts.length === 1 ? person.debts[0] : null;

  const what = single
    ? single.note || (shares ? 'A split bill' : lent ? 'Lent' : 'Borrowed')
    : `${person.debts.length} debts${shares ? `, ${shares} split` : ''}`;
  const when = settled
    ? forgiven > 0 ? `${money(forgiven)} forgiven` : 'repaid in full'
    : overdue && due
      ? `was due ${dayLabel(due)}`
      : due
        ? `due ${dayLabel(due)}`
        : `since ${dayLabel(person.openedOn)}`;

  return (
    <button
      type="button"
      className={`tx-row debt-row ${settled ? 'is-settled' : ''} ${overdue ? 'is-late' : ''}`}
      style={{ ['--tint' as any]: lent ? 'var(--green)' : 'var(--amber)' }}
      onClick={onOpen}
    >
      <PersonAvatar name={person.counterparty} className="tx-avatar debt-row-avatar" />
      <span className="tx-main">
        <span className="tx-title">{person.counterparty}</span>
        <span className="tx-sub">
          {what} · <b className="debt-row-when">{when}</b>
        </span>
        <DebtBar bar={bar} />
      </span>
      <span className="tx-right">
        <span className="amount">{money(settled ? person.principal : person.outstanding)}</span>
        {!settled && person.principal !== person.outstanding && (
          <span className="tx-time">of {money(person.principal)}</span>
        )}
      </span>
    </button>
  );
}
