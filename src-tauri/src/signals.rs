//! Signals: several accounts of one payment, kept with the one entry.
//!
//! A bank SMS, a screenshot and the shop's invoice all describe the same
//! money. Each is a capture (`capture.rs`); this is what decides whether one
//! is about an entry already in the ledger, ties it there, and lets it fill
//! in what the entry was missing. See `docs/signals.md`.
//!
//! Three rules hold everything here up:
//!
//! - **A wrong match is worse than a duplicate.** Only an exact amount, a
//!   close date, no clash of account or merchant and a single candidate link
//!   by themselves. Anything short of that is a question in the Inbox.
//! - **What you typed is yours.** A signal fills a blank, or improves what
//!   Flow itself wrote and nobody has touched since. Anything else it says
//!   is offered beside the entry, never written over it.
//! - **Everything can be taken back.** Each field a signal writes is
//!   recorded with what was there before, in `signal_changes`.

use chrono::{NaiveDate, SecondsFormat};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

use crate::capture::{self, Asked, Ingested};
use crate::capture_ai::Reading;
use crate::db::{self, new_id, now, oops, Result};
use crate::models::*;

pub const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS signal_changes (
        id             TEXT PRIMARY KEY,
        signal_id      TEXT NOT NULL REFERENCES captures(id) ON DELETE CASCADE,
        transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
        -- merchant | category | note | amount | splits
        field          TEXT NOT NULL,
        before         TEXT,
        after          TEXT,
        -- auto: the book wrote it. you: it was picked by hand.
        by             TEXT NOT NULL DEFAULT 'auto',
        created_at     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_signal_changes_tx ON signal_changes(transaction_id);
    CREATE INDEX IF NOT EXISTS idx_signal_changes_signal ON signal_changes(signal_id);
    CREATE INDEX IF NOT EXISTS idx_captures_tx ON captures(transaction_id);

    -- Two names for one counterparty, learnt when a match between them is
    -- confirmed: BUNDL TECHNOLOGIES on the bank's side, Swiggy on yours.
    CREATE TABLE IF NOT EXISTS merchant_aliases (
        id         TEXT PRIMARY KEY,
        alias      TEXT NOT NULL UNIQUE,
        name       TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
";

/// Whether a clear match is linked without asking. Off until it is turned
/// on: the dry run is there to be looked at first.
pub const LINK_SETTING: &str = "signal_link_auto";

/// Days either side of a payment a signal about it may be dated, to link by
/// itself and to be worth asking about.
const CLEAR_DAYS: i64 = 3;
const ASK_DAYS: i64 = 5;
/// How long an invoice waits for its payment before the Inbox asks.
pub const WAIT_DAYS: i64 = 7;
/// The most candidates worth putting in front of anybody.
const OFFERED: usize = 3;

pub fn auto(conn: &Connection) -> Result<bool> {
    Ok(db::setting(conn, LINK_SETTING)?.as_deref() == Some("1"))
}

// ----------------------------------------------------------------- the facts

/// What a signal says, as far as matching is concerned.
#[derive(Debug, Clone, Default)]
struct Facts {
    id: String,
    kind: String,
    amount: Paise,
    account_id: Option<String>,
    to_account_id: Option<String>,
    category_id: Option<String>,
    merchant: String,
    note: Option<String>,
    day: Option<NaiveDate>,
    /// payment | detail | stated, or empty on captures from before this.
    evidence: String,
    reference: String,
    splits: Vec<TransactionSplitInput>,
    refused: Vec<String>,
}

fn ids(list: &str) -> Vec<String> {
    list.split(',').map(str::trim).filter(|s| !s.is_empty()).map(str::to_string).collect()
}

fn day_of(at: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(at.get(..10)?, "%Y-%m-%d").ok()
}

fn facts(conn: &Connection, id: &str) -> Result<Facts> {
    conn.query_row(
        "SELECT kind, amount, account_id, to_account_id, category_id, merchant, note,
                COALESCE(occurred_at, captured_at), evidence, reference, splits, refused, source
         FROM captures WHERE id = ?1",
        params![id],
        |r| {
            let evidence: String = r.get(8)?;
            let source: String = r.get(12)?;
            Ok(Facts {
                id: id.to_string(),
                kind: r.get::<_, Option<String>>(0)?.unwrap_or_default(),
                amount: r.get(1)?,
                account_id: r.get(2)?,
                to_account_id: r.get(3)?,
                category_id: r.get(4)?,
                merchant: r.get(5)?,
                note: r.get(6)?,
                day: day_of(&r.get::<_, String>(7)?),
                evidence: evidence_of(&evidence, &source),
                reference: plain(&r.get::<_, String>(9)?),
                splits: serde_json::from_str(&r.get::<_, String>(10)?).unwrap_or_default(),
                refused: ids(&r.get::<_, String>(11)?),
            })
        },
    )
    .optional()
    .map_err(oops)?
    .ok_or_else(|| "That message is no longer in flow.".to_string())
}

/// A bank SMS read before evidence was kept is still a bank SMS.
fn evidence_of(evidence: &str, source: &str) -> String {
    if evidence.is_empty() && source == "sms" { "payment".into() } else { evidence.into() }
}

/// Letters and digits only, in one case: what two spellings of a name or a
/// reference number have in common.
fn plain(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}

/// A reference long enough to mean something. "12" is on every bill.
fn telling(reference: &str) -> bool {
    reference.chars().count() >= 6
}

fn same_merchant(conn: &Connection, a: &str, b: &str) -> Result<bool> {
    let (a, b) = (plain(a), plain(b));
    if a.is_empty() || b.is_empty() {
        return Ok(false);
    }
    let shorter = a.chars().count().min(b.chars().count());
    if a == b || (shorter >= 4 && (a.contains(&b) || b.contains(&a))) {
        return Ok(true);
    }
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM merchant_aliases
                        WHERE (alias = ?1 AND name = ?2) OR (alias = ?2 AND name = ?1))",
        params![a, b],
        |r| r.get(0),
    )
    .map_err(oops)
}

// --------------------------------------------------------------- the matching

#[derive(Debug, Clone, PartialEq)]
enum Verdict {
    /// The same payment as this entry.
    Clear(String),
    /// Perhaps one of these, nearest first.
    Doubt(Vec<String>),
    Nothing,
}

/// Whether two accounts say different things. Not knowing is not a clash.
fn clash(a: &Option<String>, b: &Option<String>) -> bool {
    matches!((a, b), (Some(a), Some(b)) if a != b)
}

