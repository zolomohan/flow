import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Icon } from '../components/Icon';
import { MerchantLogo } from '../components/MerchantLogo';
import { PlanCalendar } from '../components/PlanCalendar';
import { PlanDetail } from './PlanDetail';
import { StackOverlay } from '../components/StackOverlay';
import { SwipeRow } from '../components/SwipeRow';
import { usePhone } from '../lib/media';
import { Button, Card, Empty, MoreMenu } from '../components/ui';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import {
  cadenceLabel, cadenceSuffix, dueLabel, isLive, monthlyTotal,
} from '../lib/plans';
import { money, monthKey, shiftMonth, shortDayLabel } from '../lib/format';
import { itemVariants, listVariants } from '../lib/motion';
import type { Plan, PlanOccurrence, PlanPosting } from '../lib/types';
import type { PlanDraft } from '../components/PlanSheet';
import { PageTitle } from '../components/GlassBack';

const tint = (plan: Plan) =>
  plan.categoryColor ?? (plan.kind === 'income' ? 'var(--green)' : 'var(--ink-3)');

export function Planned({
  onNewPlan, onEditPlan, onLinkPlan, onPayPlan, onOpenTransaction,
}: {
  onNewPlan: (draft?: PlanDraft) => void;
  onEditPlan: (plan: Plan) => void;
  /** Opens the sheet for saying which payments belong to a plan. */
  onLinkPlan: (plan: Plan) => void;
  /** Opens the cycle that is due, filled in from the plan, to be checked
   *  before anything is written. */
  onPayPlan: (plan: Plan) => void;
  onOpenTransaction: (transactionId: string) => void;
}) {
  const { plans, revision, skipPlan, setPlanArchived } = useStore();
  const phone = usePhone();
  // Held by id rather than by object, so the open page follows the plan
  // through every write the store makes.
  const [openId, setOpenId] = useState<string | null>(null);
  const [month, setMonth] = useState(monthKey);
  const [occurrences, setOccurrences] = useState<PlanOccurrence[]>([]);

  const live = useMemo(() => plans.filter(isLive), [plans]);
  const committed = monthlyTotal(plans, 'expense');
  const yearly = live
    .filter((p) => p.kind === 'expense')
    .reduce((sum, p) => sum + p.yearlyAmount, 0);
  const lapsed = plans.filter((p) => p.status === 'lapsed' && !p.archived);

  // The calendar asks for whatever month it is showing, and again after any
  // write — marking one paid should tick that day off without a reload.
  useEffect(() => {
    const [y, m] = month.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    let cancelled = false;
    api
      .planCalendar(`${month}-01`, `${month}-${String(last).padStart(2, '0')}`)
      .then((rows) => { if (!cancelled) setOccurrences(rows); })
      .catch(() => { if (!cancelled) setOccurrences([]); });
    return () => { cancelled = true; };
  }, [month, revision]);

  const viewing = openId ? plans.find((p) => p.id === openId) ?? null : null;
  const detail = viewing ? (
    <PlanDetail
      plan={viewing}
      onBack={() => setOpenId(null)}
      onEdit={() => onEditPlan(viewing)}
      onLink={() => onLinkPlan(viewing)}
      onPay={() => onPayPlan(viewing)}
      onOpenTransaction={onOpenTransaction}
    />
  ) : null;
  // On the phone the plan is a layer over this list, which stays under it.
  if (detail && !phone) return detail;

  return (
    <>
    <div className="screen">
      <header className="screen-head">
        <div>
          <PageTitle>Planned</PageTitle>
          <p>
            {live.length
              ? `${live.length} running · ${money(committed)} a month committed · ${money(yearly)} a year`
              : 'Rent, subscriptions, EMIs: the money that comes round again.'}
          </p>
        </div>
        <div className="head-actions">
          <Button tone="primary" icon="plus" onClick={() => onNewPlan()}>
            New plan
          </Button>
        </div>
      </header>

      {/* On the phone the plans that look finished are a band at the foot
          of the list instead, as quiet as the rest of it. */}
      {lapsed.length > 0 && !phone && (
        <Card className="plan-nudge">
          <span className="plan-nudge-glyph"><Icon name="circle-dashed" size={16} /></span>
          <div>
            <strong>
              {lapsed.length === 1
                ? `${lapsed[0].name} looks finished`
                : `${lapsed.length} plans look finished`}
            </strong>
            <p>
              Nothing has been paid against{' '}
              {lapsed.length === 1 ? 'it' : 'them'} for three cycles. Putting{' '}
              {lapsed.length === 1 ? 'it' : 'them'} away stops{' '}
              {lapsed.length === 1 ? 'it' : 'them'} counting toward your monthly
              total.
            </p>
          </div>
          <Button
            icon="circle-dashed"
            onClick={() => Promise.all(lapsed.map((p) => setPlanArchived(p.id, true)))}
          >
            Put {lapsed.length === 1 ? 'it' : 'them all'} away
          </Button>
        </Card>
      )}

      {plans.length === 0 ? (
        <Empty
          screen
          art="calendar"
          title="Nothing planned yet"
          body="Rent, a subscription, an EMI: the money that comes round again."
        />
      ) : (
        <>
          <Card padded={false} className="plan-cal-card">
            <PlanCalendar
              month={month}
              onMonthChange={setMonth}
              occurrences={occurrences}
              onOpenPlan={setOpenId}
              onOpenTransaction={onOpenTransaction}
            />
          </Card>

          <Upcoming
            plans={plans}
            lapsed={lapsed}
            onArchiveAll={() => Promise.all(lapsed.map((p) => setPlanArchived(p.id, true)))}
            onOpen={setOpenId}
            onEdit={onEditPlan}
            onLink={onLinkPlan}
            onPay={onPayPlan}
            onSkip={(plan) => skipPlan(plan.id)}
            onArchive={(plan) => setPlanArchived(plan.id, true)}
            onOpenTransaction={onOpenTransaction}
          />
        </>
      )}
    </div>
    {phone && <StackOverlay open={Boolean(detail)}>{detail}</StackOverlay>}
    </>
  );
}

