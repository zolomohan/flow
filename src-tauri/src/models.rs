use serde::{Deserialize, Serialize};

/// All monetary values are stored and transported as integer **paise**
/// (1 rupee = 100 paise) so that arithmetic is exact.
pub type Paise = i64;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub name: String,
    /// bank | cash | credit | wallet | investment
    pub kind: String,
    pub institution: Option<String>,
    pub opening_balance: Paise,
    pub color: String,
    pub icon: String,
    pub archived: bool,
    pub sort_order: i64,
    pub created_at: String,
    /// Credit limit for a card, in paise. Zero means "not tracked".
    pub credit_limit: Paise,
    /// The day of the month a card's statement closes, 1–31. Zero means the
    /// cycle isn't tracked, and the card is read by calendar month like
    /// everything else. A day past the end of a short month falls on its
    /// last day rather than sliding into the next.
    pub statement_day: i64,
    /// The day of the month the bill has to be paid by, 1–31. Counted from
    /// the statement: the first such day after the cycle closed, so a card
    /// billed on the 2nd and due on the 22nd is the same month, and one due
    /// on the 1st is the month after.
    pub due_day: i64,
    /// What the card gives back on a purchase today, as a percentage scaled
    /// by 10^4 (10% is 100_000), and the most it gives back in one cycle.
    /// Read off its terms; zero on either means none, or no cap.
    pub cashback_rate_e4: i64,
    pub cashback_cap: Paise,
    /// Derived: opening balance folded with every posting that touches it.
    pub balance: Paise,
    /// Derived: what the holdings parked in this account are worth today, less
    /// the basis their own postings already put on `balance`. Add it to
    /// `balance` for what the account is actually worth. Zero everywhere no
    /// holding sits — and the whole market value of gold, which is weighed
    /// rather than bought and so posts nothing to the ledger at all.
    pub revaluation: Paise,
    /// The book's own account rather than one of yours — the one every debt
    /// runs through. It cannot be renamed, archived or deleted, and it is not
    /// shown among your accounts: it is bookkeeping, not a place money sits.
    pub system: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountInput {
    pub id: Option<String>,
    pub name: String,
    pub kind: String,
    pub institution: Option<String>,
    pub opening_balance: Paise,
    pub color: String,
    pub icon: String,
    // No limit and no cycle days: a card's terms are the run of days they
    // changed on, kept in `card_terms`, and the account's own figures are
    // derived from those. Saving this form must never touch them.
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: String,
    /// income | expense
    pub kind: String,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub sort_order: i64,
    /// `None` for a top-level group. Categories nest exactly one level:
    /// a parent may hold transactions of its own as well as children.
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryInput {
    pub id: Option<String>,
    pub kind: String,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transaction {
    pub id: String,
    /// income | expense | transfer
    pub kind: String,
    pub amount: Paise,
    pub account_id: String,
    pub to_account_id: Option<String>,
    pub category_id: Option<String>,
    pub merchant: String,
    pub note: Option<String>,
    /// ISO-8601 local datetime, e.g. 2026-08-29T14:05. On a transfer this
    /// is the day it was sent: when the money left `account_id`.
    pub occurred_at: String,
    /// On a transfer, when the money landed in `to_account_id`. `None` is the
    /// same moment it was sent, which is every transfer that didn't take a
    /// day or two to clear. Always `None` on anything that isn't a transfer.
    pub received_at: Option<String>,
    /// The day this posting sits on in the ledger being read: the sent date,
    /// unless the ledger is filtered to the account a transfer went into,
    /// when it is the received date. Only `list_transactions` fills it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ledger_at: Option<String>,
    pub created_at: String,
    // Denormalised for rendering without a second round-trip.
    pub account_name: String,
    pub account_color: String,
    pub to_account_name: Option<String>,
    pub category_name: Option<String>,
    pub category_icon: Option<String>,
    pub category_color: Option<String>,
    pub category_group_id: Option<String>,
    pub category_group_name: Option<String>,
    /// The line items this posting was split into. Empty for the ordinary
    /// case: one bill, one category. When it is not, the parts add up to
    /// `amount` exactly, so the ledger still sees a single posting.
    pub splits: Vec<TransactionSplit>,
    /// Who else was in on this bill. Each one is a debt of its own, opened by
    /// this posting and repaid on the Debts screen like any other.
    pub shares: Vec<TransactionShare>,
    /// The labels pinned to this posting — "Triage" on anything an import
    /// brought in that hasn't been looked over yet.
    pub labels: Vec<TxLabel>,
    /// The folders keeping this posting. A folder is not a filing and not a
    /// pin — it is a collection something belongs to — so the row says which
    /// ones by name rather than leaving you to open it and find out.
    pub folders: Vec<TxFolder>,
    /// The posting this one gives back, when it is a refund. A refund undoes
    /// what it names rather than being money of its own: the two cancel, and
    /// neither is counted as earned or spent. The money still moved, so both
    /// still count toward the balance.
    pub refund_of: Option<String>,
    /// Who the refunded posting was with, and what it was for, so a row can
    /// say what it undoes without fetching it.
    pub refund_of_merchant: Option<String>,
    pub refund_of_amount: Option<Paise>,
    /// How much of *this* posting has been given back — the refunds naming
    /// it, added up. Zero on almost everything.
    pub refunded: Paise,
    /// What the card gave back on this purchase: its part of the cycle's
    /// cashback. The posting is what was paid; what it cost is this much
    /// less, and that is the figure every total counts.
    pub cashback: Paise,
    /// The cashback as it was said by hand, when the card's rate is not the
    /// answer. `None` lets the card work it out.
    pub cashback_set: Option<Paise>,
    /// Set on the credit a cycle's cashback lands as: the day the cycle
    /// closed. The book writes these and keeps them in step; they are not
    /// money earned, because the purchases already count what came back.
    pub cashback_cycle: Option<String>,
    /// Cashback written down by hand — a Rewards row on the card — that the
    /// card's offer covers. It is the cycle's credit arriving, so it is not
    /// income, and the credit the book writes only tops up what it leaves.
    pub pays_cashback: bool,
}

/// A label as it sits on a posting. The count lives on `Label`, which is the
/// list view's business, not the row's.
/// One folder, as a posting inside it knows it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxFolder {
    pub id: String,
    pub name: String,
    pub color: String,
    pub icon: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxLabel {
    pub id: String,
    pub name: String,
    pub color: String,
    /// A silent label is still pinned, and still worth filtering by; it just
    /// doesn't show on the row. The pin comes back either way, because the
    /// sheet has to know what is already on a posting to unpin it.
    pub silent: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Label {
    pub id: String,
    pub name: String,
    pub color: String,
    /// How many postings carry it right now.
    pub count: i64,
    /// Whether it keeps to itself: a silent label is a way of asking a
    /// question of the ledger, not a mark to be read off a row.
    pub silent: bool,
}

/// One line of a split bill: part of the money, filed on its own.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionSplit {
    pub id: String,
    pub transaction_id: String,
    pub amount: Paise,
    pub category_id: Option<String>,
    pub note: Option<String>,
    pub sort_order: i64,
    // Denormalised, exactly as on the posting itself.
    pub category_name: Option<String>,
    pub category_icon: Option<String>,
    pub category_color: Option<String>,
    pub category_group_id: Option<String>,
    pub category_group_name: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionSplitInput {
    pub id: Option<String>,
    pub amount: Paise,
    pub category_id: Option<String>,
    pub note: Option<String>,
}

/// One person's share of a split bill — a debt, seen from the posting that
/// opened it, so a form can show who owes what without loading every debt.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionShare {
    pub debt_id: String,
    /// lent = they owe you · borrowed = you owe them
    pub direction: String,
    pub counterparty: String,
    pub amount: Paise,
    pub due_on: Option<String>,
    pub note: Option<String>,
    pub paid: Paise,
    pub outstanding: Paise,
    pub settled: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionShareInput {
    /// The debt this share already is, when the split is being edited.
    pub id: Option<String>,
    pub direction: String,
    pub counterparty: String,
    pub amount: Paise,
    pub due_on: Option<String>,
    pub note: Option<String>,
    /// Whether this is one person's part of a bill. A debt entered on the
    /// debts screen writes its posting through here too — it is carried by
    /// that posting the same way, but it is nobody's share of anything, and
    /// saying it is puts "Share of Pooja" under a debt with Pooja. Absent
    /// means a split, which is what every share from the split editor is.
    #[serde(default)]
    pub from_split: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionInput {
    pub id: Option<String>,
    pub kind: String,
    pub amount: Paise,
    pub account_id: String,
    pub to_account_id: Option<String>,
    pub category_id: Option<String>,
    pub merchant: String,
    pub note: Option<String>,
    pub occurred_at: String,
    /// On a transfer, when it arrived in the other account. `None`, or the
    /// same as `occurred_at`, is the day it was sent. Ignored on anything
    /// that isn't a transfer.
    #[serde(default)]
    pub received_at: Option<String>,
    /// Line items to file this posting under. `None` leaves whatever is
    /// already there alone; an empty list clears it back to one category.
    pub splits: Option<Vec<TransactionSplitInput>>,
    /// Who owes what out of this bill. Same rule: `None` changes nothing,
    /// empty clears every share the split opened.
    pub shares: Option<Vec<TransactionShareInput>>,
    /// The labels this posting should wear. `None` leaves whatever is
    /// pinned alone; a list replaces the set outright, empty taking all off.
    #[serde(default)]
    pub label_ids: Option<Vec<String>>,
    /// The posting this one refunds. Set on every save: `None` is a posting
    /// that gives nothing back, which is how a refund is taken off again.
    #[serde(default)]
    pub refund_of: Option<String>,
    /// What the card gave back on it, said by hand. Set on every save as
    /// well: `None` leaves it to the card's rate.
    #[serde(default)]
    pub cashback: Option<Paise>,
}

/// A folder: postings kept together because they belong together, with what
/// is in it already added up. The figures are the ledger's own, so a folder
/// never disagrees with the screen it was gathered from.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub color: String,
    pub icon: String,
    /// What it is for, in your own words. Most folders need none.
    pub note: Option<String>,
    pub created_at: String,
    /// How many postings it holds, and what they come to by direction.
    pub count: i64,
    pub income: Paise,
    pub expense: Paise,
    pub transferred: Paise,
    /// The span it covers: the oldest and newest posting in it. Both are
    /// `None` on a folder with nothing in it yet.
    pub first_at: Option<String>,
    pub last_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInput {
    pub id: Option<String>,
    pub name: String,
    pub color: String,
    pub icon: String,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelInput {
    pub id: Option<String>,
    pub name: String,
    pub color: String,
    /// Left off, a label is one you can see. Silence is always asked for.
    #[serde(default)]
    pub silent: bool,
}

/* --------------------------------------------------------------- captures */

/// A sentence said to a phone, as the Inbox shows it: the words, and what
/// the book managed to make of them. Everything the resolver worked out is
/// optional, because a capture waiting for a person is precisely one where
/// something could not be worked out.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Capture {
    pub id: String,
    /// The dictated words, exactly as they arrived. Never rewritten.
    pub said: String,
    /// The whole line the phone wrote, JSON and all. Empty on captures read
    /// before the book started keeping it.
    pub raw: String,
    /// Where it came from — `siri` for the Shortcut, `text` for a bare line
    /// somebody appended by hand.
    pub source: String,
    pub captured_at: String,
    /// pending | posted | dismissed.
    pub status: String,
    /// The posting it became, once it has become one.
    pub transaction_id: Option<String>,
    /// income | expense | transfer, guessed from the verb.
    pub kind: Option<String>,
    /// Zero when no figure could be read out of the sentence.
    pub amount: Paise,
    pub account_id: Option<String>,
    pub account_name: Option<String>,
    pub to_account_id: Option<String>,
    pub to_account_name: Option<String>,
    pub category_id: Option<String>,
    pub category_name: Option<String>,
    pub category_icon: Option<String>,
    pub category_color: Option<String>,
    pub category_group_name: Option<String>,
    pub merchant: String,
    pub occurred_at: Option<String>,
    /// On a transfer, when it arrived, if that was later than it was sent.
    pub received_at: Option<String>,
    pub note: Option<String>,
    /// What is missing, in words: "amount", "account", "category". The Inbox
    /// says what a row is waiting on rather than making you work it out.
    pub unresolved: Vec<String>,
    /// Parts of the bill Claude read as filed apart. Empty for most.
    pub splits: Vec<TransactionSplitInput>,
    /// Other people's parts of the bill Claude read. Empty for most.
    pub shares: Vec<TransactionShareInput>,
    /// Why Claude couldn't read it, when it couldn't.
    pub problem: Option<String>,
    /// Why Claude wants it reviewed: what is missing, what was guessed, or
    /// just a second look.
    pub review: Option<String>,
    /// Where to open the original, when it was an email.
    #[serde(default)]
    pub link: String,
    /// Entries already in the ledger this may be about, for a person to say.
    #[serde(default)]
    pub matches: Vec<CaptureMatch>,
}

/// An entry in the ledger a capture may be about (`signals.rs`).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureMatch {
    pub transaction_id: String,
    pub merchant: String,
    pub amount: Paise,
    pub occurred_at: String,
    pub account_name: String,
    pub category_name: Option<String>,
}

/// What one read of the drop file did.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSync {
    /// Captures nobody had seen before this read.
    pub found: i64,
    /// How many of those went straight into the ledger, wearing Triage.
    pub posted: i64,
    /// How many are waiting in the Inbox for a person.
    pub pending: i64,
    /// Where the drop file is looked for, and where the book is written out
    /// for the phone to read — a Shortcut pointed at the wrong folder looks
    /// exactly like a book that heard nothing.
    pub inbox: String,
    pub book: String,
}

/* -------------------------------------------------------------- templates */

/// A transaction worth writing more than once, kept by name: the rent, the
/// Friday groceries, the standing transfer into savings. It holds the shape
/// of a posting rather than a posting — no date, because the date is the one
/// thing that is never the same twice.
///
/// It holds what was on the form when it was kept, blanks included: a field
/// left empty is empty in the template, and empty again every time it is
/// used. That is how a template says "this one is different each time".
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxTemplate {
    pub id: String,
    pub name: String,
    /// income | expense | transfer
    pub kind: String,
    /// Zero means the template carries no amount, and the sheet opens on an
    /// empty well: plenty of bills are the same every month except the figure.
    pub amount: Paise,
    /// Nullable where a posting's is not: an account can be deleted out from
    /// under a template, and the template is still worth keeping.
    pub account_id: Option<String>,
    pub to_account_id: Option<String>,
    pub category_id: Option<String>,
    pub merchant: String,
    pub note: Option<String>,
    /// How many postings have been written from it, and when the last was —
    /// what the list is ordered by, so what you use stays near the top.
    pub used_count: i64,
    pub last_used_at: Option<String>,
    pub created_at: String,
    // Denormalised for the list, exactly as a posting's are.
    pub account_name: Option<String>,
    pub account_color: Option<String>,
    pub to_account_name: Option<String>,
    pub category_name: Option<String>,
    pub category_icon: Option<String>,
    pub category_color: Option<String>,
    /// The parts a templated bill is filed under. They add up to `amount`,
    /// as a posting's do.
    pub splits: Vec<TemplateSplit>,
    /// Labels every posting written from it should wear.
    pub labels: Vec<TxLabel>,
}

/// One line of a templated split bill.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateSplit {
    pub id: String,
    pub template_id: String,
    pub amount: Paise,
    pub category_id: Option<String>,
    pub note: Option<String>,
    pub sort_order: i64,
    pub category_name: Option<String>,
    pub category_icon: Option<String>,
    pub category_color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxTemplateInput {
    pub id: Option<String>,
    pub name: String,
    pub kind: String,
    /// Zero to leave the amount out of the template.
    pub amount: Paise,
    pub account_id: Option<String>,
    pub to_account_id: Option<String>,
    pub category_id: Option<String>,
    pub merchant: String,
    pub note: Option<String>,
    /// The parts to file it under. `None` and an empty list mean the same
    /// thing here as they do nowhere else: a template is written whole every
    /// time, so there is nothing half-saved to leave alone.
    #[serde(default)]
    pub splits: Option<Vec<TransactionSplitInput>>,
    #[serde(default)]
    pub label_ids: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionQuery {
    pub search: Option<String>,
    /// Only postings carrying one of these labels.
    pub label_ids: Option<Vec<String>>,
    /// Only postings kept in one of these folders.
    pub folder_ids: Option<Vec<String>>,
    pub kinds: Option<Vec<String>>,
    pub account_ids: Option<Vec<String>>,
    /// Which side of a posting the accounts have to be on: `from` for money
    /// leaving them, `to` for money arriving. Anything else means either, which
    /// is the only sensible default for income and expenses.
    pub account_side: Option<String>,
    pub category_ids: Option<Vec<String>>,
    /// Postings to leave out by category, read the way `category_ids` reads
    /// them, so the two are each other's opposite: a split bill is in every
    /// category it was cut into, and hiding one of them hides the bill.
    pub exclude_category_ids: Option<Vec<String>>,
    /// Who paid: `me` for what left an account of yours, `others` for the
    /// bills somebody else paid, which are spent out of the Debts account.
    /// Anything else is both.
    pub paid_by: Option<String>,
    /// Inclusive ISO date bounds (YYYY-MM-DD).
    pub from: Option<String>,
    pub to: Option<String>,
    pub limit: Option<i64>,
    /// Rows to skip, for paging a long ledger.
    pub offset: Option<i64>,
}

/// What a filtered ledger comes to, independent of how much of it is on screen.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionSummary {
    pub count: i64,
    pub income: Paise,
    pub expense: Paise,
    pub transferred: Paise,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategorySlice {
    pub category_id: String,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub total: Paise,
    pub count: i64,
    /// Leaf categories rolled into this group, largest first. Empty when the
    /// group has no children of its own.
    pub children: Vec<CategorySlice>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowPoint {
    /// YYYY-MM for month buckets, YYYY-MM-DD for day buckets.
    pub bucket: String,
    pub income: Paise,
    pub expense: Paise,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MerchantSlice {
    pub merchant: String,
    pub total: Paise,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    /// The last month of the window this overview describes, as YYYY-MM.
    pub month: String,
    /// How many months the window covers, counting back from `month`.
    pub span: u32,
    /// Accounts plus what you are owed, minus what you owe.
    pub net_worth: Paise,
    pub liquid: Paise,
    /// Negative account balances (card outstanding) plus borrowed debt.
    pub debt: Paise,
    pub lent_outstanding: Paise,
    pub borrowed_outstanding: Paise,
    /// What the holdings on the Investments screen are worth today.
    pub investments: Paise,
    pub income: Paise,
    pub expense: Paise,
    pub prev_income: Paise,
    pub prev_expense: Paise,
    /// What the live accounts held, for the hero line: the level the window
    /// opened at, then one point per day. One longer than the window, so the
    /// first day's movement is a fall from somewhere rather than the place
    /// the line happens to start.
    pub balance_series: Vec<Paise>,
    /// The same, for the spendable accounts alone: no cards, no investments.
    pub liquid_series: Vec<Paise>,
    pub daily_flow: Vec<FlowPoint>,
    pub monthly_flow: Vec<FlowPoint>,
    pub top_categories: Vec<CategorySlice>,
    pub top_merchants: Vec<MerchantSlice>,
}

// --------------------------------------------------------------------- cards

/// A day a card's terms changed, and what they changed to. Recorded by hand:
/// nothing in the book says what the limit was two years ago, or which day
/// the statement closed on before the bank moved it, and without that every
/// reading of an old cycle is against the card as it stands today.
///
/// `None` on a term is one this change said nothing about — it carries
/// forward from whatever came before it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardTerm {
    pub id: String,
    pub account_id: String,
    /// The plain day these terms began, and stood until the next.
    pub effective_on: String,
    pub credit_limit: Option<Paise>,
    pub statement_day: Option<i64>,
    pub due_day: Option<i64>,
    /// What the card gives back from this day: a percentage scaled by 10^4,
    /// and the most it gives back in a cycle. Zero is none, and no cap.
    pub cashback_rate_e4: Option<i64>,
    pub cashback_cap: Option<Paise>,
    pub note: Option<String>,
}

/// What a card's terms came to on one day, with every change up to it folded
/// in. Zero on any of them means it was never known.
#[derive(Debug, Clone, Copy)]
pub struct Terms {
    pub credit_limit: Paise,
    pub statement_day: i64,
    pub due_day: i64,
}


/// One billing cycle of a card: what it came to, and what was paid against
/// it. The cycle still running is `open`, and its `closed_on` is a date in
/// the future — the day the statement will be cut.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardCycle {
    /// The first day the cycle covers.
    pub from: String,
    /// The day the statement closes, which the cycle includes.
    pub closed_on: String,
    /// Charges less credits: what the cycle came to. This is the bank's
    /// arithmetic rather than the book's — a refund counts in the cycle it
    /// landed in, because that is the cycle the bank credited it to.
    pub spend: Paise,
    /// Payments that landed inside the cycle.
    pub paid: Paise,
    /// What the cycle's purchases earned back — credited the day it closed,
    /// and still to come on the one that is open.
    pub cashback: Paise,
    pub open: bool,
}

/// One card, and everything the tab says about it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardStat {
    pub id: String,
    pub name: String,
    pub institution: Option<String>,
    pub color: String,
    pub icon: String,
    /// What is owed on it right now. Zero when the card is in credit.
    pub outstanding: Paise,
    /// The balance as the ledger has it: negative while anything is owed,
    /// positive on a card that has been overpaid.
    pub balance: Paise,
    pub credit_limit: Paise,
    /// Limit less outstanding. Zero when no limit is set, since nothing is
    /// known about how much room is left.
    pub available: Paise,
    /// The limit as it stood at the end of the window this card was read
    /// over — which is `credit_limit` for a window running up to today, and
    /// the older, usually smaller figure for a window that has closed.
    pub window_credit_limit: Paise,
    pub statement_day: i64,
    pub due_day: i64,
    /// The day the last statement closed, and the day it has to be paid by.
    /// Both `None` on a card whose cycle isn't tracked.
    pub statement_on: Option<String>,
    pub due_on: Option<String>,
    /// What that statement came to.
    pub statement_total: Paise,
    /// What is left of it after the payments since, and what has been spent
    /// since it closed. The two always add up to `outstanding`.
    pub billed: Paise,
    pub unbilled: Paise,
    /// Payments made since the statement closed.
    pub paid_since: Paise,
    /// Spending over the window on screen, and over the one before it. This
    /// is the book's arithmetic: refunds are netted off the posting they
    /// undo, exactly as everywhere else.
    pub spend: Paise,
    pub prev_spend: Paise,
    /// Payments into the card over the window, and how many times it was used.
    pub paid: Paise,
    pub charges: i64,
    pub last_used: Option<String>,
    /// What the card gives back today, and the most it gives in a cycle.
    pub cashback_rate_e4: i64,
    pub cashback_cap: Paise,
    /// Cashback earned and not credited yet — the open cycle's, which lands
    /// the day it closes — and that day.
    pub cashback_pending: Paise,
    pub cashback_credits_on: Option<String>,
    /// What the window's purchases earned back, and everything the card has
    /// ever given back.
    pub cashback: Paise,
    pub cashback_total: Paise,
    /// The last dozen cycles, oldest first, the open one last.
    pub cycles: Vec<CardCycle>,
    pub top_categories: Vec<CategorySlice>,
    pub top_merchants: Vec<MerchantSlice>,
}

/// Every card at once: the totals across them, and each one in turn.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardsOverview {
    pub month: String,
    pub span: u32,
    pub outstanding: Paise,
    pub credit_limit: Paise,
    pub available: Paise,
    pub billed: Paise,
    pub unbilled: Paise,
    pub spend: Paise,
    pub prev_spend: Paise,
    pub paid: Paise,
    /// Every card together, month by month: what was spent on them and what
    /// was paid off them. Calendar months rather than cycles, because two
    /// cards close on different days and only the calendar is common to
    /// both. A year of it, or the window if that reaches back further.
    pub monthly: Vec<FlowPoint>,
    pub cards: Vec<CardStat>,
}

/// What a purchase would earn on a card, asked while it is being written:
/// the card's terms that day and how much of the cycle's cap is gone.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CashbackQuote {
    /// What the card's rate gives this purchase, the cap allowing.
    pub cashback: Paise,
    pub rate_e4: i64,
    pub cap: Paise,
    /// What the rest of the cycle has already earned.
    pub earned: Paise,
    /// The day the cycle closes and its cashback is credited.
    pub credits_on: Option<String>,
}

