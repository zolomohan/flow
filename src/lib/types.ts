export type TxKind = 'income' | 'expense' | 'transfer';
export type AccountKind = 'bank' | 'credit' | 'cash' | 'wallet' | 'investment';
export type CategoryKind = 'income' | 'expense';

/** Every amount crossing the Rust boundary is an integer count of paise. */
export type Paise = number;

export interface Account {
  id: string;
  name: string;
  kind: AccountKind;
  institution: string | null;
  openingBalance: Paise;
  color: string;
  icon: string;
  archived: boolean;
  sortOrder: number;
  createdAt: string;
  balance: Paise;
  /**
   * What the holdings parked in this account are worth today, less the basis
   * their own postings already put on `balance`. Zero unless a holding sits
   * here — and the whole of a holding whose entries posted nothing, which the
   * ledger knows nothing about. Use `accountWorth` rather than adding it by
   * hand.
   */
  revaluation: Paise;
  /** The book's own account rather than one of yours — the one every debt
   *  runs through. Not shown among your accounts, and not editable. */
  system: boolean;
  /**
   * The card's terms as they stand today, all three derived from the changes
   * recorded against it ([[CardTerm]]) — the account is where they are read
   * from, never where they are written.
   *
   * Zero on any of them means it was never recorded: no limit tracked, or no
   * cycle kept, in which case the card reads by the calendar month.
   */
  creditLimit: Paise;
  /** The day of the month the statement closes, 1–31. */
  statementDay: number;
  /** The day the bill has to be paid by, counted from the statement: the
   *  first such day after the cycle closed. */
  dueDay: number;
  /** What the card gives back on a purchase today, as a percentage scaled by
   *  10^4 (10% is 100000), and the most it gives back in one cycle. Zero is
   *  none, and no cap. */
  cashbackRateE4: number;
  cashbackCap: Paise;
}

export interface AccountInput {
  id?: string | null;
  name: string;
  kind: AccountKind;
  institution: string | null;
  openingBalance: Paise;
  color: string;
  icon: string;
  // No limit and no cycle days: a card's terms are the dated changes recorded
  // against it ([[CardTerm]]), and saving this form never touches them.
}

export interface Category {
  id: string;
  kind: CategoryKind;
  name: string;
  icon: string;
  color: string;
  sortOrder: number;
  /** null for a top-level group. Nesting is exactly one level deep. */
  parentId: string | null;
}

/** What happens to a category's transactions and children when it is deleted. */
export interface CategoryDeleteOptions {
  /** Category to file the transactions under; null leaves them uncategorised. */
  reassignTo?: string | null;
  /** Delete the sub-categories too, rather than promoting them. */
  deleteChildren?: boolean;
}

export interface CategoryInput {
  id?: string | null;
  kind: CategoryKind;
  name: string;
  icon: string;
  color: string;
  parentId: string | null;
}

export interface Transaction {
  id: string;
  kind: TxKind;
  amount: Paise;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  merchant: string;
  note: string | null;
  /** On a transfer, when it was sent: when the money left `accountId`. */
  occurredAt: string;
  /** On a transfer, when it arrived in `toAccountId`. Null is the moment it
   *  was sent. Always null on anything else. */
  receivedAt: string | null;
  /** The day it sits on in the ledger that listed it: the received date in a
   *  ledger filtered to the account a transfer went into, else the sent date.
   *  Only lists fill it. */
  ledgerAt?: string;
  createdAt: string;
  accountName: string;
  accountColor: string;
  toAccountName: string | null;
  categoryName: string | null;
  categoryIcon: string | null;
  categoryColor: string | null;
  /** The top-level group this transaction's category rolls up into. */
  categoryGroupId: string | null;
  categoryGroupName: string | null;
  /**
   * The line items this bill was split into. Empty for the ordinary case —
   * one bill, one category. When it isn't, the parts add up to `amount`
   * exactly, so the ledger still sees a single posting.
   */
  splits: TransactionSplit[];
  /** Who else was in on this bill. Each share is a debt of its own. */
  shares: TransactionShare[];
  /** Labels pinned on top — "Triage" on unverified imports, say. */
  labels: TxLabel[];
  /** The folders keeping this posting. A folder is a collection it belongs
   *  to rather than a filing or a pin, so the row names them. */
  folders: TxFolder[];
  /**
   * The posting this one gives back, when it is a refund. A refund undoes
   * what it names rather than being money of its own: the two cancel, and
   * neither counts as earned or spent. The money still moved, so both still
   * count toward the balance.
   */
  refundOf: string | null;
  /** Who that posting was with, and what it was for. */
  refundOfMerchant: string | null;
  refundOfAmount: Paise | null;
  /** How much of *this* posting has been given back. Zero on nearly all. */
  refunded: Paise;
  /**
   * What the card gave back on this purchase — its part of the cycle's
   * cashback. `amount` is what was paid; what it cost is this much less, and
   * that is the figure every total counts.
   */
  cashback: Paise;
  /** The cashback as it was said by hand. Null lets the card work it out. */
  cashbackSet: Paise | null;
  /** Set on the credit a cycle's cashback lands as: the day that cycle
   *  closed. The book writes these, and they are not money earned. */
  cashbackCycle: string | null;
  /** Cashback written down by hand — a Rewards row on the card — that the
   *  card's offer covers: the cycle's credit arriving, not income. */
  paysCashback: boolean;
}

/** A label as it sits on a posting. */
/** One folder, as a posting inside it knows it. */
export interface TxFolder {
  id: string;
  name: string;
  color: string;
  icon: string;
}

export interface TxLabel {
  id: string;
  name: string;
  color: string;
  /** A silent label is pinned and filterable but never drawn on a row. It
   *  still comes back on the posting, because the sheet has to know what is
   *  already pinned to be able to unpin it. */
  silent: boolean;
}