/* ---------------------------------------------------------------- upcoming */

/**
 * Which shelf a plan falls on. Time, not category: what lands on you first.
 *
 * The near shelves are counted in days, because a week away is a week away
 * whatever the calendar says. Past that they are calendar months, because
 * "this month" is a claim about the month — a bill due on the 3rd is next
 * month's problem even when it is twenty days off, and counting it as this
 * month's made the total under that heading a figure for nothing.
 */
function shelfOf(plan: Plan): string | null {
  if (!isLive(plan) || plan.daysUntil === null || !plan.nextDue) return null;
  if (plan.daysUntil < 0) return 'Late';
  if (plan.daysUntil === 0) return 'Today';
  if (plan.daysUntil <= 7) return 'This week';
  const due = plan.nextDue.slice(0, 7);
  if (due === monthKey()) return 'This month';
  if (due === shiftMonth(monthKey(), 1)) return 'Next month';
  return 'Later';
}

const SHELVES = ['Late', 'Today', 'This week', 'This month', 'Next month', 'Later'];

function Upcoming({
  plans, lapsed = [], onArchiveAll, onOpen, onEdit, onLink, onPay, onSkip, onArchive, onOpenTransaction,
}: {
  plans: Plan[];
  /** Plans with nothing paid for three cycles, offered to be put away. */
  lapsed?: Plan[];
  onArchiveAll?: () => void;
  onOpen: (id: string) => void;
  onEdit: (plan: Plan) => void;
  onLink: (plan: Plan) => void;
  onPay: (plan: Plan) => void;
  onSkip: (plan: Plan) => void;
  onArchive: (plan: Plan) => void;
  onOpenTransaction: (id: string) => void;
}) {
  const phone = usePhone();
  const shelves = SHELVES.map((name) => ({
    name,
    plans: plans.filter((p) => shelfOf(p) === name),
  })).filter((s) => s.plans.length > 0);

  if (!shelves.length && !(phone && lapsed.length)) {
    return (
      <Empty
        screen
        art="calendar-done"
        tone="green"
        title="Nothing coming"
        body="Every plan you keep is either finished or put away."
      />
    );
  }

  /* The phone: set like the ledger. Each shelf a band held at the top, its
     total where a day's net sits; each plan a row set like a posting, the
     amount where a posting's sits and when it is due under its name. Paid,
     and the rest of the ⋯, are a swipe away rather than buttons on every
     row. */
  if (phone) {
    return (
      <Card padded={false} className="ledger plan-ledger">
        <motion.div variants={listVariants} initial="initial" animate="animate">
          {shelves.map((shelf) => {
            const total = shelf.plans.reduce(
              (sum, p) => sum + (p.kind === 'income' ? 0 : p.amount),
              0,
            );
            return (
              <section key={shelf.name} className={`day-group ${shelf.name === 'Late' ? 'is-late' : ''}`}>
                <header className="day-head">
                  <span>{shelf.name}</span>
                  <span className="day-net">{total > 0 ? money(total) : ''}</span>
                </header>
                <div className="tx-list">
                  {shelf.plans.map((plan) => (
                    <SwipeRow
                      key={plan.id}
                      leading={[
                        { icon: 'check', label: 'Paid', tone: 'green', onClick: () => onPay(plan) },
                      ]}
                      trailing={[
                        { icon: 'link', label: 'Link', tone: 'blue', onClick: () => onLink(plan) },
                        { icon: 'corner-up-left', label: 'Skip', tone: 'orange', onClick: () => onSkip(plan) },
                        { icon: 'pencil', label: 'Edit', tone: 'gray', onClick: () => onEdit(plan) },
                      ]}
                    >
                      <PlanLedgerRow plan={plan} onOpen={() => onOpen(plan.id)} />
                    </SwipeRow>
                  ))}
                </div>
              </section>
            );
          })}
          {lapsed.length > 0 && (
            <section className="day-group is-lapsed">
              <header className="day-head">
                <span>Looks finished</span>
                <button type="button" className="day-head-action" onClick={onArchiveAll}>
                  Put {lapsed.length === 1 ? 'it' : 'all'} away
                </button>
              </header>
              <div className="tx-list">
                {lapsed.map((plan) => (
                  <SwipeRow
                    key={plan.id}
                    trailing={[
                      { icon: 'pencil', label: 'Edit', tone: 'gray', onClick: () => onEdit(plan) },
                      { icon: 'circle-dashed', label: 'Put away', tone: 'orange', onClick: () => onArchive(plan) },
                    ]}
                  >
                    <PlanLedgerRow plan={plan} onOpen={() => onOpen(plan.id)} />
                  </SwipeRow>
                ))}
              </div>
            </section>
          )}
        </motion.div>
      </Card>
    );
  }

  return (
    <>
      {shelves.map((shelf) => {
        const total = shelf.plans.reduce(
          (sum, p) => sum + (p.kind === 'income' ? 0 : p.amount),
          0,
        );
        return (
          <section key={shelf.name} className="account-group">
            <h2 className="group-title">
              {shelf.name}
              <span>{money(total)}</span>
            </h2>
            <motion.div
              className="plan-list"
              variants={listVariants}
              initial="initial"
              animate="animate"
            >
              {shelf.plans.map((plan) => (
                <PlanRow
                  key={plan.id}
                  plan={plan}
                  onOpen={() => onOpen(plan.id)}
                  onEdit={() => onEdit(plan)}
                  onLink={() => onLink(plan)}
                  onPay={() => onPay(plan)}
                  onSkip={() => onSkip(plan)}
                  onArchive={() => onArchive(plan)}
                  onOpenTransaction={onOpenTransaction}
                />
              ))}
            </motion.div>
          </section>
        );
      })}
    </>
  );
}

