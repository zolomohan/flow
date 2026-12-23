//! Back Tap's screenshot, and the voice widget's words, read into the
//! Dynamic Island and logged.
//!
//! A Shortcut takes a screenshot and hands it to flow's "Read screenshot"
//! action (`FlowControls/ScreenshotIsland.swift`); the voice widget records in
//! the Island and transcribes on the phone (`FlowControls/VoiceCapture.swift`).
//! iOS runs either inside the app, in the background, and the Swift side
//! puts up a Live Activity while it calls in here. Claude reads it the way
//! it reads any capture (`capture_ai`), and it is logged at once when it is
//! complete: logging is the default, and doing nothing leaves it logged.
//! The Island then shows what went in, with one button, Add context: say
//! what Claude got wrong or left out ("it was the HDFC card", "split with
//! Priya") and Claude reads the whole thing again, and the same posting is
//! changed to match (`amend`). Anything that can't be logged unaided (no
//! account, a split, maybe not a payment) waits in the Inbox, and Add
//! context can fill that in too.
//!
//! Swift calls plain C functions: `flow_island_read`, `flow_island_say`,
//! `flow_island_amend`, `flow_watch_say` and `flow_watch_amend` for the
//! Watch, and `flow_island_free`. Each answers a JSON string,
//! `{"draft": …}` or `{"error": "…"}`.

use std::ffi::{c_char, CStr, CString};
use std::path::Path;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use rusqlite::Connection;
use serde::Serialize;
use tauri::{Emitter, Manager, State};

use crate::db::Db;
use crate::models::{Capture, TransactionInput};
use crate::{capture, capture_ai, companion, shared, with_db, R};

/// The running app, once its book is open: set at the end of `setup`.
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

/// Called once the book is open and managed, so the Island's calls can
/// reach it.
pub fn ready(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
}

