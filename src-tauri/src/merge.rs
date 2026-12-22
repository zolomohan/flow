//! Two books made into one.
//!
//! When the iPhone and the Mac are paired and each already has a book of its
//! own, neither is thrown away: the other device's book is read in on top of
//! this one, row by row, and the result is the book both devices share from
//! then on. Nothing here deletes or changes a row this book already has.
//!
//! What counts as "the same" decides everything, so it is spelt out:
//!
//! - **The same id** is the same row. Two books that were synced before and
//!   then went their own ways share most of their ids, and those rows are
//!   simply kept as this book has them.
//! - **Things with a name are matched by name** (case and spacing aside):
//!   accounts and categories by kind and name, labels, folders, templates,
//!   import rules, holdings and plans by theirs. Two "HDFC" accounts become
//!   one, and everything the other book filed under its HDFC lands on this
//!   book's.
//! - **Postings are matched by what they say**: the same kind, amount,
//!   account(s), day and payee is the same transaction typed on both
//!   devices. Each one here answers for at most one over there, so two real
//!   coffees on the same day on one device and one on the other come out as
//!   two, not one and not three.
//! - **Everything else** (splits, repayments, lots, …) is matched on every
//!   column but its id and its timestamps, once its parent has been matched,
//!   so the split of a transaction already here is not added a second time.
//!
//! Anything left over is new, and goes in with its references pointed at
//! this book's rows. This book's settings win; the other book's fill in only
//! what this one doesn't have, and never the ones about the device itself.

use rusqlite::types::Value;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;

use crate::db::{self, oops, Result};

/// What reading the other book in did.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Combined {
    /// Transactions the other book had that this one didn't.
    pub transactions: u64,
    /// Every other row that came across: accounts, debts, labels, …
    pub other: u64,
    /// Rows the two books already had in common, by id or by match.
    pub matched: u64,
}

/// Columns that say when or in what order something was written, not what
/// it is. Two rows that differ only in these are the same row.
const STAMPS: &[&str] = &[
    "created_at", "updated_at", "sort_order", "added_at", "ingested_at", "last_used_at", "used_count",
];

/// Tables whose rows are found by a name. Many rows over there may land on
/// one here: a name is a name.
fn named_key(table: &str) -> Option<&'static [&'static str]> {
    Some(match table {
        "accounts" => &["kind", "name"],
        "categories" => &["kind", "name"],
        "labels" => &["name"],
        "folders" => &["name"],
        "transaction_templates" => &["name"],
        "import_rules" => &["match_key"],
        "holdings" => &["kind", "name"],
        "plans" => &["kind", "name"],
        "captures" => &["digest"],
        "merchant_aliases" => &["alias"],
        "people" => &["name"],
        "card_terms" => &["account_id", "effective_on"],
        _ => return None,
    })
}

/// One table's worth of what became of the other book's ids.
#[derive(Default)]
struct Ids {
    /// Their id → this book's id for the same row.
    map: HashMap<String, String>,
    /// Their rows that could not come across; a row that needs one doesn't
    /// either, and one that only points at one lets go of it.
    dropped: HashSet<String>,
}

/// A foreign key: the column, the table it points into, and whether the row
/// can do without it.
struct Fk {
    column: String,
    parent: String,
    required: bool,
}

/// Reads the book at `from` into `conn`'s. All or nothing: if anything goes
/// wrong, this book is as it was.
pub fn combine(conn: &Connection, from: &Path) -> Result<Combined> {
    if !from.exists() {
        return Err("The other device's book didn't arrive.".into());
    }
    // Brought up to the current shape on its own connection first, so a
    // book from an older build still lines up column for column.
    {
        let theirs = db::open(from)?;
        crate::chat::ensure_table(&theirs)?;
        theirs.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);").map_err(oops)?;
    }
    crate::chat::ensure_table(conn)?;

    conn.execute_batch("PRAGMA foreign_keys = OFF").map_err(oops)?;
    let out = (|| -> Result<Combined> {
        conn.execute("ATTACH DATABASE ?1 AS theirs", params![from.to_string_lossy()])
            .map_err(oops)?;
        let tx = conn.unchecked_transaction().map_err(oops)?;
        let mut done = Combined::default();
        let theirs_tables = db::book_tables(conn, "theirs")?;
        let tables: Vec<String> = db::book_tables(conn, "main")?
            .into_iter()
            .filter(|t| theirs_tables.contains(t))
            .collect();
        let mut ids: HashMap<String, Ids> = HashMap::new();
        for table in in_order(conn, &tables)? {
            if table == "settings" {
                fill_settings(conn)?;
                continue;
            }
            merge_table(conn, &table, &mut ids, &mut done)?;
        }
        // The last word: nothing points at a row that isn't there. A book
        // that would is not committed.
        let broken: i64 = conn
            .query_row("SELECT COUNT(*) FROM main.pragma_foreign_key_check", [], |r| r.get(0))
            .map_err(oops)?;
        if broken > 0 {
            return Err("The two books couldn't be combined cleanly, so nothing was changed.".into());
        }
        tx.commit().map_err(oops)?;
        Ok(done)
    })();
    let _ = conn.execute("DETACH DATABASE theirs", []);
    conn.execute_batch("PRAGMA foreign_keys = ON").map_err(oops)?;
    out
}