// --------------------------------------------------------------------- debts

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebtPayment {
    pub id: String,
    pub debt_id: String,
    pub amount: Paise,
    pub occurred_at: String,
    pub note: Option<String>,
    /// The posting this repayment corresponds to, when there is one.
    pub transaction_id: Option<String>,
    pub transaction_label: Option<String>,
    /// The account that posting moved the money through, so the form can
    /// reopen showing what actually happened. Only set for a posting this
    /// repayment wrote itself.
    pub cash_account_id: Option<String>,
    /// Set on each piece of one repayment spread across somebody's debts.
    /// The pieces are one repayment, changed and removed together.
    pub spread_id: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebtPaymentInput {
    pub id: Option<String>,
    pub debt_id: String,
    pub amount: Paise,
    pub occurred_at: String,
    pub note: Option<String>,
    pub transaction_id: Option<String>,
    /// The account the money moved through, when the repayment should post a
    /// transfer of its own: into it for money coming back to you, out of it
    /// for money going to them. Exclusive with `transaction_id` — a
    /// repayment either writes a posting or points at one. Leave both empty
    /// and nothing is written, for repayments that predate the ledger.
    #[serde(default)]
    pub cash_account_id: Option<String>,
}

/// More money handed over against a debt already open. It has the shape of
/// a repayment exactly — an amount, a day, and how the money met the ledger —
/// and differs only in which way the money went.
pub type DebtAddition = DebtPayment;
pub type DebtAdditionInput = DebtPaymentInput;

/// One repayment from somebody you have several open debts with, laid over
/// all of them oldest first instead of against one of them by hand.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonRepaymentInput {
    /// The repayment being changed, when one is.
    pub spread_id: Option<String>,
    pub direction: String,
    pub counterparty: String,
    pub amount: Paise,
    pub occurred_at: String,
    pub note: Option<String>,
    pub transaction_id: Option<String>,
    #[serde(default)]
    pub cash_account_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Debt {
    pub id: String,
    /// lent = they owe you · borrowed = you owe them
    pub direction: String,
    pub counterparty: String,
    /// Everything handed over: what the debt opened at, and every addition
    /// since. What is outstanding is measured against this.
    pub principal: Paise,
    /// What the debt opened at, before anything was added to it — the figure
    /// the form for editing the debt changes.
    pub opening: Paise,
    pub opened_on: String,
    pub due_on: Option<String>,
    pub note: Option<String>,
    pub settled_at: Option<String>,
    pub created_at: String,
    /// The posting that opened this debt, when it came from one.
    pub transaction_id: Option<String>,
    pub transaction_label: Option<String>,
    /// True when this debt is one person's share of a split bill, rather than
    /// something entered on its own. Re-splitting that bill owns it.
    pub from_split: bool,
    // Derived.
    pub paid: Paise,
    pub added: Paise,
    pub outstanding: Paise,
    pub settled: bool,
    pub payments: Vec<DebtPayment>,
    /// More handed over after it opened, oldest last like the repayments.
    pub additions: Vec<DebtAddition>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebtInput {
    pub id: Option<String>,
    pub direction: String,
    pub counterparty: String,
    pub principal: Paise,
    pub opened_on: String,
    pub due_on: Option<String>,
    pub note: Option<String>,
    pub transaction_id: Option<String>,
    /// Explicitly mark as settled regardless of what has been repaid.
    pub settled: Option<bool>,
}

// ------------------------------------------------------------- investments

/// Grams, fund units and per-unit prices are stored as integers scaled by
/// 10^4, so that quantities stay exact in the same way `Paise` keeps money
/// exact. A `_e4` suffix always means "this value times ten thousand".
pub type Scaled = i64;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvestmentLot {
    pub id: String,
    pub holding_id: String,
    /// buy | sell
    pub kind: String,
    /// Grams or units, scaled by 10^4.
    pub quantity_e4: Scaled,
    /// What was paid or received. Zero for inherited or bonus units.
    pub amount: Paise,
    /// ISO date (YYYY-MM-DD) the money moved.
    pub occurred_at: String,
    /// ISO date the units were credited, when that was a different day —
    /// an SIP is debited on one date and allotted at another day's NAV.
    /// `None` means the units landed the day the money moved.
    pub allotted_at: Option<String>,
    /// The transfer this lot posted, when it posted one.
    pub transaction_id: Option<String>,
    pub transaction_label: Option<String>,
    /// The other side of that transfer — where the money came from on a buy,
    /// or went to on a sale. Read back off the posting so the form can be
    /// reopened showing what actually happened.
    pub cash_account_id: Option<String>,
    /// Whether this lot wrote that posting itself. A record you linked is
    /// yours and outlives the lot; one the lot created goes with it.
    pub owns_transaction: bool,
    pub note: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvestmentLotInput {
    pub id: Option<String>,
    pub holding_id: String,
    pub kind: String,
    pub quantity_e4: Scaled,
    pub amount: Paise,
    /// When the money moved. This is the date the ledger posting carries.
    pub occurred_at: String,
    /// When the units were credited, if that was another day. The unit price
    /// belongs to this date, not to the one the cash left on.
    pub allotted_at: Option<String>,
    pub note: Option<String>,
    /// Where the money came from, or went to. Set it and the lot posts a
    /// transfer against the holding's account; leave it empty and the lot is
    /// recorded without touching the ledger, for anything bought before Midas.
    pub cash_account_id: Option<String>,
    /// A posting already in the book that this lot describes — the SIP
    /// transfer you have been recording by hand for months. Exclusive with
    /// `cash_account_id`: the lot either writes a transfer or points at one.
    pub transaction_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Holding {
    pub id: String,
    /// gold | fund | fd | rd
    pub kind: String,
    pub name: String,
    /// The investment account purchases post into.
    pub account_id: Option<String>,
    pub account_name: Option<String>,
    /// AMFI scheme code, for funds.
    pub scheme_code: Option<String>,
    pub isin: Option<String>,
    /// Gold purity scaled by 10^4: 10000 is 24K, 9160 is 22K, 7500 is 18K.
    pub purity_e4: Option<Scaled>,
    pub note: Option<String>,
    pub closed_at: Option<String>,
    pub created_at: String,
    /// The day gold came into your hands, when it is known — what the value
    /// line counts it from. Always `None` for a fund, which is dated by its
    /// lots instead.
    pub acquired_on: Option<String>,
    /// A deposit's annual rate, scaled by 10^4: 7.25% is 72_500.
    pub rate_e4: Option<Scaled>,
    /// The day a deposit started earning, and the day it comes back.
    pub opened_on: Option<String>,
    pub matures_on: Option<String>,
    /// What a deposit will be worth the day it matures — the figure the bank
    /// quotes. Zero for anything that is not a deposit.
    pub maturity_value: Paise,
    /// What has been paid in and not yet allotted: purchases whose units the
    /// AMC has still to credit. Counted into `market_value` at cost, since
    /// the money is real either way.
    pub pending: Paise,
    /// What a recurring deposit puts in each month, which its own plan on the
    /// Planned screen falls due for. Zero on everything else.
    pub instalment: Paise,
    // Derived.
    /// Grams or units held, scaled by 10^4. Gold carries the grams you typed;
    /// a fund carries what its lots add up to.
    pub units_e4: Scaled,
    /// What every buy cost, and what every sale returned. Both are zero for
    /// gold, which is an object you own rather than a position you traded.
    pub invested: Paise,
    pub realised: Paise,
    /// Rupees per gram or per unit, scaled by 10^4. `None` when nothing has
    /// been fetched yet — the screen says so rather than showing a zero.
    pub price_e4: Option<Scaled>,
    pub price_as_of: Option<String>,
    pub market_value: Paise,
    /// What the position has made: value today, plus proceeds, less cost.
    /// Zero for gold — with no cost recorded there is nothing to measure against.
    pub total_return: Paise,
    pub closed: bool,
    pub lots: Vec<InvestmentLot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoldingInput {
    pub id: Option<String>,
    pub kind: String,
    pub name: String,
    pub account_id: Option<String>,
    pub scheme_code: Option<String>,
    pub isin: Option<String>,
    pub purity_e4: Option<Scaled>,
    /// How much gold you hold, in grams scaled by 10^4. Gold is weighed, not
    /// traded: this is the whole of it, and it is ignored for a fund.
    pub grams_e4: Option<Scaled>,
    /// The day the gold was acquired (YYYY-MM-DD), when it is known. Optional
    /// — plenty of gold has been in the family longer than anyone remembers.
    pub acquired_on: Option<String>,
    /// A deposit's annual rate scaled by 10^4, and its two dates.
    #[serde(default)]
    pub rate_e4: Option<Scaled>,
    #[serde(default)]
    pub opened_on: Option<String>,
    #[serde(default)]
    pub matures_on: Option<String>,
    /// What a recurring deposit puts in each month. Ignored on anything else.
    #[serde(default)]
    pub instalment: Option<Paise>,
    pub note: Option<String>,
    /// Explicitly close or reopen the position.
    pub closed: Option<bool>,
}

/// A mutual fund scheme as AMFI names it, for the search-and-pick field.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scheme {
    pub scheme_code: String,
    pub scheme_name: String,
}

/// One day on a holding's price line: rupees per gram or per unit, on the
/// date that price was published. Gold's points are computed rather than
/// stored — spot and the rupee are kept separately and folded per day.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PricePoint {
    /// ISO date (YYYY-MM-DD).
    pub as_of: String,
    pub price_e4: Scaled,
}

/// One day on a value line: what something was worth, in paise, on that date.
/// A price line says what a gram or a unit went for; this says what the pile
/// of them came to.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValuePoint {
    /// ISO date (YYYY-MM-DD).
    pub as_of: String,
    pub value: Paise,
}

// ------------------------------------------------------------ statement import

/// One line of a bank statement, as parsed: money in or out on a date, with
/// the bank's own words for what it was.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatementRow {
    /// ISO date (YYYY-MM-DD).
    pub date: String,
    pub narration: String,
    pub ref_no: String,
    pub amount: Paise,
    /// debit = money left the account · credit = money arrived
    pub direction: String,
    /// The closing balance the statement printed beside this row.
    pub balance: Option<Paise>,
}

/// A statement row held against the book: either it is already in there, or
/// it is new and arrives with the best guess at how to file it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreviewRow {
    pub row: StatementRow,
    /// new | matched
    pub status: String,
    /// The posting this row already is, when it is one.
    pub matched_id: Option<String>,
    /// What that posting says of itself — merchant and category — so the
    /// preview can show what the row was matched to without another query.
    pub matched_summary: Option<String>,
    /// The day the book's copy sits on (YYYY-MM-DD) — worth showing only
    /// when it differs from the statement's, which is why they still paired.
    pub matched_on: Option<String>,
    // The suggestion, for a new row.
    pub kind: String,
    pub category_id: Option<String>,
    /// The other account, when the suggestion is a transfer.
    pub transfer_account_id: Option<String>,
    pub merchant: String,
    /// Whether the suggestion comes from a remembered rule at all, and
    /// whether that rule was confirmed by hand rather than guessed.
    pub from_rule: bool,
    pub rule_confirmed: bool,
    /// The key this row's counterparty files under — rows sharing it are the
    /// same counterparty, so a filing chosen for one can be offered to all.
    pub match_key: Option<String>,
}

