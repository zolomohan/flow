//! One book on two devices: the owner and its companion.
//!
//! One device keeps the book of record (the owner; the phone, once the book
//! has moved there, and the Mac before that). The other keeps a copy and writes to it
//! freely, and every write it makes is also written down as an *op*: the
//! command the screen called and the arguments it called it with, appended
//! to a file of the phone's own in a folder both devices can see. The Mac
//! reads those files, applies each op through the same functions its own
//! screens use, and publishes a fresh copy of the book back to the folder.
//! `docs/companion.md` has the whole shape. The owner's side is `apply` and
//! `publish`; the companion's is `record` and `catch_up`; `hand_over` and
//! `take_over` move the book from one to the other.
//!
//! Three things make an op mean the same on both sides:
//!
//! - **The same ids.** Applying an op on the phone hands out new ids; the op
//!   carries them, and the Mac hands the same ones out again in the same
//!   order. A transaction added on the phone is the same row on the Mac, so
//!   an edit to it made later on the phone still finds it.
//! - **The same time.** `now()` is pinned to the moment the op was made.
//! - **The same starting point.** Each row an op changes is hashed on the
//!   phone just before it is changed. If the Mac's row no longer hashes the
//!   same, it was changed somewhere else in the meantime, and the op waits
//!   in the conflicts table for a person rather than writing over it.
//!
//! Nothing here runs until a folder is set. With no `companion_dir`, the
//! Mac publishes nothing and reads nothing.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::{BTreeMap, VecDeque};
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::db::{self, oops, Result};
use crate::models::*;

/// The folder the two devices share. Unset is off.
pub const DIR_SETTING: &str = "companion_dir";
/// How many snapshots have been published. Written into each snapshot, so a
/// copy always says which one it is.
const VERSION_SETTING: &str = "companion_version";
/// Per device, the last op applied: `companion_applied:<device>`.
const APPLIED_PREFIX: &str = "companion_applied:";

pub const SNAPSHOT: &str = "book.sqlite3";
pub const SNAPSHOT_META: &str = "book.json";
pub const OPS_DIR: &str = "ops";

// ------------------------------------------------------------------ pinning

struct Pin {
    /// Ids to hand out before making new ones, in order.
    ids: VecDeque<String>,
    /// What `now()` says while pinned.
    at: Option<String>,
    /// Every id handed out while pinned, given or made.
    issued: Vec<String>,
}

thread_local! {
    static PIN: RefCell<Option<Pin>> = const { RefCell::new(None) };
}

/// The next id: the next one the op brought with it, or a fresh one. Called
/// by `db::new_id`, so every id the book makes comes through here.
pub(crate) fn issue_id(fresh: impl FnOnce() -> String) -> String {
    PIN.with(|pin| match pin.borrow_mut().as_mut() {
        Some(p) => {
            let id = p.ids.pop_front().unwrap_or_else(fresh);
            p.issued.push(id.clone());
            id
        }
        None => fresh(),
    })
}

/// The time: the op's own while one is being applied. Called by `db::now`.
pub(crate) fn issue_now(fresh: impl FnOnce() -> String) -> String {
    PIN.with(|pin| match pin.borrow().as_ref().and_then(|p| p.at.clone()) {
        Some(at) => at,
        None => fresh(),
    })
}

/// Runs `f` with ids and the time pinned, and says which ids it took.
fn pinned<T>(ids: Vec<String>, at: Option<String>, f: impl FnOnce() -> T) -> (T, Vec<String>) {
    PIN.with(|pin| {
        *pin.borrow_mut() = Some(Pin { ids: ids.into(), at, issued: Vec::new() })
    });
    let out = f();
    let issued = PIN.with(|pin| pin.borrow_mut().take().map(|p| p.issued).unwrap_or_default());
    (out, issued)
}

// ------------------------------------------------------------------- hashes

/// The tables an op can name a row of. Ops arrive from a file, so the table
/// name is checked against this before it goes anywhere near SQL.
const TABLES: &[&str] = &[
    "transactions", "debts", "debt_payments", "debt_additions", "plans", "accounts", "categories",
    "card_terms", "labels", "folders", "transaction_templates", "holdings", "investment_lots", "captures",
    "people",
];

/// A row as it stands, reduced to a short fingerprint: FNV-1a over every
/// column in order. `None` when there is no such row. Stable across
/// machines and Rust versions, which a std hasher is not promised to be.
pub fn row_hash(conn: &Connection, table: &str, id: &str) -> Result<Option<String>> {
    if !TABLES.contains(&table) {
        return Err(format!("Not a table an op can change: {table}"));
    }
    let mut stmt = conn
        .prepare(&format!("SELECT * FROM {table} WHERE id = ?1"))
        .map_err(oops)?;
    let columns = stmt.column_count();
    stmt.query_row(params![id], |row| {
        let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
        for i in 0..columns {
            let cell = match row.get_ref(i)? {
                rusqlite::types::ValueRef::Null => "\u{0}".to_string(),
                rusqlite::types::ValueRef::Integer(n) => n.to_string(),
                rusqlite::types::ValueRef::Real(f) => f.to_string(),
                rusqlite::types::ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned(),
                rusqlite::types::ValueRef::Blob(b) => format!("{b:?}"),
            };
            for byte in cell.bytes().chain(std::iter::once(0x1f)) {
                hash ^= byte as u64;
                hash = hash.wrapping_mul(0x0100_0000_01b3);
            }
        }
        Ok(format!("{hash:016x}"))
    })
    .optional()
    .map_err(oops)
}

// ---------------------------------------------------------------------- ops

/// One row an op changes, and what it looked like just before.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Base {
    pub table: String,
    pub id: String,
    pub hash: Option<String>,
}

/// One write made on the phone.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Op {
    pub seq: u64,
    pub at: String,
    pub cmd: String,
    #[serde(default)]
    pub args: Value,
    #[serde(default)]
    pub ids: Vec<String>,
    #[serde(default)]
    pub base: Vec<Base>,
}

/// The commands a companion can send: every change the app can make to the
/// book, so a Mac working on a copy can do everything the iPhone can.
/// Anything else is refused before it is queued, and held for a person if
/// one turns up anyway.
pub const COMMANDS: &[&str] = &[
    "save_account",
    "set_account_archived",
    "delete_account",
    "reorder_accounts",
    "save_category",
    "reorder_categories",
    "reassign_category",
    "delete_category",
    "save_card_term",
    "delete_card_term",
    "set_tax_tag",
    "commit_statement_import",
    "save_label",
    "delete_label",
    "save_person",
    "save_people",
    "delete_person",
    "save_folder",
    "delete_folder",
    "add_to_folder",
    "remove_from_folder",
    "save_template",
    "delete_template",
    "use_template",
    "confirm_triage",
    "post_capture",
    "dismiss_capture",
    "capture_reading",
    "signal_link",
    "signal_unlink",
    "signal_apart",
    "signal_take",
    "save_plan",
    "delete_plan",
    "set_plan_archived",
    "link_plan_postings",
    "unlink_plan_posting",
    "save_holding",
    "delete_holding",
    "save_investment_lot",
    "delete_investment_lot",
    "set_setting",
    "chat_save",
    "chat_delete",
    "chat_rename",
    "chat_apply",
    "claude_usage_add",
    "save_transaction",
    "delete_transaction",
    "delete_transactions",
    "update_transactions",
    "label_transactions",
    "save_debt",
    "delete_debt",
    "save_debt_payment",
    "delete_debt_payment",
    "save_debt_addition",
    "delete_debt_addition",
    "save_person_repayment",
    "delete_person_repayment",
    "pay_plan",
    "skip_plan",
];

fn arg<T: serde::de::DeserializeOwned>(args: &Value, key: &str) -> Result<T> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Value::Null))
        .map_err(|e| format!("{key}: {e}"))
}