/// Finds the entry a signal is about. `besides` is an entry to leave out:
/// the one the signal itself became, when looking for its double.
fn decide(conn: &Connection, f: &Facts, besides: Option<&str>) -> Result<Verdict> {
    let Some(day) = f.day else { return Ok(Verdict::Nothing) };
    if f.amount <= 0 || f.kind.is_empty() {
        return Ok(Verdict::Nothing);
    }
    // An entry typed from memory is often rounded to the rupee, or a little
    // further on a large one.
    let near = (f.amount / 200).max(100);

    struct Entry {
        id: String,
        amount: Paise,
        account_id: Option<String>,
        to_account_id: Option<String>,
        merchant: String,
        away: i64,
    }
    let mut stmt = conn
        .prepare(
            "SELECT id, amount, account_id, to_account_id, merchant, occurred_at
             FROM transactions
             WHERE kind = ?1 AND amount BETWEEN ?2 AND ?3
               AND occurred_at >= ?4 AND occurred_at < ?5
               AND cashback_cycle IS NULL",
        )
        .map_err(oops)?;
    let mut entries: Vec<Entry> = stmt
        .query_map(
            params![
                f.kind,
                f.amount - near,
                f.amount + near,
                (day - chrono::Duration::days(ASK_DAYS)).to_string(),
                (day + chrono::Duration::days(ASK_DAYS + 1)).to_string(),
            ],
            |r| {
                let at: String = r.get(5)?;
                Ok(Entry {
                    id: r.get(0)?,
                    amount: r.get(1)?,
                    account_id: r.get(2)?,
                    to_account_id: r.get(3)?,
                    merchant: r.get(4)?,
                    away: day_of(&at).map_or(i64::MAX, |d| (d - day).num_days().abs()),
                })
            },
        )
        .map_err(oops)?
        .collect::<rusqlite::Result<_>>()
        .map_err(oops)?;
    entries.retain(|e| Some(e.id.as_str()) != besides && !f.refused.contains(&e.id));
    entries.sort_by_key(|e| ((e.amount - f.amount).abs(), e.away));

    let mut others = conn
        .prepare(
            "SELECT evidence, source, reference FROM captures
             WHERE transaction_id = ?1 AND id <> ?2",
        )
        .map_err(oops)?;

    let mut clear: Vec<(String, bool)> = Vec::new();
    let mut doubt: Vec<String> = Vec::new();
    let mut exact = 0;
    'entries: for e in &entries {
        let is_exact = e.amount == f.amount;
        // What already stands behind this entry. A second bank alert or a
        // second invoice with a number of its own is a payment of its own:
        // two real coffees stay two.
        let mut crowded = false;
        let behind = others
            .query_map(params![e.id, f.id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
            })
            .map_err(oops)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(oops)?;
        let mut apart = false;
        for (evidence, source, reference) in behind {
            let reference = plain(&reference);
            let known = telling(&reference) && telling(&f.reference);
            if known && reference == f.reference && is_exact {
                return Ok(Verdict::Clear(e.id.clone()));
            }
            if !f.evidence.is_empty() && evidence_of(&evidence, &source) == f.evidence {
                crowded = true;
                apart |= known;
            }
        }
        if apart {
            continue 'entries;
        }

        let agrees = same_merchant(conn, &f.merchant, &e.merchant)?;
        let blank = plain(&f.merchant).is_empty() || plain(&e.merchant).is_empty();
        let astray = clash(&f.account_id, &e.account_id) || clash(&f.to_account_id, &e.to_account_id);
        if is_exact && e.away <= CLEAR_DAYS {
            exact += 1;
            if (agrees || blank) && !astray && !crowded {
                clear.push((e.id.clone(), agrees));
                continue;
            }
            doubt.push(e.id.clone());
        } else if agrees || blank {
            // Further off in days or in paise: worth a question only when
            // the merchant doesn't already say no.
            if is_exact || e.away <= CLEAR_DAYS {
                doubt.push(e.id.clone());
            }
        }
    }

    let named: Vec<&(String, bool)> = clear.iter().filter(|(_, agrees)| *agrees).collect();
    match (named.as_slice(), clear.as_slice()) {
        // The one that carries the merchant's name, whatever else cost the same.
        ([one], [_]) => return Ok(Verdict::Clear(one.0.clone())),
        // No name to go on: only when nothing else that day cost the same.
        ([], [one]) if exact == 1 => return Ok(Verdict::Clear(one.0.clone())),
        _ => {}
    }
    let mut all: Vec<String> = clear.into_iter().map(|(id, _)| id).chain(doubt).collect();
    all.truncate(OFFERED);
    Ok(if all.is_empty() { Verdict::Nothing } else { Verdict::Doubt(all) })
}

// ------------------------------------------------------- linking and enriching

/// The fields of an entry a signal can speak to, as they stand.
fn current(conn: &Connection, tx: &str) -> Result<(String, String, Option<String>, Option<String>)> {
    conn.query_row(
        "SELECT kind, merchant, category_id, note FROM transactions WHERE id = ?1",
        params![tx],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )
    .optional()
    .map_err(oops)?
    .ok_or_else(|| "That transaction is no longer in the ledger.".to_string())
}

fn is_split(conn: &Connection, tx: &str) -> Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM transaction_splits WHERE transaction_id = ?1)",
        params![tx],
        |r| r.get(0),
    )
    .map_err(oops)
}

fn column(field: &str) -> &'static str {
    match field {
        "merchant" => "merchant",
        "category" => "category_id",
        _ => "note",
    }
}

fn put(conn: &Connection, tx: &str, field: &str, value: Option<&str>) -> Result<()> {
    // A merchant is never null, only blank.
    let value = if field == "merchant" { Some(value.unwrap_or_default()) } else { value };
    conn.execute(
        &format!("UPDATE transactions SET {} = ?2 WHERE id = ?1", column(field)),
        params![tx, value],
    )
    .map_err(oops)?;
    Ok(())
}

fn record(conn: &Connection, signal: &str, tx: &str, field: &str, before: Option<&str>, after: Option<&str>, by: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO signal_changes (id, signal_id, transaction_id, field, before, after, by, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![new_id(), signal, tx, field, before, after, by, now()],
    )
    .map_err(oops)?;
    Ok(())
}

/// Whether what a field holds is still Flow's own writing: the last thing
/// written there was a signal's, or the entry was logged from one without
/// anybody looking, and it hasn't been changed since.
fn ours(conn: &Connection, tx: &str, field: &str, value: &str) -> Result<bool> {
    let last: Option<(Option<String>, String)> = conn
        .query_row(
            "SELECT after, by FROM signal_changes WHERE transaction_id = ?1 AND field = ?2
             ORDER BY created_at DESC, rowid DESC LIMIT 1",
            params![tx, field],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(oops)?;
    if let Some((after, by)) = last {
        return Ok(by == "auto" && after.as_deref() == Some(value));
    }
    conn.query_row(
        &format!(
            "SELECT EXISTS (SELECT 1 FROM captures
                            WHERE transaction_id = ?1 AND linked = 0 AND filed_by = 'auto' AND {} = ?2)",
            column(field)
        ),
        params![tx, value],
        |r| r.get(0),
    )
    .map_err(oops)
}

/// Fills in what the entry is missing from what the signal says.
fn enrich(conn: &Connection, f: &Facts, tx: &str) -> Result<()> {
    let (kind, merchant, category, note) = current(conn, tx)?;
    let filed = kind != "transfer" && kind == f.kind && !is_split(conn, tx)?;
    let said = |s: &str| Some(s.trim().to_string()).filter(|s| !s.is_empty());
    for (field, was, says) in [
        ("merchant", said(&merchant), said(&f.merchant)),
        ("category", category, f.category_id.clone().filter(|_| filed)),
        ("note", note.as_deref().and_then(said), f.note.as_deref().and_then(said)),
    ] {
        let Some(says) = says else { continue };
        if was.as_ref() == Some(&says) {
            continue;
        }
        let may = match &was {
            None => true,
            // Only an invoice knows better than what a bank alert left there.
            Some(was) => f.evidence == "detail" && ours(conn, tx, field, was)?,
        };
        if may {
            put(conn, tx, field, Some(&says))?;
            record(conn, &f.id, tx, field, was.as_deref(), Some(&says), "auto")?;
        }
    }
    Ok(())
}

