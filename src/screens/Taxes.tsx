import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Icon } from '../components/Icon';
import { Sparkline } from '../components/charts';
import { Button, Card, Chip, Empty, GlassMenu, IconButton, Meter, Select, Sheet } from '../components/ui';
import { MerchantLogo } from '../components/MerchantLogo';
import { TransactionRow } from '../components/TransactionRow';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { compactMoney, money, percent, percentDelta, shortDayLabel } from '../lib/format';
import { BigMoney } from '../components/Money';
import { itemVariants, listVariants, spring } from '../lib/motion';
import {
  DEDUCTION_TAGS, GIFT_LIMIT, INCOME_TAGS, PRESUMPTIVE, tagOf,
} from '../lib/tax';
import type { Category, TaxHead, TaxSlice, TaxYear, Transaction } from '../lib/types';
import { PageTitle } from '../components/GlassBack';
import { PHONE, useMediaQuery } from '../lib/media';

const FY_MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];

/** A head worth drawing a year of. One lump in April is a fact about timing,
 *  not a shape, and a sparkline through it says something that isn't true. */
const worthCharting = (monthly: number[]) => monthly.filter((v) => v !== 0).length >= 3;

function Figure({
  label, value, hint, tone = 'flat',
}: { label: string; value: string; hint: string; tone?: 'good' | 'bad' | 'warn' | 'flat' }) {
  return (
    <div className={`figure figure-${tone}`}>
      <span className="figure-label">{label}</span>
      <strong className="figure-value">{value}</strong>
      <span className="figure-hint">{hint}</span>
    </div>
  );
}

function SectionHead({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="section-head">
      <h3>{title}</h3>
      {hint && <span>{hint}</span>}
    </div>
  );
}

/** One head, open or shut. Shut it is a figure; open it is the working —
 *  which categories fed it and who the money actually came from. */
function Head({
  head, share, expanded, onToggle,
}: { head: TaxHead; share: number; expanded: boolean; onToggle: () => void }) {
  const tag = tagOf(head.tag);
  const unfiled = head.tag === '';
  const delta = head.prevTotal > 0 ? percentDelta(head.total, head.prevTotal) : null;

  return (
    <motion.div
      variants={itemVariants}
      className={`tax-head ${expanded ? 'is-open' : ''} ${unfiled ? 'is-unfiled' : ''}`}
    >
      <button className="tax-head-row" onClick={onToggle} type="button">
        <span className="tax-head-glyph" style={{ background: `${tag.color}1f`, color: tag.color }}>
          <Icon name={tag.icon} size={17} />
        </span>
        <span className="tax-head-name">
          <b>{tag.label}</b>
          <em>
            {head.count} {head.count === 1 ? 'transaction' : 'transactions'}
            {head.categories.length > 0 && ` · ${head.categories.length} ${head.categories.length === 1 ? 'category' : 'categories'}`}
          </em>
        </span>
        <span className="tax-head-figures">
          <b>{money(head.total)}</b>
          <em>
            {percent(share * 100)} of the year
            {delta !== null && ` · ${delta > 0 ? '+' : ''}${percent(delta)} on last`}
          </em>
        </span>
        <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={16} />
      </button>

      <Meter value={share} color={tag.color} />

      {expanded && (
        <motion.div
          className="tax-head-body"
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring}
        >
          <p className="tax-head-note">{tag.note}</p>

          {worthCharting(head.monthly) && (
            <div className="tax-head-chart">
              <Sparkline values={head.monthly} height={64} stroke={tag.color} />
              <div className="tax-head-months">
                {FY_MONTHS.map((m) => (
                  <span key={m}>{m}</span>
                ))}
              </div>
            </div>
          )}

          <div className="tax-head-splits">
            {head.categories.length > 0 && (
              <div>
                <h5>Filed under</h5>
                {head.categories.map((c) => (
                  <Line key={c.id || c.label} slice={c} of={head.total} color={tag.color} />
                ))}
              </div>
            )}
            {head.sources.length > 0 && (
              <div>
                <h5>Came from</h5>
                {head.sources.map((s) => (
                  <Line key={s.label} slice={s} of={head.total} color={tag.color} />
                ))}
              </div>
            )}
          </div>
        </motion.div>
      )}
    </motion.div>
  );
}