/// One row the user has agreed to bring in: the statement's own line, and
/// the posting it should become — the full shape the transaction sheet
/// writes, splits, shares and all, so importing a row and editing a posting
/// are the same act with the same rules.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCommitRow {
    pub row: StatementRow,
    pub input: TransactionInput,
    /// Whether the posting arrives wearing the Triage label, to be verified.
    pub triage: bool,
    /// A person shaped this filing in the review itself — write it down as a
    /// confirmed rule right away, the way confirming in triage would.
    #[serde(default)]
    pub learn: bool,
    /// Whether this row should move the balances it touches.
    ///
    /// True for money the current balance has yet to see. False for
    /// something already reflected in it — a gap you are backfilling for the
    /// record — in which case every opening balance the posting touches
    /// moves the other way, so recording it changes no balance anywhere.
    /// Only the person importing knows which is which, so it is asked
    /// rather than inferred.
    pub affects_balance: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub inserted: i64,
    pub triaged: i64,
    /// How many of the inserted rows were recorded without moving a balance.
    pub balance_neutral: i64,
    /// How many debts were opened alongside their postings.
    pub debts: i64,
    /// What was added to the statement account's opening balance to keep its
    /// current balance where it was while that history went in. Zero when
    /// nothing was historical, or when the caller asked balances to move.
    pub opening_adjustment: Paise,
}

