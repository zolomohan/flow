import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { personNamed } from '../lib/contacts';
import { AnimatePresence, motion } from 'motion/react';
import { Icon } from '../components/Icon';
import { MonthNav, periodLabel } from '../components/MonthNav';
import { BigMoney, CountMoney } from '../components/Money';
import { Donut, FlowDiverge, Sparkline, SplitBar } from '../components/charts';
import { TransactionRow } from '../components/TransactionRow';
import { AccountMark, MerchantLogo, accountTint } from '../components/MerchantLogo';
import { Button, Card, CardHead, Empty, GlassAction, Meter, Segmented, type SegmentOption } from '../components/ui';
import { onIOS, onNativeAccessory, setNativeAccessory } from '../lib/nativeTabs';
import { PHONE, useMediaQuery } from '../lib/media';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import {
  accountWorth, compactMoney, dayLabel, initials, money,
  monthLabel, percent, percentDelta, shortMonthLabel,
  weekdayLabels, weekLead,
} from '../lib/format';
import { itemVariants, listVariants, spring } from '../lib/motion';
import { cadenceLabel, dueLabel, isLive, monthlyTotal } from '../lib/plans';
import { isDeposit } from '../lib/types';
import type {
  CategorySlice, Debt, FlowPoint, HoldingKind, InvestmentTab, Paise, Plan,
  Transaction,
} from '../lib/types';

/** One line on the investments card: a whole tab's worth, gathered. */
interface Sleeve {
  tab: InvestmentTab;
  name: string;
  icon: string;
  color: string;
  value: Paise;
  count: number;
}

/** The three shapes an investment takes, in the order the tabs carry them. */
const SLEEVES: { tab: InvestmentTab; name: string; icon: string; color: string }[] = [
  { tab: 'fund', name: 'Mutual funds', icon: 'trending-up', color: 'var(--violet)' },
  { tab: 'gold', name: 'Gold', icon: 'coins', color: 'var(--amber)' },
  { tab: 'deposit', name: 'Deposits', icon: 'landmark', color: 'var(--blue)' },
];

/** How much of the portfolio's line the card carries. A year is the read
 *  most people have in mind when they glance at what they hold. */
const PORTFOLIO_DAYS = 366;

const VIEWS: SegmentOption<'wealth' | 'spending'>[] = [
  { value: 'wealth', label: 'Wealth' },
  { value: 'spending', label: 'Expenses' },
];

/** Which sleeve a holding belongs to — the two deposits share one. */
const sleeveOf = (kind: HoldingKind): InvestmentTab => (isDeposit(kind) ? 'deposit' : kind);

