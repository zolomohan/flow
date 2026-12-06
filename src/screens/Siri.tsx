import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Icon, SiriMark } from '../components/Icon';
import { Button, Card, Empty, GlassAction, Sheet, Switch } from '../components/ui';
import { MerchantLogo } from '../components/MerchantLogo';
import { TransactionRow } from '../components/TransactionRow';
import { TransactionSheet } from '../components/TransactionSheet';
import { pendingTransaction } from '../lib/pending';
import { CAPTURE_AUTO, useStore } from '../lib/store';
import { itemVariants, listVariants, spring } from '../lib/motion';
import { dayKey, dayLabel, money, timeLabel } from '../lib/format';
import type { Capture, TransactionInput } from '../lib/types';
import { PageTitle } from '../components/GlassBack';
import { PHONE, useMediaQuery } from '../lib/media';
import { setCaptureReviewOpen, useCaptureReviewOpen } from '../lib/captureReview';


/** What a missing field is called where a person can read it. */
const MISSING: Record<string, string> = {
  amount: 'no figure',
  account: 'no account',
  destination: 'no destination',
  category: 'no category',
  reading: 'Claude is reading it',
  confirm: 'your check',
  "not sure it's a transaction": 'your check: Claude didn\'t see a payment',
};

/**
 * Everything said out loud, in two halves.
 *
 * **Waiting** is what the book refused to guess at: an amount it could not
 * read, or an account nobody marked, which is the one thing it will not
 * invent. A capture that resolved cleanly never lands here — it is already in
 * the ledger, because a sentence you have to come back to the Mac to approve
 * is not much better than writing it down yourself.
 *
 * **History** is everything that did go in. Each row keeps the words beside
 * what they became, and reads the figures off the posting rather than off
 * what was heard — correct the transaction and the record of it follows.
 */
