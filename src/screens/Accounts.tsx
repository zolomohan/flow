import { useMemo } from 'react';
import { motion } from 'motion/react';
import { AccountMark, accountTint } from '../components/MerchantLogo';
import { Button, Card, Empty } from '../components/ui';
import { useStore } from '../lib/store';
import { accountWorth, money } from '../lib/format';
import { listVariants } from '../lib/motion';
import type { Account } from '../lib/types';
import { PageTitle } from '../components/GlassBack';

const GROUPS: { kind: Account['kind']; label: string }[] = [
  { kind: 'bank', label: 'Bank accounts' },
  { kind: 'credit', label: 'Credit cards' },
  { kind: 'cash', label: 'Cash' },
  { kind: 'wallet', label: 'Wallets' },
  { kind: 'investment', label: 'Investments' },
];

const KIND_LABEL: Record<Account['kind'], string> = {
  bank: 'Bank',
  credit: 'Credit card',
  cash: 'Cash',
  wallet: 'Wallet',
  investment: 'Investment',
};

/**
 * Purely a management surface: what each account is, what it holds, and how to
 * change it. Activity lives on Transactions and Overview.
 */
export function Accounts({
  onEditAccount, onAddAccount,
}: {
  onEditAccount: (account: Account) => void;
  onAddAccount: () => void;
}) {
  const { accounts } = useStore();

  // The book's own account is not one of yours: every debt runs through it,
  // nothing about it is yours to set, and a row you cannot act on is a row
  // that only raises the question of why it is there.
  const mine = useMemo(() => accounts.filter((a) => !a.system), [accounts]);
  const live = useMemo(() => mine.filter((a) => !a.archived), [mine]);
  const archived = useMemo(() => mine.filter((a) => a.archived), [mine]);

  const grouped = GROUPS.map((group) => ({
    ...group,
    items: live.filter((a) => a.kind === group.kind),
  })).filter((g) => g.items.length);

  return (
    <div className="screen">
      {/* Headed as the ledger is: the name, and the one action beside it. */}
      <header className="screen-head accounts-head">
        <PageTitle>Accounts</PageTitle>
        {/* On the phone the shell floats this as the glass + every page off
            the tab bar has (see `App`); on the Mac it stays in the head. */}
        <div className="head-actions">
          <Button tone="primary" icon="plus" onClick={onAddAccount}>
            New account
          </Button>
        </div>
      </header>

      {live.length === 0 && archived.length === 0 ? (
        <Empty
          screen
          art="wallet"
          title="No accounts yet"
          body="A bank, a card, a wallet, a fund: wherever your money sits."
        />
      ) : (
        /* The ledger's own board: each kind of account is a group under a
           head set like a ledger day's, its total where the day's net sits,
           and each account a row set like a posting. The archived ones are
           one more group at the foot, under a head of their own. */
        <Card padded={false} className="ledger accounts-ledger">
          <motion.div className="ledger-days" variants={listVariants} initial="initial" animate="animate">
            {grouped.map((group) => (
              <section key={group.kind} className="day-group">
                <header className="day-head">
                  <span>{group.label}</span>
                  <span className="day-net">
                    {money(group.items.reduce((sum, a) => sum + accountWorth(a), 0))}
                  </span>
                </header>
                <div className="tx-list">
                  {group.items.map((account) => (
                    <AccountRow
                      key={account.id}
                      account={account}
                      onEdit={() => onEditAccount(account)}
                    />
                  ))}
                </div>
              </section>
            ))}
            {archived.length > 0 && (
              <section className="day-group is-archived">
                <header className="day-head">
                  <span>Archived</span>
                  <span className="day-net">
                    {archived.length} {archived.length === 1 ? 'account' : 'accounts'}
                  </span>
                </header>
                <div className="tx-list">
                  {archived.map((account) => (
                    <AccountRow
                      key={account.id}
                      account={account}
                      onEdit={() => onEditAccount(account)}
                    />
                  ))}
                </div>
              </section>
            )}
          </motion.div>
        </Card>
      )}
    </div>
  );
}

/**
 * One line per account: what it is, what it holds, and a pencil to change it.
 * A card had room to shout the balance; a list would rather you could scan
 * twelve accounts at once.
 */
function AccountRow({ account, onEdit }: { account: Account; onEdit: () => void }) {
  const owed = account.kind === 'credit' && account.balance < 0;
  const limited = account.kind === 'credit' && account.creditLimit > 0;
  const utilisation = limited ? Math.max(0, -account.balance) / account.creditLimit : 0;
  // An account holding funds or metal is worth what they would fetch today,
  // which is a different number from the cash that went through it.
  const worth = accountWorth(account);

  // What is left on a card is the fact worth carrying; an account whose figure
  // came off a price rather than the ledger says where it came from; and
  // everywhere else the balance says it all on its own.
  const note = limited
    ? `${money(Math.max(0, account.creditLimit + account.balance))} left of ${money(account.creditLimit)}`
    : owed
      ? 'outstanding'
      : account.revaluation !== 0
        ? "at today's price"
        : null;

  const sub = [
    account.institution,
    KIND_LABEL[account.kind],
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <button
      type="button"
      className="tx-row"
      onClick={onEdit}
    >
      <span
        className="tx-avatar has-logo"
        style={{ color: accountTint(account) }}
      >
        <AccountMark account={account} size={17} />
      </span>
      <span className="tx-main">
        <span className="tx-title">{account.name}</span>
        <span className="tx-sub">{sub}</span>
      </span>
      <span className="tx-right">
        <span className={`amount ${worth < 0 ? 'is-negative' : ''}`}>
          {worth < 0 ? '−' : ''}{money(Math.abs(worth))}
        </span>
        {note && (
          <span className={`tx-time ${limited && utilisation > 0.7 ? 'is-high' : ''}`}>{note}</span>
        )}
      </span>
    </button>
  );
}