/// The app, waiting a moment for it: a Shortcut that wakes flow from cold
/// can reach the intent before `setup` has opened the book.
fn app() -> Option<&'static tauri::AppHandle> {
    let until = Instant::now() + Duration::from_secs(6);
    loop {
        if let Some(app) = APP.get() {
            return Some(app);
        }
        if Instant::now() >= until {
            return None;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// What the Island shows for one screenshot.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub capture_id: String,
    /// `logged`: in the ledger. `check`: something is missing or it may not
    /// be a payment, so it waits in the Inbox. `duplicate`: already in the
    /// book. `skipped`: no payment in what was said, so nothing was kept.
    pub state: String,
    /// income | expense | transfer
    pub kind: String,
    /// Paise.
    pub amount: i64,
    pub merchant: String,
    pub account: String,
    pub to_account: String,
    pub category: String,
    /// One line under the figures: what to check, or what happened.
    pub summary: String,
    pub transaction_id: Option<String>,
}

/// The capture, in whichever state it is in.
fn find(conn: &Connection, id: &str) -> R<Option<Capture>> {
    for status in ["pending", "posted", "dismissed"] {
        if let Some(c) = capture::list(conn, status)?.into_iter().find(|c| c.id == id) {
            return Ok(Some(c));
        }
    }
    Ok(None)
}

/// Whether a waiting capture can go into the ledger as it stands, with
/// nothing more than a tap: every field a posting needs, and nothing the
/// resolver is unsure of beyond a confirm. A split is trusted as Claude read
/// it, once every part has a category and the parts add up; the ledger
/// checks the sum again when it is posted.
fn complete(c: &Capture) -> bool {
    let kind = c.kind.as_deref().unwrap_or("");
    let parts_filed = !c.splits.is_empty()
        && c.splits.iter().all(|p| p.category_id.is_some())
        && c.splits.iter().map(|p| p.amount).sum::<i64>() == c.amount;
    let filed = match kind {
        "transfer" => c.to_account_id.is_some() && c.splits.is_empty(),
        "income" | "expense" => c.category_id.is_some() || parts_filed,
        _ => false,
    };
    let split_ok = c.splits.is_empty() || parts_filed;
    c.status == "pending"
        && c.amount > 0
        && c.account_id.is_some()
        && filed
        && split_ok
        && c.unresolved.iter().all(|u| u == "confirm")
}

/// The category beside the account. A bill split into parts has no one
/// category (the first part's would be wrong), so it says how many parts,
/// and one shared with people how many ways.
fn category_line(c: &Capture) -> String {
    let ways = c.shares.len() + 1;
    match (c.splits.len(), c.shares.is_empty()) {
        (0, true) => match (&c.category_group_name, &c.category_name) {
            (_, None) => String::new(),
            (Some(g), Some(n)) if g != n => format!("{g} › {n}"),
            (_, Some(n)) => n.clone(),
        },
        (0, false) => format!("Split {ways} ways"),
        (n, true) => format!("{n} items"),
        (n, false) => format!("{n} items, split {ways} ways"),
    }
}

/// The Island's view of one capture. `said` is what filing it said, kept
/// for a capture that needs a look.
pub fn draft(conn: &Connection, id: &str, said: &str) -> R<Draft> {
    let c = find(conn, id)?.ok_or("That screenshot is no longer in flow.")?;
    let state = match c.status.as_str() {
        "posted" => "logged",
        "dismissed" if c.transaction_id.is_some() => "duplicate",
        // Words with no payment in them (a picture never ends here: it
        // waits in the Inbox instead).
        "dismissed" => "skipped",
        _ => "check",
    };
    let summary = match state {
        // Claude's note on what it guessed, if it left one; the figures say the rest.
        "logged" => c
            .review
            .clone()
            .filter(|r| !r.trim().is_empty())
            .map(|r| if r.ends_with('?') { r } else { format!("{}.", r.trim_end_matches('.')) })
            .unwrap_or_default(),
        // One question you can answer by talking, not Claude's notes to itself.
        "check" => question(&c),
        _ => said.to_string(),
    };
    let category = category_line(&c);
    Ok(Draft {
        capture_id: c.id.clone(),
        state: state.into(),
        kind: c.kind.clone().unwrap_or_else(|| "expense".into()),
        amount: c.amount,
        merchant: c.merchant.clone(),
        account: c.account_name.clone().unwrap_or_default(),
        to_account: c.to_account_name.clone().unwrap_or_default(),
        category,
        summary,
        transaction_id: c.transaction_id.clone(),
    })
}

/// What a capture waiting in the Inbox needs from you, as one plain question
/// that Add context can answer: the Island shows it over that button.
/// Claude's own note ("split. account assumed swiggy; category guessed")
/// stays in the Inbox, where the row is in front of you.
pub fn question(c: &Capture) -> String {
    if c.problem.as_deref().is_some_and(|p| !p.trim().is_empty()) {
        return "Claude couldn't read it. Say what you paid, and where.".into();
    }
    let missing = |what: &str| c.unresolved.iter().any(|u| u == what);
    let mut gaps: Vec<&str> = Vec::new();
    if c.amount <= 0 || missing("amount") {
        gaps.push("how much it was");
    }
    if c.account_id.is_none() || missing("account") {
        gaps.push("which card or account paid");
    }
    if c.kind.as_deref() == Some("transfer") && (c.to_account_id.is_none() || missing("destination")) {
        gaps.push("which account it went to");
    } else if c.kind.as_deref() != Some("transfer")
        && (missing("category") || (c.category_id.is_none() && c.splits.iter().all(|p| p.category_id.is_none())))
    {
        gaps.push("what it was for");
    }
    match gaps.as_slice() {
        [] => {}
        ["how much it was"] => return "How much was it?".into(),
        ["which card or account paid"] => return "Which card or account did you pay with?".into(),
        ["which account it went to"] => return "Which account did it go to?".into(),
        ["what it was for"] if !c.merchant.is_empty() && c.kind.as_deref() != Some("income") => {
            return format!("What did you pay {} for?", c.merchant)
        }
        ["what it was for"] if !c.merchant.is_empty() => return format!("What was {} for?", c.merchant),
        ["what it was for"] => return "What was it for?".into(),
        [first @ .., last] => return format!("Say {} and {}.", first.join(", "), last),
    }
    // Claude's own question about what it guessed, when it asked one.
    if let Some(review) = c.review.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
        return review.to_string();
    }
    if !c.shares.is_empty() {
        let with: Vec<&str> = c.shares.iter().map(|s| s.counterparty.as_str()).collect();
        return format!("Split with {}? Say who owes what, or that it was all yours.", with.join(" and "));
    }
    if !c.splits.is_empty() {
        return format!(
            "Claude split this into {} categories. Say if it was all one thing.",
            c.splits.len()
        );
    }
    "Is this right? Say what to change.".into()
}