function Line({ slice, of, color }: { slice: TaxSlice; of: number; color: string }) {
  return (
    <div className="tax-line">
      <span className="tax-line-name">
        {slice.icon && <Icon name={slice.icon} size={14} />}
        {slice.label}
      </span>
      <span className="tax-line-meter">
        <Meter value={of > 0 ? slice.total / of : 0} color={slice.color ?? color} />
      </span>
      <b>{money(slice.total)}</b>
    </div>
  );
}

/** Where the decisions are actually made: every income category, and the head
 *  it answers to. One screen, because filing them one at a time from the
 *  ledger is how a book ends up half-tagged. */
function TagSheet({
  open, onClose, categories, map, onSet,
}: {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  map: Record<string, string>;
  onSet: (categoryId: string, tag: string | null) => void;
}) {
  const [side, setSide] = useState<'income' | 'expense'>('income');
  const tags = side === 'income' ? INCOME_TAGS : DEDUCTION_TAGS;
  const rows = categories.filter((c) => c.kind === side);
  const options = tags.map((t) => ({ value: t.id, label: t.label, hint: t.note, icon: t.icon, color: t.color }));
  const done = rows.filter((c) => map[c.id]).length;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="How each category is filed"
      subtitle={`${done} of ${rows.length} ${side === 'income' ? 'income' : 'expense'} categories filed`}
      width={640}
    >
      <div className="tax-sheet">
        <div className="tax-sheet-tabs">
          <Chip active={side === 'income'} onClick={() => setSide('income')} count={categories.filter((c) => c.kind === 'income').length}>
            Earnings
          </Chip>
          <Chip active={side === 'expense'} onClick={() => setSide('expense')} count={categories.filter((c) => c.kind === 'expense').length}>
            Deductions
          </Chip>
        </div>

        <p className="tax-sheet-note">
          {side === 'income'
            ? 'Nothing here is guessed from a category’s name. Anything left blank shows as unfiled until you decide.'
            : 'Only tag what your return would ask you to prove. Everything else is simply an expense.'}
        </p>

        <div className="tax-sheet-rows">
          {rows.map((c) => (
            <div key={c.id} className="tax-sheet-row">
              <span className="tax-sheet-cat">
                <span className="tax-sheet-dot" style={{ background: c.color }}>
                  <Icon name={c.icon} size={13} />
                </span>
                {c.name}
              </span>
              <Select
                options={options}
                value={map[c.id] ?? null}
                onChange={(next) => onSet(c.id, next)}
                placeholder="Not filed"
                allowClear
                searchable
              />
            </div>
          ))}
          {rows.length === 0 && <Empty art="tags" tone="violet" title="No categories on this side yet" />}
        </div>
      </div>
    </Sheet>
  );
}