export function Overview({
  onOpenTransaction, onAddTransaction, onGoTransactions, onOpenAccount, onOpenCategory,
  onGoInvestments, onGoDebts, onGoAccounts, onGoPlanned, onOpenInbox, showing,
}: {
  onOpenTransaction: (tx: Transaction) => void;
  onAddTransaction: () => void;
  onGoTransactions: () => void;
  /** Jump to Transactions filtered to one account. */
  onOpenAccount: (accountId: string) => void;
  /** Opens the ledger filtered to one category, over the window on screen. */
  onOpenCategory: (categoryId: string, span: number) => void;
  /** Jump to Investments, on the tab that holds what was clicked. */
  onGoInvestments: (tab: InvestmentTab) => void;
  onGoDebts: () => void;
  onGoAccounts: () => void;
  /** Off to the planned payments, from the card that previews them. */
  onGoPlanned: () => void;
  /** Opens the Inbox, from the circle at the head's right. */
  onOpenInbox: () => void;
  /** Whether the Dashboard is the page on show: the phone keeps every tab
   *  mounted, and only the one on show puts its switch in the tab bar. */
  showing: boolean;
}) {
  const {
    overview, accounts, holdings, debts, plans, month, setMonth, span, setSpan,
    listTransactions, revision, people: faces, captures,
  } = useStore();
  const [recent, setRecent] = useState<Transaction[]>([]);
  const [portfolioLine, setPortfolioLine] = useState<Paise[] | null>(null);

  useEffect(() => {
    listTransactions({ limit: 6 }).then(setRecent).catch(() => setRecent([]));
  }, [listTransactions, revision]);

  // The portfolio's own line, which answers to the book rather than to the
  // period nav: what you hold is not something that happened in August. It
  // comes back empty when there is nothing held, and the card draws nothing.
  useEffect(() => {
    let live = true;
    api
      .portfolioValueSeries(PORTFOLIO_DAYS)
      .then((points) => live && setPortfolioLine(points.map((p) => p.value)))
      .catch(() => live && setPortfolioLine([]));
    return () => {
      live = false;
    };
  }, [revision]);

  const live = useMemo(() => accounts.filter((a) => !a.archived && !a.system), [accounts]);

  // What money you have, whatever shape it is in. Accounts come first, and
  // then the holdings that answer to no account — gold is kept in a locker
  // rather than an account, so nothing in the ledger would otherwise carry it
  // onto this card. Both lead to where the thing itself lives.

  // The portfolio as the Investments screen reads it: what is open, gathered
  // by the tab it lives under, with the cost and the gain that go with it.
  // Gold carries neither — it was weighed, not bought — so it moves the value
  // without moving the return.
  const portfolio = useMemo(() => {
    const open = holdings.filter((h) => !h.closed);
    const sleeves = SLEEVES.flatMap<Sleeve>((sleeve) => {
      const mine = open.filter((h) => sleeveOf(h.kind) === sleeve.tab);
      if (!mine.length) return [];
      return [{
        ...sleeve,
        value: mine.reduce((sum, h) => sum + h.marketValue, 0),
        count: mine.length,
      }];
    });
    const value = open.reduce((sum, h) => sum + h.marketValue, 0);
    const cost = open.reduce((sum, h) => sum + h.invested - h.realised, 0);
    const gain = open.reduce((sum, h) => sum + h.totalReturn, 0);
    return {
      sleeves,
      value,
      gain,
      gainPct: cost > 0 ? (gain / cost) * 100 : null,
      peak: sleeves.reduce((most, s) => Math.max(most, s.value), 1),
    };
  }, [holdings]);

  // What is still moving between you and other people, each side kept apart:
  // being owed ₹5,000 and owing ₹5,000 is not the same as owing nothing.
  // The spendable accounts, largest first.
  const liquidAccounts = useMemo(
    () => live
      .filter((a) => a.kind !== 'credit' && a.kind !== 'investment')
      // Banks first, then wallets, cash at the foot; largest first within each.
      .sort((a, b) => {
        const rank = (k: string) => (k === 'bank' ? 0 : k === 'cash' ? 2 : 1);
        return rank(a.kind) - rank(b.kind) || accountWorth(b) - accountWorth(a);
      }),
    [live],
  );

  // The cards, apart: what is on them is owed, not held.
  const creditAccounts = useMemo(
    () => live
      .filter((a) => a.kind === 'credit')
      .sort((a, b) => accountWorth(a) - accountWorth(b)),
    [live],
  );

  const ledger = useMemo(() => {
    const open = debts.filter((d) => !d.settled);
    const lent = open.filter((d) => d.direction === 'lent');
    const borrowed = open.filter((d) => d.direction === 'borrowed');
    const sum = (list: Debt[]) => list.reduce((total, d) => total + d.outstanding, 0);
    return {
      any: open.length > 0,
      lent: sum(lent),
      borrowed: sum(borrowed),
      lentCount: lent.length,
      borrowedCount: borrowed.length,
      // Who is on each side, once each, the biggest first.
      lentPeople: [...new Set([...lent].sort((a, b) => b.outstanding - a.outstanding).map((d) => d.counterparty))],
      borrowedPeople: [...new Set([...borrowed].sort((a, b) => b.outstanding - a.outstanding).map((d) => d.counterparty))],
      // The biggest first, since that is the one worth chasing or clearing.
      top: [...open].sort((a, b) => b.outstanding - a.outstanding).slice(0, 4),
    };
  }, [debts]);

  // How the window reads against the months around it. A figure on its own
  // says what happened; these say whether that was a good month.
  const stats = useMemo(() => {
    if (!overview) return null;
    const active = overview.monthlyFlow.filter((f) => f.income || f.expense);
    const avgSpend = active.length
      ? Math.round(active.reduce((s, f) => s + f.expense, 0) / active.length)
      : 0;
    // A month with almost no income makes the ratio explode (₹799 earned
    // against ₹1.1L spent reads as -14,236%), which tells you nothing. Treat
    // those months as having no meaningful rate.
    const negligibleIncome =
      overview.income <= 0 || overview.income < overview.expense * 0.01;
    const savingsRate = negligibleIncome
      ? null
      : ((overview.income - overview.expense) / overview.income) * 100;
    const spendingDays = overview.dailyFlow.filter((d) => d.expense > 0).length;
    const perDay = Math.round(overview.expense / (spendingDays || 1));
    const best = [...active].sort(
      (a, b) => b.income - b.expense - (a.income - a.expense),
    )[0];
    return { avgSpend, savingsRate, perDay, spendingDays, best };
  }, [overview]);

  // The phone splits the page in two: what you are worth, and what you spent.
  const phone = useMediaQuery(PHONE);
  const [view, setView] = useState<'wealth' | 'spending'>('wealth');
  const showWealth = !phone || view === 'wealth';
  const showSpending = !phone || view === 'spending';

  /* On iOS 26 the switch is UIKit's, in the tab bar's bottom accessory:
     above the bar at the top of the page, and beside it once scrolling has
     shrunk the bar. The head's right is then the Inbox. Assumed up on iOS
     until UIKit says it can't (before iOS 26), so the head doesn't swap. */
  const [inAccessory, setInAccessory] = useState(onIOS);
  const nativeSwitch = phone && onIOS;
  useEffect(() => {
    if (!nativeSwitch || !showing) return;
    let live = true;
    setNativeAccessory({
      segments: VIEWS.map((v) => ({ id: v.value, title: v.label })), selected: view,
    }).then((placed) => live && setInAccessory(placed));
    return () => {
      live = false;
    };
  }, [nativeSwitch, showing, view]);
  // Down again when another page comes to the front, or the phone layout goes.
  useEffect(() => {
    if (!nativeSwitch || !showing) return;
    const off = onNativeAccessory((id) => {
      if (id === 'wealth' || id === 'spending') setView(id);
    });
    return () => {
      off.then((x) => x.unregister()).catch(() => {});
      void setNativeAccessory(null);
    };
  }, [nativeSwitch, showing]);

  if (!overview || !stats) return null;


  const spendDelta = percentDelta(overview.expense, overview.prevExpense);
  const incomeDelta = percentDelta(overview.income, overview.prevIncome);
  // Every category rather than a leading few: the ring is drawn from the
  // same list, and a ring with a piece missing is not a share of anything.
  const categories = overview.topCategories;
  const categoryTotal = categories.reduce((sum, c) => sum + c.total, 0) || 1;
  const label = periodLabel(month, span);
  // Month by month, so on the phone it belongs with the balance sheet in
  // Wealth rather than with the one period Spending is about.
  const cashFlow = (
    <Card className="chart-card">
      <CardHead title="Cash flow" hint="What was left, month by month" />
      <FlowDiverge points={overview.monthlyFlow} labelOf={shortMonthLabel} />
    </Card>
  );
  // The heat-map is a calendar, so it shows the last month of the window
  // rather than trying to lay a whole year out as one.
  const rhythmDays = span > 1
    ? overview.dailyFlow.filter((d) => d.bucket.startsWith(month))
    : overview.dailyFlow;

  return (
    <div className="screen ov-screen">
      <header className="screen-head ov-head">
        <h1>Dashboard</h1>
        {!phone && <MonthNav month={month} onChange={setMonth} span={span} onSpanChange={setSpan} />}
        {/* With the switch down in the tab bar, the head's right opens the
            Inbox, badged with what is waiting there. */}
        {phone && inAccessory && (
          <GlassAction icon="inbox" symbol="tray" label="Inbox" onClick={onOpenInbox} badge={captures.length} />
        )}
        {/* Elsewhere on the phone the switch sits on the title's line at the
            right. Before iOS 26 it is UIKit's own segmented control laid over
            this one (lib/nativeGlass), so it stays sharp above the glass bar. */}
        {phone && !inAccessory && (
          <div className="glass-segmented" data-glass-id="views">
            <Segmented options={VIEWS} value={view} onChange={setView} name="ov-view" size="sm" />
          </div>
        )}
      </header>

      {/* ================================================== wealth centre */}
      {showWealth && (
      <div className="ov-stack">
        <motion.section
          className="hero"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring}
        >
          <div className="hero-top">
            <div>
              <span className="hero-label">Net worth</span>
              <div className="hero-value">
                <BigMoney value={overview.netWorth} className="hero-amount" />
              </div>
            </div>
          </div>

          {/* `morph`: moving to another window bends this line into the new
              one rather than drawing a fresh chart, so the change reads as
              the same balance seen over different months. */}
          <div className="hero-chart">
            <Sparkline
              values={overview.balanceSeries}
              height={104}
              stroke="var(--green-bright)"
              morph
            />
          </div>

        </motion.section>

        {/* The money that can be spent: the bank, cash and wallets.
            Investments have their card below and cards their tab, so
            neither is counted here. */}
        <Card className="wallet-card">
          <CardHead
            title="Liquid"
            hint="Bank, cash and wallets"
            action={
              <Button tone="quiet" size="sm" trailingIcon="arrow-right" onClick={onGoAccounts}>
                Accounts
              </Button>
            }
          />
          <motion.div
            className="wallet-grid"
            variants={listVariants}
            initial="initial"
            animate="animate"
          >
            {liquidAccounts.map((account) => (
              <motion.button
                key={account.id}
                className="wallet-tile"
                onClick={() => onOpenAccount(account.id)}
                title={`See ${account.name} transactions`}
                variants={itemVariants}
              >
                <span
                  className="wallet-glyph has-logo"
                  style={{ color: accountTint(account) }}
                >
                  <AccountMark account={account} size={15} />
                </span>
                <span className="wallet-text">
                  <strong>{account.name}</strong>
                  <span className={accountWorth(account) < 0 ? 'is-owed' : undefined}>
                    {money(accountWorth(account))}
                  </span>
                </span>
              </motion.button>
            ))}
          </motion.div>
        </Card>

        {creditAccounts.length > 0 && (
          <Card className="wallet-card">
            <CardHead
              title="Liabilities"
              hint="What is on the cards"
              action={
                <Button tone="quiet" size="sm" trailingIcon="arrow-right" onClick={onGoAccounts}>
                  Accounts
                </Button>
              }
            />
            <motion.div
              className="wallet-grid"
              variants={listVariants}
              initial="initial"
              animate="animate"
            >
              {creditAccounts.map((account) => (
                <motion.button
                  key={account.id}
                  className="wallet-tile"
                  onClick={() => onOpenAccount(account.id)}
                  title={`See ${account.name} transactions`}
                  variants={itemVariants}
                >
                  <span
                    className="wallet-glyph has-logo"
                    style={{ color: accountTint(account) }}
                  >
                    <AccountMark account={account} size={15} />
                  </span>
                  <span className="wallet-text">
                    <strong>{account.name}</strong>
                    <span className={accountWorth(account) < 0 ? 'is-owed' : undefined}>
                      {money(accountWorth(account))}
                    </span>
                  </span>
                </motion.button>
              ))}
            </motion.div>
          </Card>
        )}

        {/* The two things a balance sheet is made of beyond the cash: what is
            invested, and what is still owed either way. A book with neither
            gets neither card rather than two empty ones. */}
        {(portfolio.sleeves.length > 0 || ledger.any) && (
          <div className="wealth-grid">
            {portfolio.sleeves.length > 0 && (
              <Card className="wealth-card">
                <CardHead
                  title="Investments"
                  hint="At today's prices"
                  action={
                    <Button
                      tone="quiet"
                      size="sm"
                      trailingIcon="arrow-right"
                      onClick={() => onGoInvestments(portfolio.sleeves[0].tab)}
                    >
                      Open
                    </Button>
                  }
                />
                <div className="wealth-figure">
                  <BigMoney value={portfolio.value} className="figure-value" />
                  {portfolio.gainPct === null ? (
                    <span className="delta delta-flat">nothing bought to compare against</span>
                  ) : portfolio.value === 0 && portfolio.gain < 0 ? (
                    /* Worth nothing against money put in is a price not yet
                       fetched, not a total loss. */
                    <span className="delta delta-flat">no price yet</span>
                  ) : (
                    <span className={`delta ${portfolio.gain >= 0 ? 'is-good' : 'is-bad'}`}>
                      <Icon
                        name={portfolio.gain >= 0 ? 'trending-up' : 'trending-down'}
                        size={12}
                      />
                      {money(portfolio.gain, { sign: true })} ·{' '}
                      {percent(portfolio.gainPct, { sign: true })} on cost
                    </span>
                  )}
                </div>
                {(portfolioLine === null || portfolioLine.length > 1) && (
                  <div className="wealth-chart">
                    <span>Last 12 months</span>
                    <Sparkline
                      values={portfolioLine ?? []}
                      height={72}
                      loading={portfolioLine === null}
                      stroke={portfolio.gain >= 0 ? 'var(--green)' : 'var(--red)'}
                      morph
                    />
                  </div>
                )}
                <motion.div
                  className="wallet-grid"
                  variants={listVariants}
                  initial="initial"
                  animate="animate"
                >
                  {portfolio.sleeves.map((sleeve) => (
                    <motion.button
                      key={sleeve.tab}
                      className="wallet-tile"
                      onClick={() => onGoInvestments(sleeve.tab)}
                      title={`See ${sleeve.name.toLowerCase()}`}
                      variants={itemVariants}
                    >
                      {/* The Liquid card's white tile, the sleeve's glyph in
                          its own colour inside it. */}
                      <span className="wallet-glyph has-logo" style={{ color: sleeve.color }}>
                        <Icon name={sleeve.icon} size={16} strokeWidth={2.3} />
                      </span>
                      <span className="wallet-text">
                        <strong>{sleeve.name}</strong>
                        <span>{money(sleeve.value)}</span>
                      </span>
                    </motion.button>
                  ))}
                </motion.div>
              </Card>
            )}

            {ledger.any && (
              <Card className="wealth-card">
                <CardHead
                  title="Debts"
                  hint="What is still open, either way"
                  action={
                    <Button tone="quiet" size="sm" trailingIcon="arrow-right" onClick={onGoDebts}>
                      Open
                    </Button>
                  }
                />
                {/* The two sides, each a figure and the faces behind it, over
                    one bar split between them. The people are on the page. */}
                <div className="debt-glance">
                  {([
                    ['lent', 'Owed to you', ledger.lent, ledger.lentPeople],
                    ['borrowed', 'You owe', ledger.borrowed, ledger.borrowedPeople],
                  ] as const).map(([side, title, amount, people]) => (
                    <div key={side} className={`debt-side is-${side}`}>
                      <span className="debt-side-label">{title}</span>
                      <strong>{money(amount)}</strong>
                      <span className="debt-faces">
                        {people.slice(0, 4).map((name) => (
                          <i key={name} title={name} className={personNamed(faces, name)?.photo ? 'has-photo' : undefined}>
                            {personNamed(faces, name)?.photo
                              ? <img src={personNamed(faces, name)!.photo!} alt="" />
                              : initials(name)}
                          </i>
                        ))}
                        {people.length > 4 && <i className="is-more">+{people.length - 4}</i>}
                        {people.length === 0 && <em>No one</em>}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="debt-split-bar" aria-hidden>
                  {ledger.lent > 0 && <i className="is-lent" style={{ flexGrow: ledger.lent }} />}
                  {ledger.borrowed > 0 && <i className="is-borrowed" style={{ flexGrow: ledger.borrowed }} />}
                </div>
              </Card>
            )}
          </div>
        )}
        {phone && cashFlow}
      </div>
      )}

      {/* ================================================= expense centre */}
      {showSpending && (
      <>
      {phone ? (
        // The window is the spending half's alone on the phone, so it heads
        // that half, across the whole width.
        <div className="ov-range">
          <MonthNav month={month} onChange={setMonth} span={span} onSpanChange={setSpan} />
        </div>
      ) : (
        <BandHead
          title="Expenses"
          hint={`What came in and what went out over ${label}.`}
        />
      )}


      {/* What the window is worth knowing against: the months around it. A
          figure alone says what happened, not whether it was a good one. */}
      {!phone && (
      <motion.div
        className="stat-row"
        variants={listVariants}
        initial="initial"
        animate="animate"
      >
        <Stat
          label="Savings rate"
          value={stats.savingsRate === null ? '—' : `${Math.round(stats.savingsRate)}%`}
          hint={
            stats.savingsRate === null
              ? `only ${money(overview.income)} came in`
              : `of ${compactMoney(overview.income)} earned`
          }
          tone={
            stats.savingsRate === null
              ? 'flat'
              : stats.savingsRate >= 20
                ? 'good'
                : stats.savingsRate >= 0
                  ? 'flat'
                  : 'bad'
          }
          icon="piggy-bank"
        />
        <Stat
          label="Expense per active day"
          value={money(stats.perDay)}
          hint={`${stats.spendingDays} days with expenses`}
          icon="calendar-days"
        />
        <Stat
          label={`${overview.monthlyFlow.length}-month average expense`}
          value={money(stats.avgSpend)}
          hint={
            overview.expense > stats.avgSpend
              ? `${compactMoney(overview.expense - stats.avgSpend)} above average`
              : `${compactMoney(stats.avgSpend - overview.expense)} below average`
          }
          tone={overview.expense > stats.avgSpend ? 'bad' : 'good'}
          icon="trending-up"
        />
        <Stat
          label="Best month"
          value={stats.best ? monthLabel(stats.best.bucket) : '—'}
          hint={
            stats.best
              ? `${money(stats.best.income - stats.best.expense)} kept`
              : 'not enough history'
          }
          tone="good"
          icon="sparkles"
        />
      </motion.div>
      )}

      <div className="spend-grid">
        <div className="ov-col spend-main">
          {/* --------------------------------------------------- flow card */}
          <Card className="flow-card">
            <CardHead title={span > 1 ? 'This period' : 'This month'} hint={label} />
            <div className="flow-figures">
              <div>
                <span className="figure-label">
                  <i className="dot dot-in" /> Money in
                </span>
                <CountMoney value={overview.income} className="figure-value" />
                <Delta value={incomeDelta} good="up" span={span} />
              </div>
              <div>
                <span className="figure-label">
                  <i className="dot dot-out" /> Money out
                </span>
                <CountMoney value={overview.expense} className="figure-value" />
                <Delta value={spendDelta} good="down" span={span} />
              </div>
            </div>
            <SplitBar income={overview.income} expense={overview.expense} />
          </Card>

          {/* ------------------------------------------------- cash flow */}
          {/* The window put back among the months either side of it, which
              is the only way a single month means anything. */}
          {!phone && cashFlow}

          {/* ----------------------------------------------------- category */}
          <Card className={`donut-card ${phone ? 'has-pace' : ''}`}>
            {/* On the phone the card opens on what was spent, against a
                usual month, and goes on to where it went. */}
            {phone ? (
              <SpendPace
                expense={overview.expense}
                prevExpense={overview.prevExpense}
                span={span}
              >
                {/* The phone's read of where it went: one bar, each category
                    its share of it, under the total and above the rule. The
                    ring is the Mac's; at a phone's width it was a poster. */}
                {categories.length > 0 && (
                  <div className="spend-strip">
                    <div className="spend-strip-bar">
                      {categories.map((c) => (
                        <i
                          key={c.categoryId}
                          style={{ flexGrow: c.total, background: c.color }}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </SpendPace>
            ) : (
              <CardHead
                title="Where it went"
                hint={`${overview.topCategories.length} categories · ${label}`}
              />
            )}
            {categories.length ? (
              <div className="donut-layout">
                <Donut
                  slices={categories.map((c) => ({
                    id: c.categoryId,
                    label: c.name,
                    value: c.total,
                    color: c.color,
                  }))}
                  centerLabel="Total expenses"
                  centerValue={compactMoney(overview.expense)}
                  onSelect={(id) => onOpenCategory(id, span)}
                />
                <motion.ul
                  key={`${month}-${span}`}
                  className="breakdown"
                  variants={listVariants}
                  initial="initial"
                  animate="animate"
                >
                  {categories.map((c) => (
                    <BreakdownRow
                      key={c.categoryId}
                      slice={c}
                      total={categoryTotal}
                      span={span}
                      label={label}
                      onOpen={onOpenCategory}
                    />
                  ))}
                </motion.ul>
              </div>
            ) : (
              <Empty
                art="donut"
                title="No expenses yet"
                body="Categorise your expenses to see them broken down here."
              />
            )}
          </Card>
          {phone && (
            <SpendStats
              savingsRate={stats.savingsRate}
              income={overview.income}
              expense={overview.expense}
              // Everything that could be drawn on: the cash, and every asset
              // at today's value. Liabilities are not taken off, as before.
              liquid={overview.liquid + portfolio.value}
              avgSpend={stats.avgSpend}
            />
          )}
        </div>

        <div className="ov-col">
          {/* ------------------------------------------------------- recent */}
          <Card className="recent-card" padded={false}>
            <div className="card-pad card-head-only">
              <CardHead
                title="Recent activity"
                hint="Across every account"
                action={
                  <Button tone="quiet" size="sm" trailingIcon="arrow-right" onClick={onGoTransactions}>
                    View all
                  </Button>
                }
              />
            </div>
            {recent.length ? (
              <motion.div
                className="tx-list"
                variants={listVariants}
                initial="initial"
                animate="animate"
              >
                {recent.map((tx) => (
                  <TransactionRow
                    key={tx.id}
                    tx={tx}
                    showDate={dayLabel(tx.occurredAt)}
                    onClick={() => onOpenTransaction(tx)}
                  />
                ))}
              </motion.div>
            ) : (
              <div className="card-pad">
                <Empty
                  art="receipt"
                  title="Nothing recorded yet"
                  body="Your latest transactions appear here."
                  action={<Button tone="primary" icon="plus" onClick={onAddTransaction}>Add transaction</Button>}
                />
              </div>
            )}
          </Card>

          {/* ------------------------------------------------------ planned */}
          <PlannedCard plans={plans} onOpen={onGoPlanned} />

          {/* ------------------------------------------------------- rhythm */}
          <Card className="rhythm-card">
            <CardHead
              title="Daily rhythm"
              hint={span > 1 ? `Expenses by day, ${monthLabel(month)}` : 'Expenses by day of the month'}
            />
            <RhythmCalendar days={rhythmDays} />
          </Card>

          {/* ---------------------------------------------------- merchants */}
          <Card className="merchant-card">
            <CardHead title="Top merchants" hint={label} />
            {overview.topMerchants.length ? (
              <motion.ul
                key={`${month}-${span}`}
                className="merchant-list"
                variants={listVariants}
                initial="initial"
                animate="animate"
              >
                {overview.topMerchants.map((m, i) => (
                  <motion.li key={m.merchant} variants={itemVariants}>
                    <span className="merchant-rank">{i + 1}</span>
                    <span className="merchant-name">
                      {m.merchant}
                    </span>
                    <span className="merchant-total">{money(m.total)}</span>
                  </motion.li>
                ))}
              </motion.ul>
            ) : (
              <Empty art="shop" tone="amber" title="No merchants yet" body="Expenses with a merchant are ranked here." />
            )}
          </Card>
        </div>
      </div>
      </>
      )}
    </div>
  );
}

/** The rule that names each half of the page — what you are worth, and what
 *  you spent. Two very different questions, and the answers to them should
 *  not read as one long list of cards. */
function BandHead({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="ov-band">
      <h2>{title}</h2>
      <p>{hint}</p>
    </div>
  );
}

/** Percent change vs the window before, tinted by whether it's welcome news. */
function Delta({
  value, good, span,
}: { value: number | null; good: 'up' | 'down'; span: number }) {
  const since = span > 1 ? 'previous period' : 'last month';
  if (value === null || !isFinite(value)) {
    return <span className="delta delta-flat">no prior {span > 1 ? 'period' : 'month'}</span>;
  }
  const up = value >= 0;
  const positive = good === 'up' ? up : !up;
  return (
    <span className={`delta ${positive ? 'is-good' : 'is-bad'}`}>
      <Icon name={up ? 'trending-up' : 'trending-down'} size={12} />
      {Math.abs(Math.round(value))}% vs {since}
    </span>
  );
}


/**
 * A group row that unfolds to reveal the leaf categories inside it. The row
 * itself leads to the ledger — what a breakdown makes you want is the
 * entries behind the figure — so unfolding is the caret's job alone.
 */
function BreakdownRow({
  slice, total, span, label, onOpen,
}: {
  slice: CategorySlice;
  total: number;
  /** How many months the breakdown is about, carried to the ledger. */
  span: number;
  /** What that window is called, for the row's own tooltip. */
  label: string;
  onOpen: (categoryId: string, span: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const expandable = slice.children.length > 0;

  return (
    <motion.li variants={itemVariants} className={expandable ? 'is-expandable' : ''}>
      <div className="breakdown-line">
        <button
          className="breakdown-row"
          onClick={() => onOpen(slice.categoryId, span)}
          title={`Show ${slice.name} over ${label}`}
        >
          <span className="cat-swatch" style={{ background: slice.color }}>
            <Icon name={slice.icon} size={12} strokeWidth={2.3} />
          </span>
          <div className="breakdown-main">
            <div className="breakdown-top">
              <span>
                {slice.name}
                <small className="breakdown-share">
                  {Math.round((slice.total / total) * 100)}% · {slice.count} {slice.count === 1 ? 'expense' : 'expenses'}
                </small>
              </span>
              <strong>{money(slice.total)}</strong>
            </div>
            <Meter value={slice.total / total} color={slice.color} />
          </div>
          <span className="breakdown-pct">{Math.round((slice.total / total) * 100)}%</span>
        </button>
        {expandable && (
          <button
            className="breakdown-caret"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={open ? `Hide what is in ${slice.name}` : `What is in ${slice.name}`}
          >
            <motion.span animate={{ rotate: open ? 90 : 0 }} transition={spring}>
              <Icon name="chevron-right" size={13} />
            </motion.span>
          </button>
        )}
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.ul
            className="breakdown-children"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={spring}
          >
            {slice.children.map((child) => (
              <li key={child.categoryId}>
                <button
                  type="button"
                  className="child-row"
                  onClick={() => onOpen(child.categoryId, span)}
                  title={`Show every ${child.name} entry`}
                >
                  <span className="child-dot" style={{ background: child.color }} />
                  <span className="child-name">{child.name}</span>
                  <span className="child-count">{child.count}</span>
                  <strong>{money(child.total)}</strong>
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </motion.li>
  );
}

/** Calendar heat-map of the month: Monday-first, one cell per day, inked in
 *  proportion to that day's spend. */
function RhythmCalendar({ days }: { days: FlowPoint[] }) {
  if (!days.length) return null;
  const peak = Math.max(1, ...days.map((d) => d.expense));
  const first = new Date(`${days[0].bucket}T00:00`);
  const offset = weekLead(first);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <div className="rhythm">
        {weekdayLabels('narrow').map((label, i) => (
          <span key={i} className="rhythm-weekday">{label}</span>
        ))}
        {Array.from({ length: offset }).map((_, i) => (
          <span key={`pad-${i}`} className="rhythm-pad" />
        ))}
        {days.map((day, i) => {
          const intensity = day.expense / peak;
          return (
            <motion.span
              key={day.bucket}
              className={`rhythm-cell ${intensity > 0.55 ? 'is-deep' : ''} ${
                day.bucket === today ? 'is-today' : ''
              }`}
              title={`${day.bucket} · ${money(day.expense)}`}
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ ...spring, delay: i * 0.012 }}
              style={{
                background:
                  day.expense === 0
                    ? 'var(--surface-inset)'
                    : `color-mix(in srgb, var(--ink) ${14 + intensity * 76}%, var(--surface-inset))`,
              }}
            >
              {Number(day.bucket.slice(8))}
            </motion.span>
          );
        })}
      </div>
      <div className="rhythm-legend">
        <span>Quiet</span>
        <div className="rhythm-scale">
          {[0.05, 0.25, 0.5, 0.75, 1].map((t) => (
            <i
              key={t}
              style={{
                background: `color-mix(in srgb, var(--ink) ${14 + t * 76}%, var(--surface-inset))`,
              }}
            />
          ))}
        </div>
        <span>Heavy</span>
      </div>
    </>
  );
}

/** One figure off to the side of the period: what it comes to, and how that
 *  reads against the months around it. */
function Stat({
  label, value, hint, icon, tone = 'flat',
}: {
  label: string;
  value: string;
  hint: string;
  icon: string;
  tone?: 'good' | 'bad' | 'flat';
}) {
  return (
    <motion.div className={`stat stat-${tone}`} variants={itemVariants} whileHover={{ y: -2 }}>
      <span className="stat-glyph">
        <Icon name={icon} size={16} />
      </span>
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      <span className="stat-hint">{hint}</span>
    </motion.div>
  );
}

/**
 * What the month has already promised away.
 *
 * A dashboard that only shows what you have is telling you half of it: the
 * rent is as real on the 1st as it was on the 31st. This is the other half —
 * the next few things that will leave without being asked, and what the
 * standing commitments come to across a month.
 */
function PlannedCard({ plans, onOpen }: { plans: Plan[]; onOpen: () => void }) {
  const live = plans.filter(isLive);
  const next = [...live]
    .filter((p) => p.nextDue)
    .sort((a, b) => (a.nextDue ?? '').localeCompare(b.nextDue ?? ''))
    .slice(0, 5);
  const committed = monthlyTotal(plans, 'expense');
  const week = live.filter((p) => p.daysUntil !== null && p.daysUntil <= 7);
  const weekTotal = week.reduce(
    (sum, p) => sum + (p.kind === 'income' ? 0 : p.amount),
    0,
  );
  const late = live.filter((p) => (p.daysUntil ?? 0) < 0).length;

  return (
    <Card className="planned-card">
      <CardHead
        title="Coming up"
        hint={committed ? `${money(committed)} a month committed` : 'Money that repeats'}
        action={
          <Button tone="quiet" size="sm" trailingIcon="arrow-right" onClick={onOpen}>
            Plans
          </Button>
        }
      />
      {next.length === 0 ? (
        <Empty
          art="calendar"
          title="Nothing on the horizon"
          body="Add a planned payment to see what is coming up."
        />
      ) : (
        <>
          <motion.ul
            className="planned-preview"
            variants={listVariants}
            initial="initial"
            animate="animate"
          >
            {next.map((plan) => (
              <motion.li key={plan.id} variants={itemVariants}>
                <button type="button" className="planned-preview-row" onClick={onOpen}>
                  <MerchantLogo
                    merchant={plan.merchant || plan.name}
                    icon={plan.categoryIcon ?? 'repeat'}
                    tint={plan.categoryColor ?? 'var(--ink-3)'}
                    size={30}
                    glyphSize={14}
                  />
                  <span className="planned-preview-main">
                    <strong>{plan.name}</strong>
                    <span>{cadenceLabel(plan.cadence, plan.every)}</span>
                  </span>
                  <span className="planned-preview-when">
                    <em className={(plan.daysUntil ?? 0) < 0 ? 'is-down' : ''}>
                      {dueLabel(plan)}
                    </em>
                    <strong className={plan.kind === 'income' ? 'is-up' : ''}>
                      {money(plan.amount)}
                    </strong>
                  </span>
                </button>
              </motion.li>
            ))}
          </motion.ul>
          <p className="planned-foot">
            {weekTotal > 0
              ? `${money(weekTotal)} falls due in the next seven days`
              : 'Nothing falls due in the next seven days'}
            {late > 0 ? ` · ${late} already late` : ''}
          </p>
        </>
      )}
    </Card>
  );
}

/**
 * The top of the phone's Spending half: what has gone out and how that sits
 * against last month, with whatever the card puts under it (the split of
 * where it went) above the rule.
 */
function SpendPace({
  expense, prevExpense, span, children,
}: {
  children?: ReactNode;
  expense: number;
  prevExpense: number;
  span: number;
}) {
  const delta = percentDelta(expense, prevExpense);

  return (
    <section className="pace">
      <div className="pace-top">
        <span className="pace-label">Expenses</span>
      </div>
      <BigMoney value={expense} className="pace-amount" />
      {/* The trend as a line under the figure, as the Assets card says its
          return, rather than a tag beside the label. */}
      {delta !== null && isFinite(delta) && (
        <span className="pace-trend">
          <b className={delta > 0 ? 'is-bad' : 'is-good'}>
            <Icon name={delta > 0 ? 'trending-up' : 'trending-down'} size={14} />
            {percent(Math.abs(delta))}
          </b>
          vs last {span > 1 ? 'period' : 'month'}
        </span>
      )}
      {children}
    </section>
  );
}

/** Two small cards under the spending: how much of what came in was kept,
 *  and how long the cash in hand would last at a usual month's spending. */
function SpendStats({
  savingsRate, income, expense, liquid, avgSpend,
}: {
  savingsRate: number | null;
  income: number;
  expense: number;
  liquid: number;
  avgSpend: number;
}) {
  const runway = avgSpend > 0 ? liquid / avgSpend : null;
  return (
    <div className="pace-cards">
      <Card className="pace-card">
        <span className="pace-card-label"><Icon name="piggy-bank" size={13} /> Saved</span>
        <strong className={savingsRate === null ? '' : savingsRate >= 20 ? 'is-good' : savingsRate < 0 ? 'is-bad' : ''}>
          {savingsRate === null ? '—' : `${Math.round(savingsRate)}%`}
        </strong>
        <small>
          {savingsRate === null
            ? 'little came in'
            : `${compactMoney(Math.abs(income - expense))} ${income >= expense ? 'kept' : 'short'}`}
        </small>
      </Card>
      <Card className="pace-card">
        <span className="pace-card-label"><Icon name="hourglass" size={13} /> Runway</span>
        <strong className={runway !== null && runway < 3 ? 'is-bad' : ''}>
          {runway === null ? '—' : runway >= 24 ? '2y+' : `${runway < 10 ? runway.toFixed(1) : Math.round(runway)} mo`}
        </strong>
        <small>on all assets, no income</small>
      </Card>
    </div>
  );
}