export function Siri({
  onOpenTransaction, embedded,
}: {
  onOpenTransaction?: (id: string) => void;
  /** Inside Settings' own page, which has the title and the way back. */
  embedded?: boolean;
}) {
  const {
    captures, captureHistory, lastCaptureSync, syncCaptures, settings, saveSetting,
    accounts, categories, postCapture, setDiscussCapture,
  } = useStore();
  // The capture open in the transaction sheet, by id: the list refreshes
  // under the sheet on every sync, and a copy would go stale in place.
  const [reviewing, setReviewing] = useState<string | null>(null);
  const reviewed = captures.find((c) => c.id === reviewing) ?? null;
  const auto = settings[CAPTURE_AUTO] !== '0';
  const [checking, setChecking] = useState(false);
  const phone = useMediaQuery(PHONE);

  const check = async () => {
    setChecking(true);
    try {
      await syncCaptures();
    } finally {
      setChecking(false);
    }
  };

  const tools = (
    <>
      <span className="inbox-auto" title="When Claude is sure, log it without asking">
        <Switch on={auto} onChange={(on) => saveSetting(CAPTURE_AUTO, on ? '1' : '0')} label="Auto-log" size="md" />
      </span>
      <Button tone="secondary" icon="refresh-cw" onClick={check} disabled={checking}>
        {checking ? 'Checking…' : 'Check again'}
      </Button>
    </>
  );

  return (
    <div className={embedded ? 'captures-embedded' : 'screen has-fold'}>
      {embedded ? null : (
      <header className="screen-head">
        <div>
          <PageTitle>Inbox</PageTitle>
          <p>What Siri, Shortcuts and the share sheet sent in. Fill in what Claude could not.</p>
        </div>
        {phone ? (
          <div className="head-actions">
            <GlassAction
              icon="refresh-cw"
              symbol="arrow.clockwise"
              label={checking ? 'Checking…' : 'Check again'}
              disabled={checking}
              onClick={() => void check()}
            />
          </div>
        ) : (
          <div className="head-actions">{tools}</div>
        )}
      </header>
      )}
      {/* On the phone the switch is a row of its own under the head, said in
          words, as a setting is; checking again is the ⋯'s one item. */}
      {phone && (
        <Card className="inbox-auto-card">
          <span className="inbox-auto-glyph"><Icon name="sparkles" size={17} /></span>
          <div className="inbox-auto-text">
            <strong>Auto-log</strong>
            <span>
              {auto
                ? 'When Claude is sure, it goes straight to the ledger.'
                : 'Everything waits here for you to confirm.'}
            </span>
          </div>
          <Switch
            size="lg"
            ariaLabel="Auto-log"
            on={auto}
            onChange={(on) => saveSetting(CAPTURE_AUTO, on ? '1' : '0')}
          />
        </Card>
      )}
      {embedded && (
        <Button tone="secondary" icon="refresh-cw" onClick={check} disabled={checking} className="captures-check">
          {checking ? 'Checking…' : 'Check for new captures'}
        </Button>
      )}

      {captures.length === 0 ? (
        <Empty
          screen
          art="inbox"
          tone="green"
          title="Nothing waiting"
          body={
            lastCaptureSync
              ? 'Everything you have said so far is in your ledger.'
              : 'Point a Shortcut at the drop file, then dictate a transaction.'
          }
        />
      ) : (
        // By the day they came in, each a card of rows like the ledger's.
        // A row opens the transaction sheet on what Claude read, and saving
        // there is what puts it in the book.
        byDay(captures).map((day) => (
          <section key={day.key} className="account-group">
            <h2 className="group-title">
              {dayLabel(day.key)}
              <span>{day.items.length} waiting</span>
            </h2>
            <Card padded={false} className="capture-card">
              <div className="tx-list capture-list">
                {day.items.map((capture) => (
                  <CaptureRow
                    key={capture.id}
                    capture={capture}
                    // On the phone a capture is talked over with Claude
                    // first; the form is a tap away from there (Manual).
                    onOpen={() => (phone ? setDiscussCapture(capture.id) : setReviewing(capture.id))}
                  />
                ))}
              </div>
            </Card>
          </section>
        ))
      )}

      <TransactionSheet
        open={!!reviewed}
        onClose={() => setReviewing(null)}
        editing={reviewed ? pendingTransaction(captureInput(reviewed), accounts, categories) : null}
        notice={reviewed?.problem ?? reviewed?.review ?? null}
        onSubmit={(input) => {
          if (!reviewed) return;
          const id = reviewed.id;
          setReviewing(null);
          void postCapture(id, {
            ...input,
            id: null,
            splits: input.splits?.map((x) => ({ ...x, id: null })),
            shares: input.shares?.map((x) => ({ ...x, id: null })),
          }).catch(() => {
            /* the store has already said what went wrong */
          });
        }}
      />

      {/* Everything that did land, folded away at the foot of the screen. A
          tab made the two halves equals, which they are not: what is waiting
          is work, and what went in is a record you look up. */}
      <History
        rows={captureHistory}
        onOpenTransaction={onOpenTransaction}
        // Only when something above it is not already claiming the space. An
        // empty state fills the screen on its own, and a spacer growing
        // beside it splits the room between them — which reads as the words
        // sitting too high rather than as the fold sitting too low.
        spacer={captures.length > 0}
      />
    </div>
  );
}

/** Captures in day groups, newest day first, keeping their order within it. */
function byDay(list: Capture[]) {
  const days: { key: string; items: Capture[] }[] = [];
  for (const capture of list) {
    const key = dayKey(capture.capturedAt);
    const last = days[days.length - 1];
    if (last && last.key === key) last.items.push(capture);
    else days.push({ key, items: [capture] });
  }
  return days;
}

/**
 * What was said, and what it became.
 *
 * The words lead each row rather than the figures: the ledger already lists
 * the postings, and the only thing this view can tell you that the ledger
 * cannot is which sentence turned into which line — and whether it heard you
 * right.
 */