export function Taxes({ onOpenTransaction }: { onOpenTransaction: (tx: Transaction) => void }) {
  const { categories, revision, setTaxTag, toast } = useStore();
  const [fy, setFy] = useState<number | null>(null);
  const [years, setYears] = useState<number[]>([]);
  const [data, setData] = useState<TaxYear | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [tagging, setTagging] = useState(false);
  const [lens, setLens] = useState(false);
  const phone = useMediaQuery(PHONE);

  useEffect(() => {
    api
      .taxYears()
      .then((list) => {
        setYears(list);
        setFy((current) => current ?? list[0] ?? null);
      })
      .catch(() => setYears([]));
  }, [revision]);

  useEffect(() => {
    if (fy === null) return;
    let live = true;
    setLoading(true);
    Promise.all([api.taxYear(fy), api.taxMap()])
      .then(([year, tags]) => {
        if (!live) return;
        setData(year);
        setMap(tags);
      })
      .catch(() => live && setData(null))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [fy, revision]);

  const setTag = useCallback(
    (categoryId: string, tag: string | null) => {
      setMap((m) => {
        const next = { ...m };
        if (tag) next[categoryId] = tag;
        else delete next[categoryId];
        return next;
      });
      void setTaxTag(categoryId, tag);
    },
    [setTaxTag],
  );

  const exportYear = async () => {
    if (!data) return;
    try {
      const csv = await api.taxExport(data.fy);
      await navigator.clipboard.writeText(csv);
      toast(`${data.label} copied as CSV. Paste it wherever it needs to go`);
    } catch {
      toast('Could not put that on the clipboard', 'error');
    }
  };

  const heads = data?.heads ?? [];
  const professional = heads.find((h) => h.tag === 'professional');
  const gifts = heads.find((h) => h.tag === 'gift');

  /** What the old regime is sheltering, and what 115BAC would take back.
   *  Still not a tax figure — it is the input to one. */
  const forfeit = useMemo(
    () =>
      (data?.deductions ?? [])
        .filter((d) => tagOf(d.tag).oldRegimeOnly)
        .reduce((sum, d) => sum + d.total, 0),
    [data],
  );
  const sheltered = useMemo(
    () => (data?.deductions ?? []).reduce((sum, d) => sum + d.total, 0),
    [data],
  );

  const step = (delta: number) => {
    if (fy === null) return;
    const next = fy + delta;
    if (years.includes(next) || next === fy) setFy(next);
  };

  const yearNav = (
    <div className="tax-nav">
      <IconButton
        icon="chevron-left"
        label="Previous year"
        onClick={() => step(-1)}
        disabled={fy === null || !years.includes(fy - 1)}
      />
      <span className="tax-nav-year">
        <b>{data?.label ?? '—'}</b>
        <em>{data?.assessment ?? ''}</em>
      </span>
      <IconButton
        icon="chevron-right"
        label="Next year"
        onClick={() => step(1)}
        disabled={fy === null || !years.includes(fy + 1)}
      />
    </div>
  );

  return (
    <div className="screen tax-screen">
      <header className="screen-head">
        <div>
          <PageTitle>Taxes</PageTitle>
          <p>
            Every rupee that came in, sorted the way a return asks, and nothing about
            what it costs. flow will not guess a liability.
          </p>
        </div>
        {phone ? (
          /* Filing and the CSV are the ⋯'s, as a page's other actions are
             on the phone, rather than a row of buttons on the summary. */
          data && (
            <div className="head-actions">
              <GlassMenu
                label="Tax actions"
                items={[
                  { icon: 'tags', label: 'File categories', onClick: () => setTagging(true) },
                  { icon: 'copy', label: 'Copy as CSV', onClick: exportYear },
                ]}
              />
            </div>
          )
        ) : (
          yearNav
        )}
      </header>
      {/* On the phone, just under the pinned head: in it, the glass bar
          would blur it. */}
      {phone && <div className="head-below">{yearNav}</div>}

      {!loading && data && data.income === 0 && data.unclassifiedCount === 0 ? (
        <Empty
          screen
          art="taxes"
          title={`Nothing came in during ${data.label}`}
          body="Income for this year appears here, grouped by head."
        />
      ) : phone ? (
        data && (
          <PhoneYear
            data={data}
            heads={heads}
            open={open}
            setOpen={setOpen}
            sheltered={sheltered}
            forfeit={forfeit}
            lens={lens}
            setLens={setLens}
            professional={professional}
            gifts={gifts}
            onFile={() => setTagging(true)}
            onOpenTransaction={onOpenTransaction}
          />
        )
      ) : (
        data && (
          <>
            <Card className="tax-summary" padded={false}>
              <div className="tax-summary-lead">
                <div>
                  <span className="figure-label">Earned · {data.label}</span>
                  <strong className="tax-total">{money(data.income)}</strong>
                  <p className="tax-summary-sub">
                    1 April {data.fy} to 31 March {data.fy + 1}
                    {!data.closed && ' · a running total, the year is still open'}
                    {data.prevIncome > 0 &&
                      ` · ${percentDelta(data.income, data.prevIncome)! > 0 ? 'up' : 'down'} ${percent(Math.abs(percentDelta(data.income, data.prevIncome)!))} on FY ${data.fy - 1}-${String((data.fy) % 100).padStart(2, '0')}`}
                  </p>
                </div>
                <div className="tax-summary-actions">
                  <Button icon="tags" onClick={() => setTagging(true)}>
                    File categories
                  </Button>
                  <Button icon="copy" onClick={exportYear}>
                    Copy as CSV
                  </Button>
                </div>
              </div>

              <div className="figure-row">
                <Figure
                  label="Filed"
                  value={money(data.classified)}
                  hint={`${data.heads.filter((h) => h.tag).length} heads`}
                  tone="good"
                />
                <Figure
                  label="Not yet filed"
                  value={money(data.unclassified)}
                  hint={
                    data.unclassified === 0
                      ? 'every rupee has a head'
                      : `${data.unclassifiedCount} transactions · ${data.untaggedCategories} categories to decide`
                  }
                  tone={data.unclassified === 0 ? 'good' : 'warn'}
                />
                <Figure
                  label="Sheltered"
                  value={money(sheltered)}
                  hint={
                    sheltered === 0
                      ? 'nothing tagged on the deduction side'
                      : `${money(forfeit)} of it is old-regime only`
                  }
                />
              </div>
            </Card>

            {data.unclassified > 0 && (
              <Card className="tax-alert">
                <div className="tax-alert-head">
                  <Icon name="circle-dashed" size={18} />
                  <div>
                    <b>{money(data.unclassified)} has no head yet</b>
                    <span>
                      Every figure on this page is incomplete until this is empty.
                      Tagging a category files everything under it at once.
                    </span>
                  </div>
                  <Button tone="primary" icon="tags" onClick={() => setTagging(true)}>
                    File them
                  </Button>
                </div>
              </Card>
            )}

            <SectionHead
              title="What came in"
              hint={`${heads.length} ${heads.length === 1 ? 'head' : 'heads'} · open one for the working`}
            />
            <Card padded={false}>
              <motion.div variants={listVariants} initial="initial" animate="animate">
                {heads.map((head) => (
                  <Head
                    key={head.tag || 'unfiled'}
                    head={head}
                    share={data.income > 0 ? head.total / data.income : 0}
                    expanded={open === (head.tag || 'unfiled')}
                    onToggle={() =>
                      setOpen(open === (head.tag || 'unfiled') ? null : head.tag || 'unfiled')
                    }
                  />
                ))}
              </motion.div>
            </Card>

            {professional && professional.total > 0 && (
              <Card className="tax-limit">
                <SectionHead
                  title="Presumptive ceiling"
                  hint="44ADA · gross receipts, not profit"
                />
                <div className="tax-limit-body">
                  <strong>{money(professional.total)}</strong>
                  <Meter
                    value={professional.total / PRESUMPTIVE['44ADA'].base}
                    color={tagOf('professional').color}
                  />
                  <p>
                    {compactMoney(PRESUMPTIVE['44ADA'].base - professional.total)} of headroom
                    under the ₹50 lakh limit, or {compactMoney(PRESUMPTIVE['44ADA'].extended - professional.total)}{' '}
                    if cash receipts stayed within 5% of the total. Past either,
                    presumptive filing is no longer available.
                  </p>
                </div>
              </Card>
            )}

            {gifts && gifts.total > 0 && (
              <Card className="tax-limit">
                <SectionHead title="Gifts received" hint="s.56(2)(x)" />
                <div className="tax-limit-body">
                  <strong>{money(gifts.total)}</strong>
                  <Meter
                    value={gifts.total / GIFT_LIMIT}
                    color={gifts.total > GIFT_LIMIT ? 'var(--red)' : tagOf('gift').color}
                  />
                  <p>
                    {gifts.total > GIFT_LIMIT
                      ? 'Past ₹50,000 for the year, so the whole amount is taxable, not just the excess. Gifts from close relatives, or received on your marriage, are exempt and belong elsewhere.'
                      : `${money(GIFT_LIMIT - gifts.total)} before the year’s aggregate crosses ₹50,000, at which point the whole of it becomes taxable rather than the excess.`}
                  </p>
                </div>
              </Card>
            )}

            {data.interest.length > 0 && (
              <>
                <SectionHead
                  title="Interest, by account"
                  hint="matches how AIS reports it"
                />
                <Card padded={false}>
                  {data.interest.map((row) => (
                    <div key={row.id} className="tax-line tax-line-pad">
                      <span className="tax-line-name">
                        {row.icon && <Icon name={row.icon} size={14} />}
                        {row.label}
                      </span>
                      <span className="tax-line-meter">
                        <Meter
                          value={row.total / Math.max(...data.interest.map((i) => i.total))}
                          color={row.color ?? tagOf('interest').color}
                        />
                      </span>
                      <b>{money(row.total)}</b>
                    </div>
                  ))}
                </Card>
              </>
            )}

            <SectionHead
              title="Advance tax"
              hint="income received by each due date"
            />
            <Card padded={false}>
              <div className="tax-quarters">
                {data.quarters.map((q) => (
                  <div key={q.dueOn} className={`tax-quarter ${q.past ? 'is-past' : ''}`}>
                    <span className="tax-quarter-share">{q.share}%</span>
                    <b>{money(q.income)}</b>
                    <em>
                      {q.label} · {shortDayLabel(q.dueOn)}
                      {q.past ? '' : ' · ahead'}
                    </em>
                  </div>
                ))}
              </div>
            </Card>

            {data.deductions.length > 0 && (
              <>
                <SectionHead
                  title="What you are sheltering"
                  hint={
                    lens
                      ? 'The new regime takes back everything marked'
                      : `${money(forfeit)} of it exists only under the old regime`
                  }
                />
                <Card padded={false}>
                  <div className="tax-lens">
                    <Chip active={lens} onClick={() => setLens(!lens)}>
                      Show what the new regime takes back
                    </Chip>
                  </div>
                  {data.deductions.map((d) => {
                    const tag = tagOf(d.tag);
                    const lost = lens && tag.oldRegimeOnly;
                    return (
                      <div key={d.tag} className={`tax-line tax-line-pad ${lost ? 'is-lost' : ''}`}>
                        <span className="tax-line-name">
                          <Icon name={tag.icon} size={14} />
                          {tag.label}
                          {lost && <em className="tax-lost-flag">forfeited</em>}
                        </span>
                        <span className="tax-line-meter">
                          <Meter value={sheltered > 0 ? d.total / sheltered : 0} color={tag.color} />
                        </span>
                        <b>{money(d.total)}</b>
                      </div>
                    );
                  })}
                </Card>
              </>
            )}

            {data.unfiled.length > 0 && (
              <>
                <SectionHead
                  title="Waiting on a decision"
                  hint={`${data.unclassifiedCount} transactions${data.unfiled.length < data.unclassifiedCount ? ` · newest ${data.unfiled.length}` : ''}`}
                />
                <Card padded={false}>
                  {data.unfiled.map((tx) => (
                    <TransactionRow key={tx.id} tx={tx} onClick={() => onOpenTransaction(tx)} showDate={shortDayLabel(tx.occurredAt)} />
                  ))}
                </Card>
              </>
            )}

            <p className="tax-footnote">
              Your ledger, grouped the way a return asks its questions. This is not a
              tax computation, and it is not advice.
            </p>
          </>
        )
      )}

      <TagSheet
        open={tagging}
        onClose={() => setTagging(false)}
        categories={categories}
        map={map}
        onSet={setTag}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ phone */

/**
 * The year on a phone. One card says what came in and how much of it is
 * filed, as a bar of the two; everything under it is set like the ledger,
 * each part of the return a band held at the top and its lines rows set
 * like postings, the figure where a posting's amount sits. A head opens in
 * place to show its working.
 */
function PhoneYear({
  data, heads, open, setOpen, sheltered, forfeit, lens, setLens, professional, gifts, onFile,
  onOpenTransaction,
}: {
  data: TaxYear;
  heads: TaxHead[];
  open: string | null;
  setOpen: (key: string | null) => void;
  sheltered: number;
  forfeit: number;
  lens: boolean;
  setLens: (on: boolean) => void;
  professional?: TaxHead;
  gifts?: TaxHead;
  onFile: () => void;
  onOpenTransaction: (tx: Transaction) => void;
}) {
  const delta = data.prevIncome > 0 ? percentDelta(data.income, data.prevIncome) : null;
  const filedShare = data.income > 0 ? data.classified / data.income : 0;
  const filedHeads = data.heads.filter((h) => h.tag).length;
  const prevLabel = `FY ${data.fy - 1}-${String(data.fy % 100).padStart(2, '0')}`;
  const interestTop = Math.max(1, ...data.interest.map((i) => i.total));

  return (
    <>
      <Card className="tax-hero">
        <span className="tax-hero-label">Earned · {data.label}</span>
        <BigMoney value={data.income} className="tax-hero-total" />
        <p className="tax-hero-sub">
          {data.closed ? '1 April to 31 March' : 'Running total, the year is still open'}
          {delta !== null && (
            <>
              {' · '}
              <b className={delta >= 0 ? 'is-up' : 'is-down'}>
                {delta >= 0 ? 'up' : 'down'} {percent(Math.abs(delta))}
              </b>{' '}
              on {prevLabel}
            </>
          )}
        </p>

        <div className="tax-hero-bar" aria-hidden>
          <motion.i
            className="is-filed"
            initial={{ flexGrow: 0 }}
            animate={{ flexGrow: Math.max(filedShare, 0.0001) }}
            transition={spring}
          />
          {data.unclassified > 0 && (
            <motion.i
              className="is-unfiled"
              initial={{ flexGrow: 0 }}
              animate={{ flexGrow: 1 - filedShare }}
              transition={spring}
            />
          )}
        </div>
        <div className="tax-hero-keys">
          <span>
            <em><i className="is-filed" />Filed</em>
            <b>{money(data.classified)}</b>
            <small>{filedHeads} {filedHeads === 1 ? 'head' : 'heads'}</small>
          </span>
          <span>
            <em><i className="is-unfiled" />Not yet filed</em>
            <b className={data.unclassified > 0 ? 'is-warn' : ''}>{money(data.unclassified)}</b>
            <small>
              {data.unclassified === 0
                ? 'every rupee has a head'
                : `${data.unclassifiedCount} ${data.unclassifiedCount === 1 ? 'transaction' : 'transactions'}`}
            </small>
          </span>
        </div>

        {data.unclassified > 0 && (
          <button type="button" className="tax-hero-cta" onClick={onFile}>
            <span className="tax-hero-cta-glyph"><Icon name="tags" size={16} /></span>
            <span className="tax-hero-cta-text">
              <b>
                File {data.untaggedCategories}{' '}
                {data.untaggedCategories === 1 ? 'category' : 'categories'}
              </b>
              <em>Every figure here is short until this is done</em>
            </span>
            <Icon name="chevron-right" size={16} />
          </button>
        )}
      </Card>

      <Card padded={false} className="ledger tax-ledger">
        <section className="day-group">
          <header className="day-head">
            <span>What came in</span>
            <span className="day-net">{heads.length} {heads.length === 1 ? 'head' : 'heads'}</span>
          </header>
          <motion.div className="tx-list" variants={listVariants} initial="initial" animate="animate">
            {heads.map((head) => {
              const key = head.tag || 'unfiled';
              return (
                <PhoneHead
                  key={key}
                  head={head}
                  share={data.income > 0 ? head.total / data.income : 0}
                  expanded={open === key}
                  onToggle={() => setOpen(open === key ? null : key)}
                />
              );
            })}
          </motion.div>
        </section>

        {((professional && professional.total > 0) || (gifts && gifts.total > 0)) && (
          <section className="day-group">
            <header className="day-head">
              <span>Limits</span>
              <span className="day-net">reference lines, not verdicts</span>
            </header>
            <div className="tx-list">
              {professional && professional.total > 0 && (
                <div className="tax-limit-row">
                  <div className="tax-limit-top">
                    <span>
                      <b>Presumptive ceiling</b>
                      <em>44ADA · gross receipts</em>
                    </span>
                    <strong>{money(professional.total)}</strong>
                  </div>
                  <Meter
                    value={professional.total / PRESUMPTIVE['44ADA'].base}
                    color={tagOf('professional').color}
                  />
                  <p>
                    {compactMoney(PRESUMPTIVE['44ADA'].base - professional.total)} of headroom
                    under ₹50 lakh, or{' '}
                    {compactMoney(PRESUMPTIVE['44ADA'].extended - professional.total)} if cash
                    receipts stayed within 5% of the total.
                  </p>
                </div>
              )}
              {gifts && gifts.total > 0 && (
                <div className="tax-limit-row">
                  <div className="tax-limit-top">
                    <span>
                      <b>Gifts received</b>
                      <em>s.56(2)(x) · ₹50,000 a year</em>
                    </span>
                    <strong className={gifts.total > GIFT_LIMIT ? 'is-down' : ''}>{money(gifts.total)}</strong>
                  </div>
                  <Meter
                    value={gifts.total / GIFT_LIMIT}
                    color={gifts.total > GIFT_LIMIT ? 'var(--red)' : tagOf('gift').color}
                  />
                  <p>
                    {gifts.total > GIFT_LIMIT
                      ? 'Past ₹50,000, so the whole amount is taxable, not just the excess. Gifts from close relatives are exempt.'
                      : `${money(GIFT_LIMIT - gifts.total)} before the year crosses ₹50,000, when the whole of it becomes taxable.`}
                  </p>
                </div>
              )}
            </div>
          </section>
        )}

        {data.interest.length > 0 && (
          <section className="day-group">
            <header className="day-head">
              <span>Interest</span>
              <span className="day-net">by account, as AIS has it</span>
            </header>
            <div className="tx-list">
              {data.interest.map((row) => (
                <div key={row.id} className="tx-row tax-ledger-row is-static">
                  <MerchantLogo
                    merchant={null}
                    icon={row.icon ?? 'landmark'}
                    tint={row.color ?? tagOf('interest').color}
                  />
                  <span className="tx-main">
                    <span className="tx-title">{row.label}</span>
                    <span className="tax-row-meter">
                      <Meter value={row.total / interestTop} color={row.color ?? tagOf('interest').color} />
                    </span>
                  </span>
                  <span className="tx-right">
                    <span className="amount">{money(row.total)}</span>
                    <span className="tx-time">
                      {row.count} {row.count === 1 ? 'credit' : 'credits'}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="day-group">
          <header className="day-head">
            <span>Advance tax</span>
            <span className="day-net">income in by each date</span>
          </header>
          <div className="tx-list">
            {data.quarters.map((q) => (
              <div key={q.dueOn} className={`tx-row tax-ledger-row is-static tax-quarter-row ${q.past ? 'is-past' : ''}`}>
                <span className="tax-quarter-badge">{q.share}%</span>
                <span className="tx-main">
                  <span className="tx-title">{shortDayLabel(q.dueOn)}</span>
                  <span className="tx-sub">
                    {q.label} · {q.past ? 'passed' : 'ahead'}
                  </span>
                </span>
                <span className="tx-right">
                  <span className="amount">{money(q.income)}</span>
                  {q.past && <Icon name="check" size={14} />}
                </span>
              </div>
            ))}
          </div>
        </section>

        {data.deductions.length > 0 && (
          <section className="day-group">
            <header className="day-head">
              <span>Sheltered</span>
              <span className="day-net">{money(sheltered)}</span>
            </header>
            <div className="tx-list">
              <div className="tax-lens">
                <Chip active={lens} onClick={() => setLens(!lens)}>
                  What the new regime takes back
                </Chip>
                {forfeit > 0 && <em>{money(forfeit)} is old-regime only</em>}
              </div>
              {data.deductions.map((d) => {
                const tag = tagOf(d.tag);
                const lost = lens && tag.oldRegimeOnly;
                return (
                  <div key={d.tag} className={`tx-row tax-ledger-row is-static ${lost ? 'is-lost' : ''}`}>
                    <MerchantLogo merchant={null} icon={tag.icon} tint={tag.color} />
                    <span className="tx-main">
                      <span className="tx-title">{tag.label}</span>
                      <span className="tx-sub">
                        {lost ? 'forfeited under the new regime' : tag.oldRegimeOnly ? 'old regime only' : 'either regime'}
                      </span>
                    </span>
                    <span className="tx-right">
                      <span className="amount">{money(d.total)}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {data.unfiled.length > 0 && (
          <section className="day-group">
            <header className="day-head">
              <span>Waiting on a decision</span>
              <span className="day-net">
                {data.unfiled.length < data.unclassifiedCount
                  ? `newest ${data.unfiled.length} of ${data.unclassifiedCount}`
                  : `${data.unclassifiedCount}`}
              </span>
            </header>
            <div className="tx-list">
              {data.unfiled.map((tx) => (
                <TransactionRow
                  key={tx.id}
                  tx={tx}
                  onClick={() => onOpenTransaction(tx)}
                  showDate={shortDayLabel(tx.occurredAt)}
                />
              ))}
            </div>
          </section>
        )}
      </Card>

      <p className="tax-footnote">
        Your ledger, grouped the way a return asks its questions. This is not a tax
        computation, and it is not advice.
      </p>
    </>
  );
}

/** One head on the phone: a row set like a posting, opening in place. */
function PhoneHead({
  head, share, expanded, onToggle,
}: { head: TaxHead; share: number; expanded: boolean; onToggle: () => void }) {
  const tag = tagOf(head.tag);
  const unfiled = head.tag === '';
  const delta = head.prevTotal > 0 ? percentDelta(head.total, head.prevTotal) : null;

  return (
    <motion.div variants={itemVariants} className={`tax-phone-head ${expanded ? 'is-open' : ''}`}>
      <button type="button" className="tx-row tax-ledger-row" onClick={onToggle} aria-expanded={expanded}>
        <MerchantLogo merchant={null} icon={tag.icon} tint={unfiled ? 'var(--amber)' : tag.color} />
        <span className="tx-main">
          <span className="tx-title">{tag.label}</span>
          <span className="tx-sub">
            {head.count} {head.count === 1 ? 'transaction' : 'transactions'} · {percent(share * 100)}
          </span>
        </span>
        <span className="tx-right">
          <span className={`amount ${unfiled ? 'is-warn' : ''}`}>{money(head.total)}</span>
          {delta !== null && (
            <span className="tx-time">
              {delta > 0 ? '+' : ''}{percent(delta)} on last
            </span>
          )}
        </span>
        <motion.span className="tax-head-caret" animate={{ rotate: expanded ? 90 : 0 }} transition={spring}>
          <Icon name="chevron-right" size={15} />
        </motion.span>
      </button>

      {expanded && (
        <motion.div
          className="tax-phone-body"
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring}
        >
          <p className="tax-head-note">{tag.note}</p>
          {worthCharting(head.monthly) && (
            <div className="tax-head-chart">
              <Sparkline values={head.monthly} height={56} stroke={tag.color} />
              <div className="tax-head-months">
                {FY_MONTHS.map((m, i) => (
                  <span key={m}>{i % 3 === 0 ? m : ''}</span>
                ))}
              </div>
            </div>
          )}
          {head.categories.length > 0 && (
            <div className="tax-phone-split">
              <h5>Filed under</h5>
              {head.categories.map((c) => (
                <Line key={c.id || c.label} slice={c} of={head.total} color={tag.color} />
              ))}
            </div>
          )}
          {head.sources.length > 0 && (
            <div className="tax-phone-split">
              <h5>Came from</h5>
              {head.sources.map((src) => (
                <Line key={src.label} slice={src} of={head.total} color={tag.color} />
              ))}
            </div>
          )}
        </motion.div>
      )}
    </motion.div>
  );
}