/**
 * A folder: postings kept together because they belong together — a trip, a
 * renovation, a year of one client's invoices. What is in one is said by
 * hand, and only ids are kept, so correcting a posting corrects what the
 * folder says about it.
 */
export interface Folder {
  id: string;
  name: string;
  color: string;
  icon: string;
  /** What it is for, in your own words. Most folders need none. */
  note: string | null;
  createdAt: string;
  /** What it holds, and what that comes to by direction. The figures are the
   *  ledger's own: a refund and the posting it gives back cancel. */
  count: number;
  income: Paise;
  expense: Paise;
  transferred: Paise;
  /** The oldest and newest posting in it. Null on an empty folder. */
  firstAt: string | null;
  lastAt: string | null;
}

export interface FolderInput {
  id?: string | null;
  name: string;
  color: string;
  icon: string;
  note?: string | null;
}

export interface Label {
  id: string;
  name: string;
  color: string;
  /** How many postings carry it right now. */
  count: number;
  /** Whether it keeps to itself: offered in the filters and nowhere else. */
  silent: boolean;
}

/** One line of a split bill: part of the money, filed on its own. */
export interface TransactionSplit {
  id: string;
  transactionId: string;
  amount: Paise;
  categoryId: string | null;
  note: string | null;
  sortOrder: number;
  categoryName: string | null;
  categoryIcon: string | null;
  categoryColor: string | null;
  categoryGroupId: string | null;
  categoryGroupName: string | null;
}

export interface TransactionSplitInput {
  id?: string | null;
  amount: Paise;
  categoryId: string | null;
  note: string | null;
}

/** One person's share of a split bill, seen from the posting that opened it. */
export interface TransactionShare {
  debtId: string;
  direction: DebtDirection;
  counterparty: string;
  amount: Paise;
  dueOn: string | null;
  note: string | null;
  paid: Paise;
  outstanding: Paise;
  settled: boolean;
}

export interface TransactionShareInput {
  /** The debt this share already is, when the split is being edited. */
  id?: string | null;
  direction: DebtDirection;
  counterparty: string;
  amount: Paise;
  dueOn: string | null;
  note: string | null;
  /** Whether this is one person's part of a bill. A debt entered on the debts
   *  screen writes its posting the same way but is nobody's share of
   *  anything. Left off, it is a split — which every share off a bill is. */
  fromSplit?: boolean;
}

export interface TransactionInput {
  id?: string | null;
  kind: TxKind;
  amount: Paise;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  merchant: string;
  note: string | null;
  occurredAt: string;
  /** On a transfer, when it arrived. Null or the same as `occurredAt` is the
   *  moment it was sent. */
  receivedAt?: string | null;
  /**
   * Line items to file this posting under. Leave it off and whatever is
   * already there is untouched; an empty list clears the split.
   */
  splits?: TransactionSplitInput[] | null;
  /** Who owes what out of this bill. Same rule as `splits`. */
  shares?: TransactionShareInput[] | null;
  /** Labels this posting should wear. Left off, nothing changes; a list
   *  replaces the set outright, empty taking them all off. */
  labelIds?: string[] | null;
  /** The posting this one refunds. Null on every save that isn't one, which
   *  is how a refund is taken off again. */
  refundOf?: string | null;
  /** What the card gave back on it, said by hand. Null leaves it to the
   *  card's rate. */
  cashback?: Paise | null;
}

/** What a purchase being written would earn back on its card. */
export interface CashbackQuote {
  /** What the card's rate gives it, the cap allowing. */
  cashback: Paise;
  rateE4: number;
  cap: Paise;
  /** What the rest of its cycle has already earned. */
  earned: Paise;
  /** The day the cycle closes and its cashback is credited. */
  creditsOn: string | null;
}

/* ------------------------------------------------------------------ cards */

/**
 * One billing cycle of a card. The one still running is `open`, and its
 * `closedOn` is the day the statement will be cut.
 */
export interface CardCycle {
  from: string;
  closedOn: string;
  /**
   * Charges less credits — the bank's arithmetic, not the book's: a refund
   * counts in the cycle it landed in, because that is where the bank put it.
   */
  spend: Paise;
  paid: Paise;
  /** What the cycle's purchases earned back: credited the day it closed, and
   *  still to come on the open one. */
  cashback: Paise;
  open: boolean;
}

/**
 * A day a card's terms changed, and what they changed to. Recorded by hand —
 * nothing in the book says what the limit was two years ago, or which day the
 * statement closed on before the bank moved it, and without that every old
 * cycle reads against the card as it stands today.
 *
 * A term left null is one this change said nothing about: it carries forward
 * from whatever came before it.
 */
export interface CardTerm {
  id: string;
  accountId: string;
  /** The plain day these terms began, and stood until the next. */
  effectiveOn: string;
  creditLimit: Paise | null;
  statementDay: number | null;
  dueDay: number | null;
  /** What the card gives back from this day: a percentage scaled by 10^4,
   *  and the most a cycle earns. Zero is none, and no cap. */
  cashbackRateE4: number | null;
  cashbackCap: Paise | null;
  note: string | null;
}

/** A change to a card's terms as a form writes it: anything left off is
 *  something the change says nothing about. */
export interface CardTermChange {
  creditLimit?: Paise | null;
  statementDay?: number | null;
  dueDay?: number | null;
  cashbackRateE4?: number | null;
  cashbackCap?: Paise | null;
}