/** A plan on the phone, set like a posting in the ledger. */
function PlanLedgerRow({ plan, onOpen }: { plan: Plan; onOpen: () => void }) {
  const late = (plan.daysUntil ?? 0) < 0 && plan.status !== 'lapsed';
  return (
    <button type="button" className={`tx-row plan-ledger-row ${late ? 'is-late' : ''}`} onClick={onOpen}>
      <MerchantLogo
        merchant={plan.merchant || plan.name}
        icon={plan.categoryIcon ?? 'repeat'}
        tint={tint(plan)}
      />
      <span className="tx-main">
        <span className="tx-title">{plan.name}</span>
        <span className="tx-sub">
          <b className="plan-ledger-due">
            {plan.status === 'lapsed' ? 'Nothing paid in 3 cycles' : dueLabel(plan)}
          </b>
          {' · '}
          {cadenceLabel(plan.cadence, plan.every)}
          {plan.accountName ? ` · ${plan.accountName}` : ''}
        </span>
      </span>
      <span className="tx-right">
        <span className={`amount ${plan.kind === 'income' ? 'is-up' : ''}`}>
          {plan.kind === 'income' ? '+' : ''}{money(plan.amount)}
        </span>
        <span className="tx-time">{plan.nextDue ? shortDayLabel(plan.nextDue) : '—'}</span>
      </span>
    </button>
  );
}