fn tie(conn: &Connection, f: &Facts, tx: &str, by: &str) -> Result<()> {
    conn.execute(
        "UPDATE captures SET status = 'posted', transaction_id = ?2, linked = 1, filed_by = ?3,
                unresolved = '', matches = '', review = ''
         WHERE id = ?1",
        params![f.id, tx, by],
    )
    .map_err(oops)?;
    enrich(conn, f, tx)
}

/// Runs `f` as one act: a link and the fields it filled land together or
/// not at all.
fn together<T>(conn: &Connection, f: impl FnOnce() -> Result<T>) -> Result<T> {
    let guard = if conn.is_autocommit() { Some(conn.unchecked_transaction().map_err(oops)?) } else { None };
    let out = f()?;
    if let Some(guard) = guard {
        guard.commit().map_err(oops)?;
    }
    Ok(out)
}

/// Says a waiting signal is about this entry. Said by a person, so a
/// difference in names is learnt from.
pub fn link(conn: &Connection, id: &str, tx: &str) -> Result<()> {
    together(conn, || {
        let f = facts(conn, id)?;
        let status: String = conn
            .query_row("SELECT status FROM captures WHERE id = ?1", params![id], |r| r.get(0))
            .map_err(oops)?;
        if status != "pending" {
            return Err("That has already been dealt with.".into());
        }
        let (_, merchant, _, _) = current(conn, tx)?;
        let (alias, name) = (plain(&f.merchant), plain(&merchant));
        if !alias.is_empty() && !name.is_empty() && !same_merchant(conn, &alias, &name)? {
            conn.execute(
                "INSERT INTO merchant_aliases (id, alias, name, created_at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(alias) DO UPDATE SET name = excluded.name",
                params![new_id(), alias, name, now()],
            )
            .map_err(oops)?;
        }
        tie(conn, &f, tx, "you")
    })
}

/// Takes a signal off the entry it was linked to: whatever it wrote there
/// goes back to what it was, unless it has been changed since, and the
/// signal waits in the Inbox, not to be matched to that entry again.
pub fn unlink(conn: &Connection, id: &str) -> Result<()> {
    together(conn, || {
        let (tx, linked): (Option<String>, bool) = conn
            .query_row("SELECT transaction_id, linked FROM captures WHERE id = ?1", params![id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()
            .map_err(oops)?
            .ok_or("That message is no longer in flow.")?;
        let tx = tx.filter(|_| linked).ok_or("That isn't linked to a transaction.")?;
        let f = facts(conn, id)?;

        let mut stmt = conn
            .prepare(
                "SELECT field, before, after FROM signal_changes
                 WHERE signal_id = ?1 AND transaction_id = ?2 ORDER BY created_at DESC, rowid DESC",
            )
            .map_err(oops)?;
        let changes = stmt
            .query_map(params![id, tx], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<String>>(2)?))
            })
            .map_err(oops)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(oops)?;
        for (field, before, after) in changes {
            let entry = db::get_transaction(conn, &tx)?;
            match field.as_str() {
                "amount" => {
                    if after == Some(entry.amount.to_string()) {
                        if let Some(was) = before.and_then(|b| b.parse().ok()) {
                            db::save_transaction(conn, TransactionInput { amount: was, ..input_of(&entry) })?;
                        }
                    }
                }
                "splits" => {
                    if after.as_deref() == Some(parts_mark(&entry.splits).as_str()) {
                        db::save_transaction(conn, TransactionInput { splits: Some(Vec::new()), ..input_of(&entry) })?;
                    }
                }
                _ => {
                    let (_, merchant, category, note) = current(conn, &tx)?;
                    let holds = match field.as_str() {
                        "merchant" => Some(merchant),
                        "category" => category,
                        _ => note,
                    };
                    // A category deleted since has nothing to go back to.
                    let gone = field == "category"
                        && match &before {
                            Some(c) => !conn
                                .query_row("SELECT EXISTS (SELECT 1 FROM categories WHERE id = ?1)", params![c], |r| r.get(0))
                                .map_err(oops)?,
                            None => false,
                        };
                    if holds == after {
                        put(conn, &tx, &field, before.as_deref().filter(|_| !gone))?;
                    }
                }
            }
        }
        conn.execute("DELETE FROM signal_changes WHERE signal_id = ?1", params![id]).map_err(oops)?;
        // What the link taught goes with it.
        let (_, merchant, _, _) = current(conn, &tx)?;
        conn.execute(
            "DELETE FROM merchant_aliases WHERE alias = ?1 AND name = ?2",
            params![plain(&f.merchant), plain(&merchant)],
        )
        .map_err(oops)?;
        refuse(conn, &f, &[tx])?;
        conn.execute(
            "UPDATE captures SET status = 'pending', transaction_id = NULL, linked = 0, filed_by = '',
                    unresolved = ?2
             WHERE id = ?1",
            params![id, gaps(&f, "confirm")],
        )
        .map_err(oops)?;
        Ok(())
    })
}

/// None of the entries it was thought to be. It carries on as if they had
/// never been found.
pub fn apart(conn: &Connection, id: &str) -> Result<()> {
    together(conn, || {
        let f = facts(conn, id)?;
        let matches: String = conn
            .query_row("SELECT matches FROM captures WHERE id = ?1 AND status = 'pending'", params![id], |r| r.get(0))
            .optional()
            .map_err(oops)?
            .ok_or("That has already been dealt with.")?;
        refuse(conn, &f, &ids(&matches))?;
        if f.evidence == "detail" {
            return wait(conn, &f);
        }
        conn.execute(
            "UPDATE captures SET matches = '', review = '', unresolved = ?2 WHERE id = ?1",
            params![id, gaps(&f, "confirm")],
        )
        .map_err(oops)?;
        Ok(())
    })
}

fn refuse(conn: &Connection, f: &Facts, more: &[String]) -> Result<()> {
    let mut all = f.refused.clone();
    all.extend(more.iter().filter(|id| !f.refused.contains(id)).cloned());
    conn.execute("UPDATE captures SET refused = ?2 WHERE id = ?1", params![f.id, all.join(",")]).map_err(oops)?;
    Ok(())
}

/// What an entry would still need if this signal were logged as one, with
/// why it is waiting on the end.
fn gaps(f: &Facts, why: &str) -> String {
    let mut out = Vec::new();
    if f.amount <= 0 {
        out.push("amount");
    }
    if f.account_id.is_none() {
        out.push("account");
    }
    if f.kind == "transfer" && f.to_account_id.is_none() {
        out.push("destination");
    }
    let parts_filed = !f.splits.is_empty() && f.splits.iter().all(|p| p.category_id.is_some());
    if f.kind != "transfer" && f.category_id.is_none() && !parts_filed {
        out.push("category");
    }
    out.push(why);
    out.join(",")
}