/// The other book's settings, where this one has none of its own. The
/// device's own (its role, its folder, how far it has applied whom) stay
/// out: they are about that device, not the money.
fn fill_settings(conn: &Connection) -> Result<()> {
    let mut stmt = conn.prepare("SELECT key, value FROM theirs.settings").map_err(oops)?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(oops)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(oops)?;
    for (key, value) in rows {
        if db::is_device_setting(&key) {
            continue;
        }
        conn.execute("INSERT OR IGNORE INTO main.settings (key, value) VALUES (?1, ?2)", params![key, value])
            .map_err(oops)?;
    }
    Ok(())
}

/// Parents before children, so a row's references are settled by the time
/// it is read. A table that points at itself is its own business.
fn in_order(conn: &Connection, tables: &[String]) -> Result<Vec<String>> {
    let mut deps: HashMap<String, HashSet<String>> = HashMap::new();
    for t in tables {
        let parents = foreign_keys(conn, t)?
            .into_iter()
            .map(|f| f.parent)
            .filter(|p| p != t && tables.contains(p))
            .collect();
        deps.insert(t.clone(), parents);
    }
    let mut out: Vec<String> = Vec::new();
    let mut left: Vec<String> = tables.to_vec();
    while !left.is_empty() {
        let (ready, rest): (Vec<String>, Vec<String>) =
            left.into_iter().partition(|t| deps[t].iter().all(|p| out.contains(p)));
        if ready.is_empty() {
            // A loop between tables: none today, but not worth stopping for.
            out.extend(rest);
            break;
        }
        out.extend(ready);
        left = rest;
    }
    Ok(out)
}

fn foreign_keys(conn: &Connection, table: &str) -> Result<Vec<Fk>> {
    let required: HashSet<String> = {
        let mut stmt = conn
            .prepare(&format!("SELECT name FROM main.pragma_table_info('{table}') WHERE \"notnull\" = 1"))
            .map_err(oops)?;
        let names = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(oops)?
            .collect::<rusqlite::Result<HashSet<_>>>()
            .map_err(oops)?;
        names
    };
    let mut stmt = conn
        .prepare(&format!("SELECT \"from\", \"table\" FROM main.pragma_foreign_key_list('{table}')"))
        .map_err(oops)?;
    let fks = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(oops)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(oops)?;
    Ok(fks
        .into_iter()
        .map(|(column, parent)| Fk { required: required.contains(&column), column, parent })
        .collect())
}

fn columns(conn: &Connection, schema: &str, table: &str) -> Result<Vec<String>> {
    let mut stmt = conn
        .prepare(&format!("SELECT name FROM {schema}.pragma_table_info('{table}')"))
        .map_err(oops)?;
    let names = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(oops)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(oops)?;
    Ok(names)
}

fn rows(conn: &Connection, schema: &str, table: &str, cols: &[String]) -> Result<Vec<Vec<Value>>> {
    let list = cols.iter().map(|c| format!("\"{c}\"")).collect::<Vec<_>>().join(", ");
    let mut stmt = conn
        .prepare(&format!("SELECT {list} FROM {schema}.\"{table}\""))
        .map_err(oops)?;
    let n = cols.len();
    let out = stmt
        .query_map([], |r| (0..n).map(|i| r.get::<_, Value>(i)).collect::<rusqlite::Result<Vec<_>>>())
        .map_err(oops)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(oops)?;
    Ok(out)
}

/// A value as a key: text without its case or the spaces around it.
fn norm(v: &Value) -> String {
    match v {
        Value::Null => "∅".into(),
        Value::Integer(i) => format!("i{i}"),
        Value::Real(f) => format!("r{f}"),
        Value::Text(s) => format!("t{}", s.trim().to_lowercase()),
        Value::Blob(b) => format!("b{b:?}"),
    }
}

