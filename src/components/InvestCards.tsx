/**
 * The pieces the phone's investment pages share: the window as a dropdown at
 * the head's right, the navy value card with its line, and what went in
 * against what it made as one bar. Investments (`Portfolio`) and each sleeve
 * (`Investments`) draw themselves out of these, so the pages stay alike.
 */
import type React from 'react';
import { motion } from 'motion/react';
import { Sparkline } from './charts';
import { Icon } from './Icon';
import { BigMoney } from './Money';
import { Card, CardHead, type SegmentOption } from './ui';
import { compactMoney, percent } from '../lib/format';
import { spring } from '../lib/motion';
import type { Paise, ValuePoint } from '../lib/types';

export type InvestRange = '31' | '183' | '366' | '1827' | 'all';
/** The same windows every price chart in the app offers. */
export const INVEST_RANGES: SegmentOption<InvestRange>[] = [
  { value: '31', label: '1M' },
  { value: '183', label: '6M' },
  { value: '366', label: '1Y' },
  { value: '1827', label: '5Y' },
  { value: 'all', label: 'Max' },
];
export const rangeDays = (r: InvestRange) => (r === 'all' ? null : Number(r));

/** The window as a pill at the head's right; the native picker under it. */
export function RangePick({
  value, onChange,
}: { value: InvestRange; onChange: (next: InvestRange) => void }) {
  const label = INVEST_RANGES.find((r) => r.value === value)?.label ?? '';
  return (
    <label className="pf-range-pick">
      <span>{label}</span>
      <Icon name="chevron-down" size={14} />
      <select aria-label="Range" value={value} onChange={(e) => onChange(e.target.value as InvestRange)}>
        {INVEST_RANGES.map((r) => (
          <option key={r.value} value={r.value}>{r.label}</option>
        ))}
      </select>
    </label>
  );
}

/** The Dashboard's navy card for a value: its label, the figure, its line. */
export function ValueHero({
  label = 'Total value', value, line, tint, aside, split,
}: {
  /** What went in and what it has made, drawn under the line as part of
   *  the card: a hairline bar of the two and their figures. */
  split?: { invested: Paise; gain: Paise; inLabel?: string; gainLabel?: string };
  label?: string;
  value: Paise;
  line: ValuePoint[] | null;
  /** A sleeve's own colour, which the card takes in place of the navy. */
  tint?: string;
  /** Something at the card's top right: the window its line is drawn over. */
  aside?: React.ReactNode;
}) {
  const moved = line && line.length > 1 ? line[line.length - 1].value - line[0].value : null;
  return (
    <motion.section
      className={`hero portfolio-wealth ${tint ? 'is-tinted' : ''}`}
      style={tint ? ({ '--hero-tint': tint } as React.CSSProperties) : undefined}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
    >
      <div className="hero-top">
        <div>
          <span className="hero-label">{label}</span>
          <div className="hero-value">
            <BigMoney value={value} className="hero-amount" />
          </div>
        </div>
        {aside && <div className="hero-aside">{aside}</div>}
      </div>
      <div className="hero-chart">
        <Sparkline
          values={(line ?? []).map((p) => p.value)}
          height={104}
          stroke={tint ? 'rgba(255, 255, 255, 0.92)' : moved !== null && moved < 0 ? 'var(--red)' : 'var(--green-bright)'}
          loading={line === null}
          morph
        />
      </div>
      {split && <HeroSplit {...split} />}
    </motion.section>
  );
}

/**
 * Under a value hero's line: what went in and what it has made, in the
 * hero's own white on its ground. A hairline bar runs the two side by side
 * where the chart ends, and under it the two figures, the return with its
 * percentage. Money only, compact.
 */
export function HeroSplit({
  invested, gain, inLabel = 'Invested', gainLabel = 'Return',
}: { invested: Paise; gain: Paise; inLabel?: string; gainLabel?: string }) {
  // Worth exactly nothing against money put in is a price not yet fetched,
  // not a total loss: the return is left unsaid rather than shown as −100%.
  const unpriced = invested > 0 && invested + gain === 0;
  const up = gain >= 0 || unpriced;
  const pct = invested > 0 && !unpriced ? (gain / invested) * 100 : null;
  return (
    <div className="hero-split">
      <div className="hero-split-bar" aria-hidden>
        <i className="is-in" style={{ flexGrow: up || unpriced ? invested : Math.max(0, invested + gain) }} />
        {gain !== 0 && !unpriced && <i className={up ? 'is-up' : 'is-down'} style={{ flexGrow: Math.abs(gain) }} />}
      </div>
      <div className="hero-split-figs">
        <span>
          <small>{inLabel}</small>
          <strong>{compactMoney(invested)}</strong>
        </span>
        <span className="is-right">
          <small>{up ? gainLabel : 'Loss'}</small>
          <strong>
            {unpriced ? '—' : `${up ? '+' : '−'}${compactMoney(Math.abs(gain))}`}
            {pct !== null && <em className={up ? 'is-up' : 'is-down'}>{percent(pct, { sign: true })}</em>}
          </strong>
        </span>
      </div>
    </div>
  );
}

/**
 * What went in against what it has made: the bar is the card. A head like
 * the Dashboard's, a thick bar of the two, and each half's figure under its
 * own end of it.
 */
export function InvestedReturnCard({
  invested, gain, tint,
  title = 'Invested vs return', inLabel = 'Invested', gainLabel = 'Return',
}: {
  invested: Paise;
  gain: Paise;
  /** The sleeve's colour for what went in; navy when it is everything. */
  tint?: string;
  title?: string;
  inLabel?: string;
  gainLabel?: string;
}) {
  const unpriced = invested > 0 && invested + gain === 0;
  const gainPct = invested > 0 && !unpriced ? (gain / invested) * 100 : null;
  const up = gain >= 0 || unpriced;
  return (
    <Card className="pf-gain" style={tint ? ({ '--pf-in': tint } as React.CSSProperties) : undefined}>
      <CardHead title={title} />
      {invested > 0 && (
        <div className="pf-gain-bar" aria-hidden>
          <i className="is-in" style={{ flexGrow: up || unpriced ? invested : Math.max(0, invested + gain) }} />
          {gain !== 0 && !unpriced && <i className={up ? 'is-up' : 'is-down'} style={{ flexGrow: Math.abs(gain) }} />}
        </div>
      )}
      <div className="pf-gain-keys">
        <span>
          <small><i className="pf-dot is-in" />{inLabel}</small>
          <strong>{compactMoney(invested)}</strong>
          <em>{invested + gain > 0 ? `${percent((invested / (invested + gain)) * 100)} of value` : 'put in'}</em>
        </span>
        <span className="is-right">
          <small><i className={`pf-dot ${up ? 'is-up' : 'is-down'}`} />{up ? gainLabel : 'Loss'}</small>
          <strong className={unpriced ? undefined : up ? 'is-up' : 'is-down'}>
            {unpriced ? '—' : `${up ? '+' : '−'}${compactMoney(Math.abs(gain))}`}
          </strong>
          {gainPct !== null && (
            <em className={up ? 'is-up' : 'is-down'}>{percent(gainPct, { sign: true })}</em>
          )}
        </span>
      </div>
    </Card>
  );
}
