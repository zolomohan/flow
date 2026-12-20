import { useState } from 'react';
import { Icon } from './Icon';
import { merchantKey } from '../lib/merchants';

/**
 * The square at the head of a posting: the category's glyph, in its tint.
 *
 * It used to draw the payee's own logo when one was on file. Those are gone
 * everywhere: a brand mark beside a bill split with a friend, or a debt, read
 * as an advert rather than as the record. `merchant` is still taken so the
 * callers stay as they are, and is ignored. Accounts keep their bank's mark
 * (`AccountMark`), which says where the money is rather than who was paid.
 */
export function MerchantLogo({
  icon, tint, size = 36, glyphSize = 17, className = '',
}: {
  /** The payee as the posting names it. No longer drawn. */
  merchant?: string | null | undefined;
  /** The glyph to draw — the category's icon, usually. */
  icon: string;
  /** The colour the glyph wears. */
  tint: string;
  size?: number;
  glyphSize?: number;
  className?: string;
}) {
  return (
    <span
      className={`tx-avatar ${className}`.trim()}
      style={{ ['--tint' as any]: tint, width: size, height: size }}
    >
      <Icon name={icon} size={glyphSize} strokeWidth={2.05} />
    </span>
  );
}

/** The mark for an account: its institution's, else its own name's — a card
 *  called "Swiggy", a wallet called "Amazon". Null for cash, people and the
 *  rest, which keep the glyph they were given. */
export function accountLogo(
  account: { name: string; institution?: string | null; kind?: string },
): string | null {
  const file = (n: string | null | undefined) => (n ? ACCOUNT_LOGOS[merchantKey(n)] : undefined);
  // Cash has no brand, so it gets a drawn wallet of its own rather than the
  // bare outline glyph: filled, in neutral grays, made for the same tile.
  const hit = file(account.institution) ?? file(account.name)
    ?? (account.kind === 'cash' ? 'wallet.svg' : undefined);
  return hit ? `/accounts/${hit}` : null;
}

/**
 * The marks drawn for accounts, in public/accounts: each brand's bare symbol —
 * vectors where we have them — trimmed to its own edges, so the tile around it
 * (`.account-logo`'s parent) decides the size and every bank reads the same.
 * Separate from the ledger's merchant logos, which fill their tile instead.
 */
const ACCOUNT_LOGOS: Record<string, string> = {
  axis: 'axis.svg',
  axisbank: 'axis.svg',
  hdfc: 'hdfc.svg',
  hdfcbank: 'hdfc.svg',
  icici: 'icici.svg',
  icicibank: 'icici.svg',
  federal: 'federal-bank.svg',
  federalbank: 'federal-bank.svg',
  indian: 'indian-bank.svg',
  indianbank: 'indian-bank.svg',
  swiggy: 'swiggy.svg',
  amazon: 'amazon.png',
  amazonpay: 'amazon.png',
  starbucks: 'starbucks.svg',
  groww: 'groww.png',
};

/**
 * An account's mark inside whatever tile the screen draws for it: the bank's
 * or platform's logo filling the tile when there is one, the account's own
 * glyph when there isn't. The tile's tint is the caller's, and should be left
 * off when `accountLogo` has an answer.
 */
export function AccountMark({
  account, size,
}: {
  account: { name: string; institution?: string | null; icon: string };
  size: number;
}) {
  const [broken, setBroken] = useState(false);
  const src = broken ? null : accountLogo(account);
  return src ? (
    <img
      className="account-logo"
      src={src}
      alt=""
      draggable={false}
      onError={() => setBroken(true)}
    />
  ) : (
    <Icon name={account.icon} size={size} />
  );
}

/**
 * The colour an account's tile is drawn in: its own, except cash, which is
 * gray — the money in a pocket is the plain one among the banks, and reads
 * as the quiet one at the foot of the list rather than another brand.
 */
export function accountTint(account: { kind: string; color: string }): string {
  return account.kind === 'cash' ? 'var(--ink-3)' : account.color;
}