/// An invoice with no payment behind it yet. It is out of sight until the
/// payment turns up or `WAIT_DAYS` have gone (`capture::pending`).
fn wait(conn: &Connection, f: &Facts) -> Result<()> {
    conn.execute(
        "UPDATE captures SET status = 'pending', matches = '', unresolved = ?2,
                review = 'No payment has turned up for this. Was it paid?'
         WHERE id = ?1",
        params![f.id, gaps(f, "waiting")],
    )
    .map_err(oops)?;
    Ok(())
}

fn ask(conn: &Connection, f: &Facts, found: &[String]) -> Result<()> {
    conn.execute(
        "UPDATE captures SET status = 'pending', matches = ?2, unresolved = ?3,
                review = 'Is this a payment you already have?'
         WHERE id = ?1",
        params![f.id, found.join(","), gaps(f, "match")],
    )
    .map_err(oops)?;
    Ok(())
}

/// Looks again at every invoice still waiting for its payment. Runs after
/// anything changes the book on the device that holds it, so a payment
/// logged after its invoice picks the invoice up.
pub fn settle(conn: &Connection) -> Result<()> {
    let mut stmt = conn
        .prepare(
            "SELECT id FROM captures
             WHERE status = 'pending' AND source = 'email' AND unresolved LIKE '%waiting'",
        )
        .map_err(oops)?;
    let waiting = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(oops)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(oops)?;
    if waiting.is_empty() {
        return Ok(());
    }
    let auto = auto(conn)?;
    for id in waiting {
        together(conn, || {
            let f = facts(conn, &id)?;
            match decide(conn, &f, None)? {
                Verdict::Clear(tx) if auto => tie(conn, &f, &tx, "auto"),
                Verdict::Clear(tx) => ask(conn, &f, &[tx]),
                Verdict::Doubt(found) => ask(conn, &f, &found),
                Verdict::Nothing => Ok(()),
            }
        })?;
    }
    Ok(())
}

// ------------------------------------------------------------------ the email

/// One email as an adapter hands it over. Whichever service it came from,
/// this is all the rest of Flow ever sees of it.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Email {
    /// The service's own id for it, with the service's name in front
    /// ("gmail:18c…"), so it is only ever taken in once.
    pub id: String,
    pub from: String,
    pub subject: String,
    /// When it arrived, RFC 3339.
    pub at: String,
    pub text: String,
    /// Where to open the original.
    #[serde(default)]
    pub link: String,
}

/// More than any receipt needs, and less than a newsletter costs.
const TEXT_LIMIT: usize = 20_000;

impl Email {
    /// What Claude is given to read.
    pub fn words(&self) -> String {
        let body: String = self.text.trim().chars().take(TEXT_LIMIT).collect();
        format!(
            "(an email, received {})\nFrom: {}\nSubject: {}\n\n{}",
            self.at.get(..10).unwrap_or(&self.at),
            self.from.trim(),
            self.subject.trim(),
            body
        )
    }
}

/// Keeps an email before it is read. `None` when it has been dealt with
/// already; one whose reading failed comes back to be read again. Only who
/// it was from and its subject are kept, not the body: the whole book is
/// copied to the other device on every change, and the original is a tap away.
pub fn save_email(conn: &Connection, email: &Email) -> Result<Option<String>> {
    if email.id.trim().is_empty() {
        return Err("An email needs an id.".into());
    }
    let at = chrono::DateTime::parse_from_rfc3339(email.at.trim())
        .map_err(|_| "That email has no date Flow can read.".to_string())?
        .with_timezone(&chrono::Local)
        .to_rfc3339_opts(SecondsFormat::Secs, false);
    let digest = format!("email:{}", email.id.trim());
    let had: Option<(String, String)> = conn
        .query_row("SELECT id, unresolved FROM captures WHERE digest = ?1", params![digest], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()
        .map_err(oops)?;
    if let Some((id, unresolved)) = had {
        return Ok(Some(id).filter(|_| unresolved == "reading"));
    }
    let id = new_id();
    // Only a web address is ever opened.
    let link = Some(email.link.trim()).filter(|l| l.starts_with("https://")).unwrap_or_default();
    conn.execute(
        "INSERT INTO captures (id, digest, said, raw, source, captured_at, ingested_at, status, unresolved, link)
         VALUES (?1, ?2, ?3, ?4, 'email', ?5, ?6, 'pending', 'reading', ?7)",
        params![
            id,
            digest,
            email.subject.trim(),
            format!("From: {}\nSubject: {}", email.from.trim(), email.subject.trim()),
            at,
            now(),
            link,
        ],
    )
    .map_err(oops)?;
    capture::save_asked(conn, &id, &Asked::default())?;
    Ok(Some(id))
}

/// Files an email with what Claude read in it: linked to its payment,
/// asked about, left to wait, or, when it is the bank saying money moved
/// and the ledger has nothing like it, logged the way an SMS is.
pub fn file_email(conn: &Connection, id: &str, reading: &Reading) -> Result<Ingested> {
    together(conn, || {
        let done = |summary: String| -> Result<Ingested> {
            let (status, transaction_id) = conn
                .query_row("SELECT status, transaction_id FROM captures WHERE id = ?1", params![id], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .map_err(oops)?;
            Ok(Ingested { id: id.into(), status, transaction_id, summary })
        };
        if !reading.is_transaction {
            conn.execute(
                "UPDATE captures SET status = 'dismissed', unresolved = 'not a transaction' WHERE id = ?1",
                params![id],
            )
            .map_err(oops)?;
            return done("Not a payment, so nothing was logged.".into());
        }
        // Anything that isn't plainly the bank speaking is a detail. A shop
        // saying "paid" is not proof that money moved.
        let evidence = if reading.evidence == "payment" { "payment" } else { "detail" };
        capture::keep_reading(conn, id, &Reading { evidence: evidence.into(), ..reading.clone() })?;
        let f = facts(conn, id)?;
        let figure = rupees(f.amount);
        let what = if f.merchant.is_empty() { figure.clone() } else { format!("{figure} at {}", f.merchant) };
        match decide(conn, &f, None)? {
            Verdict::Clear(tx) if auto(conn)? => {
                tie(conn, &f, &tx, "auto")?;
                done(format!("Added to {what}."))
            }
            Verdict::Clear(tx) => {
                ask(conn, &f, &[tx])?;
                done(format!("{what} looks like one you have. Check it in the Inbox."))
            }
            Verdict::Doubt(found) => {
                ask(conn, &f, &found)?;
                done(format!("{what} may be one you have. Check it in the Inbox."))
            }
            Verdict::Nothing if evidence == "detail" => {
                wait(conn, &f)?;
                done(format!("{what}: waiting for its payment."))
            }
            Verdict::Nothing => {
                if reading.sure && capture::auto(conn)? && gaps(&f, "") == "" {
                    if let Ok(tx) = capture::post_kept(conn, id) {
                        capture::filed_unseen(conn, id)?;
                        let _ = tx;
                        return done(format!("Logged {what}."));
                    }
                }
                conn.execute(
                    "UPDATE captures SET unresolved = ?2, review = ?3 WHERE id = ?1",
                    params![id, gaps(&f, "confirm"), reading.review.trim()],
                )
                .map_err(oops)?;
                done(format!("{what} is waiting in the Inbox."))
            }
        }
    })
}

fn rupees(amount: Paise) -> String {
    let figure = format!("₹{:.2}", amount as f64 / 100.0);
    figure.strip_suffix(".00").unwrap_or(&figure).to_string()
}

// ---------------------------------------------------------------- the sources

/// Something a signal says that the entry doesn't, for a tap to take.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    /// merchant | category | note | amount | splits
    pub field: String,
    pub says: String,
}

/// One account of a payment, as the transaction's page lists it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: String,
    pub source: String,
    pub evidence: String,
    pub captured_at: String,
    pub said: String,
    pub reference: String,
    pub link: String,
    /// Joined to an entry that was already there, rather than the thing the
    /// entry was logged from. Only these can be taken off again.
    pub linked: bool,
    /// Whether Flow joined it by itself.
    pub auto: bool,
    /// The fields it filled in.
    pub filled: Vec<String>,
    pub offers: Vec<Offer>,
    /// What was on the bill, when it listed it.
    pub items: Vec<TransactionSplitInput>,
}