/// A change applied to a run of postings at once. Every field is optional:
/// what isn't named is left exactly as it was.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionPatch {
    /// File them all under this category.
    pub category_id: Option<String>,
    /// Take the category off instead. Wins over `category_id`.
    pub clear_category: Option<bool>,
    /// Move them to this account — the money's own side of a transfer.
    pub account_id: Option<String>,
    pub merchant: Option<String>,
    pub note: Option<String>,
    /// Empty the note, as against leaving it alone.
    pub clear_note: Option<bool>,
}

/// What a bulk edit came to: what it changed, and what it left alone because
/// the change didn't apply — a category on a transfer, say.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkResult {
    pub changed: i64,
    pub skipped: i64,
}

/* ------------------------------------------------------- planned payments */

/// One posting a plan has actually collected, for the little history a card
/// shows. Light on purpose: the ledger already holds the whole of it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanPosting {
    pub id: String,
    pub occurred_at: String,
    pub amount: Paise,
}

/// A payment that comes round again: a subscription, a rent, an EMI, a salary.
///
/// The stored half is what you told it; everything below `created_at` is read
/// off the ledger each time it is asked for, so a plan can never disagree
/// with the postings that answer to it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub id: String,
    pub name: String,
    /// income | expense | transfer
    pub kind: String,
    /// What it comes to. This is the figure the plan is for — not an
    /// average of what has been paid before, which is history rather than
    /// what falls due next.
    pub amount: Paise,
    pub account_id: Option<String>,
    pub account_name: Option<String>,
    pub account_color: Option<String>,
    pub to_account_id: Option<String>,
    pub to_account_name: Option<String>,
    pub category_id: Option<String>,
    pub category_name: Option<String>,
    pub category_icon: Option<String>,
    pub category_color: Option<String>,
    pub merchant: String,
    pub note: Option<String>,
    /// weekly | fortnightly | monthly | quarterly | half_yearly | yearly
    pub cadence: String,
    /// Every *n* of those. 1 for the ordinary case.
    pub every: i64,
    /// A date the cycle lands on — not necessarily the first. Every other
    /// due date is counted from it, in both directions, so a plan adopted at
    /// the far end of a run still carries the history behind it.
    pub anchor_on: String,
    pub ends_on: Option<String>,
    pub archived: bool,
    pub created_at: String,

    /* ------------------------------------- read off the ledger, not stored */
    /// The next cycle nobody has paid. None once the plan has run out.
    pub next_due: Option<String>,
    /// Days from today to `next_due`; negative when it is already past.
    pub days_until: Option<i64>,
    /// overdue | due | upcoming | ended | archived
    pub status: String,
    /// Cycles gone by with nothing paid against them.
    pub missed: i64,
    pub last_paid_on: Option<String>,
    pub last_amount: Paise,
    /// The mean of what it has lately actually cost.
    pub average_amount: Paise,
    pub paid_count: i64,
    /// Everything this plan has taken since it started.
    pub observed_total: Paise,
    /// What it comes to a month, and a year, whatever its cadence.
    pub monthly_amount: Paise,
    pub yearly_amount: Paise,
    /// The last payment against the expected amount. Positive is a rise.
    pub drift: Paise,
    /// The last few payments, oldest first.
    pub recent: Vec<PlanPosting>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanInput {
    pub id: Option<String>,
    pub name: String,
    pub kind: String,
    pub amount: Paise,
    pub account_id: Option<String>,
    pub to_account_id: Option<String>,
    pub category_id: Option<String>,
    pub merchant: String,
    pub note: Option<String>,
    pub cadence: String,
    pub every: Option<i64>,
    pub anchor_on: String,
    pub ends_on: Option<String>,
    pub archived: Option<bool>,
}