/** One card, and everything the tab says about it. */
export interface CardStat {
  id: string;
  name: string;
  institution: string | null;
  color: string;
  icon: string;
  /** Owed right now; zero on a card sitting in credit. */
  outstanding: Paise;
  /** The ledger's own figure: negative while anything is owed. */
  balance: Paise;
  creditLimit: Paise;
  /** Limit less outstanding. Zero when no limit is set. */
  available: Paise;
  /** The limit as it stood at the end of the window this card was read over:
   *  today's limit for a window running up to now, and the older figure for
   *  one that has closed. */
  windowCreditLimit: Paise;
  statementDay: number;
  dueDay: number;
  /** Null on a card whose cycle isn't tracked. */
  statementOn: string | null;
  dueOn: string | null;
  statementTotal: Paise;
  /** What is left of the bill, and what has been spent since it was cut.
   *  The two always add up to `outstanding`. */
  billed: Paise;
  unbilled: Paise;
  paidSince: Paise;
  /** Spending over the window on screen, refunds netted off as everywhere
   *  else in the book, and the same figure for the window before it. */
  spend: Paise;
  prevSpend: Paise;
  paid: Paise;
  charges: number;
  lastUsed: string | null;
  /** What the card gives back today, and the most a cycle earns. */
  cashbackRateE4: number;
  cashbackCap: Paise;
  /** Earned and not credited yet — the open cycle's — and the day it lands. */
  cashbackPending: Paise;
  cashbackCreditsOn: string | null;
  /** What the window's purchases earned back, and everything ever credited. */
  cashback: Paise;
  cashbackTotal: Paise;
  /** The last dozen cycles, oldest first, the open one last. */
  cycles: CardCycle[];
  topCategories: CategorySlice[];
  topMerchants: MerchantSlice[];
}

export interface CardsOverview {
  month: string;
  span: number;
  outstanding: Paise;
  creditLimit: Paise;
  available: Paise;
  billed: Paise;
  unbilled: Paise;
  spend: Paise;
  prevSpend: Paise;
  paid: Paise;
  /**
   * Every card together, month by month: spent against paid off. Calendar
   * months rather than cycles, because two cards close on different days and
   * only the calendar is common to both.
   */
  monthly: FlowPoint[];
  cards: CardStat[];
}

/* -------------------------------------------------------------- templates */

/**
 * A transaction worth writing more than once, kept by name: the rent, the
 * Friday groceries, the standing transfer into savings. It holds the shape of
 * a posting rather than a posting — no date, because the date is the one
 * thing that is never the same twice.
 *
 * It holds what was on the form when it was kept, blanks included: a field
 * left empty is empty in the template, and empty again every time it is used.
 */
export interface TxTemplate {
  id: string;
  name: string;
  kind: TxKind;
  /** Zero means it was left blank, and the sheet opens on an empty well. */
  amount: Paise;
  /** Nullable where a posting's is not: an account can be deleted out from
   *  under a template, and the template is still worth keeping. */
  accountId: string | null;
  toAccountId: string | null;
  categoryId: string | null;
  merchant: string;
  note: string | null;
  /** How many postings have been written from it, and when the last was. */
  usedCount: number;
  lastUsedAt: string | null;
  createdAt: string;
  accountName: string | null;
  accountColor: string | null;
  toAccountName: string | null;
  categoryName: string | null;
  categoryIcon: string | null;
  categoryColor: string | null;
  /** The parts a templated bill is filed under; they add up to `amount`. */
  splits: TemplateSplit[];
  /** Labels every posting written from it should wear. */
  labels: TxLabel[];
}

/** One line of a templated split bill. */
export interface TemplateSplit {
  id: string;
  templateId: string;
  amount: Paise;
  categoryId: string | null;
  note: string | null;
  sortOrder: number;
  categoryName: string | null;
  categoryIcon: string | null;
  categoryColor: string | null;
}

export interface TxTemplateInput {
  id?: string | null;
  name: string;
  kind: TxKind;
  /** Zero for a template that does not carry an amount. */
  amount: Paise;
  accountId: string | null;
  toAccountId: string | null;
  categoryId: string | null;
  merchant: string;
  note: string | null;
  /** A template is written whole every time, so unlike a posting there is
   *  nothing half-saved to leave alone: what is sent is what it becomes. */
  splits?: TransactionSplitInput[] | null;
  labelIds?: string[] | null;
}

/**
 * Someone money moves between, as the phone's Contacts knows them. Debts,
 * splits and payees still name people by plain text; this is what is known
 * about the person with that name: a face for the avatar, a number, and the
 * contact they are on the iPhone.
 */
export interface Person {
  id: string;
  name: string;
  /** The contact's identifier on the iPhone that linked them. */
  contactId: string | null;
  phone: string | null;
  email: string | null;
  /** A small `data:image/jpeg;base64,…` thumbnail. */
  photo: string | null;
  updatedAt: string;
}

export interface PersonInput {
  id?: string | null;
  name: string;
  contactId?: string | null;
  phone?: string | null;
  email?: string | null;
  photo?: string | null;
}

export interface LabelInput {
  id?: string | null;
  name: string;
  color: string;
  /** Left off, a label is one you can see. Silence is always asked for. */
  silent?: boolean;
}

/**
 * A change applied to a run of postings at once. Anything left off is left
 * alone; the two `clear` flags say "empty it" as against "don't touch it".
 */
export interface TransactionPatch {
  categoryId?: string | null;
  clearCategory?: boolean;
  accountId?: string | null;
  merchant?: string | null;
  note?: string | null;
  clearNote?: boolean;
}

/** What a bulk edit came to: changed, and left alone because it didn't apply. */
export interface BulkResult {
  changed: number;
  skipped: number;
}

export interface TransactionQuery {
  search?: string | null;
  /** Only postings carrying one of these labels. */
  labelIds?: string[] | null;
  /** Only postings kept in one of these folders. */
  folderIds?: string[] | null;
  kinds?: TxKind[] | null;
  accountIds?: string[] | null;
  /** Which side of a posting the accounts must be on. Only transfers differ. */
  accountSide?: 'either' | 'from' | 'to' | null;
  categoryIds?: string[] | null;
  /** Categories to leave out: the opposite of `categoryIds`, read the same
   *  way, so a split bill goes with any category it was cut into. */
  excludeCategoryIds?: string[] | null;
  /** `me` for what left an account of yours, `others` for the bills somebody
   *  else paid. Left off, both. */
  paidBy?: 'me' | 'others' | null;
  from?: string | null;
  to?: string | null;
  limit?: number | null;
  /** Rows to skip, for paging a long ledger. */
  offset?: number | null;
}