/// The posting a waiting capture becomes.
pub fn input_for(conn: &Connection, id: &str) -> R<TransactionInput> {
    let c = find(conn, id)?.ok_or("That capture is no longer in flow.")?;
    if c.status == "posted" {
        return Err("It's already logged.".into());
    }
    if !complete(&c) {
        return Err("This one needs a look in flow.".into());
    }
    Ok(TransactionInput {
        id: None,
        kind: c.kind.unwrap_or_else(|| "expense".into()),
        amount: c.amount,
        account_id: c.account_id.unwrap_or_default(),
        to_account_id: c.to_account_id,
        category_id: c.category_id,
        merchant: c.merchant,
        note: c.note,
        occurred_at: c
            .occurred_at
            .unwrap_or_else(|| chrono::Local::now().format("%Y-%m-%dT%H:%M").to_string()),
        received_at: c.received_at,
        splits: (!c.splits.is_empty()).then_some(c.splits),
        shares: (!c.shares.is_empty()).then_some(c.shares),
        label_ids: None,
        refund_of: None,
        cashback: None,
    })
}

/// Files Claude's reading as a capture and logs it when it is complete,
/// whatever capture auto mode says: the Island shows what went in, and that
/// is the review. Pulled out of `read` so it can be checked without Claude.
pub fn file(conn: &Connection, said: &str, source: &str, reading: capture_ai::Reading) -> R<Draft> {
    let id = capture::save_unread(conn, said, source)?;
    // Held, so filing never posts it by itself; it is posted just below,
    // and only when nothing about it needs a look.
    capture::save_asked(conn, &id, &capture::Asked { hold: true, ..Default::default() })?;
    let done = capture::file_reading(conn, &id, Ok(reading))?;
    if let Ok(input) = input_for(conn, &id) {
        // A posting the ledger refuses (a split whose parts don't add up)
        // waits in the Inbox like anything else that needs a look.
        if capture::post(conn, &id, input).is_ok() {
            capture::filed_unseen(conn, &id)?;
        }
    }
    draft(conn, &id, &done.summary)
}

/// What Claude is given to read again: the screenshot, if there was one,
/// with what was said the first time and what was added now.
pub fn amended_words(original: &Capture, context: &str, had_picture: bool) -> String {
    let context = context.trim();
    if had_picture || original.source == "image" {
        context.to_string()
    } else {
        // `raw` keeps the words as first said; `said` is Claude's line for them.
        let first = if original.raw.trim().is_empty() { &original.said } else { &original.raw };
        format!("{}\n\nAnd: {context}", first.trim())
    }
}

