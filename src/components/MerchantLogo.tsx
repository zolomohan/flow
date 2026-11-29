import { useState } from 'react';
import { Icon } from './Icon';
import { merchantKey, merchantLogo } from '../lib/merchants';

/**
 * The square at the head of a posting: the payee's own logo when we have
 * one, and the category's glyph when we don't.
 *
 * A logo is drawn on a plain light chip rather than the category's tint,
 * because a brand mark is coloured already and a second colour behind it
 * only muddies both. The glyph keeps the tint, so the two kinds of row
 * still line up down the left edge of the ledger.
 */
export function MerchantLogo({
  merchant, icon, tint, size = 36, glyphSize = 17, className = '',
}: {
  /** The payee as the posting names it. */
  merchant: string | null | undefined;
  /** What to draw when there is no logo — the category's icon, usually. */
  icon: string;
  /** The colour the fallback glyph wears. */
  tint: string;
  size?: number;
  glyphSize?: number;
  className?: string;
}) {
  // A logo that fails to load falls back for the rest of the session, so a
  // missing file leaves a glyph rather than a broken picture.
  const [broken, setBroken] = useState(false);
  const src = broken ? null : merchantLogo(merchant);

  return (
    <span
      className={`tx-avatar ${src ? 'is-logo' : ''} ${className}`.trim()}
      style={{ ['--tint' as any]: tint, width: size, height: size }}
    >
      {src ? (
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <Icon name={icon} size={glyphSize} strokeWidth={2.05} />
      )}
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