/** What a filtered ledger comes to, whatever slice of it is on screen. */
export interface TransactionSummary {
  count: number;
  income: Paise;
  expense: Paise;
  transferred: Paise;
}

export interface CategorySlice {
  categoryId: string;
  name: string;
  icon: string;
  color: string;
  total: Paise;
  count: number;
  /** Leaf categories rolled into this group, largest first. */
  children: CategorySlice[];
}

export interface FlowPoint {
  bucket: string;
  income: Paise;
  expense: Paise;
}

export interface MerchantSlice {
  merchant: string;
  total: Paise;
  count: number;
}

export interface Overview {
  /** Last month of the window, as YYYY-MM. */
  month: string;
  /** How many months the window covers, counting back from `month`. */
  span: number;
  /** Accounts plus what you are owed, minus what you owe. */
  netWorth: Paise;
  liquid: Paise;
  /** Negative account balances plus borrowed debt. */
  debt: Paise;
  lentOutstanding: Paise;
  borrowedOutstanding: Paise;
  /** What the holdings on the Investments screen are worth today. */
  investments: Paise;
  income: Paise;
  expense: Paise;
  prevIncome: Paise;
  prevExpense: Paise;
  balanceSeries: Paise[];
  /** The same, for the spendable accounts alone: no cards, no investments. */
  liquidSeries: Paise[];
  dailyFlow: FlowPoint[];
  monthlyFlow: FlowPoint[];
  topCategories: CategorySlice[];
  topMerchants: MerchantSlice[];
}

/* ------------------------------------------------------------------ debts */

export type DebtDirection = 'lent' | 'borrowed';

export interface DebtPayment {
  id: string;
  debtId: string;
  amount: Paise;
  occurredAt: string;
  note: string | null;
  transactionId: string | null;
  transactionLabel: string | null;
  /** The account the money moved through, for a posting this repayment
   *  wrote itself. Null when it linked one of yours, or posted nothing. */
  cashAccountId: string | null;
  /** Set on each piece of one repayment spread over somebody's debts. The
   *  pieces are one repayment, and are changed and removed together. */
  spreadId: string | null;
  createdAt: string;
}

export interface DebtPaymentInput {
  id?: string | null;
  debtId: string;
  amount: Paise;
  occurredAt: string;
  note: string | null;
  transactionId: string | null;
  /** Set it and the repayment posts a transfer — into this account for money
   *  coming back to you, out of it for money going to them. Exclusive with
   *  `transactionId`; leave both empty and nothing is written. */
  cashAccountId?: string | null;
}

/** More money handed over against a debt already open. Shaped exactly like
 *  a repayment, and differing only in which way the money went. */
export type DebtAddition = DebtPayment;
export type DebtAdditionInput = DebtPaymentInput;

/** One repayment from somebody with several debts open, laid over them
 *  oldest first. Anything beyond what they owe sits on the newest. */
export interface PersonRepaymentInput {
  /** The repayment being changed, when one is. */
  spreadId: string | null;
  direction: DebtDirection;
  counterparty: string;
  amount: Paise;
  occurredAt: string;
  note: string | null;
  transactionId: string | null;
  cashAccountId?: string | null;
}

export interface Debt {
  id: string;
  /** lent = they owe you · borrowed = you owe them */
  direction: DebtDirection;
  counterparty: string;
  /** Everything handed over: what it opened at, and every addition since. */
  principal: Paise;
  /** What the debt opened at, before anything was added to it — the figure
   *  the form for editing the debt changes. */
  opening: Paise;
  openedOn: string;
  dueOn: string | null;
  note: string | null;
  settledAt: string | null;
  createdAt: string;
  transactionId: string | null;
  transactionLabel: string | null;
  /** True when this debt is one person's share of a split bill. */
  fromSplit: boolean;
  paid: Paise;
  added: Paise;
  outstanding: Paise;
  settled: boolean;
  payments: DebtPayment[];
  additions: DebtAddition[];
}

export interface DebtInput {
  id?: string | null;
  direction: DebtDirection;
  counterparty: string;
  principal: Paise;
  openedOn: string;
  dueOn: string | null;
  note: string | null;
  transactionId: string | null;
  settled?: boolean | null;
}

/* ------------------------------------------------------------ investments */

/** What a holding is. The two deposits are valued by what they earn; the
 *  other two by what a market says they would fetch. */
export type HoldingKind = 'gold' | 'fund' | 'fd' | 'rd';

/** The tabs the Investments screen is divided into — deposits share one. */
export type InvestmentTab = 'fund' | 'gold' | 'deposit';

export const isDeposit = (kind: HoldingKind) => kind === 'fd' || kind === 'rd';
export type LotKind = 'buy' | 'sell';

/**
 * Grams, units and per-unit prices cross the wire as integers scaled by 10^4,
 * for the same reason money crosses as paise: so nothing is ever a float.
 */
export type Scaled = number;

export interface InvestmentLot {
  id: string;
  holdingId: string;
  kind: LotKind;
  quantityE4: Scaled;
  amount: Paise;
  /** When the money moved — the date the ledger posting carries. */
  occurredAt: string;
  /** When the units were credited, when that was another day. Null means the
   *  units landed the day the money moved. */
  allottedAt: string | null;
  transactionId: string | null;
  transactionLabel: string | null;
  /** Where the money came from on a buy, or went to on a sale. */
  cashAccountId: string | null;
  /** Whether the lot wrote that posting itself, or you linked one of yours. */
  ownsTransaction: boolean;
  note: string | null;
  createdAt: string;
}