/// One turn of one plan, on the day it falls. What a calendar is made of.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanOccurrence {
    pub plan_id: String,
    pub name: String,
    pub kind: String,
    pub due_on: String,
    /// What was expected of this cycle.
    pub amount: Paise,
    pub merchant: String,
    pub category_icon: Option<String>,
    pub category_color: Option<String>,
    pub account_name: Option<String>,
    /// Whether a posting in the book answers for this cycle.
    pub paid: bool,
    pub transaction_id: Option<String>,
    /// What it actually came to, when it is paid.
    pub actual_amount: Paise,
    /// Deliberately let go rather than paid.
    pub skipped: bool,
}

// ----------------------------------------------------------------------- tax

/// One line of a head: which category, or which counterparty, the money
/// under a head actually came from. The head is the answer; this is the
/// working that got there, so a wrong tag is visible rather than buried.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxSlice {
    pub id: String,
    pub label: String,
    pub icon: Option<String>,
    pub color: Option<String>,
    pub total: Paise,
    pub count: i64,
}

/// Everything filed under one tax tag for the year. `tag` is empty for the
/// pile that has not been filed at all — the one the tab exists to shrink.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxHead {
    pub tag: String,
    pub total: Paise,
    pub count: i64,
    /// What it came to last year, for the same tag. Zero when there was none.
    pub prev_total: Paise,
    /// The categories feeding this head, largest first.
    pub categories: Vec<TaxSlice>,
    /// Who the money came from, largest first, capped at a readable few.
    pub sources: Vec<TaxSlice>,
    /// April through March, twelve figures, so a lumpy head reads as lumpy.
    pub monthly: Vec<Paise>,
}

