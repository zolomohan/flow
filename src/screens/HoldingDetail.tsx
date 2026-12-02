import { useOpensAtTop } from '../lib/detailScroll';
import { Fragment, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { GlassBack } from '../components/GlassBack';
import { Icon } from '../components/Icon';
import { useStackPage } from '../lib/stack';
import { BigMoney } from '../components/Money';
import { PriceHistory } from '../components/PriceHistory';
import { Button, Card, CardHead, Empty, GlassAction, AddMenu } from '../components/ui';
import { api } from '../lib/api';
import {
  dayLabel, money, percent, perUnit, quantity, shortDayLabel, unitPrice,
} from '../lib/format';
import { itemVariants, listVariants, spring } from '../lib/motion';
import { isDeposit } from '../lib/types';
import { PHONE, useMediaQuery } from '../lib/media';
import { RangePick, ValueHero, rangeDays, type InvestRange } from '../components/InvestCards';
import type { Holding, InvestmentLot, ValuePoint } from '../lib/types';

/** 22K reads better than 9160 everywhere it is shown. */
export function carats(purityE4: number | null) {
  if (!purityE4) return '24K';
  return `${Math.round((purityE4 / 10_000) * 24)}K`;
}

export function unitOf(holding: Holding) {
  return holding.kind === 'gold' ? 'g' : 'units';
}

/**
 * AMFI names read `Fund name - Plan - Option`, which is three facts crammed
 * into one line and mostly repeated across every fund you own. The plan and
 * option are qualifiers rather than identity, so they drop to a second line
 * and the fund's actual name gets to be the thing you read.
 */
export function splitName(holding: Holding) {
  if (holding.kind === 'gold') {
    return { title: holding.name, detail: carats(holding.purityE4) };
  }
  const parts = holding.name.split(' - ').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return { title: holding.name, detail: null };
  return { title: parts[0], detail: parts.slice(1).join(' · ') };
}

/** Days between two ISO dates, as a readable span. */
/** How long something was held. `until` for a holding that has ended; today
 *  for one that has not. */
/**
 * A fund's name short enough for a page title. Funds have no ticker in the
 * book, so it is made from the name: the plan and option words go ("Direct",
 * "Growth", "Fund"…), and the house is cut to its first word where the
 * scheme's own words follow — "Nippon India Large Cap Fund Direct Growth"
 * is "Nippon Large Cap".
 */
const FUND_NOISE = /\b(fund|direct|regular|growth|plan|option|idcw|dividend|reinvestment|payout|scheme)\b/gi;
const FUND_KINDS = /\b(large|mid|small|flexi|multi|focused|value|contra|index|nifty|sensex|elss|tax|liquid|overnight|ultra|short|money|gilt|hybrid|balanced|equity|debt|arbitrage|gold|silver|international|us|nasdaq|banking|psu|corporate|dynamic|credit|midcap|smallcap|largecap)\b/i;
export function shortFundName(name: string) {
  const plain = name.replace(/[-–—()]/g, ' ').replace(FUND_NOISE, ' ').replace(/\s+/g, ' ').trim();
  const words = plain.split(' ');
  const at = words.findIndex((w) => FUND_KINDS.test(w));
  if (at > 1) return [words[0], ...words.slice(at)].join(' ');
  return plain || name;
}

/** Entries by the year they landed in, newest first, under the Ledger's heads. */
function monthsOf(lots: InvestmentLot[]): [string, InvestmentLot[]][] {
  const by = new Map<string, InvestmentLot[]>();
  for (const lot of lots) {
    const key = (lot.allottedAt ?? lot.occurredAt).slice(0, 4);
    by.set(key, [...(by.get(key) ?? []), lot]);
  }
  return [...by.entries()].sort((a, b) => b[0].localeCompare(a[0]));
}
function monthLabelOf(key: string) {
  return key;
}

function heldFor(since: string, until?: string) {
  const end = until ? new Date(until).getTime() : Date.now();
  const days = Math.floor((end - new Date(since).getTime()) / 86_400_000);
  if (days < 31) return `${days} ${days === 1 ? 'day' : 'days'}`;
  const months = Math.round(days / 30.44);
  if (months < 24) return `${months} ${months === 1 ? 'month' : 'months'}`;
  return `${(days / 365.25).toFixed(1)} years`;
}

export function HoldingDetail({
  holding, share, onBack, onEdit, onAddLot, onEditLot,
}: {
  holding: Holding;
  /** Its slice of the portfolio, 0–1. */
  share: number;
  onBack: () => void;
  onEdit: () => void;
  /** From the +'s menu, which way it went; left out, the sheet asks. */
  onAddLot: (kind?: 'buy' | 'sell') => void;
  onEditLot: (lot: InvestmentLot) => void;
}) {
  useStackPage(true, onBack);
  const topRef = useOpensAtTop<HTMLDivElement>(holding.id);
  const unit = unitOf(holding);
  const { title, detail } = splitName(holding);
  const priced = holding.priceE4 !== null;
  // Gold is weight and a rate. There is no purchase history behind it and no
  // cost to measure a return against, so both are left off — what it can show
  // is where the rate itself has been.
  const isGold = holding.kind === 'gold';
  // A deposit earns rather than being priced, so it has no NAV line, no
  // units, and its own words for what the entries against it are.
  const deposit = isDeposit(holding.kind);

  // A position sold out of. Its market value is nothing and its NAV is
  // somebody else's business now: what is left to say is what went in, what
  // came back, and over how long.
  const soldOut = holding.closed && !isGold && !deposit;
  const realisedGain = holding.realised - holding.invested;

  const gain = soldOut ? realisedGain : holding.totalReturn;
  const cost = holding.invested - holding.realised;
  // Against the money put in, for a holding that has given all of it back —
  // net cost is nothing once you have sold out, and a return measured
  // against nothing is not a percentage.
  const base = soldOut ? holding.invested : cost;
  const gainPct = base > 0 ? (gain / base) * 100 : null;
  const up = gain >= 0;

  const buys = holding.lots.filter((l) => l.kind === 'buy');
  const sells = holding.lots.filter((l) => l.kind === 'sell');
  const boughtE4 = buys.reduce((sum, l) => sum + l.quantityE4, 0);
  // What the units cost on average, across everything ever bought. Kept
  // separate from `cost`, which nets sales off and answers a different question.
  const avgBuy = boughtE4 ? perUnit(holding.invested, boughtE4) : 0;
  // Held from the day the units landed, which for an SIP is not the day the
  // money left the bank.
  const oldest = holding.lots[holding.lots.length - 1];
  const first = oldest ? oldest.allottedAt ?? oldest.occurredAt : null;
  // The days it was actually held, which is what a closed holding's charts
  // are worth drawing over: its line runs on to today at nothing otherwise.
  const dayOf = (l: { allottedAt: string | null; occurredAt: string }) =>
    (l.allottedAt ?? l.occurredAt).slice(0, 10);
  const held = holding.lots.map(dayOf).sort();
  const from = held[0];
  const to = held[held.length - 1];
  // The days it was held, with the tail of nothing taken off: on the day the
  // last units go the holding is worth zero, and a line that ends on the
  // floor reads as a collapse rather than as a sale.
  const toTenure = (line: ValuePoint[]) => {
    if (!soldOut || !from || !to) return line;
    const inside = line.filter((p) => p.asOf >= from && p.asOf <= to);
    let end = inside.length;
    while (end > 0 && inside[end - 1].value === 0) end -= 1;
    return inside.slice(0, end);
  };

  /* The phone's page: built as Assets and each sleeve are — a short title,
     the window at the head's right, the value in the sleeve's colour, what
     went in against what it made, the facts as rows, and its history. */
  const phone = useMediaQuery(PHONE);
  const [range, setRange] = useState<InvestRange>('366');
  const [line, setLine] = useState<ValuePoint[] | null>(null);
  useEffect(() => {
    if (!phone) return;
    let live = true;
    setLine(null);
    api
      .holdingValueSeries(holding.id, soldOut ? null : rangeDays(range))
      .then((points) => live && setLine(toTenure(points)))
      .catch(() => live && setLine([]));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone, holding.id, range, soldOut]);

  const historyCard = (
        <Card padded={false} className="detail-lots">
          <div className="card-pad">
            <CardHead
              title={phone ? 'Transactions' : 'History'}
              hint={`${holding.lots.length} ${holding.lots.length === 1 ? 'entry' : 'entries'}`}
              action={
                phone ? undefined : <Button size="sm" icon="plus" onClick={() => onAddLot()}>Add</Button>
              }
            />
          </div>
          {holding.lots.length === 0 ? (
            <div className="card-pad">
              <Empty
                art="growth"
                tone="green"
                title="Nothing recorded yet"
                body="Add what you bought and when."
              />
            </div>
          ) : (
            <motion.ul className="detail-lot-list" variants={listVariants} initial="initial" animate="animate">
              <AnimatePresence initial={false}>
                {holding.lots.map((lot, i) => {
                  // A band over each year's first entry.
                  const year = (lot.allottedAt ?? lot.occurredAt).slice(0, 4);
                  const prev = holding.lots[i - 1];
                  const newYear = !prev || (prev.allottedAt ?? prev.occurredAt).slice(0, 4) !== year;
                  const inYear = holding.lots.filter((l) => (l.allottedAt ?? l.occurredAt).startsWith(year));
                  return (
                  <Fragment key={lot.id}>
                  {newYear && (
                    <li className="band-head lot-year">
                      {year}
                      <span>{inYear.length} {inYear.length === 1 ? 'entry' : 'entries'}</span>
                    </li>
                  )}
                  <motion.li variants={itemVariants} layout="position" transition={spring}>
                    <button className="detail-lot" onClick={() => onEditLot(lot)}>
                      <span className={`lot-mark ${lot.kind === 'sell' ? 'is-sell' : ''}`}>
                        <Icon
                          name={lot.kind === 'buy' ? 'arrow-down-left' : 'arrow-up-right'}
                          size={12}
                          strokeWidth={2.4}
                        />
                      </span>
                      <span className="detail-lot-when">
                        <strong>
                          {lot.quantityE4 <= 0
                            ? 'Paid'
                            : lot.kind === 'buy'
                              ? 'Bought'
                              : 'Sold'}
                        </strong>
                        <span>
                          {dayLabel(lot.allottedAt ?? lot.occurredAt)}
                          {lot.allottedAt
                            ? ` · ${lot.kind === 'buy' ? 'paid' : 'settled'} ${shortDayLabel(lot.occurredAt)}`
                            : ''}
                        </span>
                      </span>
                      {/* Money down, units still to land. Saying "0 units at
                          ₹0" would read as a mistake rather than as a wait. */}
                      <span className="detail-lot-qty">
                        {lot.quantityE4 > 0 ? (
                          <>
                            <strong>{quantity(lot.quantityE4, unit)}</strong>
                            <span>
                              at {money(perUnit(lot.amount, lot.quantityE4), { paise: true })}
                            </span>
                          </>
                        ) : (
                          <>
                            <strong className="is-waiting">Awaiting units</strong>
                            <span>put them in when the statement shows them</span>
                          </>
                        )}
                      </span>
                      <span className="detail-lot-amount">
                        <strong className={lot.kind === 'sell' ? 'is-up' : undefined}>
                          {money(lot.amount, { sign: lot.kind === 'sell' })}
                        </strong>
                        <span>
                          {lot.transactionId ? (
                            <>
                              <Icon name="arrow-left-right" size={10} />
                              {lot.transactionLabel ?? 'Linked'}
                            </>
                          ) : (
                            'off-ledger'
                          )}
                        </span>
                      </span>
                    </button>
                  </motion.li>
                  </Fragment>
                  );
                })}
              </AnimatePresence>
            </motion.ul>
          )}
        </Card>
  );

  if (phone) {
    const tint = deposit ? 'var(--sleeve-deposit)' : isGold ? 'var(--sleeve-gold)' : 'var(--sleeve-fund)';
    const fund = holding.kind === 'fund';
    // The full name goes on the value card; the title is a short one.
    const shortTitle = fund ? shortFundName(title) : title;
    const rows: { label: string; value: string; mono?: boolean }[] = fund
      ? [
          { label: 'Units', value: quantity(holding.unitsE4, '') },
          ...(avgBuy ? [{ label: 'Avg NAV', value: money(avgBuy, { paise: true }) }] : []),
          ...(priced
            ? [{
                label: 'Current NAV',
                value: `${unitPrice(holding.priceE4!)}${holding.priceAsOf ? ` · ${shortDayLabel(holding.priceAsOf)}` : ''}`,
              }]
            : []),
          ...(sells.length ? [{ label: 'Realised', value: money(holding.realised) }] : []),
          ...(share > 0.001 ? [{ label: 'Share of assets', value: percent(share * 100) }] : []),
          ...(first ? [{ label: 'Held for', value: soldOut && from && to ? heldFor(from, to) : heldFor(first) }] : []),
          ...(holding.accountName ? [{ label: 'Posts into', value: holding.accountName }] : []),
          ...(holding.schemeCode ? [{ label: 'AMFI scheme', value: holding.schemeCode, mono: true }] : []),
          ...(holding.isin ? [{ label: 'ISIN', value: holding.isin, mono: true }] : []),
        ]
      : isGold
        ? [
            { label: 'Weight', value: quantity(holding.unitsE4, 'g') },
            { label: 'Purity', value: carats(holding.purityE4) },
            ...(priced ? [{ label: 'Rate', value: `${unitPrice(holding.priceE4!)} a gram` }] : []),
            ...(share > 0.001 ? [{ label: 'Share of assets', value: percent(share * 100) }] : []),
            { label: 'Acquired', value: holding.acquiredOn ? dayLabel(holding.acquiredOn) : 'not recorded' },
          ]
        : [
            { label: 'Kind', value: holding.kind === 'rd' ? 'Recurring deposit' : 'Fixed deposit' },
            ...(holding.rateE4 ? [{ label: 'Rate', value: `${holding.rateE4 / 10_000}% a year` }] : []),
            ...(holding.maturityValue ? [{ label: 'At maturity', value: money(holding.maturityValue) }] : []),
            ...(holding.maturesOn ? [{ label: 'Matures', value: dayLabel(holding.maturesOn) }] : []),
            ...(holding.openedOn ? [{ label: 'Opened', value: dayLabel(holding.openedOn) }] : []),
            ...(holding.accountName ? [{ label: 'Paid from', value: holding.accountName }] : []),
          ];

    return (
      <div ref={topRef} className="screen hd-phone">
        <header className="screen-head detail-head">
          <div className="detail-id">
            <GlassBack onBack={onBack} label="Back" />
            {/* The name in the head like every detail page, cut short when
                a fund's name runs long; the card under it says what the
                figure is. */}
            <h1>{shortTitle}</h1>
          </div>
          {/* The ⋯ across from the back button, as on a folder; buying and
              selling is the floating +. */}
          <div className="head-actions">
            <GlassAction icon="pencil" symbol="pencil" label="Edit holding" onClick={onEdit} />
            {!isGold && (deposit ? (
              <Button tone="primary" icon="plus" onClick={() => onAddLot()}>Add payment</Button>
            ) : (
              <AddMenu
                label="Buy or sell"
                items={[
                  { label: 'Bought units', icon: 'arrow-down-left', symbol: 'arrow.down.left', onClick: () => onAddLot('buy') },
                  { label: 'Sold units', icon: 'arrow-up-right', symbol: 'arrow.up.right', onClick: () => onAddLot('sell') },
                ]}
              />
            ))}
          </div>
        </header>

        {(
          <ValueHero
            label={soldOut ? 'Realised' : 'Current value'}
            value={soldOut ? holding.realised : holding.marketValue}
            line={line}
            tint={tint}
            /* The window belongs to the line it draws, so it sits on it. */
            aside={!soldOut && <RangePick value={range} onChange={setRange} />}
            split={
              isGold || (base <= 0 && !deposit)
                ? undefined
                : deposit
                  ? { invested: cost, gain, inLabel: 'Principal', gainLabel: 'Interest' }
                  : { invested: base, gain }
            }
          />
        )}

        {holding.pending > 0 && (
          <p className="page-note">
            <Icon name="clock" size={13} />
            {money(holding.pending)} paid in and not allotted yet.
          </p>
        )}


        <Card className="hd-facts">
          <CardHead title="Details" />
          <dl>
            {rows.map((r) => (
              <div key={r.label}>
                <dt>{r.label}</dt>
                <dd className={r.mono ? 'is-mono' : undefined}>{r.value}</dd>
              </div>
            ))}
          </dl>
        </Card>

        {!isGold && holding.lots.length > 0 && (
          /* The holding's entries as the Ledger draws postings: grouped by
             month under the Ledger's heads, each a row with its glyph, what
             it was and when, the units as a caption, the amount at the right. */
          <Card padded={false} className="ledger hd-ledger">
            <CardHead title="Transactions" />
            <div className="ledger-days">
              {monthsOf(holding.lots).map(([month, lots]) => (
                <section key={month} className="day-group">
                  <header className="day-head">
                    <span>{monthLabelOf(month)}</span>
                    <span className="day-net">
                      {lots.length} {lots.length === 1 ? 'entry' : 'entries'}
                    </span>
                  </header>
                  <div className="tx-list">
                    {lots.map((lot) => {
                      const sell = lot.kind === 'sell';
                      const waiting = lot.quantityE4 <= 0;
                      return (
                        <button key={lot.id} type="button" className="tx-row" onClick={() => onEditLot(lot)}>
                          <span className="tx-avatar has-logo" style={{ color: sell ? 'var(--green)' : tint }}>
                            <Icon name={sell ? 'arrow-up-right' : 'arrow-down-left'} size={17} strokeWidth={2.2} />
                          </span>
                          <span className="tx-main">
                            <span className="tx-title">{waiting ? 'Paid' : sell ? 'Sold' : 'Bought'}</span>
                            <span className="tx-sub">
                              {waiting
                                ? 'awaiting units'
                                : `${quantity(lot.quantityE4, unit)} at ${money(perUnit(lot.amount, lot.quantityE4), { paise: true })}`}
                              {` · ${shortDayLabel(lot.allottedAt ?? lot.occurredAt)}`}
                            </span>
                          </span>
                          <span className="tx-right">
                            <span className={`amount ${sell ? 'is-positive' : ''}`}>
                              {sell ? '+' : ''}{money(lot.amount)}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          </Card>
        )}

      </div>
    );
  }

  const span = Math.max(cost, holding.marketValue, 1);
  const basePct = (Math.max(Math.min(cost, holding.marketValue), 0) / span) * 100;
  const deltaPct = (Math.abs(holding.marketValue - cost) / span) * 100;

  return (
    <div ref={topRef} className="screen">
      <header className="screen-head detail-head">
        <div className="detail-id">
          <GlassBack onBack={onBack} label="Back to Investments" />
          <span
            className="holding-glyph"
            style={{
              ['--tint' as any]: deposit
                ? 'var(--blue)'
                : holding.kind === 'gold'
                  ? 'var(--amber)'
                  : 'var(--violet)',
            }}
          >
            <Icon
              name={deposit ? 'landmark' : isGold ? 'coins' : 'trending-up'}
              size={18}
            />
          </span>
          <div>
            <h1>{title}</h1>
            <p>
              {detail}
              {holding.closed && ' · closed'}
              {holding.note ? ` · ${holding.note}` : ''}
            </p>
          </div>
        </div>
        <div className="head-actions">
          {isGold ? (
            <Button tone="primary" icon="pencil" onClick={onEdit}>Edit</Button>
          ) : (
            <>
              <Button icon="pencil" onClick={onEdit}>Edit</Button>
              <Button tone="primary" icon="plus" onClick={() => onAddLot()}>
                {deposit
                  ? holding.kind === 'rd'
                    ? 'Add instalment'
                    : 'Add payment'
                  : 'Buy or sell'}
              </Button>
            </>
          )}
        </div>
      </header>

      <Card className="detail-summary">
        <div className="detail-top">
          <div className="detail-hero-main">
            <span className="detail-label">
              {soldOut ? 'Returned' : deposit ? 'Worth today' : 'Market value'}
            </span>
            {soldOut ? (
              <BigMoney value={holding.realised} className="hero-amount" />
            ) : deposit || priced ? (
              <BigMoney value={holding.marketValue} className="hero-amount" />
            ) : (
              <strong className="detail-unpriced">No price fetched yet</strong>
            )}
            <p className="detail-hero-sub">
              {soldOut ? (
                <>
                  {money(holding.invested)} invested
                  {from && to && ` · held ${dayLabel(from)} to ${dayLabel(to)}`}
                </>
              ) : deposit ? (
                <>
                  {money(cost)} paid in
                  {holding.rateE4 ? ` at ${holding.rateE4 / 10_000}% a year` : ''}
                  {holding.maturesOn
                    ? ` · ${money(holding.maturityValue)} on ${dayLabel(holding.maturesOn)}`
                    : ''}
                </>
              ) : (
                <>
                  {quantity(holding.unitsE4, unit)}
                  {priced &&
                    ` at ${unitPrice(holding.priceE4!)} a ${unit === 'g' ? 'gram' : 'unit'}`}
                  {holding.priceAsOf && ` · priced ${dayLabel(holding.priceAsOf)}`}
                </>
              )}
            </p>
          </div>
          {(deposit || priced || soldOut) && !isGold && (
            <div className={`detail-return ${up ? 'is-up' : 'is-down'}`}>
              <small>{soldOut ? 'Realised' : 'Total return'}</small>
              <span>{money(gain, { sign: gain > 0 })}</span>
              {gainPct !== null && <em>{percent(gainPct, { sign: true })}</em>}
            </div>
          )}
        </div>

        {priced && !isGold && !deposit && !soldOut && (
          <div
            className="holding-bar detail-bar"
            title={`Cost ${money(cost)} · now ${money(holding.marketValue)}`}
          >
            <motion.span
              className="holding-bar-base"
              style={{
                ['--tint' as any]: holding.kind === 'gold' ? 'var(--amber)' : 'var(--violet)',
              }}
              initial={{ width: 0 }}
              animate={{ width: `${basePct}%` }}
              transition={{ duration: 0.7, ease: [0.06, 0.94, 0.67, 1.01] }}
            />
            <motion.span
              className={`holding-bar-delta ${up ? 'is-up' : 'is-down'}`}
              initial={{ width: 0 }}
              animate={{ width: `${deltaPct}%` }}
              transition={{ duration: 0.7, ease: [0.06, 0.94, 0.67, 1.01] }}
            />
          </div>
        )}

        <div className="detail-figures">
          <Figure label={isGold ? 'Grams held' : 'Units held'} value={quantity(holding.unitsE4, unit)} />
          {isGold ? (
            <>
              <Figure label="Purity" value={carats(holding.purityE4)} />
              <Figure
                label="Rate"
                value={priced ? unitPrice(holding.priceE4!) : '—'}
                hint="per gram, today"
              />
            </>
          ) : (
            <>
              <Figure
                label="Average cost"
                value={avgBuy ? money(avgBuy, { paise: true }) : '—'}
                hint={`per ${unit === 'g' ? 'gram' : 'unit'}`}
              />
              <Figure
                label="Invested"
                value={money(holding.invested)}
                hint={`${buys.length} ${buys.length === 1 ? 'purchase' : 'purchases'}`}
              />
              {sells.length > 0 && (
                <Figure
                  label="Realised"
                  value={money(holding.realised)}
                  hint={`${sells.length} ${sells.length === 1 ? 'sale' : 'sales'}`}
                />
              )}
              {!soldOut && <Figure label="Net cost" value={money(cost)} hint="after sales" />}
            </>
          )}
          {share > 0.001 && (
            <Figure label="Allocation" value={percent(share * 100)} hint="of your holdings" />
          )}
          {!isGold && first && (
            <Figure
              label="Held for"
              value={soldOut && from && to ? heldFor(from, to) : heldFor(first)}
              hint={
                soldOut && to ? `until ${dayLabel(to)}` : `since ${dayLabel(first)}`
              }
            />
          )}
          {isGold && (
            <Figure
              label="Held for"
              value={heldFor(holding.acquiredOn ?? holding.createdAt)}
              hint={
                holding.acquiredOn
                  ? `acquired ${dayLabel(holding.acquiredOn)}`
                  : `added to the book ${dayLabel(holding.createdAt)}`
              }
            />
          )}
        </div>
      </Card>

      {/* Money down, units not landed. Said on the page rather than left to
          be worked out from a row that looks short of a figure. */}
      {holding.pending > 0 && (
        <p className="page-note">
          <Icon name="clock" size={13} />
          {money(holding.pending)} paid in and not allotted yet. It is counted at
          what it cost until the units land. Open the entry and put them in when
          your statement shows them.
        </p>
      )}

      {/* What your own holding has been worth, which is a different question
          from what the fund has been worth: this line starts at your first
          purchase, steps up as instalments land, and is the one your money
          is actually riding on. The scheme's NAV follows it below. */}
      {!deposit && (
        <PriceHistory
          title={soldOut ? 'What it was worth' : "What it's worth"}
          hint={
            soldOut
              ? 'your units, over the months you held them'
              : isGold
                ? 'your gold, day by day'
                : 'your units, day by day'
          }
          tint={isGold ? 'var(--amber)' : 'var(--violet)'}
          kind="money"
          // Sold out of: one window is worth drawing, and it is the tenure.
          ranges={!soldOut}
          load={(days) => api.holdingValueSeries(holding.id, days).then(toTenure)}
        />
      )}

      {/* The scheme's own NAV, under the line that is actually yours. Gold
          has no second line to draw here: every piece rides one rate, so the
          rate is plotted once at the top of the gold tab, where a fineness
          can be picked for it. A deposit has none at all — it earns at the
          rate written into its terms, and what it is worth on a day is
          arithmetic rather than a quote. */}
      {!deposit && !isGold && (
        <PriceHistory
          title="NAV"
          ranges={!soldOut}
          hint={soldOut ? 'one unit, while you held it' : 'one unit, day by day'}
          tint="var(--violet)"
          load={(days) =>
            api
              .holdingSeries(holding.id, days)
              .then((line) => toTenure(line.map((p) => ({ asOf: p.asOf, value: p.priceE4 }))))
          }
          reference={avgBuy ? avgBuy * 100 : null}
          referenceLabel={
            avgBuy ? `your average cost · ${money(avgBuy, { paise: true })}` : undefined
          }
          footnote="A scheme’s NAV is published once a day, after the market closes."
        />
      )}

      <div className={`detail-grid ${isGold ? 'is-single' : ''}`}>
        {!isGold && historyCard}

        <Card className="detail-about">
          <CardHead title="Details" />
          <dl className="detail-facts">
            {holding.kind === 'fund' ? (
              <>
                <Fact label="Posts into" value={holding.accountName ?? 'Not posted to an account'} />
                <Fact label="AMFI scheme" value={holding.schemeCode ?? '—'} mono />
                {holding.isin && <Fact label="ISIN" value={holding.isin} mono />}
              </>
            ) : (
              <>
                <Fact label="Weight" value={quantity(holding.unitsE4, 'g')} />
                <Fact label="Purity" value={`${carats(holding.purityE4)} · ${((holding.purityE4 ?? 10_000) / 10_000 * 100).toFixed(1)}% fine`} />
                <Fact
                  label="Acquired"
                  value={holding.acquiredOn ? dayLabel(holding.acquiredOn) : 'not recorded'}
                />
              </>
            )}
            <Fact
              label="Price"
              value={priced ? `${unitPrice(holding.priceE4!)} a ${unit === 'g' ? 'gram' : 'unit'}` : 'unavailable'}
            />
            {holding.priceAsOf && <Fact label="As of" value={dayLabel(holding.priceAsOf)} />}
            <Fact label="Added" value={dayLabel(holding.createdAt)} />
          </dl>
          {isGold && (
            <p className="detail-note">
              Gold is weighed, not traded: change the grams on the holding itself
              and its value follows. Valued from international spot, converted at
              the ECB's rupee rate and marked up for duty and GST. That markup is
              yours to set in Settings.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="detail-figure">
      <span>{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

function Fact({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="detail-fact">
      <dt>{label}</dt>
      <dd className={mono ? 'is-mono' : undefined}>{value}</dd>
    </div>
  );
}