export interface InvestmentLotInput {
  id?: string | null;
  holdingId: string;
  kind: LotKind;
  quantityE4: Scaled;
  amount: Paise;
  /** When the money moved. */
  occurredAt: string;
  /** When the units were credited, if that was another day — an SIP is
   *  debited on one date and allotted at another day's NAV. */
  allottedAt: string | null;
  note: string | null;
  /** Set it and the lot posts a transfer; leave it null and nothing moves. */
  cashAccountId: string | null;
  /** A posting already in your book that this lot describes. Exclusive with
   *  `cashAccountId`: the lot either writes a transfer or points at one. */
  transactionId: string | null;
}

export interface Holding {
  id: string;
  kind: HoldingKind;
  name: string;
  accountId: string | null;
  accountName: string | null;
  schemeCode: string | null;
  isin: string | null;
  /** 10000 is 24K, 9160 is 22K, 7500 is 18K. */
  purityE4: Scaled | null;
  note: string | null;
  closedAt: string | null;
  createdAt: string;
  /**
   * The day gold came into your hands, when it is known — what the value
   * line counts it from. Null for a fund, which is dated by its lots.
   */
  acquiredOn: string | null;
  /** A deposit's annual rate, scaled by 10^4: 7.25% is 72500. */
  rateE4: Scaled | null;
  /** The day a deposit started earning, and the day it comes back. */
  openedOn: string | null;
  maturesOn: string | null;
  /** What a deposit will be worth the day it matures. Zero for everything
   *  else, and for a deposit with no maturity date to reach. */
  maturityValue: Paise;
  /** What a recurring deposit puts in each month. The book keeps a plan for
   *  it, so it falls due on the Planned screen. Zero on everything else. */
  instalment: Paise;
  /** Paid in and not yet allotted: purchases whose units the AMC has still to
   *  credit. Counted into `marketValue` at cost — the money is real either
   *  way — and zero once every purchase has its units. */
  pending: Paise;
  /** Grams for gold, units for a fund. */
  unitsE4: Scaled;
  /** Both are zero for gold: an object you own, not a position you traded. */
  invested: Paise;
  realised: Paise;
  /** Rupees per gram or unit, scaled. null until a price has been fetched. */
  priceE4: Scaled | null;
  priceAsOf: string | null;
  marketValue: Paise;
  totalReturn: Paise;
  closed: boolean;
  lots: InvestmentLot[];
}

export interface HoldingInput {
  id?: string | null;
  kind: HoldingKind;
  name: string;
  accountId: string | null;
  schemeCode: string | null;
  isin: string | null;
  purityE4: Scaled | null;
  /** Grams of gold held, scaled. Gold is weighed, not traded, so this is the
   *  whole of the position; a fund ignores it and counts its lots instead. */
  gramsE4: Scaled | null;
  /** The day it was acquired, YYYY-MM-DD. Optional — plenty of gold has been
   *  in the family longer than anyone remembers. */
  acquiredOn: string | null;
  /** A deposit's terms: the annual rate scaled by 10^4, and its two dates. */
  rateE4?: Scaled | null;
  openedOn?: string | null;
  maturesOn?: string | null;
  /** What a recurring deposit puts in each month. Ignored on anything else. */
  instalment?: Paise | null;
  note: string | null;
  closed?: boolean | null;
}

/**
 * One day on a price line: rupees per gram or per unit, scaled by 10^4, on
 * the date that price was published. Points arrive oldest first.
 */
export interface PricePoint {
  asOf: string;
  priceE4: Scaled;
}

/**
 * One day on a value line: what something was worth, in paise. A price line
 * says what a gram went for; this says what the pile of them came to — and
 * it is what the charts actually plot, prices mapped onto it.
 */
export interface ValuePoint {
  asOf: string;
  value: Paise;
}

export interface Scheme {
  schemeCode: string;
  schemeName: string;
}

/* ------------------------------------------------------- statement import */

export type StatementDirection = 'debit' | 'credit';

/** One line of a bank statement, as parsed. */
export interface StatementRow {
  /** ISO date, YYYY-MM-DD. */
  date: string;
  narration: string;
  refNo: string;
  amount: Paise;
  /** debit = money left the account · credit = money arrived. */
  direction: StatementDirection;
  balance: Paise | null;
}

/** A statement row held against the book: already in it, or new with a guess. */
export interface ImportPreviewRow {
  row: StatementRow;
  status: 'new' | 'matched';
  matchedId: string | null;
  /** What the matched posting says of itself — merchant and category. */
  matchedSummary: string | null;
  /** The day the book's copy sits on — interesting when it differs. */
  matchedOn: string | null;
  kind: TxKind;
  categoryId: string | null;
  /** The other account, when the suggestion is a transfer. */
  transferAccountId: string | null;
  merchant: string;
  /** The suggestion came from a remembered rule; confirmed means a person
   *  verified that rule rather than the seeder guessing it. */
  fromRule: boolean;
  ruleConfirmed: boolean;
  /** Rows sharing this key are the same counterparty. */
  matchKey: string | null;
}

/** Where Flow gets its Claude credential from, and what else is set up. */
export interface AiStatus {
  /** The CLI's sign-in, a key in the Keychain, or a key in the environment —
   *  or null, when Claude can't be reached. */
  source: 'ant' | 'keychain' | 'env' | null;
  /** Where Anthropic's `ant` CLI was found, when it was. */
  antPath: string | null;
  antSignedIn: boolean;
  /** Why the CLI didn't hand over a token, when it is installed. */
  antProblem: string | null;
  hasKey: boolean;
  hasEnvKey: boolean;
  model: string;
}