fn input_id(args: &Value) -> Option<String> {
    args.get("input")?.get("id")?.as_str().filter(|s| !s.is_empty()).map(String::from)
}

/// The existing rows an op is about to change, by table and id.
fn targets(cmd: &str, args: &Value) -> Vec<(&'static str, String)> {
    let one = |table: &'static str, id: Option<String>| id.map(|id| vec![(table, id)]).unwrap_or_default();
    let many = |table: &'static str| -> Vec<(&'static str, String)> {
        args.get("ids")
            .and_then(Value::as_array)
            .map(|ids| ids.iter().filter_map(|v| v.as_str()).map(|id| (table, id.to_string())).collect())
            .unwrap_or_default()
    };
    let id = || args.get("id").and_then(Value::as_str).map(String::from);
    match cmd {
        "save_transaction" => one("transactions", input_id(args)),
        "delete_transaction" => one("transactions", id()),
        "delete_transactions" | "update_transactions" | "label_transactions" => many("transactions"),
        "save_debt" => one("debts", input_id(args)),
        "delete_debt" => one("debts", id()),
        "save_debt_payment" => one("debt_payments", input_id(args)),
        "delete_debt_payment" => one("debt_payments", id()),
        "save_debt_addition" => one("debt_additions", input_id(args)),
        "delete_debt_addition" => one("debt_additions", id()),
        "pay_plan" | "skip_plan" => one("plans", id()),
        "save_account" => one("accounts", input_id(args)),
        "set_account_archived" | "delete_account" => one("accounts", id()),
        "save_category" => one("categories", input_id(args)),
        "delete_category" => one("categories", id()),
        "delete_card_term" => one("card_terms", id()),
        "save_label" => one("labels", input_id(args)),
        "delete_person" => one("people", id()),
        "delete_label" => one("labels", id()),
        "save_folder" => one("folders", input_id(args)),
        "delete_folder" => one("folders", id()),
        "save_template" => one("transaction_templates", input_id(args)),
        "delete_template" => one("transaction_templates", id()),
        "save_plan" => one("plans", input_id(args)),
        "delete_plan" | "set_plan_archived" => one("plans", id()),
        "save_holding" => one("holdings", input_id(args)),
        "delete_holding" => one("holdings", id()),
        "save_investment_lot" => one("investment_lots", input_id(args)),
        "delete_investment_lot" => one("investment_lots", id()),
        "signal_link" => {
            let mut rows = one("captures", id());
            rows.extend(one("transactions", args.get("transactionId").and_then(Value::as_str).map(String::from)));
            rows
        }
        "post_capture" | "dismiss_capture" | "signal_unlink" | "signal_apart" | "signal_take" => one("captures", id()),
        _ => Vec::new(),
    }
}

/// Runs one command against a book. The same call on the phone's copy and
/// on the Mac's book; what each command does is the book's business.
fn run(conn: &Connection, cmd: &str, args: &Value) -> Result<Value> {
    let out = match cmd {
        "save_transaction" => json!(db::save_transaction(conn, arg(args, "input")?)?),
        "delete_transaction" => json!(db::delete_transaction(conn, &arg::<String>(args, "id")?)?),
        "delete_transactions" => {
            json!(db::delete_transactions(conn, &arg::<Vec<String>>(args, "ids")?)?)
        }
        "update_transactions" => json!(db::update_transactions(
            conn,
            &arg::<Vec<String>>(args, "ids")?,
            arg::<TransactionPatch>(args, "patch")?,
        )?),
        "label_transactions" => json!(db::label_transactions(
            conn,
            &arg::<Vec<String>>(args, "ids")?,
            &arg::<String>(args, "labelId")?,
            arg::<bool>(args, "on")?,
        )?),
        "save_debt" => json!(db::save_debt(conn, arg(args, "input")?)?),
        "delete_debt" => json!(db::delete_debt(conn, &arg::<String>(args, "id")?)?),
        "save_debt_payment" => json!(db::save_debt_payment(conn, arg(args, "input")?)?),
        "delete_debt_payment" => json!(db::delete_debt_payment(conn, &arg::<String>(args, "id")?)?),
        "save_debt_addition" => json!(db::save_debt_addition(conn, arg(args, "input")?)?),
        "delete_debt_addition" => {
            json!(db::delete_debt_addition(conn, &arg::<String>(args, "id")?)?)
        }
        "save_person_repayment" => json!(db::save_person_repayment(conn, arg(args, "input")?)?),
        "delete_person_repayment" => {
            json!(db::delete_person_repayment(conn, &arg::<String>(args, "id")?)?)
        }
        "pay_plan" => json!(crate::plans::pay_plan(
            conn,
            &arg::<String>(args, "id")?,
            arg(args, "input")?,
        )?),
        "skip_plan" => json!(crate::plans::skip_plan(conn, &arg::<String>(args, "id")?)?),

        "save_account" => json!(db::save_account(conn, arg(args, "input")?)?),
        "set_account_archived" => json!(db::set_account_archived(
            conn,
            &arg::<String>(args, "id")?,
            arg::<bool>(args, "archived")?,
        )?),
        "delete_account" => json!(db::delete_account(conn, &arg::<String>(args, "id")?)?),
        "reorder_accounts" => json!(db::reorder_accounts(conn, arg(args, "ids")?)?),
        "save_category" => json!(db::save_category(conn, arg(args, "input")?)?),
        "reorder_categories" => json!(db::reorder_categories(conn, arg(args, "ids")?)?),
        "reassign_category" => json!(db::reassign_category(
            conn,
            &arg::<String>(args, "from")?,
            &arg::<String>(args, "to")?,
            arg::<bool>(args, "includeChildren")?,
        )?),
        "delete_category" => json!(db::delete_category(
            conn,
            &arg::<String>(args, "id")?,
            arg(args, "reassignTo")?,
            arg::<bool>(args, "deleteChildren")?,
        )?),
        "save_card_term" => json!(crate::cards::save_card_term(
            conn,
            &arg::<String>(args, "accountId")?,
            &arg::<String>(args, "effectiveOn")?,
            arg(args, "creditLimit")?,
            arg(args, "statementDay")?,
            arg(args, "dueDay")?,
            arg(args, "cashbackRateE4")?,
            arg(args, "cashbackCap")?,
            arg::<Option<String>>(args, "note")?.as_deref(),
        )?),
        "delete_card_term" => json!(crate::cards::delete_card_term(conn, &arg::<String>(args, "id")?)?),
        "set_tax_tag" => json!(crate::tax::set_tax_tag(
            conn,
            &arg::<String>(args, "categoryId")?,
            arg(args, "tag")?,
        )?),
        "commit_statement_import" => json!(db::commit_import(
            conn,
            &arg::<String>(args, "accountId")?,
            arg(args, "rows")?,
        )?),
        "save_label" => json!(db::save_label(conn, arg(args, "input")?)?),
        "save_person" => json!(crate::people::save_person(conn, arg(args, "input")?)?),
        "save_people" => json!(crate::people::save_people(conn, arg(args, "inputs")?)?),
        "delete_person" => json!(crate::people::delete_person(conn, &arg::<String>(args, "id")?)?),
        "delete_label" => json!(db::delete_label(conn, &arg::<String>(args, "id")?)?),
        "save_folder" => json!(crate::folders::save_folder(conn, arg(args, "input")?)?),
        "delete_folder" => json!(crate::folders::delete_folder(conn, &arg::<String>(args, "id")?)?),
        "add_to_folder" => json!(crate::folders::add_postings(
            conn,
            &arg::<String>(args, "folderId")?,
            &arg::<Vec<String>>(args, "ids")?,
        )?),
        "remove_from_folder" => json!(crate::folders::remove_postings(
            conn,
            &arg::<String>(args, "folderId")?,
            &arg::<Vec<String>>(args, "ids")?,
        )?),
        "save_template" => json!(db::save_template(conn, arg(args, "input")?)?),
        "delete_template" => json!(db::delete_template(conn, &arg::<String>(args, "id")?)?),
        "use_template" => json!(db::touch_template(conn, &arg::<String>(args, "id")?)?),
        "confirm_triage" => json!(db::confirm_triage(conn, &arg::<Vec<String>>(args, "ids")?)?),
        "post_capture" => json!(crate::capture::post(conn, &arg::<String>(args, "id")?, arg(args, "input")?)?),
        "dismiss_capture" => json!(crate::capture::dismiss(conn, &arg::<String>(args, "id")?)?),
        "signal_link" => json!(crate::signals::link(
            conn,
            &arg::<String>(args, "id")?,
            &arg::<String>(args, "transactionId")?,
        )?),
        "signal_unlink" => json!(crate::signals::unlink(conn, &arg::<String>(args, "id")?)?),
        "signal_apart" => json!(crate::signals::apart(conn, &arg::<String>(args, "id")?)?),
        "signal_take" => json!(crate::signals::take(
            conn,
            &arg::<String>(args, "id")?,
            &arg::<String>(args, "field")?,
        )?),
        // Something logged on a companion: what was said, and what Claude
        // made of it there. Filed here exactly as it would have been there.
        "capture_reading" => {
            let id = crate::capture::save_unread(
                conn,
                &arg::<String>(args, "said")?,
                &arg::<String>(args, "source")?,
            )?;
            let reading = match arg::<Option<crate::capture_ai::Reading>>(args, "reading")? {
                Some(r) => Ok(r),
                None => Err(arg::<Option<String>>(args, "error")?.unwrap_or_else(|| "Claude couldn't read it.".into())),
            };
            json!(crate::capture::file_reading(conn, &id, reading)?)
        }
        "save_plan" => json!(crate::plans::save_plan(conn, arg(args, "input")?)?),
        "delete_plan" => json!(crate::plans::delete_plan(conn, &arg::<String>(args, "id")?)?),
        "set_plan_archived" => json!(crate::plans::set_plan_archived(
            conn,
            &arg::<String>(args, "id")?,
            arg::<bool>(args, "archived")?,
        )?),
        "link_plan_postings" => json!(crate::plans::link_postings(
            conn,
            &arg::<String>(args, "planId")?,
            &arg::<Vec<String>>(args, "ids")?,
        )?),
        "unlink_plan_posting" => json!(crate::plans::unlink_posting(
            conn,
            &arg::<String>(args, "planId")?,
            &arg::<String>(args, "transactionId")?,
        )?),
        "save_holding" => json!(db::save_holding(conn, arg(args, "input")?)?),
        "delete_holding" => json!(db::delete_holding(conn, &arg::<String>(args, "id")?)?),
        "save_investment_lot" => json!(db::save_investment_lot(conn, arg(args, "input")?)?),
        "delete_investment_lot" => json!(db::delete_investment_lot(conn, &arg::<String>(args, "id")?)?),
        "set_setting" => {
            let key = arg::<String>(args, "key")?;
            // What is about the device itself never crosses: it would tell
            // the other device it is this one.
            if db::is_device_setting(&key) {
                return Err(format!("{key} belongs to the device that set it."));
            }
            json!(db::set_setting(conn, &key, &arg::<String>(args, "value")?)?)
        }
        "chat_save" => json!(crate::chat::save_chat(
            conn,
            &arg::<String>(args, "id")?,
            &arg::<String>(args, "title")?,
            &arg::<Vec<Value>>(args, "messages")?,
            &arg::<Vec<Value>>(args, "pending")?,
        )?),
        "chat_delete" => json!(crate::chat::delete_chat(conn, &arg::<String>(args, "id")?)?),
        "chat_rename" => json!(crate::chat::rename_chat(
            conn,
            &arg::<String>(args, "id")?,
            &arg::<String>(args, "title")?,
        )?),
        "claude_usage_add" => json!(crate::usage::add(conn, &arg::<Vec<crate::usage::Entry>>(args, "entries")?)?),
        // A change Ask proposed and was told to make, made the way Ask makes
        // it: on the book as it is when it lands.
        "chat_apply" => crate::chat::apply_change(
            conn,
            &arg::<String>(args, "name")?,
            args.get("input").unwrap_or(&Value::Null),
        )?,
        _ => return Err(format!("This device can't do {cmd} yet.")),
    };
    Ok(out)
}