fn parts_mark(splits: &[TransactionSplit]) -> String {
    splits.iter().map(|s| s.amount.to_string()).collect::<Vec<_>>().join("+")
}

/// Whether a signal's parts could divide this entry as they are.
fn divides(f: &Facts, entry: &Transaction) -> bool {
    entry.kind == f.kind
        && entry.kind != "transfer"
        && entry.splits.is_empty()
        && f.splits.len() >= 2
        && f.splits.iter().all(|p| p.category_id.is_some())
        && f.splits.iter().map(|p| p.amount).sum::<Paise>() == entry.amount
}

/// Everything known about where an entry came from, oldest first.
pub fn sources(conn: &Connection, tx: &str) -> Result<Vec<Source>> {
    let entry = db::get_transaction(conn, tx)?;
    let mut stmt = conn
        .prepare(
            "SELECT id, source, evidence, captured_at, said, reference, link, linked, filed_by
             FROM captures WHERE transaction_id = ?1 ORDER BY captured_at",
        )
        .map_err(oops)?;
    let mut out = stmt
        .query_map(params![tx], |r| {
            Ok(Source {
                id: r.get(0)?,
                source: r.get(1)?,
                evidence: r.get(2)?,
                captured_at: r.get(3)?,
                said: r.get(4)?,
                reference: r.get(5)?,
                link: r.get(6)?,
                linked: r.get(7)?,
                auto: r.get::<_, String>(8)? == "auto",
                filled: Vec::new(),
                offers: Vec::new(),
                items: Vec::new(),
            })
        })
        .map_err(oops)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(oops)?;
    let mut filled = conn
        .prepare("SELECT DISTINCT field FROM signal_changes WHERE signal_id = ?1 AND transaction_id = ?2")
        .map_err(oops)?;
    for s in out.iter_mut() {
        s.filled = filled
            .query_map(params![s.id, tx], |r| r.get(0))
            .map_err(oops)?
            .collect::<rusqlite::Result<_>>()
            .map_err(oops)?;
        let f = facts(conn, &s.id)?;
        // An entry logged from a signal differs from it only where you
        // changed it, which needs no second opinion.
        if s.linked && f.amount > 0 {
            s.offers = offers(conn, &f, &entry)?;
        }
        if entry.splits.is_empty() {
            s.items = f.splits;
        }
    }
    Ok(out)
}

fn offers(conn: &Connection, f: &Facts, entry: &Transaction) -> Result<Vec<Offer>> {
    let mut out = Vec::new();
    let mut offer = |field: &str, says: String| out.push(Offer { field: field.into(), says });
    if f.amount != entry.amount && f.kind == entry.kind {
        offer("amount", rupees(f.amount));
    }
    if !f.merchant.trim().is_empty() && plain(&f.merchant) != plain(&entry.merchant) {
        offer("merchant", f.merchant.clone());
    }
    if divides(f, entry) {
        offer("splits", format!("{} items", f.splits.len()));
    } else if let Some(c) = f
        .category_id
        .as_deref()
        .filter(|c| entry.kind == f.kind && entry.kind != "transfer" && entry.splits.is_empty() && Some(*c) != entry.category_id.as_deref())
    {
        let name: Option<String> = conn
            .query_row("SELECT name FROM categories WHERE id = ?1", params![c], |r| r.get(0))
            .optional()
            .map_err(oops)?;
        if let Some(name) = name {
            offer("category", name);
        }
    }
    if let Some(note) = f.note.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
        if entry.note.as_deref().map(str::trim) != Some(note) {
            offer("note", note.to_string());
        }
    }
    Ok(out)
}

/// An entry as a save would leave it alone.
fn input_of(t: &Transaction) -> TransactionInput {
    TransactionInput {
        id: Some(t.id.clone()),
        kind: t.kind.clone(),
        amount: t.amount,
        account_id: t.account_id.clone(),
        to_account_id: t.to_account_id.clone(),
        category_id: t.category_id.clone(),
        merchant: t.merchant.clone(),
        note: t.note.clone(),
        occurred_at: t.occurred_at.clone(),
        received_at: t.received_at.clone(),
        splits: None,
        shares: None,
        label_ids: None,
        refund_of: t.refund_of.clone(),
        cashback: t.cashback_set,
    }
}

/// Takes one thing a linked signal says over what the entry has.
pub fn take(conn: &Connection, id: &str, field: &str) -> Result<()> {
    together(conn, || {
        let tx: Option<String> = conn
            .query_row("SELECT transaction_id FROM captures WHERE id = ?1 AND linked = 1", params![id], |r| r.get(0))
            .optional()
            .map_err(oops)?
            .flatten();
        let tx = tx.ok_or("That isn't linked to a transaction.")?;
        let f = facts(conn, id)?;
        let entry = db::get_transaction(conn, &tx)?;
        if !offers(conn, &f, &entry)?.iter().any(|o| o.field == field) {
            return Err("There is nothing to change there any more.".into());
        }
        match field {
            "amount" => {
                if !entry.splits.is_empty() {
                    return Err("It's split, so change the amount in Edit, where the parts are.".into());
                }
                db::save_transaction(conn, TransactionInput { amount: f.amount, ..input_of(&entry) })?;
                record(conn, id, &tx, field, Some(&entry.amount.to_string()), Some(&f.amount.to_string()), "you")
            }
            "splits" => {
                let saved =
                    db::save_transaction(conn, TransactionInput { splits: Some(f.splits.clone()), ..input_of(&entry) })?;
                record(conn, id, &tx, field, None, Some(&parts_mark(&saved.splits)), "you")
            }
            _ => {
                let (was, says) = match field {
                    "merchant" => (Some(entry.merchant), Some(f.merchant)),
                    "category" => (entry.category_id, f.category_id),
                    _ => (entry.note, f.note),
                };
                put(conn, &tx, field, says.as_deref())?;
                record(conn, id, &tx, field, was.as_deref(), says.as_deref(), "you")
            }
        }
    })
}