/** One day's requests to one Claude model for one purpose, added up. */
export interface ClaudeUsageRow {
  /** YYYY-MM-DD. */
  day: string;
  source: 'ask' | 'statement' | 'capture' | 'island' | 'email';
  model: string;
  requests: number;
  /** Tokens sent, neither read from the cache nor written to it. */
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
  /** Billionths of a dollar, of the requests whose model has a known price. */
  cost: number;
  unpriced: number;
  /** Requests that ended early, so their tokens are an undercount. */
  partial: number;
}

/** One transaction Claude read off a statement, with its guess at filing. */
export interface AiRow {
  row: StatementRow;
  kind: TxKind;
  categoryId: string | null;
  transferAccountId: string | null;
  /** A clean merchant or counterparty name. */
  description: string;
  note: string;
  confidence: 'high' | 'medium' | 'low';
  /** The file it came from. */
  file: string;
}

/** How far a read has got, sent while Claude is working. */
export interface AiReadProgress {
  run: string;
  file: string;
  fileIndex: number;
  fileCount: number;
  phase: 'sending' | 'reading' | 'done';
  found: number;
}

/** A change Claude asked to make, waiting on the user. */
export interface AiPendingChange {
  /** The tool call's id: what the user's answer is keyed by. */
  id: string;
  tool: string;
  title: string;
  lines: string[];
  /** The change laid out for its card. Missing on changes saved before
   *  cards were drawn this way, which fall back to `lines`. */
  card?: AiChangeCard | null;
}

export interface AiChangeCard {
  action: 'add' | 'edit' | 'change' | 'delete' | 'category' | 'label' | 'import';
  fields: { name: string; from: string | null; to: string }[];
  rows: {
    date: string; merchant: string; amount: Paise; kind: TxKind; account: string; filed: string;
    /** The description it had, when the change gives it a new one. */
    was?: string;
    /** The note the change gives it. */
    note?: string;
  }[];
  /** Rows touched beyond those listed. */
  more: number;
  notes: string[];
}

export interface AiChatReply {
  messages: unknown[];
  /** When there are any, the conversation waits on the user's answer. */
  pending: AiPendingChange[];
}

/** A saved conversation, as the list shows it. */
export interface ChatSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface SavedChat {
  id: string;
  title: string;
  messages: unknown[];
  pending: AiPendingChange[];
}

/** What a chat run is doing, as it does it. */
export interface AiChatProgress {
  run: string;
  /** text: a piece of the answer · tool: a lookup starting (input set once
   *  it is complete) · tool_done: a lookup finished · step: a new round trip */
  kind: 'text' | 'tool' | 'tool_done' | 'step';
  text?: string;
  tool?: string;
  input?: unknown;
  error?: string;
  rows?: number;
}

/** One row the user agreed to bring in: the statement's line, and the full
 *  posting it should become — whatever the transaction sheet wrote, splits,
 *  shares and all. */
export interface ImportCommitRow {
  row: StatementRow;
  input: TransactionInput;
  /** Arrives wearing the Triage label, to be verified by hand. */
  triage: boolean;
  /** A person shaped this filing in the review — teach the rule right away,
   *  the way confirming in triage would. */
  learn: boolean;
  /** Whether this row should move the balances it touches. False for money
   *  the current balance has already seen: it is recorded, and the opening
   *  balances it touches absorb it so nothing moves. */
  affectsBalance: boolean;
}

export interface ImportResult {
  inserted: number;
  triaged: number;
  /** How many inserted rows were recorded without moving a balance. */
  balanceNeutral: number;
  /** How many debts were opened alongside their postings. */
  debts: number;
  /** What the account's opening balance absorbed so the current balance
   *  stayed put while that history went in. */
  openingAdjustment: Paise;
}

/* --------------------------------------------------------------- captures */

/**
 * A sentence said to a phone, waiting to become a posting.
 *
 * Everything the resolver worked out is optional, because a capture that
 * reaches the Inbox is by definition one where something could not be. The
 * words are never optional: what was actually said is the only thing that can
 * settle an argument with a bad reading.
 */
export interface Capture {
  id: string;
  /** The dictated words, exactly as they arrived. */
  said: string;
  /** The whole line the phone wrote, JSON and all. Empty on captures read
   *  before the book started keeping it. */
  raw: string;
  /** `siri` for the Shortcut, `text` for a line appended by hand. */
  source: string;
  capturedAt: string;
  /** pending | posted | dismissed. */
  status: string;
  /** The posting it became, once it has become one. */
  transactionId: string | null;
  kind: TxKind | null;
  /** Zero when no figure could be read out of the sentence. */
  amount: Paise;
  accountId: string | null;
  accountName: string | null;
  toAccountId: string | null;
  toAccountName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryIcon: string | null;
  categoryColor: string | null;
  categoryGroupName: string | null;
  merchant: string;
  occurredAt: string | null;
  /** On a transfer, when it arrived, if a later day than it was sent. */
  receivedAt: string | null;
  note: string | null;
  /** What is missing, in words: "amount", "account", "category". */
  unresolved: string[];
  /** Parts of the bill Claude read as filed apart. Empty for most. */
  splits: TransactionSplitInput[];
  /** Other people's parts of the bill Claude read. Empty for most. */
  shares: TransactionShareInput[];
  /** Why Claude couldn't read it, when it couldn't. */
  problem: string | null;
  /** Why Claude wants it reviewed: what is missing, what it guessed, or
   *  just a second look. */
  review: string | null;
  /** Where to open the original: an email's own address, or empty. */
  link: string;
  /** Entries this may be the same payment as, nearest first. */
  matches: CaptureMatch[];
}

/** An entry a capture might be about. */
export interface CaptureMatch {
  transactionId: string;
  merchant: string;
  amount: Paise;
  occurredAt: string;
  accountName: string;
  categoryName: string | null;
}