/// Runs `f` inside a savepoint: all of it lands or none of it does.
fn atomically<T>(conn: &Connection, f: impl FnOnce() -> Result<T>) -> Result<T> {
    conn.execute_batch("SAVEPOINT companion_op").map_err(oops)?;
    match f() {
        Ok(v) => {
            conn.execute_batch("RELEASE companion_op").map_err(oops)?;
            Ok(v)
        }
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK TO companion_op; RELEASE companion_op");
            Err(e)
        }
    }
}

fn ops_file(dir: &Path, device: &str) -> PathBuf {
    dir.join(OPS_DIR).join(format!("{device}.jsonl"))
}

fn read_ops(path: &Path) -> Result<Vec<Op>> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(oops(e)),
    };
    Ok(parse_ops(&text))
}

/// The whole ops in a queue file's text, up to the first line that isn't
/// one yet.
pub(crate) fn parse_ops(text: &str) -> Vec<Op> {
    let mut ops = Vec::new();
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        match serde_json::from_str::<Op>(line) {
            Ok(op) => ops.push(op),
            // A line iCloud is still writing. Stop here and pick the rest up
            // next time, rather than skip past it and lose its place.
            Err(_) => break,
        }
    }
    ops
}

/// The companion's side: applies a command to its own copy and queues it
/// for the owner. Returns what the command returned, as the screen expects.
pub fn record(conn: &Connection, dir: &Path, device: &str, cmd: &str, args: Value) -> Result<Value> {
    if !COMMANDS.contains(&cmd) {
        return Err(format!("This device can't do {cmd} yet."));
    }
    let base = targets(cmd, &args)
        .into_iter()
        .map(|(table, id)| Ok(Base { table: table.into(), hash: row_hash(conn, table, &id)?, id }))
        .collect::<Result<Vec<_>>>()?;
    let at = db::now();
    let (out, ids) = pinned(Vec::new(), Some(at.clone()), || atomically(conn, || run(conn, cmd, &args)));
    let out = out?;

    let path = ops_file(dir, device);
    std::fs::create_dir_all(path.parent().unwrap()).map_err(oops)?;
    let seq = read_ops(&path)?.last().map(|op| op.seq).unwrap_or(0) + 1;
    let op = Op { seq, at, cmd: cmd.into(), args, ids, base };
    let mut file = std::fs::OpenOptions::new().create(true).append(true).open(&path).map_err(oops)?;
    writeln!(file, "{}", serde_json::to_string(&op).map_err(oops)?).map_err(oops)?;
    Ok(out)
}

/// One change to the book, wherever this device stands: on the device that
/// holds the book, `direct` runs as it always has; on a companion the same
/// change, named by `cmd` and `args` as `run` reads them, is made to the copy
/// and queued for the holder.
pub fn through<T: serde::de::DeserializeOwned>(
    conn: &Connection,
    cmd: &str,
    args: Value,
    direct: impl FnOnce(&Connection) -> Result<T>,
) -> Result<T> {
    match queue(conn)? {
        Some((dir, device)) => serde_json::from_value(record(conn, &dir, &device, cmd, args)?).map_err(oops),
        None => direct(conn),
    }
}