function PlanRow({
  plan, onOpen, onEdit, onLink, onPay, onSkip, onArchive, onOpenTransaction,
}: {
  plan: Plan;
  /** The row leads to the plan's own page; editing is a menu item. */
  onOpen: () => void;
  onEdit: () => void;
  onLink: () => void;
  onPay: () => void;
  onSkip: () => void;
  onArchive: () => void;
  onOpenTransaction: (id: string) => void;
}) {
  const late = (plan.daysUntil ?? 0) < 0;

  return (
    <motion.article
      className={`plan-row ${late ? 'is-late' : ''}`}
      variants={itemVariants}
    >
      <button className="plan-row-main" onClick={onOpen}>
        <MerchantLogo
          merchant={plan.merchant || plan.name}
          icon={plan.categoryIcon ?? 'repeat'}
          tint={tint(plan)}
          size={38}
        />
        <span className="plan-row-who">
          <strong>{plan.name}</strong>
          <span>
            {cadenceLabel(plan.cadence, plan.every)}
            {plan.accountName ? ` · ${plan.accountName}` : ''}
          </span>
        </span>
        <span className="plan-row-when">
          <strong className={late ? 'is-down' : ''}>{dueLabel(plan)}</strong>
          <span>{plan.nextDue ? shortDayLabel(plan.nextDue) : '—'}</span>
        </span>
        <span className="plan-row-amount">
          <strong className={plan.kind === 'income' ? 'is-up' : ''}>
            {money(plan.amount)}
          </strong>
          <span>{cadenceSuffix(plan.cadence, plan.every)}</span>
        </span>
      </button>

      <div className="plan-row-actions">
        <PaymentSpark
          postings={plan.recent}
          onOpen={() => onOpenTransaction(plan.recent[plan.recent.length - 1].id)}
        />
        <Button size="sm" icon="check" onClick={onPay}>Paid</Button>
        <MoreMenu
          items={[
            { icon: 'link', label: 'Link payments', hint: 'from your ledger', onClick: onLink },
            { icon: 'pencil', label: 'Edit plan', onClick: onEdit },
            { icon: 'corner-up-left', label: 'Skip this one', hint: 'nothing owed', onClick: onSkip },
            { icon: 'circle-dashed', label: 'Put away', onClick: onArchive },
          ]}
        />
      </div>
    </motion.article>
  );
}

/**
 * The last few payments as bars.
 *
 * A price rise reads as a step here and as nothing at all in a column of
 * numbers, which is the whole reason it is drawn rather than listed.
 */
function PaymentSpark({
  postings, onOpen,
}: {
  postings: PlanPosting[];
  onOpen?: () => void;
}) {
  // An empty slot rather than nothing at all: a column that appears on some
  // rows and not others is what stops a list from lining up.
  if (postings.length < 2) return <span className="plan-spark is-empty" aria-hidden />;
  const peak = Math.max(...postings.map((p) => p.amount), 1);
  return (
    <button
      type="button"
      className="plan-spark"
      title="The last few payments"
      onClick={onOpen}
      disabled={!onOpen}
    >
      {postings.map((p, i) => (
        <i
          key={p.id || `${p.occurredAt}-${i}`}
          style={{ height: `${Math.max(14, (p.amount / peak) * 100)}%` }}
          title={`${shortDayLabel(p.occurredAt)} · ${money(p.amount)}`}
        />
      ))}
    </button>
  );
}