/// An advance-tax instalment window. Midas does not compute the instalment —
/// that needs a tax figure it deliberately refuses to guess — but it can say
/// exactly how much income had landed by each date, which is the input.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxQuarter {
    pub label: String,
    pub due_on: String,
    /// The cumulative share of the year's liability due by this date: the
    /// statutory 15 / 45 / 75 / 100.
    pub share: u32,
    /// Income that had landed by the due date, counted from 1 April.
    pub income: Paise,
    /// Whether the date has passed.
    pub past: bool,
}

/// A year of earnings, sorted into the heads you have told it about and the
/// pile you have not. Nothing here is a tax computation and nothing here is
/// advice: it is the ledger, grouped the way a return asks its questions.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxYear {
    /// The calendar year the financial year opens in: 2025 means FY 2025-26.
    pub fy: i32,
    pub label: String,
    pub assessment: String,
    pub starts_on: String,
    pub ends_on: String,
    /// Whether 31 March has passed. An open year is a running total.
    pub closed: bool,
    /// Every income posting in the year, refunds netted off.
    pub income: Paise,
    pub prev_income: Paise,
    pub classified: Paise,
    pub unclassified: Paise,
    pub unclassified_count: i64,
    /// Income heads, largest first, with the unfiled pile always last.
    pub heads: Vec<TaxHead>,
    /// Expense-side tags — the things a return asks you to prove you paid.
    pub deductions: Vec<TaxHead>,
    pub quarters: Vec<TaxQuarter>,
    /// Interest earned per account, which is the shape AIS reports it in.
    pub interest: Vec<TaxSlice>,
    /// The unfiled postings themselves, newest first, so the decision can be
    /// made from the tab rather than hunted for in the ledger.
    pub unfiled: Vec<Transaction>,
    /// How many income categories carry no tag at all.
    pub untagged_categories: i64,
}