/// On a companion, refuses what replaces the whole book: reading a book in,
/// putting a backup back, a clean start. Those change the shared book, so
/// they are done on the device that holds it.
pub fn refuse_on_companion(conn: &Connection, what: &str) -> Result<()> {
    if role(conn)? == Role::Companion && dir(conn)?.is_some() {
        return Err(format!(
            "{what} replaces the shared book, so it is done on your iPhone, which holds it. This Mac takes the result at the next sync."
        ));
    }
    Ok(())
}

// ---------------------------------------------------------------- conflicts

fn ensure_schema(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS companion_conflicts (
            id          TEXT PRIMARY KEY,
            device      TEXT NOT NULL,
            seq         INTEGER NOT NULL,
            op          TEXT NOT NULL,
            reason      TEXT NOT NULL,
            created_at  TEXT NOT NULL,
            resolved    TEXT
        );",
    )
    .map_err(oops)
}

/// A change from the phone that was not applied, and why.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub id: String,
    pub device: String,
    pub seq: u64,
    pub cmd: String,
    pub args: Value,
    pub reason: String,
    pub created_at: String,
}

fn hold(conn: &Connection, device: &str, op: &Op, reason: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO companion_conflicts (id, device, seq, op, reason, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            uuid::Uuid::new_v4().to_string(),
            device,
            op.seq as i64,
            serde_json::to_string(op).map_err(oops)?,
            reason,
            chrono::Utc::now().to_rfc3339(),
        ],
    )
    .map_err(oops)?;
    Ok(())
}

/// The changes still waiting on a person, oldest first.
pub fn conflicts(conn: &Connection) -> Result<Vec<Conflict>> {
    ensure_schema(conn)?;
    let mut stmt = conn
        .prepare(
            "SELECT id, device, seq, op, reason, created_at FROM companion_conflicts
             WHERE resolved IS NULL ORDER BY created_at, seq",
        )
        .map_err(oops)?;
    let rows = stmt
        .query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?))
        })
        .map_err(oops)?;
    let mut out = Vec::new();
    for row in rows {
        let (id, device, seq, op, reason, created_at) = row.map_err(oops)?;
        let op: Op = serde_json::from_str(&op).map_err(oops)?;
        out.push(Conflict { id, device, seq: seq as u64, cmd: op.cmd, args: op.args, reason, created_at });
    }
    Ok(out)
}

/// Settles one held change: `accept` applies it over the row as it now is,
/// otherwise it is dropped. Either way it leaves the inbox.
pub fn resolve(conn: &Connection, id: &str, accept: bool) -> Result<()> {
    ensure_schema(conn)?;
    let op: String = conn
        .query_row(
            "SELECT op FROM companion_conflicts WHERE id = ?1 AND resolved IS NULL",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(oops)?
        .ok_or("That change has already been settled.")?;
    let op: Op = serde_json::from_str(&op).map_err(oops)?;
    if accept {
        let (out, _) = pinned(op.ids.clone(), Some(op.at.clone()), || {
            atomically(conn, || run(conn, &op.cmd, &op.args))
        });
        out?;
    }
    conn.execute(
        "UPDATE companion_conflicts SET resolved = ?2 WHERE id = ?1",
        params![id, if accept { "accepted" } else { "dropped" }],
    )
    .map_err(oops)?;
    Ok(())
}

// -------------------------------------------------------------------- apply

/// What one pass over the queue did.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    pub applied: u64,
    pub held: u64,
}

fn applied_through(conn: &Connection, device: &str) -> Result<u64> {
    Ok(db::setting(conn, &format!("{APPLIED_PREFIX}{device}"))?
        .and_then(|s| s.parse().ok())
        .unwrap_or(0))
}

/// Every device's queue, applied in order from where each was left. A row
/// that changed underneath an op, or an op the book refuses, is held in
/// the conflicts table; either way the queue moves past it, so one stuck
/// change never stops the ones behind it.
pub fn apply(conn: &Connection, dir: &Path) -> Result<Applied> {
    ensure_schema(conn)?;
    let mut done = Applied::default();
    let entries = match std::fs::read_dir(dir.join(OPS_DIR)) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(done),
        Err(e) => return Err(oops(e)),
    };
    let mut files: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "jsonl"))
        .collect();
    files.sort();

    for path in files {
        let device = path.file_stem().unwrap().to_string_lossy().into_owned();
        let from = applied_through(conn, &device)?;
        for op in read_ops(&path)?.into_iter().filter(|op| op.seq > from) {
            let moved = op.base.iter().find_map(|b| match row_hash(conn, &b.table, &b.id) {
                Ok(now) if now == b.hash => None,
                Ok(None) => Some("It was deleted on the Mac before this arrived.".to_string()),
                Ok(Some(_)) => Some("It was changed on the Mac before this arrived.".to_string()),
                Err(e) => Some(e),
            });
            let held = match moved {
                Some(reason) => Some(reason),
                None => {
                    let (out, _) = pinned(op.ids.clone(), Some(op.at.clone()), || {
                        atomically(conn, || run(conn, &op.cmd, &op.args))
                    });
                    out.err()
                }
            };
            match held {
                Some(reason) => {
                    hold(conn, &device, &op, &reason)?;
                    done.held += 1;
                }
                None => done.applied += 1,
            }
            db::set_setting(conn, &format!("{APPLIED_PREFIX}{device}"), &op.seq.to_string())?;
        }
    }
    Ok(done)
}

// ------------------------------------------------------------------ publish

/// What a published snapshot says about itself, beside it in `book.json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub version: u64,
    pub taken_at: String,
    /// Per device, the last of its ops this snapshot already holds.
    pub applied: BTreeMap<String, u64>,
}

fn quoted(path: &Path) -> String {
    format!("'{}'", path.to_string_lossy().replace('\'', "''"))
}

/// Writes the whole book to the folder for the phone to read. The copy is
/// made beside the old one and renamed over it, so a reader only ever sees
/// a whole snapshot, the old one or the new.
pub fn publish(conn: &Connection, dir: &Path) -> Result<Snapshot> {
    std::fs::create_dir_all(dir).map_err(oops)?;
    let version = db::setting(conn, VERSION_SETTING)?
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0)
        + 1;
    // Into the book before the copy, so the copy carries its own number.
    db::set_setting(conn, VERSION_SETTING, &version.to_string())?;

    let mut applied = BTreeMap::new();
    for (key, value) in db::settings(conn)? {
        if let Some(device) = key.strip_prefix(APPLIED_PREFIX) {
            applied.insert(device.to_string(), value.parse().unwrap_or(0));
        }
    }
    let snapshot = Snapshot { version, taken_at: chrono::Utc::now().to_rfc3339(), applied };

    let tmp = dir.join(format!(".{SNAPSHOT}.tmp"));
    let _ = std::fs::remove_file(&tmp);
    conn.execute_batch(&format!("VACUUM INTO {}", quoted(&tmp))).map_err(oops)?;
    std::fs::rename(&tmp, dir.join(SNAPSHOT)).map_err(oops)?;

    let meta_tmp = dir.join(format!(".{SNAPSHOT_META}.tmp"));
    std::fs::write(&meta_tmp, serde_json::to_vec_pretty(&snapshot).map_err(oops)?).map_err(oops)?;
    std::fs::rename(&meta_tmp, dir.join(SNAPSHOT_META)).map_err(oops)?;
    Ok(snapshot)
}

/// The folder, when one is set.
pub fn dir(conn: &Connection) -> Result<Option<PathBuf>> {
    Ok(db::setting(conn, DIR_SETTING)?
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from))
}

/// Where the companion stands, for Settings.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub role: Role,
    pub device: Option<String>,
    pub dir: Option<String>,
    pub version: u64,
    pub applied: BTreeMap<String, u64>,
    pub conflicts: usize,
}

