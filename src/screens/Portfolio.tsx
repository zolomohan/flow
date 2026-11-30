/**
 * Everything held, on one page: the phone's Investments tab.
 *
 * The three sleeves each have a screen of their own, priced their own way.
 * This is the page above them — what it is all worth now, how that has moved,
 * and one card per sleeve summing it up, with its own line drawn small on the
 * right, each of which opens that sleeve's screen.
 */

import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { PriceChart, Sparkline } from '../components/charts';
import { Icon } from '../components/Icon';
import { InvestedReturnCard, RangePick, ValueHero } from '../components/InvestCards';
import { Card, CardHead, Segmented, type SegmentOption } from '../components/ui';
import { PHONE, useMediaQuery } from '../lib/media';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { money, percent } from '../lib/format';
import { itemVariants, listVariants, spring } from '../lib/motion';
import { isDeposit } from '../lib/types';
import type { HoldingKind, InvestmentTab, ValuePoint } from '../lib/types';

type Range = '31' | '183' | '366' | '1827' | 'all';
const RANGES: SegmentOption<Range>[] = [
  // The same windows every price chart in the app offers.
  { value: '31', label: '1M' },
  { value: '183', label: '6M' },
  { value: '366', label: '1Y' },
  { value: '1827', label: '5Y' },
  { value: 'all', label: 'Max' },
];

/** The cards' own lines are a year: what most people mean by "lately". */
const CARD_DAYS = 366;

const SLEEVES: { tab: InvestmentTab; name: string; icon: string; color: string }[] = [
  { tab: 'fund', name: 'Mutual funds', icon: 'trending-up', color: 'var(--violet)' },
  { tab: 'gold', name: 'Gold', icon: 'coins', color: 'var(--amber)' },
  { tab: 'deposit', name: 'Deposits', icon: 'landmark', color: 'var(--blue)' },
];

const sleeveOf = (kind: HoldingKind): InvestmentTab => (isDeposit(kind) ? 'deposit' : kind);