/// Files the second reading in place of the first. A logged posting is
/// changed to match, keeping its id (and so anything that points at it); a
/// capture still waiting is replaced by the new one, which is logged when
/// it is now complete.
pub fn refile(conn: &Connection, original_id: &str, said: &str, reading: capture_ai::Reading) -> R<Draft> {
    let original = find(conn, original_id)?.ok_or("That capture is no longer in flow.")?;
    let posted = original.transaction_id.clone().filter(|_| original.status == "posted");
    let Some(tx) = posted else {
        // Not in the ledger yet: the new reading takes the old one's place.
        if original.status == "pending" {
            capture::dismiss(conn, original_id)?;
        }
        return file(conn, said, &original.source, reading);
    };
    let id = capture::save_unread(conn, said, &original.source)?;
    capture::save_asked(conn, &id, &capture::Asked { hold: true, ..Default::default() })?;
    let done = capture::file_reading(conn, &id, Ok(reading))?;
    let fresh = input_for(conn, &id);
    // The second reading was only ever a way to the posting: it goes.
    conn.execute("DELETE FROM captures WHERE id = ?1", rusqlite::params![id]).map_err(crate::db::oops)?;
    let mut out = draft(conn, original_id, "")?;
    match fresh {
        Ok(mut input) => {
            input.id = Some(tx);
            crate::db::save_transaction(conn, input)?;
            out = draft(conn, original_id, "")?;
            out.summary = "Updated.".into();
        }
        Err(_) => {
            out.summary = if done.summary.is_empty() {
                "That didn't change it.".into()
            } else {
                format!("Kept as it was. {}", done.summary)
            };
        }
    }
    Ok(out)
}

/// Where a reading was asked for, which settles the Claude that does it: the
/// Watch has a model of its own (`ai::watch_model`).
#[derive(Clone, Copy, PartialEq)]
enum Device {
    Phone,
    Watch,
}

impl Device {
    fn model(self, conn: &Connection) -> R<&'static str> {
        match self {
            Device::Phone => Ok(capture_ai::MODEL),
            Device::Watch => crate::ai::watch_model(conn),
        }
    }
}

/// Claude reads it and it is filed and, when complete, logged. Nothing is
/// saved when Claude can't be reached: the Swift side leaves the screenshot
/// or the words for the app to read when it next opens.
async fn read(db: &State<'_, Db>, device: Device, text: Option<String>, image: Option<capture_ai::Image>) -> R<Draft> {
    if with_db(db, |c| Ok(companion::queue(c)?.is_some()))? {
        return Err("This device works on a copy of the book, so flow will read it when you open it.".into());
    }
    let (ctx, model) = with_db(db, |c| Ok((capture_ai::context(c)?, device.model(c)?)))?;
    let reading = capture_ai::read_quick(&ctx, model, text.as_deref(), image.as_ref()).await?;
    let (said, source) = match (&text, &image) {
        (Some(t), None) => (t.as_str(), "voice"),
        _ => ("A screenshot", "image"),
    };
    with_db(db, |c| file(c, said, source, reading))
}

fn image_at(path: &str) -> R<capture_ai::Image> {
    use base64::Engine;
    let file = Path::new(path);
    let media = shared::media_type(file).ok_or("flow can read screenshots and photos, not that file.")?;
    let bytes = std::fs::read(file).map_err(|e| format!("The screenshot could not be read: {e}"))?;
    Ok(capture_ai::Image {
        media_type: media.into(),
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
    })
}

fn read_path(path: &str) -> R<Draft> {
    let app = app().ok_or("flow is still starting.")?;
    let image = image_at(path)?;
    let db = app.state::<Db>();
    let draft = tauri::async_runtime::block_on(read(&db, Device::Phone, None, Some(image)))?;
    let _ = app.emit("book-changed", ());
    Ok(draft)
}

fn read_words(device: Device, words: &str) -> R<Draft> {
    let words = words.trim();
    if words.is_empty() {
        return Err("Nothing was heard.".into());
    }
    let app = app().ok_or("flow is still starting.")?;
    let db = app.state::<Db>();
    let draft = tauri::async_runtime::block_on(read(&db, device, Some(words.to_string()), None))?;
    let _ = app.emit("book-changed", ());
    Ok(draft)
}