pub fn status(conn: &Connection) -> Result<Status> {
    let mut applied = BTreeMap::new();
    for (key, value) in db::settings(conn)? {
        if let Some(device) = key.strip_prefix(APPLIED_PREFIX) {
            applied.insert(device.to_string(), value.parse().unwrap_or(0));
        }
    }
    Ok(Status {
        role: role(conn)?,
        device: db::setting(conn, DEVICE_SETTING)?,
        dir: dir(conn)?.map(|d| d.to_string_lossy().into_owned()),
        version: db::setting(conn, VERSION_SETTING)?.and_then(|s| s.parse().ok()).unwrap_or(0),
        applied,
        conflicts: conflicts(conn)?.len(),
    })
}

/// One round: take in what the phone sent, then publish what the book now
/// is. Nothing at all when no folder is set.
///
/// Every other change the owner makes is published as it is made, so a
/// fresh snapshot is only needed when this round applied something, or when
/// the folder has none yet. A round with nothing to apply leaves the
/// snapshot alone, and a companion has nothing new to fetch.
pub fn sync(conn: &Connection) -> Result<Option<Applied>> {
    let Some(dir) = publishes(conn)? else { return Ok(None) };
    let done = apply(conn, &dir)?;
    if done.applied + done.held > 0 || read_meta(&dir)?.is_none() {
        publish(conn, &dir)?;
    }
    Ok(Some(done))
}

// -------------------------------------------------------------------- roles
//
// Which device holds the book is a setting, not a build. The owner applies
// every queue and publishes; a companion works on its copy of the last
// snapshot and queues what it changes. The Mac was the owner until the book
// moved to the phone, and either can hand the book to the other.

/// `owner` or `companion`. Unset is owner, which is what every book was
/// before there was a choice.
pub const ROLE_SETTING: &str = "book_role";
/// This device's name in the ops folder. Made once, kept across snapshots.
pub const DEVICE_SETTING: &str = "companion_device";

/// Settings that belong to this device rather than to the book. A snapshot
/// carries the owner's values for these, so they are put back after one is
/// taken in.
const LOCAL_SETTINGS: &[&str] = &[ROLE_SETTING, DEVICE_SETTING, DIR_SETTING];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Owner,
    Companion,
}

pub fn role(conn: &Connection) -> Result<Role> {
    Ok(match db::setting(conn, ROLE_SETTING)?.as_deref() {
        Some("companion") => Role::Companion,
        _ => Role::Owner,
    })
}

/// This device's name, made the first time it is asked for.
pub fn device(conn: &Connection) -> Result<String> {
    if let Some(d) = db::setting(conn, DEVICE_SETTING)?.filter(|d| !d.trim().is_empty()) {
        return Ok(d);
    }
    let prefix = if cfg!(target_os = "ios") { "iphone" } else { "mac" };
    let short: String = uuid::Uuid::new_v4().simple().to_string().chars().take(8).collect();
    let d = format!("{prefix}-{short}");
    db::set_setting(conn, DEVICE_SETTING, &d)?;
    Ok(d)
}

/// Where a companion's writes go: the folder and this device's name. `None`
/// on the owner, or with no folder set, where writes go straight in.
pub fn queue(conn: &Connection) -> Result<Option<(PathBuf, String)>> {
    if role(conn)? != Role::Companion {
        return Ok(None);
    }
    match dir(conn)? {
        Some(d) => Ok(Some((d, device(conn)?))),
        None => Ok(None),
    }
}

/// Whether this device publishes after a change: only the owner does.
pub fn publishes(conn: &Connection) -> Result<Option<PathBuf>> {
    if role(conn)? == Role::Owner { dir(conn) } else { Ok(None) }
}

fn read_meta(dir: &Path) -> Result<Option<Snapshot>> {
    match std::fs::read(dir.join(SNAPSHOT_META)) {
        Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(oops),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(oops(e)),
    }
}

fn version_of(conn: &Connection) -> Result<u64> {
    Ok(db::setting(conn, VERSION_SETTING)?.and_then(|s| s.parse().ok()).unwrap_or(0))
}

/// The snapshot in the folder, when it is newer than the book this
/// companion is working on.
pub fn newer_snapshot(conn: &Connection) -> Result<Option<Snapshot>> {
    if role(conn)? != Role::Companion {
        return Ok(None);
    }
    let Some(dir) = dir(conn)? else { return Ok(None) };
    let Some(meta) = read_meta(&dir)? else { return Ok(None) };
    Ok((meta.version > version_of(conn)?).then_some(meta))
}

/// What taking in a snapshot did.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CaughtUp {
    pub version: u64,
    /// This device's own changes the snapshot didn't hold yet, laid back
    /// over it.
    pub replayed: u64,
}

/// Replaces the book at `book` with the folder's snapshot and opens it.
///
/// `conn` is the book's open connection; it is closed first, so its WAL is
/// folded back and nothing of the old book's journal is left to be laid
/// over the new one. The device's own settings are carried across.
/// With `replay`, this device's queued changes the snapshot doesn't hold yet
/// are run again on top, so nothing on screen goes backwards while the owner
/// catches up; without it they are left for the owner's `apply` to find.
fn swap_in(conn: Connection, book: &Path, dir: &Path, replay: bool) -> Result<(Connection, CaughtUp)> {
    let meta = read_meta(dir)?.ok_or("There's no copy of the book in the shared folder yet.")?;
    let mut local = Vec::new();
    for key in LOCAL_SETTINGS {
        if let Some(v) = db::setting(&conn, key)? {
            local.push((*key, v));
        }
    }
    drop(conn);

    let tmp = book.with_extension("incoming");
    std::fs::copy(dir.join(SNAPSHOT), &tmp).map_err(oops)?;
    for side in ["sqlite3-wal", "sqlite3-shm"] {
        let _ = std::fs::remove_file(book.with_extension(side));
    }
    std::fs::rename(&tmp, book).map_err(oops)?;

    let conn = db::open(book)?;
    for key in LOCAL_SETTINGS {
        conn.execute("DELETE FROM settings WHERE key = ?1", params![key]).map_err(oops)?;
    }
    for (key, value) in &local {
        db::set_setting(&conn, key, value)?;
    }
    let mut done = CaughtUp { version: meta.version, replayed: 0 };
    if replay {
        let device = device(&conn)?;
        let held = meta.applied.get(&device).copied().unwrap_or(0);
        for op in read_ops(&ops_file(dir, &device))?.into_iter().filter(|op| op.seq > held) {
            let (out, _) = pinned(op.ids.clone(), Some(op.at.clone()), || {
                atomically(&conn, || run(&conn, &op.cmd, &op.args))
            });
            // One the owner will refuse is refused here too; it waits in the
            // owner's conflicts either way.
            if out.is_ok() {
                done.replayed += 1;
            }
        }
    }
    Ok((conn, done))
}

/// Drops from this device's queue the changes the snapshot in the folder
/// already holds. The last line always stays, so the next change is still
/// numbered after it and a copy of the queue elsewhere is never taken to be
/// further along. A queue of chats and imports would otherwise grow without
/// end, and the whole of it crosses the network each time it moves.
fn prune_ops(dir: &Path, device: &str) -> Result<()> {
    let Some(meta) = read_meta(dir)? else { return Ok(()) };
    let held = meta.applied.get(device).copied().unwrap_or(0);
    let path = ops_file(dir, device);
    let ops = read_ops(&path)?;
    let Some(last) = ops.last().map(|op| op.seq) else { return Ok(()) };
    let keep: Vec<&Op> = ops.iter().filter(|op| op.seq > held || op.seq == last).collect();
    if keep.len() == ops.len() {
        return Ok(());
    }
    let mut text = String::new();
    for op in keep {
        text.push_str(&serde_json::to_string(op).map_err(oops)?);
        text.push('\n');
    }
    let tmp = path.with_extension("jsonl.tmp");
    std::fs::write(&tmp, text).map_err(oops)?;
    std::fs::rename(&tmp, &path).map_err(oops)
}