// ---------------------------------------------------------------- the dry run

/// One entry the matcher would have joined to something else.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Double {
    pub transaction_id: String,
    pub said: String,
    pub source: String,
    pub merchant: String,
    pub amount: Paise,
    pub occurred_at: String,
    /// The entry it looks the same as.
    pub other: CaptureMatch,
}

/// What matching would have made of everything already captured.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DryRun {
    pub checked: i64,
    /// Duplicates Claude caught that matching finds too, by itself or by
    /// asking, and those it would have missed.
    pub agreed: i64,
    pub missed: i64,
    /// Entries it would have linked to another by itself, and how many more
    /// it would have asked about.
    pub doubles: Vec<Double>,
    pub would_ask: i64,
}

/// Runs the matcher over what is already in the book and changes nothing.
pub fn dry_run(conn: &Connection) -> Result<DryRun> {
    let mut stmt = conn
        .prepare(
            "SELECT c.id, c.transaction_id, c.status, c.said, c.source, t.merchant, t.amount, t.occurred_at,
                    t.kind, t.account_id, t.to_account_id
             FROM captures c JOIN transactions t ON t.id = c.transaction_id
             ORDER BY t.occurred_at DESC",
        )
        .map_err(oops)?;
    #[allow(clippy::type_complexity)]
    let rows = stmt
        .query_map([], |r| {
            Ok((
                (r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?),
                (r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?, r.get::<_, Paise>(6)?),
                (r.get::<_, String>(7)?, r.get::<_, String>(8)?, r.get::<_, Option<String>>(9)?, r.get::<_, Option<String>>(10)?),
            ))
        })
        .map_err(oops)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(oops)?;
    let mut out = DryRun::default();
    // A pair is one double, not two.
    let mut seen: HashSet<(String, String)> = HashSet::new();
    for ((id, tx, status), (said, source, merchant, amount, occurred_at), (kind, account_id, to_account_id)) in
        rows.into_iter().map(|((a, b, c), (d, e, f, g), (h, i, j, k))| ((a, b, c), (d, e, f, g, h), (i, j, k)))
    {
        let mut f = facts(conn, &id)?;
        if status == "dismissed" {
            // Caught before its figures were kept: nothing to run on.
            if f.amount <= 0 {
                continue;
            }
            out.checked += 1;
            match decide(conn, &f, None)? {
                Verdict::Clear(found) if found == tx => out.agreed += 1,
                Verdict::Doubt(found) if found.contains(&tx) => out.agreed += 1,
                _ => out.missed += 1,
            }
            continue;
        }
        out.checked += 1;
        // The entry as it stands, which is what the ledger is judged by.
        f.kind = kind;
        f.amount = amount;
        f.merchant = merchant.clone();
        f.account_id = account_id;
        f.to_account_id = to_account_id;
        f.day = day_of(&occurred_at);
        match decide(conn, &f, Some(&tx))? {
            Verdict::Clear(other) => {
                let pair = if tx < other { (tx.clone(), other.clone()) } else { (other.clone(), tx.clone()) };
                if seen.insert(pair) {
                    if let Some(other) = matched(conn, &other)? {
                        out.doubles.push(Double {
                            transaction_id: tx, said, source, merchant, amount, occurred_at, other,
                        });
                    }
                }
            }
            Verdict::Doubt(_) => out.would_ask += 1,
            Verdict::Nothing => {}
        }
    }
    Ok(out)
}

/// An entry a signal might be, as the Inbox shows it.
pub fn matched(conn: &Connection, tx: &str) -> Result<Option<CaptureMatch>> {
    conn.query_row(
        "SELECT t.id, t.merchant, t.amount, t.occurred_at, a.name, c.name
         FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id
         LEFT JOIN categories c ON c.id = t.category_id WHERE t.id = ?1",
        params![tx],
        |r| {
            Ok(CaptureMatch {
                transaction_id: r.get(0)?,
                merchant: r.get(1)?,
                amount: r.get(2)?,
                occurred_at: r.get(3)?,
                account_name: r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                category_name: r.get(5)?,
            })
        },
    )
    .optional()
    .map_err(oops)
}