function History({
  rows,
  onOpenTransaction,
  spacer = true,
}: {
  rows: Capture[];
  onOpenTransaction?: (id: string) => void;
  /** Whether the fold has to push itself to the foot of the screen. */
  spacer?: boolean;
}) {
  // Held by id rather than by value: the list refreshes under the sheet on
  // every sync, and a copy taken when it opened would go stale in place.
  const [showing, setShowing] = useState<string | null>(null);
  const capture = rows.find((r) => r.id === showing) ?? null;

  const [open, setOpen] = useState(false);
  // Nothing said yet is not worth a fold saying so — the screen above it
  // already has an empty state, and two of them is the screen apologising.
  if (rows.length === 0) return null;

  return (
    <>
      {/* The empty page between the list and the fold, so a screen with
          little waiting still holds the fold at its foot. Opening winds it
          back to nothing and walks the row up to the list above. */}
      <motion.div
        className="fold-gap"
        initial={false}
        animate={{ flexGrow: open || !spacer ? 0 : 1 }}
        transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
        aria-hidden
      />

      <section className="fold">
        <button
          type="button"
          className={`fold-head ${open ? 'is-open' : ''}`}
          onClick={() => setOpen((was) => !was)}
          aria-expanded={open}
        >
          <motion.span animate={{ rotate: open ? 90 : 0 }} transition={spring}>
            <Icon name="chevron-right" size={15} />
          </motion.span>
          <strong>History</strong>
          <span className="fold-count">
            {rows.length} {rows.length === 1 ? 'capture' : 'captures'}
          </span>
          <em>latest {dayLabel(rows[0].capturedAt)}</em>
        </button>

        <motion.div
          className="fold-body"
          initial={false}
          // The list is in the page either way, so `auto` is a height that
          // can actually be measured when the fold is asked to open.
          animate={{ height: open ? 'auto' : 0 }}
          transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
          // Shut, it is still in the page: nothing inside should answer a Tab
          // or be read out to anyone.
          aria-hidden={!open}
          inert={!open}
        >
          <div className="fold-inner">
    <Card padded={false}>
      <motion.div
        className="spoken-list"
        variants={listVariants}
        initial="initial"
        animate="animate"
      >
        {rows.map((row) => (
          <motion.div key={row.id} className="spoken-item" variants={itemVariants}>
            <button
              type="button"
              className="spoken-row"
              onClick={() => setShowing(row.id)}
              title="What was said, and what it became"
            >
              {/* Three columns, one job each: what the posting is, what it
                  came to, and the words that made it. */}
              <span className="spoken-dot" style={{ background: row.categoryColor ?? 'var(--ink-4)' }}>
                <Icon name={row.categoryIcon ?? 'circle-dashed'} size={12} />
              </span>
              <span className="spoken-what">
                <strong>{row.merchant || row.categoryName || 'Unfiled'}</strong>
                <span className="spoken-meta">
                  {[row.accountName, row.categoryName].filter(Boolean).join(' · ') || '—'}
                </span>
              </span>
              <span className="spoken-said">“{row.said}”</span>
              <span className="spoken-figures">
                <strong className={row.kind === 'income' ? 'is-in' : ''}>
                  {row.kind === 'income' ? '+' : ''}
                  {money(row.amount)}
                </strong>
                <span className="spoken-meta">{dayLabel(row.capturedAt)}</span>
              </span>
            </button>
          </motion.div>
        ))}
      </motion.div>

      <Sheet
        open={!!capture}
        onClose={() => setShowing(null)}
        title={capture?.merchant || 'Capture'}
        subtitle={capture ? `${dayLabel(capture.capturedAt)} · ${timeLabel(capture.capturedAt)}` : undefined}
        footer={
          capture?.transactionId && onOpenTransaction ? (
            <Button
              tone="primary"
              icon="arrow-up-right"
              onClick={() => {
                const id = capture.transactionId!;
                setShowing(null);
                onOpenTransaction(id);
              }}
            >
              View transaction
            </Button>
          ) : undefined
        }
      >
        {capture && (
          <div className="spoken-detail">
            <section>
              <h4>Said</h4>
              <p className="spoken-quote">“{capture.said}”</p>
            </section>
            <section>
              <h4>What it became</h4>
              <dl className="spoken-facts">
                <dt>Amount</dt>
                <dd>{money(capture.amount)}</dd>
                <dt>Kind</dt>
                <dd>{capture.kind ?? '—'}</dd>
                <dt>Account</dt>
                <dd>{capture.accountName ?? '—'}</dd>
                {capture.toAccountName && (
                  <>
                    <dt>Into</dt>
                    <dd>{capture.toAccountName}</dd>
                  </>
                )}
                <dt>Category</dt>
                <dd>
                  {capture.categoryName
                    ? `${capture.categoryGroupName ? `${capture.categoryGroupName} › ` : ''}${capture.categoryName}`
                    : '—'}
                </dd>
                <dt>Merchant</dt>
                <dd>{capture.merchant || '—'}</dd>
                {capture.note && (
                  <>
                    <dt>Note</dt>
                    <dd>{capture.note}</dd>
                  </>
                )}
              </dl>
            </section>
            <section>
              <h4>As it arrived</h4>
              {/* Pretty-printed where it parses, and shown untouched where it
                  does not — a line the book could not read is exactly the one
                  worth seeing raw. */}
              <pre className="spoken-json">{pretty(capture.raw) || 'Not recorded for this capture.'}</pre>
            </section>
          </div>
        )}
      </Sheet>
    </Card>
          </div>
        </motion.div>
      </section>
    </>
  );
}