/** One account of a payment, on the transaction's page. See docs/signals.md. */
export interface SignalSource {
  id: string;
  source: string;
  /** payment | detail | stated, or empty on older ones. */
  evidence: string;
  capturedAt: string;
  said: string;
  reference: string;
  link: string;
  /** Joined to an entry already there, so it can be taken off again. */
  linked: boolean;
  /** Whether flow joined it by itself. */
  auto: boolean;
  filled: SignalField[];
  /** What it says that the entry doesn't. */
  offers: { field: SignalField; says: string }[];
  items: TransactionSplitInput[];
}

export type SignalField = 'merchant' | 'category' | 'note' | 'amount' | 'splits';

/** What matching would make of everything captured so far. */
export interface SignalDryRun {
  checked: number;
  agreed: number;
  missed: number;
  doubles: {
    transactionId: string;
    said: string;
    source: string;
    merchant: string;
    amount: Paise;
    occurredAt: string;
    other: CaptureMatch;
  }[];
  wouldAsk: number;
}

export type MailProvider = 'gmail' | 'icloud';

export interface MailStatus {
  accounts: { provider: MailProvider; address: string; checkedAt: string | null; problem: string | null }[];
  senders: string[];
  /** Whether this device reads the mail: the one that holds the book. */
  here: boolean;
}

export interface MailSuggestion {
  address: string;
  name: string;
  count: number;
}

export interface MailChecked {
  read: number;
  filed: number;
  asking: number;
  problems: string[];
}

/** What one read of the drop file did. */
export interface CaptureSync {
  /** Captures nobody had seen before this read. */
  found: number;
  /** How many went straight into the ledger, wearing Triage. */
  posted: number;
  /** How many are waiting for a person. */
  pending: number;
  /** Where the drop file is read from, and where the book is written out for
   *  the phone to read — a Shortcut pointed at the wrong folder looks exactly
   *  like a book that heard nothing. */
  inbox: string;
  book: string;
}

/* -------------------------------------------------------- planned payments */

/** The rhythms a plan can keep. */
export type PlanCadence =
  | 'weekly'
  | 'fortnightly'
  | 'monthly'
  | 'quarterly'
  | 'half_yearly'
  | 'yearly';

/** Where a plan stands right now. */
export type PlanStatus =
  | 'upcoming'
  | 'due'
  | 'overdue'
  /** Was being paid, then stopped: three cycles with nothing against it. */
  | 'lapsed'
  | 'ended'
  | 'archived';

/** One posting a plan has collected, for the little history a card shows. */
export interface PlanPosting {
  id: string;
  occurredAt: string;
  amount: Paise;
}

/**
 * A payment that comes round again: rent, an EMI, a subscription, a salary.
 *
 * Everything from `nextDue` down is read off the ledger rather than stored,
 * so a plan can never disagree with the postings that answer to it.
 */
export interface Plan {
  id: string;
  name: string;
  kind: TxKind;
  /**
   * What it comes to. This is the figure the plan is for — not an average of
   * what has been paid before, which is history rather than what falls due
   * next.
   */
  amount: Paise;
  accountId: string | null;
  accountName: string | null;
  accountColor: string | null;
  toAccountId: string | null;
  toAccountName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryIcon: string | null;
  categoryColor: string | null;
  merchant: string;
  note: string | null;
  cadence: PlanCadence;
  /** Every *n* of those. 1 for the ordinary case. */
  every: number;
  /**
   * A date the cycle lands on. Every other due date is counted from it, in
   * both directions — which is how a plan adopted today arrives carrying the
   * payments already behind it.
   */
  anchorOn: string;
  endsOn: string | null;
  archived: boolean;
  createdAt: string;

  /** The next cycle nobody has paid. Null once the plan has run out. */
  nextDue: string | null;
  /** Days from today; negative when it is already past. */
  daysUntil: number | null;
  status: PlanStatus;
  /** Cycles gone by with nothing paid against them. */
  missed: number;
  lastPaidOn: string | null;
  lastAmount: Paise;
  /** The mean of what it has lately actually cost. */
  averageAmount: Paise;
  paidCount: number;
  observedTotal: Paise;
  /** What it comes to a month, and a year, whatever its cadence. */
  monthlyAmount: Paise;
  yearlyAmount: Paise;
  /** The last payment against the expected amount; positive is a rise. */
  drift: Paise;
  /** The last few payments, oldest first. */
  recent: PlanPosting[];
}

export interface PlanInput {
  id?: string | null;
  name: string;
  kind: TxKind;
  amount: Paise;
  accountId: string | null;
  toAccountId: string | null;
  categoryId: string | null;
  merchant: string;
  note: string | null;
  cadence: PlanCadence;
  every?: number | null;
  anchorOn: string;
  endsOn: string | null;
  archived?: boolean | null;
}

/** One turn of one plan, on the day it falls. What a calendar is made of. */
export interface PlanOccurrence {
  planId: string;
  name: string;
  kind: TxKind;
  dueOn: string;
  amount: Paise;
  merchant: string;
  categoryIcon: string | null;
  categoryColor: string | null;
  accountName: string | null;
  /** Whether a posting in the book answers for this cycle. */
  paid: boolean;
  transactionId: string | null;
  actualAmount: Paise;
  /** Deliberately let go rather than paid. */
  skipped: boolean;
}

// ------------------------------------------------------------------ tax

/** One line of working behind a head: a category it came from, or a
 *  counterparty who paid it. */
export interface TaxSlice {
  id: string;
  label: string;
  icon: string | null;
  color: string | null;
  total: Paise;
  count: number;
}

/** Everything filed under one tax tag for the year. An empty `tag` is the
 *  pile that has not been filed at all. */
export interface TaxHead {
  tag: string;
  total: Paise;
  count: number;
  prevTotal: Paise;
  categories: TaxSlice[];
  sources: TaxSlice[];
  /** Twelve figures, April first. */
  monthly: Paise[];
}