// ----------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture_ai::ReadSplit;

    fn book() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        db::migrate(&conn).unwrap();
        for name in ["HDFC", "Federal"] {
            db::save_account(
                &conn,
                AccountInput {
                    id: None,
                    name: name.into(),
                    kind: "bank".into(),
                    institution: None,
                    opening_balance: 100_000_00,
                    color: "#000000".into(),
                    icon: "wallet".into(),
                },
            )
            .unwrap();
        }
        conn
    }

    fn linking(conn: &Connection) {
        db::set_setting(conn, LINK_SETTING, "1").unwrap();
    }

    fn account(conn: &Connection, name: &str) -> String {
        conn.query_row("SELECT id FROM accounts WHERE name = ?1", [name], |r| r.get(0)).unwrap()
    }

    /// An entry typed by hand, with only what is given.
    fn typed(conn: &Connection, merchant: &str, rupees: i64, day: &str) -> String {
        db::save_transaction(
            conn,
            TransactionInput {
                id: None,
                kind: "expense".into(),
                amount: rupees * 100,
                account_id: account(conn, "HDFC"),
                to_account_id: None,
                category_id: None,
                merchant: merchant.into(),
                note: None,
                occurred_at: format!("{day}T20:00"),
                received_at: None,
                splits: None,
                shares: None,
                label_ids: None,
                refund_of: None,
                cashback: None,
            },
        )
        .unwrap()
        .id
    }

    fn invoice(merchant: &str, rupees: f64, day: &str) -> Reading {
        Reading {
            is_transaction: true,
            said: format!("{merchant} order"),
            kind: Some("expense".into()),
            amount: Some(rupees),
            merchant: Some(merchant.into()),
            when: Some(day.into()),
            evidence: "detail".into(),
            sure: true,
            ..Reading::default()
        }
    }

    fn arrive(conn: &Connection, id: &str, day: &str, reading: &Reading) -> Ingested {
        let email = Email {
            id: id.into(),
            from: "Shop <noreply@shop.in>".into(),
            subject: "Your order".into(),
            at: format!("{day}T21:00:00+05:30"),
            text: "Thanks".into(),
            link: "https://mail.example/1".into(),
        };
        let kept = save_email(conn, &email).unwrap().expect("new");
        file_email(conn, &kept, reading).unwrap()
    }

    fn entries(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM transactions", [], |r| r.get(0)).unwrap()
    }

    fn waiting(conn: &Connection) -> Vec<Capture> {
        capture::pending(conn).unwrap()
    }

    #[test]
    fn an_invoice_adds_to_the_entry_already_typed() {
        let conn = book();
        linking(&conn);
        let tx = typed(&conn, "Swiggy", 450, "2026-11-20");
        let food = "Food & Drink".to_string();
        let done = arrive(
            &conn,
            "a",
            "2026-11-20",
            &Reading {
                category: Some(food.clone()),
                note: Some("Biryani and raita".into()),
                ..invoice("Swiggy", 450.0, "2026-11-20")
            },
        );
        assert_eq!((done.status.as_str(), done.transaction_id.as_deref()), ("posted", Some(tx.as_str())));
        assert_eq!(entries(&conn), 1);
        let entry = db::get_transaction(&conn, &tx).unwrap();
        assert_eq!(entry.category_name, Some(food));
        assert_eq!(entry.note.as_deref(), Some("Biryani and raita"));
        assert!(waiting(&conn).is_empty());

        let from = sources(&conn, &tx).unwrap();
        assert_eq!(from.len(), 1);
        assert!(from[0].linked && from[0].auto && from[0].offers.is_empty());
        assert_eq!(from[0].filled.len(), 2);
        assert_eq!(from[0].link, "https://mail.example/1");
    }

    #[test]
    fn until_linking_is_turned_on_a_clear_match_only_asks() {
        let conn = book();
        let tx = typed(&conn, "Swiggy", 450, "2026-11-20");
        arrive(&conn, "a", "2026-11-20", &invoice("Swiggy", 450.0, "2026-11-20"));
        let asked = waiting(&conn);
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0].matches.iter().map(|m| m.transaction_id.as_str()).collect::<Vec<_>>(), [tx.as_str()]);
        link(&conn, &asked[0].id, &tx).unwrap();
        assert!(waiting(&conn).is_empty());
        assert_eq!(entries(&conn), 1);
        assert!(link(&conn, &asked[0].id, &tx).is_err());
    }

    #[test]
    fn what_you_typed_is_offered_a_change_and_never_given_one() {
        let conn = book();
        let tx = typed(&conn, "Swiggy", 450, "2026-11-20");
        conn.execute("UPDATE transactions SET note = 'dinner with Asha' WHERE id = ?1", [&tx]).unwrap();
        let done = arrive(
            &conn,
            "a",
            "2026-11-20",
            &Reading { note: Some("Biryani".into()), ..invoice("Bundl Technologies", 450.0, "2026-11-20") },
        );
        link(&conn, &done.id, &tx).unwrap();
        let entry = db::get_transaction(&conn, &tx).unwrap();
        assert_eq!((entry.merchant.as_str(), entry.note.as_deref()), ("Swiggy", Some("dinner with Asha")));

        let offers = sources(&conn, &tx).unwrap().remove(0).offers;
        assert_eq!(offers.iter().map(|o| o.field.as_str()).collect::<Vec<_>>(), ["merchant", "note"]);
        take(&conn, &done.id, "note").unwrap();
        assert_eq!(db::get_transaction(&conn, &tx).unwrap().note.as_deref(), Some("Biryani"));
        assert!(take(&conn, &done.id, "note").is_err());
        unlink(&conn, &done.id).unwrap();
        assert_eq!(db::get_transaction(&conn, &tx).unwrap().note.as_deref(), Some("dinner with Asha"));
    }

    #[test]
    fn undoing_a_link_restores_the_entry_but_not_over_a_later_edit() {
        let conn = book();
        linking(&conn);
        let tx = typed(&conn, "Swiggy", 450, "2026-11-20");
        let food = "Food & Drink".to_string();
        let done = arrive(
            &conn,
            "a",
            "2026-11-20",
            &Reading { category: Some(food), note: Some("Biryani".into()), ..invoice("Swiggy", 450.0, "2026-11-20") },
        );
        conn.execute("UPDATE transactions SET note = 'mine' WHERE id = ?1", [&tx]).unwrap();
        unlink(&conn, &done.id).unwrap();
        let entry = db::get_transaction(&conn, &tx).unwrap();
        assert_eq!((entry.category_id, entry.note.as_deref()), (None, Some("mine")));
        assert_eq!(waiting(&conn).len(), 1);
        assert!(sources(&conn, &tx).unwrap().is_empty());
        // Told once that they are two things, it doesn't pair them again.
        settle(&conn).unwrap();
        let f = facts(&conn, &done.id).unwrap();
        assert_eq!(decide(&conn, &f, None).unwrap(), Verdict::Nothing);
        assert!(unlink(&conn, &done.id).is_err());
    }

    #[test]
    fn two_that_cost_the_same_are_asked_about_unless_one_has_the_name() {
        let conn = book();
        linking(&conn);
        let first = typed(&conn, "Blue Tokai", 250, "2026-11-20");
        typed(&conn, "Blue Tokai", 250, "2026-11-21");
        arrive(&conn, "a", "2026-11-20", &invoice("Blue Tokai", 250.0, "2026-11-20"));
        let asked = waiting(&conn);
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0].matches.len(), 2);
        assert_eq!(asked[0].matches[0].transaction_id, first);

        let swiggy = typed(&conn, "Swiggy", 900, "2026-11-20");
        typed(&conn, "Uber", 900, "2026-11-20");
        let done = arrive(&conn, "b", "2026-11-20", &invoice("Swiggy", 900.0, "2026-11-20"));
        assert_eq!(done.transaction_id, Some(swiggy));
    }

    #[test]
    fn a_second_invoice_of_its_own_is_a_payment_of_its_own() {
        let conn = book();
        linking(&conn);
        let tx = typed(&conn, "Blue Tokai", 250, "2026-11-20");
        let one = Reading { reference: "ORDER-1001".into(), ..invoice("Blue Tokai", 250.0, "2026-11-20") };
        assert_eq!(arrive(&conn, "a", "2026-11-20", &one).transaction_id.as_deref(), Some(tx.as_str()));
        let two = Reading { reference: "ORDER-1002".into(), ..one.clone() };
        assert_eq!(arrive(&conn, "b", "2026-11-20", &two).status, "pending");
        // The same order again, a delivery note after the invoice, is the same.
        assert_eq!(arrive(&conn, "c", "2026-11-21", &one).transaction_id.as_deref(), Some(tx.as_str()));
        assert_eq!(entries(&conn), 1);
    }

    #[test]
    fn anything_that_disagrees_is_a_question_and_far_off_is_nothing() {
        let conn = book();
        linking(&conn);
        typed(&conn, "Swiggy", 450, "2026-11-20");
        // Rounded when typed.
        arrive(&conn, "near", "2026-11-20", &invoice("Swiggy", 449.5, "2026-11-20"));
        // Another shop.
        arrive(&conn, "shop", "2026-11-20", &invoice("Croma", 450.0, "2026-11-20"));
        // Another account.
        let federal = "Federal".to_string();
        arrive(&conn, "bank", "2026-11-20", &Reading { account: Some(federal), ..invoice("Swiggy", 450.0, "2026-11-20") });
        // Four days on.
        arrive(&conn, "late", "2026-11-24", &invoice("Swiggy", 450.0, "2026-11-24"));
        assert_eq!(waiting(&conn).iter().filter(|c| c.matches.len() == 1).count(), 4);

        for (id, r) in [
            ("far", invoice("Swiggy", 450.0, "2026-11-28")),
            ("more", invoice("Swiggy", 500.0, "2026-11-20")),
            ("in", Reading { kind: Some("income".into()), ..invoice("Swiggy", 450.0, "2026-11-20") }),
        ] {
            arrive(&conn, id, "2026-11-28", &r);
        }
        assert_eq!(waiting(&conn).len(), 4, "the rest wait out of sight for their payment");
        assert_eq!(entries(&conn), 1);
    }

    #[test]
    fn an_invoice_waits_for_its_payment_and_then_asks() {
        let conn = book();
        linking(&conn);
        let note = Some("Two tickets".to_string());
        let done = arrive(&conn, "a", "2026-11-20", &Reading { note, ..invoice("BookMyShow", 700.0, "2026-11-20") });
        assert_eq!((done.status.as_str(), entries(&conn)), ("pending", 0));
        assert!(waiting(&conn).is_empty());
        settle(&conn).unwrap();

        let tx = typed(&conn, "Bookmyshow", 700, "2026-11-21");
        settle(&conn).unwrap();
        assert_eq!(db::get_transaction(&conn, &tx).unwrap().note.as_deref(), Some("Two tickets"));

        let other = arrive(&conn, "b", "2026-11-20", &invoice("Croma", 9000.0, "2026-11-20"));
        conn.execute("UPDATE captures SET ingested_at = '2026-11-01T10:00:00Z' WHERE id = ?1", [&other.id]).unwrap();
        assert_eq!(waiting(&conn).iter().map(|c| c.id.clone()).collect::<Vec<_>>(), [other.id]);
    }

    #[test]
    fn a_bank_email_logs_itself_and_its_invoice_then_improves_it() {
        let conn = book();
        linking(&conn);
        let food = "Food & Drink".to_string();
        let bank = Reading {
            account: Some("HDFC".into()),
            category: Some(food),
            evidence: "payment".into(),
            ..invoice("BUNDL TECHNOLOGIES", 450.0, "2026-11-20")
        };
        let logged = arrive(&conn, "bank", "2026-11-20", &bank);
        assert_eq!((logged.status.as_str(), entries(&conn)), ("posted", 1));
        let tx = logged.transaction_id.unwrap();

        // The names differ, so the first time is a question.
        let shop = arrive(&conn, "shop", "2026-11-20", &invoice("Swiggy", 450.0, "2026-11-20"));
        assert_eq!(shop.status, "pending");
        link(&conn, &shop.id, &tx).unwrap();
        // Nobody had touched the name the bank's email left there.
        assert_eq!(db::get_transaction(&conn, &tx).unwrap().merchant, "Swiggy");

        // The next time the two names are known to be one.
        let next = arrive(&conn, "bank2", "2026-11-25", &Reading { when: Some("2026-11-25".into()), amount: Some(300.0), ..bank });
        let shop = arrive(&conn, "shop2", "2026-11-25", &invoice("Swiggy", 300.0, "2026-11-25"));
        assert_eq!(shop.transaction_id, next.transaction_id);
        assert_eq!(entries(&conn), 2);
    }

    #[test]
    fn a_split_and_an_exact_amount_are_there_to_be_taken() {
        let conn = book();
        let tx = typed(&conn, "Blinkit", 1000, "2026-11-20");
        let (food, shopping) = ("Food & Drink", "Shopping");
        let part = |amount: f64, c: &str, note: &str| ReadSplit {
            amount,
            category: Some(c.into()),
            note: Some(note.into()),
        };
        let r = Reading {
            splits: vec![part(600.0, food, "Milk and eggs"), part(399.0, shopping, "Bulb")],
            ..invoice("Blinkit", 999.0, "2026-11-20")
        };
        let done = arrive(&conn, "a", "2026-11-20", &r);
        link(&conn, &done.id, &tx).unwrap();
        let fields = |conn: &Connection| {
            sources(conn, &tx).unwrap()[0].offers.iter().map(|o| o.field.clone()).collect::<Vec<_>>()
        };
        assert_eq!(fields(&conn), ["amount"], "parts that don't add up aren't offered");
        take(&conn, &done.id, "amount").unwrap();
        assert_eq!(fields(&conn), ["splits"]);
        take(&conn, &done.id, "splits").unwrap();
        let entry = db::get_transaction(&conn, &tx).unwrap();
        assert_eq!((entry.amount, entry.splits.len()), (999_00, 2));

        unlink(&conn, &done.id).unwrap();
        let entry = db::get_transaction(&conn, &tx).unwrap();
        assert_eq!((entry.amount, entry.splits.len()), (1000_00, 0));
    }

    #[test]
    fn none_of_these_leaves_an_invoice_waiting_and_never_offers_them_again() {
        let conn = book();
        let tx = typed(&conn, "Swiggy", 450, "2026-11-20");
        let done = arrive(&conn, "a", "2026-11-20", &invoice("Swiggy", 450.0, "2026-11-20"));
        apart(&conn, &done.id).unwrap();
        settle(&conn).unwrap();
        assert!(waiting(&conn).is_empty());
        assert_eq!(facts(&conn, &done.id).unwrap().refused, [tx]);
    }

    #[test]
    fn an_email_is_taken_in_once_and_read_again_only_if_that_failed() {
        let conn = book();
        let email = Email {
            id: "mid:1".into(),
            subject: "Your order".into(),
            at: "2026-11-20T21:00:00+05:30".into(),
            text: "secret body".into(),
            link: "javascript:alert(1)".into(),
            ..Email::default()
        };
        let id = save_email(&conn, &email).unwrap().unwrap();
        assert!(waiting(&conn).is_empty(), "not shown until it is read");
        assert_eq!(save_email(&conn, &email).unwrap(), Some(id.clone()));
        file_email(&conn, &id, &Reading::default()).unwrap();
        assert_eq!(save_email(&conn, &email).unwrap(), None);
        let (raw, link): (String, String) =
            conn.query_row("SELECT raw, link FROM captures", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert!(!raw.contains("secret") && link.is_empty());
        assert_eq!(entries(&conn), 0);
    }

    #[test]
    fn a_dry_run_finds_doubles_and_changes_nothing() {
        let conn = book();
        db::set_setting(&conn, capture::AUTO_SETTING, "1").unwrap();
        let bank = Reading {
            account: Some("HDFC".into()),
            category: Some("Food & Drink".into()),
            evidence: "payment".into(),
            ..invoice("Swiggy", 450.0, "2026-11-20")
        };
        arrive(&conn, "bank", "2026-11-20", &bank);
        typed(&conn, "Swiggy", 450, "2026-11-21");
        typed(&conn, "Uber", 120, "2026-11-21");
        let before = conn.total_changes();
        let run = dry_run(&conn).unwrap();
        assert_eq!(conn.total_changes(), before);
        assert_eq!((run.checked, run.doubles.len(), run.would_ask), (1, 1, 0));
    }

    #[test]
    fn deleting_the_entry_leaves_no_ghost_of_its_sources() {
        let conn = book();
        linking(&conn);
        let tx = typed(&conn, "Swiggy", 450, "2026-11-20");
        arrive(&conn, "a", "2026-11-20", &Reading { note: Some("x".into()), ..invoice("Swiggy", 450.0, "2026-11-20") });
        db::delete_transaction(&conn, &tx).unwrap();
        let left: i64 = conn.query_row("SELECT COUNT(*) FROM signal_changes", [], |r| r.get(0)).unwrap();
        assert_eq!((left, entries(&conn)), (0, 0));
        dry_run(&conn).unwrap();
        settle(&conn).unwrap();
    }
}