/// What makes a row the same row in another book, or `None` when only its
/// id can say.
fn key_of(table: &str, cols: &[String], row: &[Value], skip: &HashSet<String>) -> String {
    let at = |name: &str| cols.iter().position(|c| c == name).map(|i| &row[i]);
    let pick = |names: &[&str]| -> String {
        names.iter().map(|n| at(n).map(norm).unwrap_or_default()).collect::<Vec<_>>().join("\u{1f}")
    };
    if let Some(names) = named_key(table) {
        return pick(names);
    }
    if table == "transactions" {
        // The day, not the moment: the same coffee is often typed with a
        // different time on each device.
        let day = match at("occurred_at") {
            Some(Value::Text(s)) => s.chars().take(10).collect::<String>(),
            _ => String::new(),
        };
        return format!("{}\u{1f}{day}", pick(&["kind", "amount", "account_id", "to_account_id", "merchant"]));
    }
    cols.iter()
        .zip(row)
        .filter(|(c, _)| c.as_str() != "id" && !STAMPS.contains(&c.as_str()) && !skip.contains(c.as_str()))
        .map(|(_, v)| norm(v))
        .collect::<Vec<_>>()
        .join("\u{1f}")
}

fn merge_table(conn: &Connection, table: &str, ids: &mut HashMap<String, Ids>, done: &mut Combined) -> Result<()> {
    let theirs_cols = columns(conn, "theirs", table)?;
    let cols: Vec<String> = columns(conn, "main", table)?
        .into_iter()
        .filter(|c| theirs_cols.contains(c))
        .collect();
    if cols.is_empty() {
        return Ok(());
    }
    let fks: Vec<Fk> = foreign_keys(conn, table)?.into_iter().filter(|f| cols.contains(&f.column)).collect();
    let own: HashSet<String> = fks.iter().filter(|f| f.parent == table).map(|f| f.column.clone()).collect();
    let id_at = cols.iter().position(|c| c == "id");
    let named = named_key(table).is_some();

    // This book's rows, by id and by what they say.
    let mine = rows(conn, "main", table, &cols)?;
    let mut mine_ids: HashSet<String> = HashSet::new();
    let mut by_key: HashMap<String, Vec<String>> = HashMap::new();
    if let Some(i) = id_at {
        for row in &mine {
            let Value::Text(id) = &row[i] else { continue };
            mine_ids.insert(id.clone());
            by_key.entry(key_of(table, &cols, row, &own)).or_default().push(id.clone());
        }
    }
    // A row here answers for one row over there, unless it is found by name.
    let mut taken: HashSet<String> = HashSet::new();

    let mut theirs = rows(conn, "theirs", table, &cols)?;
    let mut here = Ids::default();
    let mut fresh: Vec<Vec<Value>> = Vec::new();

    'rows: for row in theirs.iter_mut() {
        // Pointed at this book's rows first: every parent is settled.
        for fk in fks.iter().filter(|f| f.parent != table) {
            let i = cols.iter().position(|c| *c == fk.column).unwrap();
            let Value::Text(v) = &row[i] else { continue };
            let Some(parent) = ids.get(&fk.parent) else { continue };
            if parent.dropped.contains(v) {
                if fk.required {
                    if let Some(Value::Text(id)) = id_at.map(|j| &row[j]) {
                        here.dropped.insert(id.clone());
                    }
                    continue 'rows;
                }
                row[i] = Value::Null;
            } else if let Some(to) = parent.map.get(v) {
                row[i] = Value::Text(to.clone());
            }
        }
        let Some(i) = id_at else {
            fresh.push(row.clone());
            continue;
        };
        let Value::Text(id) = row[i].clone() else { continue };
        if mine_ids.contains(&id) {
            taken.insert(id.clone());
            here.map.insert(id.clone(), id);
            done.matched += 1;
            continue;
        }
        let key = key_of(table, &cols, row, &own);
        let found = by_key.get(&key).and_then(|cands| {
            cands.iter().find(|c| named || !taken.contains(*c)).cloned()
        });
        match found {
            Some(to) => {
                taken.insert(to.clone());
                here.map.insert(id, to);
                done.matched += 1;
            }
            None => {
                here.map.insert(id.clone(), id);
                fresh.push(row.clone());
            }
        }
    }

    // Their new rows, with what they say about each other pointed at this
    // book's rows too (a category's parent, a refund's posting).
    let list = cols.iter().map(|c| format!("\"{c}\"")).collect::<Vec<_>>().join(", ");
    let marks = (1..=cols.len()).map(|n| format!("?{n}")).collect::<Vec<_>>().join(", ");
    let sql = format!("INSERT OR IGNORE INTO main.\"{table}\" ({list}) VALUES ({marks})");
    let mut insert = conn.prepare(&sql).map_err(oops)?;
    for mut row in fresh {
        for fk in fks.iter().filter(|f| f.parent == table) {
            let i = cols.iter().position(|c| *c == fk.column).unwrap();
            let Value::Text(v) = &row[i] else { continue };
            if let Some(to) = here.map.get(v) {
                row[i] = Value::Text(to.clone());
            }
        }
        let n = insert.execute(rusqlite::params_from_iter(row.iter())).map_err(oops)?;
        let id = id_at.and_then(|i| match &row[i] {
            Value::Text(s) => Some(s.clone()),
            _ => None,
        });
        if n == 0 {
            // Turned away by a rule of the table's own (a name that must be
            // unique under another spelling, one lot per posting).
            if let Some(id) = id {
                here.map.remove(&id);
                here.dropped.insert(id);
            }
        } else if table == "transactions" {
            done.transactions += 1;
        } else {
            done.other += 1;
        }
    }
    ids.insert(table.to_string(), here);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::*;
    use std::path::PathBuf;

    fn book(name: &str) -> (Connection, PathBuf) {
        let dir = std::env::temp_dir().join(format!("flow-merge-{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("book.sqlite3");
        (db::open(&path).unwrap(), path)
    }

    fn account(conn: &Connection, name: &str) -> String {
        db::save_account(
            conn,
            AccountInput {
                id: None,
                name: name.into(),
                kind: "bank".into(),
                institution: None,
                opening_balance: 10_000_00,
                color: "#000000".into(),
                icon: "wallet".into(),
            },
        )
        .unwrap()
        .id
    }

    fn spend(conn: &Connection, account: &str, merchant: &str, amount: i64, day: &str) -> String {
        let input: TransactionInput = serde_json::from_value(serde_json::json!({
            "id": null, "kind": "expense", "amount": amount, "accountId": account,
            "toAccountId": null, "categoryId": null, "merchant": merchant, "note": null,
            "occurredAt": format!("{day}T10:00:00Z"),
        }))
        .unwrap();
        db::save_transaction(conn, input).unwrap().id
    }

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn both_books_end_up_in_one() {
        let (phone, _) = book("phone");
        let (mac, mac_path) = book("mac");

        let p_hdfc = account(&phone, "HDFC");
        spend(&phone, &p_hdfc, "Coffee", 200_00, "2026-11-01");
        spend(&phone, &p_hdfc, "Lunch", 450_00, "2026-11-02");

        let m_hdfc = account(&mac, "hdfc ");
        let m_sbi = account(&mac, "SBI");
        // The same coffee, typed on the Mac too, at another time of day.
        spend(&mac, &m_hdfc, "coffee", 200_00, "2026-11-01");
        spend(&mac, &m_hdfc, "Rent", 25_000_00, "2026-11-03");
        spend(&mac, &m_sbi, "Fuel", 1_500_00, "2026-11-04");
        drop(mac);

        let done = combine(&phone, &mac_path).unwrap();
        assert_eq!(done.transactions, 2, "rent and fuel are new; the coffee was already here");
        assert_eq!(count(&phone, "SELECT COUNT(*) FROM accounts"), 2, "HDFC is one account, SBI is new");
        assert_eq!(count(&phone, "SELECT COUNT(*) FROM transactions"), 4);
        let rent_on: String = phone
            .query_row("SELECT account_id FROM transactions WHERE merchant = 'Rent'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rent_on, p_hdfc, "the Mac's HDFC postings land on the phone's HDFC");
        // The categories both books were seeded with are matched, not doubled.
        let cats = count(&phone, "SELECT COUNT(*) FROM categories");
        let distinct = count(&phone, "SELECT COUNT(*) FROM (SELECT DISTINCT kind, lower(name) FROM categories)");
        assert_eq!(cats, distinct);
        assert_eq!(count(&phone, "SELECT COUNT(*) FROM pragma_foreign_key_check"), 0);
    }

    #[test]
    fn two_real_coffees_stay_two() {
        let (phone, _) = book("phone2");
        let (mac, mac_path) = book("mac2");
        let p = account(&phone, "Cash");
        spend(&phone, &p, "Coffee", 100_00, "2026-11-01");
        let m = account(&mac, "Cash");
        spend(&mac, &m, "Coffee", 100_00, "2026-11-01");
        spend(&mac, &m, "Coffee", 100_00, "2026-11-01");
        drop(mac);
        combine(&phone, &mac_path).unwrap();
        assert_eq!(count(&phone, "SELECT COUNT(*) FROM transactions"), 2);
    }

    #[test]
    fn combining_twice_changes_nothing() {
        let (phone, _) = book("phone3");
        let (mac, mac_path) = book("mac3");
        let m = account(&mac, "Cash");
        spend(&mac, &m, "Books", 900_00, "2026-11-05");
        drop(mac);
        combine(&phone, &mac_path).unwrap();
        let again = combine(&phone, &mac_path).unwrap();
        assert_eq!(again.transactions + again.other, 0);
        assert_eq!(count(&phone, "SELECT COUNT(*) FROM transactions"), 1);
    }
}