/// A companion's catch-up: the newer snapshot swapped in, its own pending
/// changes laid back over it.
pub fn catch_up(conn: Connection, book: &Path) -> Result<(Connection, Option<CaughtUp>)> {
    if newer_snapshot(&conn)?.is_none() {
        return Ok((conn, None));
    }
    let dir = dir(&conn)?.ok_or("No shared folder is set.")?;
    let (conn, done) = swap_in(conn, book, &dir, true)?;
    // What the holder already has needn't be sent again.
    if let Err(e) = prune_ops(&dir, &device(&conn)?) {
        eprintln!("the queue could not be trimmed: {e}");
    }
    Ok((conn, Some(done)))
}

/// The owner gives the book away: everything queued is applied, a last
/// snapshot is published, and from here this device is a companion that
/// reads the new owner's snapshots and queues its own changes.
pub fn hand_over(conn: &Connection) -> Result<Snapshot> {
    if role(conn)? != Role::Owner {
        return Err("This device doesn't hold the book, so it has nothing to hand over.".into());
    }
    let dir = dir(conn)?.ok_or("Set the shared folder first.")?;
    apply(conn, &dir)?;
    device(conn)?;
    let snap = publish(conn, &dir)?;
    db::set_setting(conn, ROLE_SETTING, "companion")?;
    Ok(snap)
}