/// Add context: Claude reads the screenshot (when `picture` names it) or
/// the first words again, with what was just said, and the capture or its
/// posting is changed to match.
fn amend(device: Device, capture_id: &str, context: &str, picture: &str) -> R<Draft> {
    let context = context.trim();
    if context.is_empty() {
        return Err("Nothing was heard.".into());
    }
    let app = app().ok_or("flow is still starting.")?;
    let db = app.state::<Db>();
    let image = if picture.is_empty() { None } else { image_at(picture).ok() };
    let original = with_db(&db, |c| find(c, capture_id))?.ok_or("That capture is no longer in flow.")?;
    let words = amended_words(&original, context, image.is_some());
    let (mut ctx, model) = with_db(&db, |c| Ok((capture_ai::context(c)?, device.model(c)?)))?;
    // The posting being corrected is not a duplicate of itself.
    if let Some(tx) = &original.transaction_id {
        ctx.recent.retain(|line| !line.starts_with(tx.as_str()));
    }
    let reading = tauri::async_runtime::block_on(capture_ai::read_quick(&ctx, model, Some(&words), image.as_ref()))?;
    let said = if image.is_some() { original.said.clone() } else { words.clone() };
    let draft = with_db(&db, |c| refile(c, capture_id, &said, reading))?;
    let _ = app.emit("book-changed", ());
    Ok(draft)
}

/* ---------------------------------------------------------------- the C side */

fn answer(f: impl FnOnce() -> R<Draft> + std::panic::UnwindSafe) -> *mut c_char {
    let out = match std::panic::catch_unwind(f) {
        Ok(Ok(draft)) => serde_json::json!({ "draft": draft }),
        Ok(Err(e)) => serde_json::json!({ "error": e }),
        Err(_) => serde_json::json!({ "error": "flow hit a problem reading it." }),
    };
    CString::new(out.to_string()).unwrap_or_default().into_raw()
}

fn arg(p: *const c_char) -> String {
    if p.is_null() {
        return String::new();
    }
    // SAFETY: Swift passes a NUL-terminated string that outlives the call.
    unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned()
}

/// Reads the screenshot at `path` (a JPEG or PNG) and files it. Blocks until
/// Claude answers: call it off the main thread. Free the answer with
/// `flow_island_free`.
#[no_mangle]
pub extern "C" fn flow_island_read(path: *const c_char) -> *mut c_char {
    let path = arg(path);
    answer(move || read_path(&path))
}

/// Reads what was said to the voice widget, transcribed on the phone, and
/// files it. Blocks like `flow_island_read`.
#[no_mangle]
pub extern "C" fn flow_island_say(words: *const c_char) -> *mut c_char {
    let words = arg(words);
    answer(move || read_words(Device::Phone, &words))
}

/// The same, for what was said to the Watch: read by the Watch's model.
#[no_mangle]
pub extern "C" fn flow_watch_say(words: *const c_char) -> *mut c_char {
    let words = arg(words);
    answer(move || read_words(Device::Watch, &words))
}

/// Add context to a capture the Island showed: `picture` is the
/// screenshot's path, or empty for words. Blocks like `flow_island_read`.
#[no_mangle]
pub extern "C" fn flow_island_amend(
    capture_id: *const c_char,
    context: *const c_char,
    picture: *const c_char,
) -> *mut c_char {
    let (id, context, picture) = (arg(capture_id), arg(context), arg(picture));
    answer(move || amend(Device::Phone, &id, &context, &picture))
}

/// Add context said to the Watch, which has no pictures: the entry is read
/// again by the Watch's model.
#[no_mangle]
pub extern "C" fn flow_watch_amend(capture_id: *const c_char, context: *const c_char) -> *mut c_char {
    let (id, context) = (arg(capture_id), arg(context));
    answer(move || amend(Device::Watch, &id, &context, ""))
}

