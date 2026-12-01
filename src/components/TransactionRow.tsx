import { useState } from 'react';
import { motion } from 'motion/react';
import { Icon } from './Icon';
import { AccountMark, MerchantLogo, accountTint } from './MerchantLogo';
import { useStore } from '../lib/store';
import { Amount } from './Money';
import { MoreMenu, type MenuItem } from './ui';
import {
  effectiveAmount, initials, isCashbackCredit as paysOut, money, shortDayLabel, timeLabel,
} from '../lib/format';
import type { Transaction } from '../lib/types';

/** One posting. Transfers borrow the source account's colour; the rest use
 *  their category so the list scans by colour before it scans by text.
 *
 *  A split bill is still one posting and still one row: the parts it was cut
 *  into, and the people who owe some of it, unfold underneath rather than
 *  filling the ledger with entries the bank never saw. */
export function TransactionRow({
  tx, onClick, onSplit, onDebt, onRefund, showDate, selected, onSelect, enterDelay = 0,
  extraActions, hideFolder, foldParts, tapUnfolds = true,
}: {
  tx: Transaction;
  /** Keeps a split bill's parts folded away under an "N items" line until
   *  the row is tapped. The ledger folds them; a short list elsewhere keeps
   *  them out. */
  foldParts?: boolean;
  /** Whether a tap on a folded split unfolds it rather than doing `onClick`.
   *  Off while rows are being picked, when a tap picks the row instead. */
  tapUnfolds?: boolean;
  /** The folder the row is being shown inside, whose chip would only repeat
   *  the page's own title. */
  hideFolder?: string;
  onClick?: () => void;
  /**
   * How long this row waits before appearing, which is what gives a freshly
   * loaded list its cascade. The row drives that itself rather than
   * inheriting it from the list: a row added to a list that has already
   * finished animating never receives the parent's state, and would sit
   * there at zero opacity — a row-shaped hole where the entry you just
   * wrote should be.
   */
  enterDelay?: number;
  /** Opens the split editor straight from the row. Left off while picking. */
  onSplit?: () => void;
  /** Turns the whole posting into a debt someone owes. Left off while picking. */
  onDebt?: () => void;
  /** Writes the posting that gives this one back. Left off while picking. */
  onRefund?: () => void;
  showDate?: string;
  /** Whether this row is in the current selection. Absent means the list
   *  isn't selectable at all — inside the record picker, say. */
  selected?: boolean;
  /** Ticking the box. `range` is true when shift was held, which the ledger
   *  reads as "everything between the last one and this". */
  onSelect?: (range: boolean) => void;
  /** Anything else this row can do where it is being shown rather than
   *  everywhere — taking it out of the folder showing it, say. */
  extraActions?: MenuItem[];
}) {
  const isTransfer = tx.kind === 'transfer';
  // A refund undoes the posting it names, so neither counts toward what was
  // earned or spent. The row says so on both of them — the money moved, and
  // the balance still has it, so nothing else would give it away.
  const isRefund = !!tx.refundOf;
  const givenBack = tx.refunded >= tx.amount ? 'all' : tx.refunded > 0 ? 'part' : 'none';
  // The credit a card's cashback lands as is the same kind of thing: it pays
  // back what the cycle's purchases already count as given back, so it is
  // not money earned. A purchase that earned some shows what it cost, with
  // what was paid beside it.
  // A Rewards row written by hand while the card's offer covers it is the
  // same credit arriving, and reads the same — under its own words.
  const isCashbackCredit = paysOut(tx);
  const earnedBack = tx.kind === 'expense' && tx.cashback > 0;
  // The whole of it owed by one person, with nothing filed under anything:
  // that is not a division of the posting, it is what the posting is. A row
  // like that says so on its own line rather than hiding the fact behind a
  // chevron that opens on a single name.
  const owedTotal = tx.shares.reduce((sum, s) => sum + s.amount, 0);
  const wholeDebt =
    tx.shares.length > 0 && tx.splits.length === 0 && owedTotal === tx.amount;
  const split = tx.splits.length > 0 || (tx.shares.length > 0 && !wholeDebt);
  // Folded, a split bill is one line like any other, with a count of what it
  // was cut into under the account. The first tap unfolds it; a tap on it
  // open does what a tap on any row does.
  const [unfolded, setUnfolded] = useState(false);
  const folds = !!foldParts && split;
  const partsOut = split && (!folds || unfolded);
  const partCount = tx.splits.length + tx.shares.length;
  const tap = () => {
    if (folds && !unfolded && tapUnfolds) setUnfolded(true);
    else onClick?.();
  };
  const tint = isTransfer
    ? tx.accountColor
    : (tx.categoryColor ?? 'var(--ink-3)');
  const { accounts } = useStore();
  const account = accounts.find((a) => a.id === tx.accountId);
  const glyph = isTransfer
    ? 'arrow-left-right'
    : (tx.categoryIcon ?? (tx.kind === 'income' ? 'arrow-down-left' : 'circle-dashed'));

  // Filed under a sub-category, the row says which shelf it sits on as well:
  // "Kitchen" on its own is a different bill in Home than it is in Rent, and
  // the group is what the totals are read against.
  const filedAs =
    tx.categoryGroupName && tx.categoryGroupName !== tx.categoryName
      ? `${tx.categoryGroupName} › ${tx.categoryName}`
      : tx.categoryName;

  const owedTo = tx.shares.map((s) => s.counterparty).join(', ');
  const owed = tx.shares.reduce((sum, s) => sum + s.outstanding, 0);
  const lent = tx.shares[0]?.direction === 'lent';
  const subtitle = isRefund
    ? [`Gives back ${tx.refundOfMerchant || 'a transaction'}`, tx.accountName]
        .filter(Boolean)
        .join(' · ')
    : tx.cashbackCycle
      ? `${tx.accountName} · the cycle that closed ${shortDayLabel(tx.cashbackCycle)}`
    : isTransfer
      // A hand-off names the person on the far side of it, not the account
      // the book files it against: the money went to them.
      ? wholeDebt
        ? lent
          ? `${tx.accountName} → ${owedTo}`
          : `${owedTo} → ${tx.toAccountName ?? tx.accountName}`
        : `${tx.accountName} → ${tx.toAccountName ?? (owedTo || 'owed back')}`
      // A split bill's own category is only one of several, so the row leaves
      // the filing to the strip under it — which names every part rather than
      // counting them. Saying "3 parts" here as well was the same fact told
      // twice, a line apart.
      // What it does say is where the money came out of — the one fact about
      // a split bill that no part can.
      : tx.splits.length
        ? tx.accountName
        : [filedAs, tx.accountName].filter(Boolean).join(' · ');


  return (
    /* A plain box, not a motion one with `layout`: that made every row of
       the ledger measure itself on every render of the list — a search
       keystroke, a tick in select mode — to glide if it had moved. */
    <div
      className={`tx-bill ${partsOut ? 'is-open' : ''} ${selected ? 'is-picked' : ''} ${
        givenBack === 'all' || isRefund || isCashbackCredit ? 'is-undone' : ''
      }`}
    >
      {/* The box sits in the gutter, tucked under the avatar's left edge. It
          used to stand in the avatar's place, which took away the logo just
          as a run of rows was being read to decide which ones to tick. */}
      {onSelect && (
        <button
          type="button"
          className={`tx-check ${selected ? 'is-on' : ''}`}
          aria-pressed={selected}
          aria-label={selected ? 'Deselect' : 'Select'}
          onClick={(e) => onSelect(e.shiftKey)}
        >
          <Icon name="check" size={12} strokeWidth={3} />
        </button>
      )}
      {/* The rise in is a CSS animation (`.tx-row` in app.css), not a
          motion spring: a ledger mounts a hundred of these at once, and a
          spring each was a hundred animations stepped from JavaScript on
          the frame the page was also being drawn. The compositor runs the
          keyframes on its own. Only the press stays with motion. */}
      <motion.button
        type="button"
        style={enterDelay ? ({ '--enter-delay': `${enterDelay}s` } as never) : undefined}
        className="tx-row"
        onClick={tap}
        aria-expanded={folds ? unfolded : undefined}
        whileTap={{ scale: 0.995 }}
      >
        {/* The account the money came out of — its bank's or platform's mark,
            or the account's own glyph — not the category: down a ledger kept
            across several accounts, which one paid is what a row is found by,
            and the category is already named under the payee. A transfer
            shows the account it left. A part of a split keeps its category's
            glyph, since the bill above it already shows the account. */}
        {account ? (
          <span
            className="tx-avatar has-logo"
            style={{ color: accountTint(account) }}
          >
            <AccountMark account={account} size={17} />
          </span>
        ) : (
          <MerchantLogo merchant={null} icon={glyph} tint={tint} />
        )}
        <span className="tx-main">
          <span className="tx-title">
            {tx.merchant || (isTransfer ? 'Transfer' : (tx.categoryName ?? 'Uncategorised'))}
            {isRefund && (
              <span className="tx-label is-refund">
                <Icon name="undo-2" size={11} strokeWidth={2.4} />
                Refund
              </span>
            )}
            {isCashbackCredit && (
              <span
                className="tx-label is-cashback"
                title="The cycle's cashback, credited to the card. Its purchases already count it, so it is not income."
              >
                <Icon name="percent" size={11} strokeWidth={2.4} />
                Cashback credit
              </span>
            )}
            {wholeDebt && owed > 0 && (
              <span
                className="tx-label"
                style={{ ['--tint' as any]: lent ? 'var(--green)' : 'var(--amber)' }}
              >
                {lent ? 'owed to you' : 'you owe'}
              </span>
            )}
            {givenBack !== 'none' && (
              <span className="tx-label is-refund">
                <Icon name="undo-2" size={11} strokeWidth={2.4} />
                {givenBack === 'all' ? 'Refunded' : `${money(tx.refunded)} back`}
              </span>
            )}
          </span>
          <span className={`tx-sub ${subtitle ? '' : 'is-bare'}`}>
            {subtitle}
            {earnedBack && (
              <span
                className="tx-cashback"
                title={`Paid ${money(tx.amount)}; ${money(tx.cashback)} of it comes back as cashback${
                  tx.cashbackSet != null ? ' (set by hand)' : ''
                }`}
              >
                {money(tx.amount)} paid · <em>{money(tx.cashback)} back</em>
              </span>
            )}
          </span>
          {folds && (
            <span
              className={`tx-items ${unfolded ? 'is-unfolded' : ''}`}
              // Open, the count folds the parts away again (a tap anywhere
              // else on the bill edits it); folded, a tap is the row's own.
              onClick={(e) => {
                if (!unfolded || !tapUnfolds) return;
                e.stopPropagation();
                setUnfolded(false);
              }}
            >
              {partCount} {partCount === 1 ? 'item' : 'items'}
              <Icon name="chevron-down" size={12} strokeWidth={2.4} />
            </span>
          )}
          {/* The note on a line of its own under the rest, so a long one
              never pushes the account or the category off the row. */}
          {/* Not on a split bill: its parts carry their own descriptions, and
              the bill's own would only stand in for them. */}
          {tx.note && !tx.splits.length && (
            <span className="tx-note" title={tx.note}>
              {tx.note}
            </span>
          )}
        </span>
        {/* Pins and collections sit beside the figure rather than beside the
            payee: they are things put on a posting afterwards, and a name
            that has to end early to make room for them is the row's own
            words giving way to somebody's filing. */}
        <span className="tx-tags">
            {/* Silent labels are pinned and filterable, and drawn nowhere:
                they are a way of asking the ledger a question, not a mark to
                be read off a row. */}
            {tx.labels.filter((label) => !label.silent).map((label) => (
              <span
                key={label.id}
                className="tx-label"
                style={{ ['--tint' as any]: label.color }}
              >
                {label.name}
              </span>
            ))}
            {/* A folder is a collection rather than a pin, so it is squared
                off where a label is rounded — the shapes say which is which
                before the words are read. */}
            {tx.folders.filter((folder) => folder.id !== hideFolder).map((folder) => (
              <span
                key={folder.id}
                className="tx-folder"
                style={{ ['--tint' as any]: folder.color }}
                title={`In ${folder.name}`}
              >
                <Icon name={folder.icon || 'folder'} size={10} strokeWidth={2.4} />
                {folder.name}
              </span>
            ))}
        </span>
        <span className="tx-right">
          <Amount value={effectiveAmount(tx)} kind={tx.kind} />
          <span className="tx-time">{showDate ?? timeLabel(tx.occurredAt)}</span>
        </span>
        <span className="tx-chevron">
          <Icon name="chevron-right" size={16} />
        </span>
      </motion.button>

      {/* What can be done to the row without opening it, behind one glyph.
          A transfer has no category to be divided between, but it can still
          be money somebody owes back. */}
      <div className="tx-row-actions">
        <MoreMenu
          label={`More for ${tx.merchant || 'this entry'}`}
          items={[
            ...(onSplit && !isTransfer
              ? [{
                  icon: 'split',
                  label: 'Split transaction',
                  hint: 'file it under more than one category',
                  onClick: onSplit,
                }]
              : []),
            ...(onDebt
              ? [{
                  icon: 'user-round',
                  label: 'Mark as debt',
                  hint: 'the whole of it becomes a debt',
                  onClick: onDebt,
                }]
              : []),
            // Nothing refunds a transfer, a refund, money that came in, or a
            // posting already given back in full: a refund is what comes back
            // from something spent, and there has to be something left of it.
            ...(onRefund && !isTransfer && !isRefund && tx.kind !== 'income' && givenBack !== 'all'
              ? [{
                  icon: 'undo-2',
                  label: 'Refund it',
                  hint: 'record a refund, neither will count',
                  onClick: onRefund,
                }]
              : []),
            ...(extraActions ?? []),
          ]}
        />
      </div>

      {/* Out when unfolded (or always, where the list doesn't fold them):
          the strip opens to its height rather than appearing at it. */}
      {partsOut && (
          /* Its full height at once, then the parts come in by opacity and
             a short drop, which the compositor runs alone: growing the
             height laid out the whole ledger again on every frame, and
             stuttered. Folded away, they simply go. Opening on a fold (not
             a list where they are always out) is what animates. */
          <div className={`tx-parts ${folds ? 'is-revealed' : ''}`}>
                {/* A tap on a part is a tap on the bill: open, it edits. */}
                <div className="tx-parts-inner" onClick={onClick}>
                  {tx.splits.map((part) => (
                    <div key={part.id} className="tx-part">
                      {/* The record's own glyph, a size down: a part of the bill, not a bill. */}
                      <MerchantLogo
                        merchant={null}
                        icon={part.categoryIcon ?? 'circle-dashed'}
                        tint={part.categoryColor ?? 'var(--ink-4)'}
                        size={28}
                        glyphSize={14}
                      />
                      {/* Laid out as a row of the ledger is: what it was
                          filed under, then its own description on a line of
                          its own. The parent category is left off: the
                          sub-category already says it. */}
                      <span className="tx-part-main">
                        <span className="tx-part-name">{part.categoryName ?? 'Uncategorised'}</span>
                        {part.note && <span className="tx-part-note">{part.note}</span>}
                      </span>
                      <span className="tx-part-amount">{money(part.amount)}</span>
                    </div>
                  ))}
                  {tx.shares.map((share) => (
                    <div key={share.debtId} className="tx-part is-share">
                      <span className="tx-part-mark">{initials(share.counterparty)}</span>
                      <span className="tx-part-main">
                        <span className="tx-part-name">{share.counterparty}</span>
                        <span className="tx-part-sub">
                          {share.settled
                            ? 'settled'
                            : share.paid > 0
                              ? `${money(share.paid)} repaid`
                              : share.direction === 'lent'
                                ? 'owes you'
                                : 'you owe'}
                        </span>
                      </span>
                      <span className="tx-part-amount">{money(share.amount)}</span>
                    </div>
                  ))}
                </div>
          </div>
      )}
    </div>
  );
}