/** JSON laid out to be read, or the text as it stands if it is not JSON. */
function pretty(raw: string) {
  const text = raw.trim();
  if (!text) return '';
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** What a capture would be as a posting: Claude's reading, with nothing
 *  invented for what it couldn't read. */
function captureInput(c: Capture): TransactionInput {
  return {
    id: null,
    kind: c.kind ?? 'expense',
    amount: c.amount,
    accountId: c.accountId ?? '',
    toAccountId: c.kind === 'transfer' ? c.toAccountId : null,
    categoryId: c.kind === 'transfer' ? null : c.categoryId,
    merchant: c.merchant,
    note: c.note,
    // The day it was about, not the day you got round to it.
    occurredAt: c.occurredAt ?? c.capturedAt.slice(0, 16),
    splits: c.splits.length ? c.splits : null,
    shares: c.shares.length ? c.shares : null,
    labelIds: null,
    refundOf: null,
  };
}

/**
 * One capture, as the ledger would show it, with what it is waiting on
 * under it. Tapping it opens the transaction sheet on Claude's reading.
 */
function CaptureRow({ capture, onOpen }: { capture: Capture; onOpen: () => void }) {
  const { accounts, categories, dismissCapture } = useStore();
  const tx = useMemo(
    () => {
      const t = pendingTransaction(captureInput(capture), accounts, categories);
      // Nothing read: the row says what came in rather than a blank.
      return { ...t, merchant: t.merchant || capture.said };
    },
    [capture, accounts, categories],
  );
  const waiting = capture.problem
    ? `Claude couldn't read it: ${capture.problem}`
    : capture.review
      ? capture.review
      : capture.unresolved.length > 0
      ? `Waiting on ${capture.unresolved.map((w) => MISSING[w] ?? w).join(', ')}`
      : null;

  return (
    <div className="capture-item">
      <TransactionRow tx={tx} onClick={onOpen} showDate={timeLabel(capture.capturedAt)} />
      <div className="capture-foot">
        <span className="capture-source">
          {capture.source === 'siri' ? <SiriMark size={12} /> : <Icon name={SOURCE_ICON[capture.source] ?? 'pencil'} size={12} />}
          {waiting ?? 'Ready to add'}
        </span>
        <button type="button" className="capture-dismiss" onClick={() => dismissCapture(capture.id)}>
          Dismiss
        </button>
      </div>
    </div>
  );
}

/** What each way in is drawn with. */
const SOURCE_ICON: Record<string, string> = {
  share: 'paperclip',
  image: 'receipt',
  sms: 'messages-square',
  typed: 'pencil',
};

/**
 * Everything waiting on you, as a panel that opens over whatever page you
 * are on (from the persistent "to review" toast, or a capture's own
 * Review): one card per capture with what was said, what Claude read of
 * it, and what it is still waiting on, and its answers: Accept (Claude's
 * reading goes in as it is), Review (talk it over with Claude, on the
 * phone), Edit (the transaction sheet on Claude's reading) and Dismiss. It
 * closes itself once nothing is left.
 */
export function CaptureReview() {
  const {
    captures, accounts, categories, postCapture, dismissCapture, reviewCapture, setReviewCapture,
    setDiscussCapture, editCapture, setEditCapture,
  } = useStore();
  const open = useCaptureReviewOpen();
  const phone = useMediaQuery(PHONE);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const reviewed = captures.find((c) => c.id === reviewing) ?? null;

  /* Reviewing a capture on the phone is a conversation first: Claude says
     what it needs, you tell it, and it files the capture when you're happy.
     The form is still there, behind the chat's Manual. */
  const review = (id: string) => {
    if (phone) {
      setCaptureReviewOpen(false);
      setDiscussCapture(id);
    } else {
      setReviewing(id);
    }
  };

  // A capture asked for by id from elsewhere (a toast's Review).
  useEffect(() => {
    if (!reviewCapture) return;
    if (!phone) setCaptureReviewOpen(true);
    review(reviewCapture);
    setReviewCapture(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewCapture, setReviewCapture]);

  // The chat's Manual: the form, on the capture.
  useEffect(() => {
    if (!editCapture) return;
    setReviewing(editCapture);
    setEditCapture(null);
  }, [editCapture, setEditCapture]);

  // Accept: Claude's reading goes in as it is.
  const accept = (capture: Capture) =>
    postCapture(capture.id, captureInput(capture)).catch(() => {
      /* the store has already said what went wrong */
    });

  // Nothing left: the panel has done its job.
  useEffect(() => {
    if (open && captures.length === 0 && !reviewing) setCaptureReviewOpen(false);
  }, [open, captures.length, reviewing]);

  return (
    <>
      <Sheet
        open={open}
        onClose={() => setCaptureReviewOpen(false)}
        title="To review"
        subtitle={`${captures.length} waiting`}
      >
        <div className="rv">
          {captures.map((capture) => (
            <ReviewCard
              key={capture.id}
              capture={capture}
              // Talking it over is the phone's quick chat; the Mac has no
              // chat over a sheet, so there Edit is the way to change it.
              onReview={phone ? () => review(capture.id) : undefined}
              onEdit={() => setReviewing(capture.id)}
              onAccept={() => accept(capture)}
              onDismiss={() => dismissCapture(capture.id)}
            />
          ))}
        </div>
      </Sheet>
      <TransactionSheet
        open={!!reviewed}
        onClose={() => setReviewing(null)}
        editing={reviewed ? pendingTransaction(captureInput(reviewed), accounts, categories) : null}
        notice={reviewed?.problem ?? reviewed?.review ?? null}
        onSubmit={(input) => {
          if (!reviewed) return;
          const id = reviewed.id;
          setReviewing(null);
          void postCapture(id, {
            ...input,
            id: null,
            splits: input.splits?.map((x) => ({ ...x, id: null })),
            shares: input.shares?.map((x) => ({ ...x, id: null })),
          }).catch(() => {
            /* the store has already said what went wrong */
          });
        }}
      />
    </>
  );
}

/** What a capture can't go into the ledger without. Anything else it waits
 *  on (Claude only wanted a look, or it was held) Accept can answer. */
const BLOCKING = ['amount', 'account', 'category', 'destination', 'reading'];

function ReviewCard({
  capture, onReview, onEdit, onAccept, onDismiss,
}: {
  capture: Capture;
  /** Talk it over with Claude. Absent where there is no chat to do it in. */
  onReview?: () => void;
  onEdit: () => void;
  onAccept: () => Promise<unknown>;
  onDismiss: () => void;
}) {
  const [accepting, setAccepting] = useState(false);
  const canAccept =
    !capture.problem && !!capture.amount && !capture.unresolved.some((w) => BLOCKING.includes(w));
  const { accounts, categories } = useStore();
  const tx = useMemo(
    () => pendingTransaction(captureInput(capture), accounts, categories),
    [capture, accounts, categories],
  );
  const source = capture.source === 'siri' ? 'Siri' : capture.source === 'share' ? 'Shared' : capture.source === 'sms' ? 'Bank SMS' : capture.source === 'image' ? 'Photo' : 'Shortcut';
  const missing = (field: string) => capture.unresolved.includes(field);
  const tint = tx.categoryColor ?? (tx.kind === 'income' ? 'var(--green)' : tx.kind === 'transfer' ? 'var(--transfer)' : 'var(--ink-3)');
  const icon = tx.categoryIcon ?? (tx.kind === 'transfer' ? 'arrow-left-right' : tx.kind === 'income' ? 'arrow-down-left' : 'receipt');
  const category = capture.splits.length
    ? `${capture.splits.length} items`
    : tx.categoryGroupName && tx.categoryGroupName !== tx.categoryName
      ? `${tx.categoryGroupName} › ${tx.categoryName}`
      : tx.categoryName;
  // What it would go in as, one line each, with what Claude couldn't fill
  // marked rather than left blank.
  const fields: { label: string; value: string | null | undefined; gap: boolean }[] = [
    tx.kind === 'transfer'
      ? { label: 'From', value: tx.accountName, gap: missing('account') }
      : { label: tx.kind === 'income' ? 'Into' : 'Paid from', value: tx.accountName, gap: missing('account') },
    tx.kind === 'transfer'
      ? { label: 'To', value: tx.toAccountName, gap: missing('destination') }
      : { label: 'Category', value: category, gap: missing('category') },
    { label: 'When', value: tx.occurredAt ? dayLabel(tx.occurredAt) : null, gap: false },
    ...(capture.shares.length
      ? [{ label: 'With', value: capture.shares.map((x) => x.counterparty).join(', '), gap: false }]
      : []),
  ];
  return (
    <article className="rv-card">
      <header className="rv-head">
        <MerchantLogo merchant={tx.merchant} icon={icon} tint={tint} size={40} glyphSize={19} />
        <span className="rv-title">
          <strong>{tx.merchant || (capture.problem ? 'Couldn’t read it' : 'Nothing read yet')}</strong>
          <span>
            {capture.source === 'siri' ? <SiriMark size={11} /> : <Icon name={SOURCE_ICON[capture.source] ?? 'pencil'} size={11} />}
            {source} · {timeLabel(capture.capturedAt)}
          </span>
        </span>
        <span className={`rv-amount ${tx.kind === 'income' ? 'is-in' : ''} ${missing('amount') ? 'is-gap' : ''}`}>
          {tx.amount ? money(tx.amount) : '₹ ?'}
        </span>
        <button type="button" className="rv-x" onClick={onDismiss} aria-label="Dismiss" title="Dismiss">
          <Icon name="x" size={15} />
        </button>
      </header>

      <dl className="rv-fields">
        {fields.map((f) => (
          <div key={f.label} className={f.gap || !f.value ? 'is-gap' : undefined}>
            <dt>{f.label}</dt>
            <dd>{f.value || 'Missing'}</dd>
          </div>
        ))}
      </dl>

      {capture.problem ? (
        <p className="rv-reason is-problem">
          <Icon name="alert-circle" size={14} />
          <span>{capture.problem}</span>
        </p>
      ) : capture.review ? (
        <p className="rv-reason">
          <Icon name="sparkles" size={14} />
          <span>{capture.review}</span>
        </p>
      ) : canAccept ? (
        <p className="rv-reason is-ready">
          <Icon name="check" size={14} />
          <span>Looks complete. Accept to log it.</span>
        </p>
      ) : null}

      {capture.said && capture.said !== tx.merchant && <p className="rv-said">“{capture.said}”</p>}

      <div className={`rv-actions${onReview ? ' has-three' : ''}`}>
        <button
          type="button"
          className="rv-accept"
          disabled={!canAccept || accepting}
          title={canAccept ? 'Log it as Claude read it' : 'Something is still missing: Review or Edit it'}
          onClick={async () => {
            setAccepting(true);
            try {
              await onAccept();
            } finally {
              setAccepting(false);
            }
          }}
        >
          <Icon name="check" size={15} />
          {accepting ? 'Logging…' : 'Accept'}
        </button>
        {onReview && (
          <button type="button" className="rv-review" onClick={onReview}>
            <Icon name="sparkles" size={15} />
            Review
          </button>
        )}
        <button type="button" className="rv-edit" onClick={onEdit}>
          <Icon name="pencil" size={15} />
          Edit
        </button>
      </div>
    </article>
  );
}