#[no_mangle]
pub extern "C" fn flow_island_free(s: *mut c_char) {
    if !s.is_null() {
        // SAFETY: only ever a string `answer` handed out.
        drop(unsafe { CString::from_raw(s) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::models::AccountInput;

    fn book() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        db::migrate(&conn).unwrap();
        db::save_account(
            &conn,
            AccountInput {
                id: None,
                name: "HDFC".into(),
                kind: "bank".into(),
                institution: None,
                opening_balance: 100_000_00,
                color: "#000000".into(),
                icon: "wallet".into(),
            },
        )
        .unwrap();
        conn
    }

    fn category(conn: &Connection) -> String {
        conn.query_row(
            "SELECT name FROM categories WHERE kind = 'expense' AND parent_id IS NULL ORDER BY name LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap()
    }

    fn reading(conn: &Connection, amount: f64) -> capture_ai::Reading {
        capture_ai::Reading {
            is_transaction: true,
            said: "Paid Third Wave".into(),
            kind: Some("expense".into()),
            amount: Some(amount),
            account: Some("HDFC".into()),
            category: Some(category(conn)),
            merchant: Some("Third Wave".into()),
            sure: true,
            ..Default::default()
        }
    }

    #[test]
    fn a_split_bill_counts_its_parts_instead_of_naming_one() {
        let mut c = Capture { category_name: Some("Lube".into()), ..Default::default() };
        assert_eq!(category_line(&c), "Lube");
        c.splits = vec![Default::default(), Default::default(), Default::default()];
        assert_eq!(category_line(&c), "3 items");
        c.splits.clear();
        c.shares = vec![Default::default()];
        assert_eq!(category_line(&c), "Split 2 ways");
    }

    #[test]
    fn a_clear_screenshot_is_logged_straight_away_even_with_auto_off() {
        let conn = book();
        db::set_setting(&conn, capture::AUTO_SETTING, "0").unwrap();
        let draft = file(&conn, "A screenshot", "image", reading(&conn, 450.0)).unwrap();
        assert_eq!(draft.state, "logged");
        assert_eq!((draft.amount, draft.merchant.as_str(), draft.account.as_str()), (450_00, "Third Wave", "HDFC"));
        assert!(!draft.category.is_empty());
        assert!(draft.transaction_id.is_some());
        assert!(capture::pending(&conn).unwrap().is_empty());
    }

    #[test]
    fn something_missing_waits_in_the_inbox() {
        let conn = book();
        let mut r = reading(&conn, 450.0);
        r.account = None;
        let draft = file(&conn, "450 at third wave", "voice", r).unwrap();
        assert_eq!(draft.state, "check");
        assert!(!draft.summary.is_empty());
        assert!(draft.transaction_id.is_none());

        let not_a_payment = capture_ai::Reading { is_transaction: false, said: "A chat".into(), ..Default::default() };
        assert_eq!(file(&conn, "A screenshot", "image", not_a_payment.clone()).unwrap().state, "check");
        assert_eq!(file(&conn, "what's the time", "voice", not_a_payment).unwrap().state, "skipped");
    }

    #[test]
    fn a_split_claude_is_sure_of_is_logged_with_its_parts() {
        let conn = book();
        let mut r = reading(&conn, 450.0);
        r.splits = vec![
            capture_ai::ReadSplit { amount: 300.0, category: Some(category(&conn)), note: Some("Oil".into()) },
            capture_ai::ReadSplit { amount: 150.0, category: Some(category(&conn)), note: Some("Fee".into()) },
        ];
        let draft = file(&conn, "A screenshot", "image", r).unwrap();
        assert_eq!(draft.state, "logged");
        let t = db::get_transaction(&conn, draft.transaction_id.as_deref().unwrap()).unwrap();
        assert_eq!(t.splits.len(), 2);
    }

    #[test]
    fn a_stranger_is_never_filed_under_friends() {
        let conn = book();
        conn.execute_batch(
            "INSERT INTO categories (id, kind, name, icon, color) VALUES ('fr', 'expense', 'Friends', 'users', '#888');
             INSERT INTO categories (id, kind, name, icon, color, parent_id)
               VALUES ('fh', 'expense', 'Hangouts', 'party-popper', '#888', 'fr');",
        )
        .unwrap();
        let mut r = reading(&conn, 450.0);
        r.merchant = Some("Ravi Kumar".into());
        r.category = Some("Friends > Hangouts".into());
        let draft = file(&conn, "A screenshot", "image", r.clone()).unwrap();
        assert_eq!(draft.state, "check");
        assert_eq!(draft.category, "");
        assert_eq!(draft.summary, "What did you pay Ravi Kumar for?");

        // Someone you know is.
        conn.execute(
            "INSERT INTO people (id, name, created_at, updated_at) VALUES ('p1', 'Ravi Kumar', '2026-01-01', '2026-01-01')",
            [],
        )
        .unwrap();
        let draft = file(&conn, "Another screenshot", "image", r).unwrap();
        assert_eq!(draft.state, "logged", "{draft:?}");
        assert!(draft.category.contains("Hangouts"));
    }

    #[test]
    fn a_friend_named_out_loud_is_filed_under_friends_whatever_the_shop() {
        let conn = book();
        conn.execute_batch(
            "INSERT INTO categories (id, kind, name, icon, color) VALUES ('fr', 'expense', 'Friends', 'users', '#888');
             INSERT INTO categories (id, kind, name, icon, color, parent_id)
               VALUES ('fh', 'expense', 'Hangouts', 'party-popper', '#888', 'fr');",
        )
        .unwrap();
        let mut r = reading(&conn, 126.0);
        r.said = "126 in chai leela for tea with Kunju from HDFC".into();
        r.merchant = Some("Chai Leela".into());
        r.category = Some("Friends > Hangouts".into());
        let said = r.said.clone();
        let draft = file(&conn, &said, "voice", r).unwrap();
        assert_eq!(draft.state, "logged", "{draft:?}");
        assert!(draft.category.contains("Hangouts"));
    }

    #[test]
    fn a_waiting_one_asks_a_question_you_can_answer() {
        let conn = book();
        let mut r = reading(&conn, 450.0);
        r.account = None;
        let draft = file(&conn, "450 at third wave", "voice", r).unwrap();
        assert_eq!(draft.summary, "Which card or account did you pay with?");

        let mut r = reading(&conn, 450.0);
        r.account = None;
        r.category = None;
        let draft = file(&conn, "450 at third wave", "voice", r).unwrap();
        assert_eq!(draft.summary, "Say which card or account paid and what it was for.");
    }

    #[test]
    fn context_changes_the_same_posting() {
        let conn = book();
        let first = file(&conn, "A screenshot", "image", reading(&conn, 450.0)).unwrap();
        let tx = first.transaction_id.clone().unwrap();
        let mut second = reading(&conn, 520.0);
        second.merchant = Some("Blue Tokai".into());
        let after = refile(&conn, &first.capture_id, "A screenshot", second).unwrap();
        assert_eq!(after.state, "logged");
        assert_eq!(after.transaction_id.as_deref(), Some(tx.as_str()));
        let t = db::get_transaction(&conn, &tx).unwrap();
        assert_eq!((t.amount, t.merchant.as_str()), (520_00, "Blue Tokai"));
        // One capture, one posting: the second reading left nothing behind.
        let n: i64 = conn.query_row("SELECT COUNT(*) FROM captures", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        assert_eq!(capture::history(&conn).unwrap().len(), 1);
    }

    #[test]
    fn context_completes_one_that_was_waiting() {
        let conn = book();
        let mut r = reading(&conn, 450.0);
        r.account = None;
        let first = file(&conn, "450 at third wave", "voice", r).unwrap();
        assert_eq!(first.state, "check");
        let original = find(&conn, &first.capture_id).unwrap().unwrap();
        let words = amended_words(&original, "paid from hdfc", false);
        assert!(words.starts_with("450 at third wave") && words.ends_with("paid from hdfc"));
        let after = refile(&conn, &first.capture_id, &words, reading(&conn, 450.0)).unwrap();
        assert_eq!(after.state, "logged");
        assert!(capture::pending(&conn).unwrap().is_empty());
    }

    #[test]
    fn the_c_answer_is_json_and_frees() {
        let s = answer(|| Err("nope".into()));
        let text = unsafe { CStr::from_ptr(s) }.to_str().unwrap().to_string();
        flow_island_free(s);
        assert_eq!(text, r#"{"error":"nope"}"#);
    }
}