/** An advance-tax instalment date and the income that had landed by it. The
 *  instalment itself is a share of a liability Midas will not guess. */
export interface TaxQuarter {
  label: string;
  dueOn: string;
  /** The statutory cumulative share: 15, 45, 75, 100. */
  share: number;
  income: Paise;
  past: boolean;
}

export interface TaxYear {
  /** The calendar year the financial year opens in: 2025 is FY 2025-26. */
  fy: number;
  label: string;
  assessment: string;
  startsOn: string;
  endsOn: string;
  closed: boolean;
  income: Paise;
  prevIncome: Paise;
  classified: Paise;
  unclassified: Paise;
  unclassifiedCount: number;
  heads: TaxHead[];
  deductions: TaxHead[];
  quarters: TaxQuarter[];
  interest: TaxSlice[];
  unfiled: Transaction[];
  untaggedCategories: number;
}

/* ------------------------------------------------------------ companion */

/** Which device holds the book. The owner applies everyone's changes and
 *  publishes; a companion works on a copy and queues its changes. */
export type CompanionRole = 'owner' | 'companion';

/** Where the shared book stands, as this device sees it. */
/** One daily copy of the book, kept on this device. */
export interface Backup {
  name: string;
  /** When it was taken, in milliseconds since the epoch. */
  at: number;
  bytes: number;
}

export interface BackupStatus {
  dir: string;
  /** How many copies are kept before the oldest is removed. */
  keep: number;
  /** Newest first. */
  backups: Backup[];
}

export interface CompanionStatus {
  role: CompanionRole;
  /** This device's name in the shared folder, once it has one. */
  device: string | null;
  /** The folder the two devices share; null is off. */
  dir: string | null;
  /** How many snapshots have been published. */
  version: number;
  /** Per device, the last of its changes applied. */
  applied: Record<string, number>;
  /** Changes held for a person. */
  conflicts: number;
}

/** What taking in the owner's snapshot did. */
export interface CompanionCaughtUp {
  version: number;
  /** This device's own changes laid back over it, or on a take-over, the
   *  queued changes applied. */
  replayed: number;
}

export interface CompanionSnapshot {
  version: number;
  takenAt: string;
  applied: Record<string, number>;
}

export interface CompanionApplied {
  applied: number;
  held: number;
}

/** A change from the phone that was not applied, and why. */
export interface CompanionConflict {
  id: string;
  device: string;
  seq: number;
  cmd: string;
  args: unknown;
  reason: string;
  createdAt: string;
}

/* ---------------------------------------------------- captures read by Claude */

/** A picture to log: a screenshot of a payment, a receipt, a PDF. */
export interface CaptureImage {
  mediaType: string;
  /** Base64, without the data: prefix. */
  data: string;
}

/** What happened to one capture Claude read. */
/** What the share sheet's Advanced options asked of a capture. */
export interface CaptureAsked {
  /** YYYY-MM-DD: the day the money moved, whatever the picture says. */
  when?: string | null;
  /** Wait in the Inbox for a look, however sure Claude is. */
  hold?: boolean;
  folderId?: string | null;
  labelIds?: string[];
  /** `sms` for a bank message the Shortcuts automation passed on, `watch`
   *  for words said to the Watch that wait to be read. */
  source?: string | null;
}

export interface CaptureIngested {
  id: string;
  status: 'posted' | 'pending' | 'dismissed';
  transactionId: string | null;
  /** One line saying what it became, or why it waits. */
  summary: string;
}

/** One share left by the share extension. See src-tauri/src/shared.rs. */
export interface SharedItem {
  id: string;
  at: string;
  /** log: Claude logs it as a transaction. ask: attach it to a chat. */
  intent: 'log' | 'ask';
  note: string;
  text: string;
  /** The account picked in the sheet, by name, or empty to let Claude pick. */
  account: string;
  /** Split into items, from the sheet's Advanced. Off: Claude decides. */
  split: boolean;
  /** The day the money moved, YYYY-MM-DD, or empty to read it off the picture. */
  when: string;
  /** Hold for review: wait in the Inbox however sure Claude is. */
  hold: boolean;
  /** The folder it goes into, by id, or empty. */
  folderId: string;
  /** The labels it wears, by id. */
  labelIds: string[];
  /** `sms` for a bank message the Shortcuts automation passed on, `watch`
   *  for words said to the Watch that wait to be read. */
  source?: string;
  /** Absolute paths in the App Group container. */
  files: string[];
}

/* ------------------------------------------------------------ wifi sync */

/** A device this one is paired with for Wi-Fi sync. */
export interface WifiPeer {
  id: string;
  name: string;
  /** The Mac's `.local` name, on the phone. */
  host: string | null;
  /** Its address when last reached. */
  addr: string | null;
  port: number;
  pairedAt: string;
  lastSync: string | null;
  lastError: string | null;
}

/** Wi-Fi sync, as this device sees it. */
export interface WifiStatus {
  /** This device's name, as the other one shows it. */
  name: string;
  /** Where the Mac listens. Null on the phone, which only calls. */
  listening: { host: string | null; addr: string | null; port: number } | null;
  /** An open pairing window on the Mac. */
  pairing: { code: string; secondsLeft: number } | null;
  peers: WifiPeer[];
  auto: boolean;
  syncing: boolean;
}

/** A Mac found on this Wi-Fi. */
export interface WifiFound {
  name: string;
  host: string;
  port: number;
  id: string | null;
}

/** What the iPhone took in from a Mac the first time they synced, when
 *  each had a book of its own and the two became one. */
export interface WifiCombined {
  transactions: number;
  other: number;
  matched: number;
}

/** What one Wi-Fi round did. */
export interface WifiReport {
  peer: string;
  applied: number;
  held: number;
  caughtUp: boolean;
  combined: WifiCombined | null;
  at: string;
}
