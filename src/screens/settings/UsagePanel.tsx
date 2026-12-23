import { useEffect, useMemo, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { SpendBars } from '../../components/charts';
import { Button, Card, CardHead, Meter, Segmented } from '../../components/ui';
import { api } from '../../lib/api';
import {
  compactCount, dollars, monthKey, monthLabel, shiftMonth, shortDayLabel, shortMonthLabel, toLocalInput,
} from '../../lib/format';
import { useStore } from '../../lib/store';
import type { ClaudeUsageRow } from '../../lib/types';

type Period = 'month' | 'last' | 'all';

const BILLING = 'https://platform.claude.com/spending/billing';

const SOURCE: Record<ClaudeUsageRow['source'], string> = {
  ask: 'Ask',
  statement: 'Statements',
  capture: 'Inbox and share sheet',
  island: 'Voice, Watch and Back Tap',
  email: 'Email receipts',
};

/** `claude-opus-5-5` as "Opus 5.5". */
function modelName(id: string) {
  const [family, ...version] = id.replace(/^claude-/, '').split('-');
  return `${family[0]?.toUpperCase() ?? ''}${family.slice(1)} ${version.join('.')}`.trim();
}

const plural = (n: number, one: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;
const sum = (rows: ClaudeUsageRow[], of: (r: ClaudeUsageRow) => number) => rows.reduce((t, r) => t + of(r), 0);
const tokens = (r: ClaudeUsageRow) => r.input + r.cacheWrite + r.cacheRead + r.output;

/** Rows gathered under a name, dearest first. */
function grouped(rows: ClaudeUsageRow[], nameOf: (r: ClaudeUsageRow) => string) {
  const by = new Map<string, ClaudeUsageRow[]>();
  for (const r of rows) by.set(nameOf(r), [...(by.get(nameOf(r)) ?? []), r]);
  return [...by]
    .map(([name, of]) => ({
      name,
      cost: sum(of, (r) => r.cost),
      requests: sum(of, (r) => r.requests),
      unpriced: sum(of, (r) => r.unpriced),
      tokens: sum(of, tokens),
    }))
    .sort((a, b) => b.cost - a.cost || b.tokens - a.tokens);
}

/** Every day of a month so far, or every month since the first, with a bar
 *  for the ones where nothing was asked too. */
function bars(rows: ClaudeUsageRow[], month: string | null) {
  const cost = new Map<string, number>();
  for (const r of rows) {
    const bucket = month ? r.day : r.day.slice(0, 7);
    cost.set(bucket, (cost.get(bucket) ?? 0) + r.cost);
  }
  const buckets: string[] = [];
  if (month) {
    const [y, m] = month.split('-').map(Number);
    const days = month === monthKey() ? new Date().getDate() : new Date(y, m, 0).getDate();
    for (let d = 1; d <= days; d++) buckets.push(`${month}-${String(d).padStart(2, '0')}`);
  } else if (rows.length) {
    for (let k = rows[0].day.slice(0, 7); k <= monthKey(); k = shiftMonth(k, 1)) buckets.push(k);
  }
  return buckets.map((bucket) => ({ bucket, value: cost.get(bucket) ?? 0 }));
}

/**
 * What Claude has cost: every request flow makes is counted as it is made
 * (`usage.rs`), on this device and the ones that share its book.
 */
export function UsagePanel() {
  const { revision, toast } = useStore();
  const [all, setAll] = useState<ClaudeUsageRow[] | null>(null);
  const [period, setPeriod] = useState<Period>('month');
  useEffect(() => {
    api.claudeUsage().then(setAll).catch((err) => toast(err instanceof Error ? err.message : String(err), 'error'));
  }, [revision, toast]);

  const month = period === 'all' ? null : period === 'month' ? monthKey() : shiftMonth(monthKey(), -1);
  const rows = useMemo(
    () => (all ?? []).filter((r) => month === null || r.day.startsWith(month)),
    [all, month],
  );
  if (!all) return null;

  const billing = (
    <Button icon="arrow-up-right" onClick={() => void openUrl(BILLING)}>Open Console billing</Button>
  );
  if (all.length === 0) {
    return (
      <Card>
        <CardHead title="Nothing counted yet" />
        <p className="setting-foot">
          The next time flow asks Claude anything, what it used and what it cost will show here. Requests
          made before this was added weren&rsquo;t counted; the Claude Console has those, and the
          credit you have left.
        </p>
        <div className="setting-cta">{billing}</div>
      </Card>
    );
  }

  const cost = sum(rows, (r) => r.cost);
  const requests = sum(rows, (r) => r.requests);
  const unpriced = sum(rows, (r) => r.unpriced);
  const partial = sum(rows, (r) => r.partial);
  const points = bars(rows, month);
  const first = all[0].day;
  const today = toLocalInput().slice(0, 10);
  const kinds = [
    { name: 'Sent', hint: 'Your questions, files and flow’s instructions', n: sum(rows, (r) => r.input) },
    { name: 'Saved to the cache', hint: 'Kept a few minutes, so the next request costs less', n: sum(rows, (r) => r.cacheWrite) },
    { name: 'Read from the cache', hint: 'Sent again at a fraction of the price', n: sum(rows, (r) => r.cacheRead) },
    { name: 'Written by Claude', hint: 'Answers, and the thinking before them', n: sum(rows, (r) => r.output) },
  ];

  const split = (list: ReturnType<typeof grouped>) => (
    <div className="usage-list">
      {list.map((g) => (
        <div key={g.name} className="usage-row">
          <strong>{g.name}</strong>
          <strong>{g.unpriced === g.requests ? 'No price' : dollars(g.cost)}</strong>
          <small>{plural(g.requests, 'request')}</small>
          <small>{compactCount(g.tokens)} tokens</small>
          <Meter value={cost ? g.cost / cost : 0} color="#d97757" />
        </div>
      ))}
    </div>
  );

  return (
    <>
      <div className="usage-period">
        <Segmented<Period>
          name="usage-period"
          value={period}
          onChange={setPeriod}
          options={[
            { value: 'month', label: 'This month' },
            { value: 'last', label: 'Last month' },
            { value: 'all', label: 'All time' },
          ]}
        />
      </div>

      <Card>
        <div className="usage-total">{dollars(cost)}</div>
        <p className="usage-sub">
          {plural(requests, 'request')} · {compactCount(sum(rows, tokens))} tokens
          {first > `${month ?? ''}-01` && ` · counted since ${shortDayLabel(first)}`}
        </p>
        {rows.length > 0 && (
          <SpendBars
            points={points}
            height={150}
            color="#d97757"
            figure={dollars}
            axis={dollars}
            labelOf={(b) => (month ? shortDayLabel(b) : monthLabel(b))}
            tickOf={(b) => {
              if (!month) return shortMonthLabel(b);
              const d = Number(b.slice(8));
              return d === 1 || d % 5 === 0 ? String(d) : '';
            }}
            openLast={month === null || points[points.length - 1]?.bucket === today}
          />
        )}
      </Card>

      {rows.length > 0 && (
        <>
          <Card>
            <CardHead title="By model" />
            {split(grouped(rows, (r) => modelName(r.model)))}
          </Card>
          <Card>
            <CardHead title="By use" />
            {split(grouped(rows, (r) => SOURCE[r.source] ?? r.source))}
          </Card>
          <Card>
            <CardHead title="Tokens" />
            <div className="usage-list">
              {kinds.map((k) => (
                <div key={k.name} className="usage-row">
                  <strong>{k.name}</strong>
                  <strong>{compactCount(k.n)}</strong>
                  <small>{k.hint}</small>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}

      <Card>
        <CardHead title="Your credit" hint="Kept by Anthropic, not by flow" />
        <p className="setting-foot">
          These figures are flow&rsquo;s own count at Anthropic&rsquo;s list prices, before tax. They leave out
          anything else that uses the same account, and requests made before {shortDayLabel(first)}. The
          Claude Console has the bill and the credit you have left.
          {partial > 0 && ` ${plural(partial, 'request')} here ended early, so what Claude wrote in ${partial === 1 ? 'it' : 'them'} is undercounted.`}
          {unpriced > 0 && ` ${plural(unpriced, 'request')} went to a model flow has no price for, and ${unpriced === 1 ? 'isn’t' : 'aren’t'} in the total.`}
        </p>
        <div className="setting-cta">{billing}</div>
      </Card>
    </>
  );
}