export function Portfolio({
  onOpenSleeve,
}: {
  onOpenSleeve: (tab: InvestmentTab) => void;
}) {
  const { holdings, revision } = useStore();
  const phone = useMediaQuery(PHONE);
  const [range, setRange] = useState<Range>('366');
  const [line, setLine] = useState<ValuePoint[] | null>(null);
  const [lines, setLines] = useState<Record<string, ValuePoint[]> | null>(null);

  useEffect(() => {
    let live = true;
    setLine(null);
    api
      .portfolioValueSeries(range === 'all' ? null : Number(range))
      .then((points) => live && setLine(points))
      .catch(() => live && setLine([]));
    return () => {
      live = false;
    };
  }, [range, revision]);

  useEffect(() => {
    let live = true;
    Promise.all(
      SLEEVES.map((s) =>
        api.sleeveValueSeries(s.tab, CARD_DAYS).then((points) => [s.tab, points] as const).catch(() => [s.tab, []] as const),
      ),
    ).then((all) => live && setLines(Object.fromEntries(all)));
    return () => {
      live = false;
    };
  }, [revision]);

  const open = useMemo(
    () => holdings.filter((h) => !h.closed).sort((a, b) => b.marketValue - a.marketValue),
    [holdings],
  );
  const worth = open.reduce((sum, h) => sum + h.marketValue, 0);
  const invested = open.reduce((sum, h) => sum + h.invested - h.realised, 0);
  const gain = open.reduce((sum, h) => sum + h.totalReturn, 0);
  const gainPct = invested > 0 ? (gain / invested) * 100 : null;

  // How the line moved over the window on show, which is what the range asks.
  const moved = line && line.length > 1 ? line[line.length - 1].value - line[0].value : null;
  const movedPct = moved !== null && line![0].value > 0 ? (moved / line![0].value) * 100 : null;

  const groups = SLEEVES.flatMap((sleeve) => {
    // Every sleeve has its card, held or not: it is the way in to add one.
    const mine = open.filter((h) => sleeveOf(h.kind) === sleeve.tab);
    const base = mine.reduce((s, h) => s + h.invested - h.realised, 0);
    const ret = mine.reduce((s, h) => s + h.totalReturn, 0);
    return [{
      ...sleeve,
      count: mine.length,
      worth: mine.reduce((s, h) => s + h.marketValue, 0),
      ret,
      pct: base > 0 ? (ret / base) * 100 : null,
    }];
  });


  /* The phone: the Dashboard's and the Ledger's grammar. One number at the
     headline size with its return as a quiet coloured line under it; the
     window's move over the chart; what it is made of as one thin bar; and
     the sleeves as ledger rows, each opening its own screen. */
  if (phone) {
    return (
      <div className="screen portfolio is-phone-portfolio">
        {/* Headed as Cards is: the title, and the window as a dropdown just
            under it at the right — a native picker under a pill like the
            month bar, out of the pinned head the glass bar goes behind. */}
        <header className="screen-head cards-head">
          <h1>Assets</h1>
        </header>
        <div className="head-below">
          <RangePick value={range} onChange={setRange} />
        </div>

        {open.length > 0 && (
          <ValueHero value={worth} line={line} />
        )}

        {open.length > 0 && (
          <InvestedReturnCard invested={invested} gain={gain} />
        )}

        {worth > 0 && (
          <Card className="portfolio-mix">
            <CardHead title="Allocation" />
            <div className="portfolio-mix-bar" aria-hidden>
              {groups.filter((g) => g.worth > 0).map((g) => (
                <i key={g.tab} style={{ flexGrow: g.worth, background: g.color }} />
              ))}
            </div>
            <div className="portfolio-mix-keys">
              {groups.filter((g) => g.worth > 0).map((g) => (
                <span key={g.tab}>
                  <i style={{ background: g.color }} />
                  {g.name}
                  <strong>{percent((g.worth / worth) * 100)}</strong>
                </span>
              ))}
            </div>
          </Card>
        )}

        {/* One card per sleeve, each with its year drawn small: the name and
            count set as a ledger row's, the value at a tile's size with its
            return a quiet coloured line under it, the line to its right. */}
        <motion.div className="pf-cards" variants={listVariants} initial="hidden" animate="show">
          {groups.map((group) => {
            const values = (lines?.[group.tab] ?? []).map((p) => p.value);
            return (
              <motion.button
                key={group.tab}
                type="button"
                variants={itemVariants}
                className="pf-card"
                onClick={() => onOpenSleeve(group.tab)}
              >
                <span className="pf-card-head">
                  <span className="tx-avatar has-logo" style={{ color: group.color }}>
                    <Icon name={group.icon} size={17} />
                  </span>
                  <span className="tx-main">
                    <span className="tx-title">{group.name}</span>
                    <span className="tx-sub">
                      {group.count === 0
                        ? 'Nothing yet'
                        : `${group.count} ${group.count === 1 ? 'holding' : 'holdings'}`}
                    </span>
                  </span>
                  <Icon name="chevron-right" size={16} className="pf-card-chevron" />
                </span>
                <span className="pf-card-body">
                  <span className="pf-card-figures">
                    <strong>{money(group.worth)}</strong>
                    {group.pct !== null ? (
                      <span className={group.ret >= 0 ? 'is-up' : 'is-down'}>
                        {money(group.ret, { sign: true })} · {percent(group.pct, { sign: true })}
                      </span>
                    ) : (
                      <span className="is-quiet">{group.count ? "at today's rate" : 'Tap to add one'}</span>
                    )}
                  </span>
                  <span className="pf-card-chart">
                    {lines !== null && values.length < 2 ? (
                      <span className="portfolio-card-flat" />
                    ) : (
                      <Sparkline
                        values={values}
                        height={44}
                        stroke={group.color}
                        loading={lines === null}
                        // Read at the hero's stations, so the year is a
                        // clean line rather than every day's jitter.
                        morph
                      />
                    )}
                  </span>
                </span>
              </motion.button>
            );
          })}
        </motion.div>
      </div>
    );
  }

  return (
    <div className="screen portfolio">
      <header className="screen-head">
        <h1>Assets</h1>
      </header>

      {open.length > 0 && (
          <motion.section
            className="portfolio-hero"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={spring}
          >
            <span className="portfolio-label">Total value</span>
            <div className="portfolio-value">
              <span className="portfolio-amount">{money(worth)}</span>
              {gainPct !== null && (
                <span className={`portfolio-trend ${gain >= 0 ? 'is-up' : 'is-down'}`}>
                  <Icon name={gain >= 0 ? 'trending-up' : 'trending-down'} size={13} />
                  {percent(gainPct, { sign: true })}
                </span>
              )}
            </div>
            <span className="portfolio-sub">
              {money(gain, { sign: true })} on {money(invested)} put in
            </span>
            <div className="portfolio-chart">
              <PriceChart
                points={line ?? []}
                loading={line === null}
                height={180}
                stroke="var(--green)"
                kind="money"
              />
            </div>
            <div className="portfolio-range">
              <Segmented options={RANGES} value={range} onChange={setRange} size="sm" />
              {moved !== null && (
                <span className={moved >= 0 ? 'is-up' : 'is-down'}>
                  {money(Math.round(moved / 100) * 100, { sign: true })}
                  {movedPct !== null && ` · ${percent(movedPct, { sign: true })}`}
                </span>
              )}
            </div>
          </motion.section>
      )}

          <motion.div className="portfolio-list" variants={listVariants} initial="hidden" animate="show">
            {groups.map((group) => {
              const values = (lines?.[group.tab] ?? []).map((p) => p.value);
              const tone = values.length > 1
                ? values[values.length - 1] >= values[0] ? 'var(--green)' : 'var(--red)'
                : group.color;
              return (
                <motion.button
                  key={group.tab}
                  type="button"
                  variants={itemVariants}
                  className="portfolio-card"
                  onClick={() => onOpenSleeve(group.tab)}
                >
                  <span className="portfolio-card-text">
                    <span className="portfolio-card-name">
                      <span className="portfolio-group-icon" style={{ color: group.color }}>
                        <Icon name={group.icon} size={14} />
                      </span>
                      {group.name}
                    </span>
                    <span className="portfolio-card-detail">
                      {group.count === 0 ? 'Nothing yet' : `${group.count} ${group.count === 1 ? 'holding' : 'holdings'}`}
                      {worth > 0 && ` · ${percent((group.worth / worth) * 100)} of it`}
                    </span>
                    <span className="portfolio-card-figures">
                      <strong>{money(group.worth)}</strong>
                      {group.pct !== null && (
                        <span className={group.ret >= 0 ? 'is-up' : 'is-down'}>{percent(group.pct, { sign: true })}</span>
                      )}
                    </span>
                  </span>
                  <span className="portfolio-card-chart">
                    {lines !== null && values.length < 2 ? (
                      // No prices behind it yet: a level rule, not a gap.
                      <span className="portfolio-card-flat" />
                    ) : (
                      <Sparkline values={values} height={44} stroke={tone} loading={lines === null} />
                    )}
                  </span>
                </motion.button>
              );
            })}
          </motion.div>
    </div>
  );
}
