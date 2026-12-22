# Signals: several accounts of one payment

A bank SMS, a screenshot and the shop's invoice can all describe the same
money. Each is a *signal*, kept as a row in `captures`. Flow keeps one entry
per payment and ties every signal about it to that entry, letting each fill in
what the entry was missing. Code: `src-tauri/src/signals.rs` (matching,
filling in, undo), `src-tauri/src/mail.rs` (email), `src/lib/mail.ts` (when
email is checked), `src/screens/settings/MailPanel.tsx`.

## Three rules

- **A wrong match is worse than a duplicate.** Anything short of clear is a
  question in the Inbox.
- **What you typed is yours.** A signal fills blanks, and an invoice may
  improve what Flow wrote by itself and nobody has touched since. Anything
  else it says is offered on the transaction's page, for a tap.
- **Everything can be taken back.** `signal_changes` holds what each field was
  before. Undoing a link restores it, unless it was edited since, and that
  signal is never matched to that entry again (`captures.refused`).

## What counts as a match

A candidate has the same kind, an amount within 0.5% (at least ₹1) and a date
within five days.

- **Clear**: the exact amount, within three days, the merchant agrees or one
  side has none, no clash of accounts, and only one candidate. The same order
  or payment number (six characters or more) is clear on its own.
- **Doubtful**: more than one candidate, another merchant or account, four or
  five days apart, a rounded amount, or an entry that already has a signal of
  the same sort. The Inbox shows up to three to pick from.
- **Never**: two signals of the same sort with different numbers. Two coffees
  stay two.

Clear matches link by themselves only when `signal_link_auto` is `1`. It is
off until turned on in Settings, Email, where **Try it** runs the matching over
everything already captured and changes nothing.

Confirming a match between two names (BUNDL TECHNOLOGIES and Swiggy) teaches
it for next time, in `merchant_aliases`. Undoing the link forgets it.

## Evidence

Claude says what sort of thing each signal is: `payment` (the bank says money
moved), `detail` (an invoice, bill or order) or `stated` (your own words).

A `payment` with no match is logged the way an SMS is. A `detail` never is: a
shop saying "paid" is not proof that money moved. It waits out of sight, is
tried again whenever the book changes (`signals::settle`, from `with_db`), and
after seven days asks in the Inbox.

## Email

Any number of Gmail and iCloud mailboxes, all over IMAP with a password made
for one app. An app password opens the whole mailbox, so:

- It is kept in the Keychain of the device that reads the mail, never in the
  book. The list of mailboxes is a device setting (`mail_accounts`).
- Mailboxes are opened with `EXAMINE` and messages fetched with `BODY.PEEK`,
  so nothing can be marked, moved or deleted.
- Only messages from the listed senders (`mail_senders`) are opened. The
  server's search also matches display names, so the address itself is checked
  again here.
- An email's text (up to 20,000 characters) and its first PDF (up to 5 MB) go
  to Claude. Only its sender, subject and what was read from it are kept.

Only the device that holds the book reads mail, normally the iPhone. It looks
when the app opens, when it comes to the front, and every 15 minutes while
open; iOS gives no dependable time in the background. Each check covers 30
days and reads up to 15 new emails. An email is known by its Message-ID, so
one forwarded between two mailboxes is taken in once.

## Adding another source

An adapter hands over a `signals::Email`-shaped message with an id of its own
and lets Claude read it, or fills a `Reading` itself. It never touches the
ledger: `save_email` and `file_email` decide everything from there.