/// The owner reads another device's book into its own, so the two become
/// one with nothing lost (see `merge.rs`), and publishes the result.
///
/// `their_version` is the last snapshot the other device published as owner:
/// this one's next is numbered past it, so the other device, now a companion
/// still holding that version, takes the combined book in as newer. How far
/// the other book had applied each device's queue comes across too, so no
/// queued change lands twice.
pub fn combine(conn: &Connection, from: &Path, their_version: u64) -> Result<crate::merge::Combined> {
    if role(conn)? != Role::Owner {
        return Err("Only the device that holds the book can combine another into it.".into());
    }
    let dir = dir(conn)?.ok_or("Set the shared folder first.")?;
    let mut marks: Vec<(String, u64)> = Vec::new();
    {
        let theirs = Connection::open(from).map_err(oops)?;
        let mut stmt = theirs
            .prepare("SELECT key, value FROM settings WHERE key LIKE ?1")
            .map_err(oops)?;
        let rows = stmt
            .query_map(params![format!("{APPLIED_PREFIX}%")], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(oops)?;
        for row in rows {
            let (key, value) = row.map_err(oops)?;
            marks.push((key, value.parse().unwrap_or(0)));
        }
    }
    let done = crate::merge::combine(conn, from)?;
    for (key, seq) in marks {
        let mine = db::setting(conn, &key)?.and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
        if seq > mine {
            db::set_setting(conn, &key, &seq.to_string())?;
        }
    }
    let version = version_of(conn)?.max(their_version);
    db::set_setting(conn, VERSION_SETTING, &version.to_string())?;
    apply(conn, &dir)?;
    publish(conn, &dir)?;
    Ok(done)
}

/// This device stops holding a book of its own and becomes a companion of
/// another's. Its version is set back to nothing, so the first snapshot from
/// the owner is always newer than what is here and replaces it, whatever
/// this device had published to its own folder before.
#[cfg_attr(not(test), allow(dead_code))]
pub fn become_companion(conn: &Connection) -> Result<()> {
    device(conn)?;
    db::set_setting(conn, ROLE_SETTING, "companion")?;
    db::set_setting(conn, VERSION_SETTING, "0")?;
    Ok(())
}

/// A companion takes the book: the folder's snapshot becomes this device's
/// book of record. Its own queued changes are not replayed here; as owner
/// it reads every queue, its own included, and applies them through `apply`
/// like anyone else's, so each lands exactly once.
pub fn take_over(conn: Connection, book: &Path) -> Result<(Connection, CaughtUp)> {
    if role(&conn)? == Role::Owner && db::has_any_data(&conn)? && dir(&conn)?.is_some() {
        return Err("This device already holds the book.".into());
    }
    let dir = dir(&conn)?.ok_or("Set the shared folder first.")?;
    device(&conn)?;
    let (conn, done) = swap_in(conn, book, &dir, false)?;
    db::set_setting(&conn, ROLE_SETTING, "owner")?;
    let applied = apply(&conn, &dir)?;
    publish(&conn, &dir)?;
    Ok((conn, CaughtUp { version: done.version, replayed: applied.applied }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        db::migrate(&conn).unwrap();
        conn
    }

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("flow-companion-{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// The phone's copy: whatever the Mac last published, opened as a book.
    fn phone_copy(dir: &Path, name: &str) -> Connection {
        let local = folder(name).join("local.sqlite3");
        std::fs::copy(dir.join(SNAPSHOT), &local).unwrap();
        db::open(&local).unwrap()
    }

    fn account(conn: &Connection) -> String {
        db::save_account(
            conn,
            AccountInput {
                id: None,
                name: "HDFC".into(),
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

    fn spend(account: &str, id: Option<&str>, merchant: &str, amount: Paise) -> Value {
        json!({ "input": {
            "id": id, "kind": "expense", "amount": amount, "accountId": account,
            "toAccountId": null, "categoryId": null, "merchant": merchant, "note": null,
            "occurredAt": "2026-11-20T10:00", "splits": null, "shares": null,
        }})
    }

    fn merchant(conn: &Connection, id: &str) -> Option<String> {
        conn.query_row("SELECT merchant FROM transactions WHERE id = ?1", params![id], |r| r.get(0))
            .optional()
            .unwrap()
    }

    #[test]
    fn publishing_writes_a_whole_book_that_says_which_one_it_is() {
        let mac = book();
        account(&mac);
        let dir = folder("publish");
        let first = publish(&mac, &dir).unwrap();
        let second = publish(&mac, &dir).unwrap();
        assert_eq!((first.version, second.version), (1, 2));

        let copy = phone_copy(&dir, "publish-phone");
        assert_eq!(db::setting(&copy, VERSION_SETTING).unwrap().as_deref(), Some("2"));
        assert_eq!(db::list_accounts(&copy).unwrap().len(), 1);
        let meta: Snapshot =
            serde_json::from_slice(&std::fs::read(dir.join(SNAPSHOT_META)).unwrap()).unwrap();
        assert_eq!(meta, second);
    }

    #[test]
    fn a_transaction_added_on_the_phone_is_the_same_row_on_the_mac() {
        let mac = book();
        let hdfc = account(&mac);
        let dir = folder("add");
        publish(&mac, &dir).unwrap();

        let phone = phone_copy(&dir, "add-phone");
        let made = record(&phone, &dir, "iphone", "save_transaction", spend(&hdfc, None, "Blue Tokai", 450_00))
            .unwrap();
        let id = made["id"].as_str().unwrap().to_string();

        assert_eq!(apply(&mac, &dir).unwrap(), Applied { applied: 1, held: 0 });
        assert_eq!(merchant(&mac, &id).as_deref(), Some("Blue Tokai"));
        // The same row, to the byte: same id, same time stamped on it.
        assert_eq!(
            row_hash(&mac, "transactions", &id).unwrap(),
            row_hash(&phone, "transactions", &id).unwrap()
        );

        // Applied once, however often the queue is read.
        assert_eq!(apply(&mac, &dir).unwrap(), Applied::default());
        let snap = publish(&mac, &dir).unwrap();
        assert_eq!(snap.applied.get("iphone"), Some(&1));
    }

    #[test]
    fn an_edit_on_the_phone_to_a_row_it_added_still_finds_it() {
        let mac = book();
        let hdfc = account(&mac);
        let dir = folder("chain");
        publish(&mac, &dir).unwrap();

        let phone = phone_copy(&dir, "chain-phone");
        let made = record(&phone, &dir, "iphone", "save_transaction", spend(&hdfc, None, "Swigy", 300_00))
            .unwrap();
        let id = made["id"].as_str().unwrap().to_string();
        record(&phone, &dir, "iphone", "save_transaction", spend(&hdfc, Some(&id), "Swiggy", 300_00))
            .unwrap();

        assert_eq!(apply(&mac, &dir).unwrap(), Applied { applied: 2, held: 0 });
        assert_eq!(merchant(&mac, &id).as_deref(), Some("Swiggy"));
    }

    #[test]
    fn an_edit_to_a_row_the_mac_changed_meanwhile_waits_for_a_person() {
        let mac = book();
        let hdfc = account(&mac);
        let tx = db::save_transaction(&mac, serde_json::from_value(spend(&hdfc, None, "Uber", 200_00)["input"].clone()).unwrap())
            .unwrap()
            .id;
        let dir = folder("clash");
        publish(&mac, &dir).unwrap();

        let phone = phone_copy(&dir, "clash-phone");
        record(&phone, &dir, "iphone", "save_transaction", spend(&hdfc, Some(&tx), "Uber trip", 200_00))
            .unwrap();
        db::save_transaction(&mac, serde_json::from_value(spend(&hdfc, Some(&tx), "Uber Eats", 200_00)["input"].clone()).unwrap())
            .unwrap();

        assert_eq!(apply(&mac, &dir).unwrap(), Applied { applied: 0, held: 1 });
        assert_eq!(merchant(&mac, &tx).as_deref(), Some("Uber Eats"));

        let held = conflicts(&mac).unwrap();
        assert_eq!(held.len(), 1);
        assert_eq!(held[0].cmd, "save_transaction");

        resolve(&mac, &held[0].id, true).unwrap();
        assert_eq!(merchant(&mac, &tx).as_deref(), Some("Uber trip"));
        assert!(conflicts(&mac).unwrap().is_empty());
    }

    #[test]
    fn a_change_the_book_refuses_is_held_and_the_queue_moves_on() {
        let mac = book();
        let hdfc = account(&mac);
        let dir = folder("refuse");
        publish(&mac, &dir).unwrap();

        // Written by hand: the phone would refuse a zero amount itself, but
        // a file is a file.
        let ops = dir.join(OPS_DIR);
        std::fs::create_dir_all(&ops).unwrap();
        let bad = Op { seq: 1, at: db::now(), cmd: "save_transaction".into(),
            args: spend(&hdfc, None, "Nothing", 0), ids: vec![], base: vec![] };
        let unknown = Op { seq: 2, at: db::now(), cmd: "reset_all".into(), args: json!({}), ids: vec![], base: vec![] };
        let good = Op { seq: 3, at: db::now(), cmd: "save_transaction".into(),
            args: spend(&hdfc, None, "Metro", 40_00), ids: vec!["fixed-id".into()], base: vec![] };
        let lines: Vec<String> = [bad, unknown, good].iter().map(|o| serde_json::to_string(o).unwrap()).collect();
        // And half a line at the end, the way iCloud can leave one mid-sync.
        std::fs::write(ops.join("iphone.jsonl"), format!("{}\n{{\"seq\": 4, \"at", lines.join("\n"))).unwrap();

        assert_eq!(apply(&mac, &dir).unwrap(), Applied { applied: 1, held: 2 });
        assert_eq!(merchant(&mac, "fixed-id").as_deref(), Some("Metro"));
        assert_eq!(applied_through(&mac, "iphone").unwrap(), 3);
    }

    fn set_dir(conn: &Connection, dir: &Path) {
        db::set_setting(conn, DIR_SETTING, &dir.to_string_lossy()).unwrap();
    }

    #[test]
    fn the_book_moves_to_the_phone_and_the_mac_keeps_editing() {
        // The Mac holds the book, with one posting in it.
        let dir = folder("move");
        let mac_book = folder("move-mac").join("midas.sqlite3");
        let mac = db::open(&mac_book).unwrap();
        let hdfc = account(&mac);
        set_dir(&mac, &dir);
        db::save_transaction(&mac, serde_json::from_value(spend(&hdfc, None, "Uber", 200_00)["input"].clone()).unwrap())
            .unwrap();
        assert_eq!(role(&mac).unwrap(), Role::Owner);

        // It hands the book over and becomes a companion.
        hand_over(&mac).unwrap();
        assert_eq!(role(&mac).unwrap(), Role::Companion);
        assert!(queue(&mac).unwrap().is_some());

        // A fresh phone, pointed at the same folder, takes it.
        let phone_book = folder("move-phone").join("midas.sqlite3");
        let phone = db::open(&phone_book).unwrap();
        set_dir(&phone, &dir);
        let (phone, _) = take_over(phone, &phone_book).unwrap();
        assert_eq!(role(&phone).unwrap(), Role::Owner);
        assert_eq!(db::setting(&phone, DIR_SETTING).unwrap(), Some(dir.to_string_lossy().into_owned()));
        assert_ne!(device(&phone).unwrap(), device(&mac).unwrap());

        // The Mac, now a companion, still edits: the change is queued.
        let (mac_dir, mac_id) = queue(&mac).unwrap().unwrap();
        let made = record(&mac, &mac_dir, &mac_id, "save_transaction", spend(&hdfc, None, "Blue Tokai", 450_00)).unwrap();
        let tx = made["id"].as_str().unwrap().to_string();

        // The phone logs something of its own, then applies the Mac's queue.
        let coffee = db::save_transaction(&phone, serde_json::from_value(spend(&hdfc, None, "Third Wave", 300_00)["input"].clone()).unwrap())
            .unwrap()
            .id;
        assert_eq!(sync(&phone).unwrap(), Some(Applied { applied: 1, held: 0 }));
        assert_eq!(merchant(&phone, &tx).as_deref(), Some("Blue Tokai"));

        // The Mac makes one more change the phone hasn't seen, then catches up:
        // it gets the phone's posting and keeps its own pending one on screen.
        let made = record(&mac, &mac_dir, &mac_id, "save_transaction", spend(&hdfc, None, "Metro", 40_00)).unwrap();
        let metro = made["id"].as_str().unwrap().to_string();
        let (mac, done) = catch_up(mac, &mac_book).unwrap();
        let done = done.unwrap();
        assert_eq!(done.replayed, 1);
        assert_eq!(merchant(&mac, &coffee).as_deref(), Some("Third Wave"));
        assert_eq!(merchant(&mac, &metro).as_deref(), Some("Metro"));
        assert_eq!(role(&mac).unwrap(), Role::Companion);

        // Nothing newer: nothing to do.
        let (mac, again) = catch_up(mac, &mac_book).unwrap();
        assert_eq!(again, None);

        // The phone applies the second change exactly once.
        assert_eq!(sync(&phone).unwrap(), Some(Applied { applied: 1, held: 0 }));
        assert_eq!(sync(&phone).unwrap(), Some(Applied::default()));
        // And a companion never publishes or applies.
        assert_eq!(sync(&mac).unwrap(), None);
    }

    /// A Mac working on a copy of the phone's book.
    fn phone_holds_mac_copies(name: &str) -> (Connection, Connection, PathBuf, PathBuf, String) {
        let dir = folder(name);
        let phone_book = folder(&format!("{name}-phone")).join("midas.sqlite3");
        let phone = db::open(&phone_book).unwrap();
        let hdfc = account(&phone);
        set_dir(&phone, &dir);
        publish(&phone, &dir).unwrap();
        let mac_book = folder(&format!("{name}-mac")).join("midas.sqlite3");
        let mac = db::open(&mac_book).unwrap();
        set_dir(&mac, &dir);
        become_companion(&mac).unwrap();
        let (mac, _) = catch_up(mac, &mac_book).unwrap();
        assert_eq!(db::list_accounts(&mac).unwrap().len(), 1);
        (phone, mac, dir, mac_book, hdfc)
    }

    #[test]
    fn people_from_the_phones_contacts_reach_the_mac_and_back() {
        let (phone, mac, _dir, mac_book, _hdfc) = phone_holds_mac_copies("people");
        // The phone links a name to a contact, face and all.
        let asha = crate::people::save_person(&phone, serde_json::from_value(json!({
            "name": "Asha", "contactId": "ABC:ABPerson", "phone": "+91 90000 00000",
            "photo": "data:image/jpeg;base64,AAAA" })).unwrap()).unwrap();
        publish(&phone, &companion_dir(&phone)).unwrap();
        let (mac, caught) = catch_up(mac, &mac_book).unwrap();
        assert!(caught.is_some());
        let there = crate::people::list_people(&mac).unwrap();
        assert_eq!(there.len(), 1);
        assert_eq!(there[0].photo.as_deref(), Some("data:image/jpeg;base64,AAAA"));

        // The Mac adds someone and lets Asha go; both reach the phone.
        let (d, me) = queue(&mac).unwrap().unwrap();
        record(&mac, &d, &me, "save_people", json!({ "inputs": [{ "name": "Ravi", "phone": "1" }] })).unwrap();
        record(&mac, &d, &me, "delete_person", json!({ "id": asha.id })).unwrap();
        let done = sync(&phone).unwrap().unwrap();
        assert_eq!(done.held, 0, "{:?}", conflicts(&phone).unwrap());
        let names: Vec<String> = crate::people::list_people(&phone).unwrap().into_iter().map(|p| p.name).collect();
        assert_eq!(names, vec!["Ravi".to_string()]);
    }

    #[test]
    fn every_kind_of_change_made_on_a_mac_reaches_the_phone() {
        let (phone, mac, _dir, mac_book, hdfc) = phone_holds_mac_copies("every");
        let (d, me) = queue(&mac).unwrap().unwrap();
        let rec = |cmd: &str, args: Value| record(&mac, &d, &me, cmd, args).unwrap();

        // Accounts and categories.
        rec("save_account", json!({ "input": { "id": null, "name": "SBI", "kind": "bank", "institution": null,
            "openingBalance": 500_00, "color": "#111111", "icon": "wallet" } }));
        let hdfc_row = db::list_accounts(&mac).unwrap().into_iter().find(|a| a.id == hdfc).unwrap();
        rec("save_account", json!({ "input": { "id": hdfc, "name": "HDFC Savings", "kind": "bank",
            "institution": null, "openingBalance": hdfc_row.opening_balance, "color": "#000000", "icon": "wallet" } }));
        let cat = rec("save_category", json!({ "input": { "id": null, "kind": "expense", "name": "Bakeries",
            "icon": "croissant", "color": "#aa5500", "parentId": null } }))["id"].as_str().unwrap().to_string();
        rec("set_tax_tag", json!({ "categoryId": cat, "tag": "business" }));
        // Labels, folders, templates, plans, investments.
        let label = rec("save_label", json!({ "input": { "id": null, "name": "Trip", "color": "#118AE4" } }))["id"]
            .as_str().unwrap().to_string();
        let folder_id = rec("save_folder", json!({ "input": { "id": null, "name": "Goa", "color": "#118AE4", "icon": "plane" } }))["id"]
            .as_str().unwrap().to_string();
        let tx = rec("save_transaction", spend(&hdfc, None, "Croissant", 180_00))["id"].as_str().unwrap().to_string();
        rec("update_transactions", json!({ "ids": [tx], "patch": { "categoryId": cat } }));
        rec("label_transactions", json!({ "ids": [tx], "labelId": label, "on": true }));
        rec("add_to_folder", json!({ "folderId": folder_id, "ids": [tx] }));
        rec("save_template", json!({ "input": { "id": null, "name": "Morning bake", "kind": "expense", "amount": 180_00,
            "accountId": hdfc, "toAccountId": null, "categoryId": cat, "merchant": "Croissant", "note": null } }));
        rec("save_plan", json!({ "input": { "id": null, "name": "Rent", "kind": "expense", "amount": 25_000_00,
            "accountId": hdfc, "toAccountId": null, "categoryId": null, "merchant": "Landlord", "note": null,
            "cadence": "monthly", "every": 1, "anchorOn": "2026-11-01", "endsOn": null, "archived": null } }));
        rec("save_holding", json!({ "input": { "id": null, "kind": "gold", "name": "Coins", "accountId": null,
            "schemeCode": null, "isin": null, "purityE4": 9999, "gramsE4": 100_000, "acquiredOn": "2026-01-01", "note": null } }));
        // A setting, and a chat with a change Ask made in it.
        rec("set_setting", json!({ "key": "owner_name", "value": "Raj" }));
        rec("chat_save", json!({ "id": "chat-1", "title": "Budget", "messages": [{ "role": "user", "content": "hi" }], "pending": [] }));
        rec("chat_apply", json!({ "name": "add_transaction", "input": { "kind": "expense", "amount": 90_00,
            "account_id": hdfc, "merchant": "Chai", "occurred_at": "2026-11-21T09:00" } }));
        // What can't cross is refused, not quietly kept on the Mac alone.
        assert!(record(&mac, &d, &me, "set_setting", json!({ "key": "book_role", "value": "owner" })).is_err());

        let done = sync(&phone).unwrap().unwrap();
        assert_eq!(done.held, 0, "{:?}", conflicts(&phone).unwrap());

        let names: Vec<String> = db::list_accounts(&phone).unwrap().into_iter().map(|a| a.name).collect();
        assert!(names.contains(&"SBI".to_string()) && names.contains(&"HDFC Savings".to_string()), "{names:?}");
        let count = |sql: &str| phone.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM categories WHERE name = 'Bakeries'"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM tax_map WHERE tag = 'business'"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM transaction_labels"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM folder_transactions"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM transaction_templates"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM plans"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM holdings"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM chats"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM transactions WHERE merchant = 'Chai'"), 1);
        assert_eq!(db::setting(&phone, "owner_name").unwrap().as_deref(), Some("Raj"));
        let filed: Option<String> = phone
            .query_row("SELECT category_id FROM transactions WHERE id = ?1", params![tx], |r| r.get(0))
            .unwrap();
        assert_eq!(filed.as_deref(), Some(cat.as_str()), "the same ids on both devices");

        // The phone publishes; the Mac takes it in and has nothing left pending.
        publish(&phone, &companion_dir(&phone)).unwrap();
        let (mac, caught) = catch_up(mac, &mac_book).unwrap();
        assert!(caught.is_some());
        assert_eq!(mac.query_row("SELECT COUNT(*) FROM plans", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        // Its queue is trimmed to the last line, which keeps the count going.
        let left = read_ops(&ops_file(&d, &me)).unwrap();
        assert_eq!(left.len(), 1);
        assert!(left[0].seq > 1);
        assert_eq!(sync(&phone).unwrap(), Some(Applied::default()), "nothing is applied twice");
    }

    #[test]
    fn a_whole_book_is_replaced_only_where_it_is_held() {
        let (phone, mac, _dir, _mac_book, _) = phone_holds_mac_copies("whole");
        assert!(refuse_on_companion(&mac, "A clean start").is_err());
        assert!(refuse_on_companion(&phone, "A clean start").is_ok());
    }

    fn companion_dir(conn: &Connection) -> PathBuf {
        dir(conn).unwrap().unwrap()
    }

    #[test]
    fn with_no_folder_set_nothing_is_published_or_read() {
        let mac = book();
        assert_eq!(sync(&mac).unwrap(), None);
        assert_eq!(status(&mac).unwrap().version, 0);
    }
}
