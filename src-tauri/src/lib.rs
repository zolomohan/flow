mod ai;
mod backup;
mod capture;
mod capture_ai;
mod signals;
mod chat;
mod chat_actions;
mod chat_files;
mod cards;
mod companion;
mod mail;
mod merge;
mod wifi;
mod cashback;
mod db;
mod demo;
mod dev;
mod folders;
mod import;
mod island;
mod models;
mod people;
mod plans;
mod prices;
mod shared;
mod tax;
mod usage;

use std::sync::Mutex;
use tauri::{Manager, State};

use db::Db;
use models::*;

type R<T> = std::result::Result<T, String>;

/// Runs `f` with the single shared connection held open for the app's lifetime.
///
/// Anything that wrote to the book is followed by bringing card cashback into
/// line with it. A purchase can reach a card from a dozen places — the sheet,
/// an import, a plan paid, a sentence said to the phone, a bulk edit — and
/// every one of them changes what the cycle earned and what it is credited,
/// so it is done once here rather than remembered at each of them.
fn with_db<T>(db: &State<Db>, f: impl FnOnce(&rusqlite::Connection) -> R<T>) -> R<T> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let before = conn.total_changes();
    let out = f(&conn);
    if conn.total_changes() != before {
        // An invoice waiting for its payment may just have got it. The book's
        // holder says so; a companion hears of it with the next snapshot.
        if matches!(companion::queue(&conn), Ok(None)) {
            if let Err(e) = signals::settle(&conn) {
                eprintln!("waiting invoices could not be matched: {e}");
            }
        }
        if let Err(e) = cashback::settle(&conn) {
            eprintln!("cashback could not be settled: {e}");
        }
        // The companion's copy follows every change the owner makes. Nothing
        // on a companion, or when no folder is set.
        if let Ok(Some(dir)) = companion::publishes(&conn) {
            if let Err(e) = companion::publish(&conn, &dir) {
                eprintln!("the companion snapshot could not be published: {e}");
            }
        }
    }
    out
}

/// A change the companion queues for the owner, or the owner makes itself.
///
/// On the device that holds the book, `direct` runs as it always has. On a
/// companion the same command is run through the queue: applied to the copy
/// at once, and written down for the owner to apply to the book of record.
/// `args` are named as `companion::run` reads them.
fn write<T: serde::de::DeserializeOwned>(
    db: &State<Db>,
    cmd: &str,
    args: serde_json::Value,
    direct: impl FnOnce(&rusqlite::Connection) -> R<T>,
) -> R<T> {
    with_db(db, |c| companion::through(c, cmd, args, direct))
}

/// Swaps the open book for another, as taking in a snapshot does. The
/// connection is handed to `f` to close and replace; if `f` fails, the book
/// on disk is opened again so the app is never left without one.
fn swap_book<T>(
    db: &State<Db>,
    book: &State<chat::BookPath>,
    f: impl FnOnce(rusqlite::Connection, &std::path::Path) -> R<(rusqlite::Connection, T)>,
) -> R<T> {
    let mut guard = db.0.lock().map_err(|e| e.to_string())?;
    let stand_in = rusqlite::Connection::open_in_memory().map_err(|e| e.to_string())?;
    let conn = std::mem::replace(&mut *guard, stand_in);
    match f(conn, &book.0) {
        Ok((conn, out)) => {
            let _ = capture::write_book(&conn);
            *guard = conn;
            Ok(out)
        }
        Err(e) => {
            *guard = db::open(&book.0)?;
            Err(e)
        }
    }
}

#[tauri::command]
fn list_accounts(db: State<Db>) -> R<Vec<Account>> {
    with_db(&db, |c| {
        // Read on every refresh, so it is also where a cycle that closed while
        // the app sat open gets its credit: nothing else changed to say so.
        cashback::settle(c)?;
        db::list_accounts(c)
    })
}

#[tauri::command]
fn save_account(db: State<Db>, input: AccountInput) -> R<Account> {
    with_db(&db, |c| {
        let account = companion::through(c, "save_account", serde_json::json!({ "input": input }), |c| db::save_account(c, input))?;
        // The phone names accounts by the words in its word list. Rewriting
        // it here is what makes an account openable and immediately sayable.
        let _ = capture::write_book(c);
        Ok(account)
    })
}

#[tauri::command]
fn set_account_archived(db: State<Db>, id: String, archived: bool) -> R<()> {
    with_db(&db, |c| {
        companion::through(c, "set_account_archived", serde_json::json!({ "id": id, "archived": archived }), |c| db::set_account_archived(c, &id, archived))?;
        // An archived account can take nothing, so it leaves the word list.
        let _ = capture::write_book(c);
        Ok(())
    })
}

#[tauri::command]
fn delete_account(db: State<Db>, id: String) -> R<()> {
    with_db(&db, |c| {
        companion::through(c, "delete_account", serde_json::json!({ "id": id }), |c| db::delete_account(c, &id))?;
        let _ = capture::write_book(c);
        Ok(())
    })
}

#[tauri::command]
fn reorder_accounts(db: State<Db>, ids: Vec<String>) -> R<()> {
    with_db(&db, |c| {
        companion::through(c, "reorder_accounts", serde_json::json!({ "ids": ids }), |c| db::reorder_accounts(c, ids))?;
        let _ = capture::write_book(c);
        Ok(())
    })
}

#[tauri::command]
fn list_categories(db: State<Db>) -> R<Vec<Category>> {
    with_db(&db, db::list_categories)
}

#[tauri::command]
fn save_category(db: State<Db>, input: CategoryInput) -> R<Category> {
    with_db(&db, |c| {
        let category = companion::through(c, "save_category", serde_json::json!({ "input": input }), |c| db::save_category(c, input))?;
        let _ = capture::write_book(c);
        Ok(category)
    })
}

#[tauri::command]
fn reorder_categories(db: State<Db>, ids: Vec<String>) -> R<()> {
    with_db(&db, |c| {
        companion::through(c, "reorder_categories", serde_json::json!({ "ids": ids }), |c| db::reorder_categories(c, ids))?;
        // The word list is read in the order it is written, and the order is
        // yours: what you keep at the top is what the model sees first.
        let _ = capture::write_book(c);
        Ok(())
    })
}

#[tauri::command]
fn category_usage(db: State<Db>) -> R<std::collections::HashMap<String, i64>> {
    with_db(&db, db::category_usage)
}

#[tauri::command]
fn reassign_category(
    db: State<Db>,
    from: String,
    to: String,
    include_children: bool,
) -> R<i64> {
    write(
        &db,
        "reassign_category",
        serde_json::json!({ "from": from, "to": to, "includeChildren": include_children }),
        |c| db::reassign_category(c, &from, &to, include_children),
    )
}

#[tauri::command]
fn delete_category(
    db: State<Db>,
    id: String,
    reassign_to: Option<String>,
    delete_children: bool,
) -> R<()> {
    with_db(&db, |c| {
        companion::through(
            c,
            "delete_category",
            serde_json::json!({ "id": id, "reassignTo": reassign_to, "deleteChildren": delete_children }),
            |c| db::delete_category(c, &id, reassign_to, delete_children),
        )?;
        let _ = capture::write_book(c);
        Ok(())
    })
}

#[tauri::command]
fn list_transactions(db: State<Db>, query: Option<TransactionQuery>) -> R<Vec<Transaction>> {
    with_db(&db, |c| db::list_transactions(c, query.unwrap_or_default()))
}

#[tauri::command]
fn transaction_summary(db: State<Db>, query: Option<TransactionQuery>) -> R<TransactionSummary> {
    with_db(&db, |c| db::transaction_summary(c, query.unwrap_or_default()))
}

/// One posting, by id — for opening whatever a debt or a repayment names.
#[tauri::command]
fn transaction(db: State<Db>, id: String) -> R<Transaction> {
    with_db(&db, |c| db::get_transaction(c, &id))
}

#[tauri::command]
fn save_transaction(db: State<Db>, input: TransactionInput) -> R<Transaction> {
    write(&db, "save_transaction", serde_json::json!({ "input": input }), |c| db::save_transaction(c, input))
}

/// One change over many postings — the ledger's own bulk edit.
#[tauri::command]
fn update_transactions(
    db: State<Db>,
    ids: Vec<String>,
    patch: TransactionPatch,
) -> R<BulkResult> {
    write(&db, "update_transactions", serde_json::json!({ "ids": ids, "patch": patch }), |c| db::update_transactions(c, &ids, patch))
}

#[tauri::command]
fn delete_transactions(db: State<Db>, ids: Vec<String>) -> R<i64> {
    write(&db, "delete_transactions", serde_json::json!({ "ids": ids }), |c| db::delete_transactions(c, &ids))
}

#[tauri::command]
fn delete_transaction(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_transaction", serde_json::json!({ "id": id }), |c| db::delete_transaction(c, &id))
}

/// Reads a bank statement export into rows. Pure — nothing touches the book
/// until the preview has been seen and the commit asked for.
/// The days a card's terms changed, oldest first.
#[tauri::command]
fn card_terms(db: State<Db>, account_id: String) -> R<Vec<CardTerm>> {
    with_db(&db, |c| cards::card_terms(c, &account_id))
}

/// Records what a card's terms became on a day — its limit, the day its
/// statement closes, the day the bill is due, or any of them. One dated today
/// also moves the card itself, so the two never disagree.
#[tauri::command]
fn save_card_term(
    db: State<Db>,
    account_id: String,
    effective_on: String,
    credit_limit: Option<Paise>,
    statement_day: Option<i64>,
    due_day: Option<i64>,
    cashback_rate_e4: Option<i64>,
    cashback_cap: Option<Paise>,
    note: Option<String>,
) -> R<CardTerm> {
    let args = serde_json::json!({
        "accountId": account_id, "effectiveOn": effective_on, "creditLimit": credit_limit,
        "statementDay": statement_day, "dueDay": due_day, "cashbackRateE4": cashback_rate_e4,
        "cashbackCap": cashback_cap, "note": note,
    });
    write(&db, "save_card_term", args, |c| {
        cards::save_card_term(
            c,
            &account_id,
            &effective_on,
            credit_limit,
            statement_day,
            due_day,
            cashback_rate_e4,
            cashback_cap,
            note.as_deref(),
        )
    })
}

/// What a purchase being written would earn back on the card it is on —
/// asked before it is saved, so the sheet can say what it will cost.
#[tauri::command]
fn cashback_quote(
    db: State<Db>,
    account_id: String,
    occurred_at: String,
    amount: Paise,
    id: Option<String>,
) -> R<CashbackQuote> {
    with_db(&db, |c| cashback::quote(c, &account_id, &occurred_at, amount, id.as_deref()))
}

#[tauri::command]
fn delete_card_term(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_card_term", serde_json::json!({ "id": id }), |c| cards::delete_card_term(c, &id))
}

/// Every credit card at once: what is owed, what has been billed, and what
/// the window on screen was spent on.
#[tauri::command]
fn cards(
    db: State<Db>,
    month: String,
    span: Option<u32>,
    from: Option<String>,
    to: Option<String>,
) -> R<CardsOverview> {
    with_db(&db, |c| {
        // The card page can be the first thing read after a cycle closes, so
        // the credit is written before it is read rather than on the next
        // refresh.
        cashback::settle(c)?;
        cards::cards_overview(c, &month, span.unwrap_or(1), from.as_deref(), to.as_deref())
    })
}

/// A financial year of earnings, grouped by the head each is filed under —
/// and, just as loudly, by what has not been filed at all. No tax is
/// computed here on purpose: see `tax.rs`.
#[tauri::command]
fn tax_year(db: State<Db>, fy: i32) -> R<TaxYear> {
    with_db(&db, |c| tax::tax_year(c, fy))
}

/// Which financial years the book has anything to say about.
#[tauri::command]
fn tax_years(db: State<Db>) -> R<Vec<i32>> {
    with_db(&db, tax::tax_years)
}

/// Every category that has been given a tax head, as `categoryId -> tag`.
#[tauri::command]
fn tax_map(db: State<Db>) -> R<std::collections::HashMap<String, String>> {
    with_db(&db, tax::tax_map)
}

/// Files a category under a head. A null tag puts it back on the undecided
/// pile, which is a real answer rather than an absence of one.
#[tauri::command]
fn set_tax_tag(db: State<Db>, category_id: String, tag: Option<String>) -> R<()> {
    write(&db, "set_tax_tag", serde_json::json!({ "categoryId": category_id, "tag": tag }), |c| tax::set_tax_tag(c, &category_id, tag.clone()))
}

/// The year as CSV, one row per posting, for whoever actually files it.
#[tauri::command]
fn tax_export(db: State<Db>, fy: i32) -> R<String> {
    with_db(&db, |c| tax::tax_export(c, fy))
}

#[tauri::command]
fn parse_statement(path: String) -> R<Vec<StatementRow>> {
    import::parse_statement(&path)
}

/// Holds parsed rows against one account: which are already in the book, and
/// how the new ones would be filed.
#[tauri::command]
fn preview_statement_import(
    db: State<Db>,
    account_id: String,
    rows: Vec<StatementRow>,
) -> R<Vec<ImportPreviewRow>> {
    with_db(&db, |c| db::preview_import(c, &account_id, rows))
}

/// Posts the agreed rows, wearing the Triage label where asked. A row marked
/// as not affecting the balance is absorbed by the opening balances it
/// touches, so recording it moves nothing.
#[tauri::command]
fn commit_statement_import(
    db: State<Db>,
    account_id: String,
    rows: Vec<ImportCommitRow>,
) -> R<ImportResult> {
    write(
        &db,
        "commit_statement_import",
        serde_json::json!({ "accountId": account_id, "rows": rows }),
        |c| db::commit_import(c, &account_id, rows),
    )
}

/// Where Claude's credential would come from, and what else is set up.
/// Asking `ant` for a token blocks on a subprocess, so it runs off the main
/// thread.
#[tauri::command]
async fn ai_status() -> R<ai::AiStatus> {
    tauri::async_runtime::spawn_blocking(ai::status)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn ai_save_key(key: String) -> R<()> {
    ai::save_key(&key)
}

#[tauri::command]
fn ai_forget_key() -> R<()> {
    ai::forget_key()
}

/// Checks the credential against the API; answers with the model's name.
#[tauri::command]
async fn ai_test() -> R<String> {
    ai::test().await
}

/// What Claude has used and cost, by day, purpose and model.
#[tauri::command]
fn claude_usage(db: State<Db>) -> R<Vec<usage::UsageRow>> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    usage::by_day(&conn)
}

/// Reads statements with Claude into rows the importer can preview. The
/// book is only read, for the categories and accounts to choose between,
/// and the lock is let go before the first byte is sent.
#[tauri::command]
async fn ai_read_statements(
    app: tauri::AppHandle,
    db: State<'_, Db>,
    run: String,
    paths: Vec<String>,
    account_id: String,
    from: String,
    to: String,
) -> R<Vec<ai::AiRow>> {
    let (account, categories, accounts, rules) = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let rules = ai::rules(&conn)?;
        let accounts = db::list_accounts(&conn)?;
        let categories = db::list_categories(&conn)?;
        let account = accounts
            .iter()
            .find(|a| a.id == account_id)
            .cloned()
            .ok_or("That account no longer exists.")?;
        let accounts: Vec<Account> =
            accounts.into_iter().filter(|a| !a.archived && !a.system).collect();
        (account, categories, accounts, rules)
    };
    ai::read_statements(app, run, paths, account, from, to, categories, accounts, rules, ai::MODEL).await
}

/// Answers a question about the book with Claude. `messages` is the whole
/// conversation in the API's own shape, ending with the new question; the
/// answer comes back as that conversation with Claude's turns added, and
/// streams in meanwhile as `ai-chat-progress` events tagged with `run`.
/// Claude reads through a read-only connection of its own. A change it asks
/// for ends the call with the change pending; calling again with the user's
/// `decisions` (tool call id → applied) makes the applied ones through the
/// app's own save functions and carries on. `model` is the composer's pick:
/// `haiku`, `sonnet` or `opus`.
#[tauri::command]
async fn ai_chat(
    app: tauri::AppHandle,
    book: State<'_, chat::BookPath>,
    run: String,
    messages: Vec<serde_json::Value>,
    decisions: Option<std::collections::HashMap<String, bool>>,
    model: Option<String>,
) -> R<chat::ChatReply> {
    let model = model.as_deref().and_then(ai::model_named).unwrap_or(ai::MODEL);
    chat::ask(app, run, book.0.clone(), messages, decisions.unwrap_or_default(), model).await
}

/// The saved conversations, latest first.
#[tauri::command]
fn chat_list(db: State<Db>) -> R<Vec<chat::ChatSummary>> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    chat::list_chats(&conn)
}

#[tauri::command]
fn chat_load(db: State<Db>, id: String) -> R<chat::SavedChat> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    chat::load_chat(&conn, &id)
}

/// Kept on the app's connection directly rather than through `with_db`:
/// a conversation being saved is not the book changing.
#[tauri::command]
fn chat_save(
    db: State<Db>,
    id: String,
    title: String,
    messages: Vec<serde_json::Value>,
    pending: Vec<serde_json::Value>,
) -> R<()> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    companion::through(
        &conn,
        "chat_save",
        serde_json::json!({ "id": id, "title": title, "messages": messages, "pending": pending }),
        |c| chat::save_chat(c, &id, &title, &messages, &pending),
    )
}

#[tauri::command]
fn chat_delete(db: State<Db>, id: String) -> R<()> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    companion::through(&conn, "chat_delete", serde_json::json!({ "id": id }), |c| chat::delete_chat(c, &id))
}

#[tauri::command]
fn chat_rename(db: State<Db>, id: String, title: String) -> R<()> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    companion::through(&conn, "chat_rename", serde_json::json!({ "id": id, "title": title }), |c| chat::rename_chat(c, &id, &title))
}

/// Asks a chat run to stop where it is.
#[tauri::command]
fn ai_chat_stop(run: String) {
    chat::stop(&run);
}

#[tauri::command]
fn list_labels(db: State<Db>) -> R<Vec<Label>> {
    with_db(&db, db::list_labels)
}

#[tauri::command]
fn save_label(db: State<Db>, input: LabelInput) -> R<Label> {
    write(&db, "save_label", serde_json::json!({ "input": input }), |c| db::save_label(c, input))
}

#[tauri::command]
fn list_people(db: State<Db>) -> R<Vec<people::Person>> {
    with_db(&db, people::list_people)
}

#[tauri::command]
fn save_person(db: State<Db>, input: people::PersonInput) -> R<people::Person> {
    write(&db, "save_person", serde_json::json!({ "input": input }), |c| people::save_person(c, input))
}

#[tauri::command]
fn save_people(db: State<Db>, inputs: Vec<people::PersonInput>) -> R<Vec<people::Person>> {
    write(&db, "save_people", serde_json::json!({ "inputs": inputs }), |c| people::save_people(c, inputs))
}

#[tauri::command]
fn delete_person(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_person", serde_json::json!({ "id": id }), |c| people::delete_person(c, &id))
}

#[tauri::command]
fn delete_label(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_label", serde_json::json!({ "id": id }), |c| db::delete_label(c, &id))
}

/// Pins one label across a selection, or takes it off. Answers with how many
/// postings it actually changed.
#[tauri::command]
fn label_transactions(
    db: State<Db>,
    ids: Vec<String>,
    label_id: String,
    on: bool,
) -> R<i64> {
    write(&db, "label_transactions", serde_json::json!({ "ids": ids, "labelId": label_id, "on": on }), |c| db::label_transactions(c, &ids, &label_id, on))
}

/// Every folder, with what it holds already added up.
#[tauri::command]
fn list_folders(db: State<Db>) -> R<Vec<Folder>> {
    with_db(&db, folders::list_folders)
}

#[tauri::command]
fn save_folder(db: State<Db>, input: FolderInput) -> R<Folder> {
    write(&db, "save_folder", serde_json::json!({ "input": input }), |c| folders::save_folder(c, input))
}

/// The folder goes; every posting it held stays exactly where it was.
#[tauri::command]
fn delete_folder(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_folder", serde_json::json!({ "id": id }), |c| folders::delete_folder(c, &id))
}

/// Puts postings in a folder, answering with how many were not already in it.
#[tauri::command]
fn add_to_folder(db: State<Db>, folder_id: String, ids: Vec<String>) -> R<i64> {
    write(&db, "add_to_folder", serde_json::json!({ "folderId": folder_id, "ids": ids }), |c| folders::add_postings(c, &folder_id, &ids))
}

/// Takes postings back out of one. They are untouched otherwise.
#[tauri::command]
fn remove_from_folder(db: State<Db>, folder_id: String, ids: Vec<String>) -> R<()> {
    write(&db, "remove_from_folder", serde_json::json!({ "folderId": folder_id, "ids": ids }), |c| folders::remove_postings(c, &folder_id, &ids))
}

/// Every saved template, what you reach for most at the top.
#[tauri::command]
fn list_templates(db: State<Db>) -> R<Vec<TxTemplate>> {
    with_db(&db, db::list_templates)
}

/// Writes a template whole — a name given to the shape of a posting.
#[tauri::command]
fn save_template(db: State<Db>, input: TxTemplateInput) -> R<TxTemplate> {
    write(&db, "save_template", serde_json::json!({ "input": input }), |c| db::save_template(c, input))
}

/// The template goes; every posting written from it stays.
#[tauri::command]
fn delete_template(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_template", serde_json::json!({ "id": id }), |c| db::delete_template(c, &id))
}

/// Counts one posting written from a template. Called after the posting is
/// saved, so a template opened and thought better of was never used.
#[tauri::command]
fn use_template(db: State<Db>, id: String) -> R<()> {
    write(&db, "use_template", serde_json::json!({ "id": id }), |c| db::touch_template(c, &id))
}

/// "These are filed right": clears Triage and teaches the importer, so the
/// next statement classifies these counterparties on its own.
#[tauri::command]
fn confirm_triage(db: State<Db>, ids: Vec<String>) -> R<i64> {
    write(&db, "confirm_triage", serde_json::json!({ "ids": ids }), |c| db::confirm_triage(c, &ids))
}

/* --------------------------------------------------------------- captures */

/// Reads whatever the phone has dictated into the drop file, files what it
/// can, and writes the word list back out. Safe to call as often as you like:
/// a line already read is refused by its own digest.
#[tauri::command]
fn sync_captures(db: State<Db>, book: State<chat::BookPath>) -> R<CaptureSync> {
    // A companion takes in the owner's newer snapshot, if there is one.
    if let Err(e) = swap_book(&db, &book, companion::catch_up) {
        eprintln!("the owner's snapshot could not be taken in: {e}");
    }
    with_db(&db, |c| {
        // Polled when the window comes forward, which is also when the
        // phone's changes are worth taking in.
        if let Err(e) = companion::sync(c) {
            eprintln!("the companion queue could not be read: {e}");
        }
        // The drop is the owner's to read. A posting filed on a companion's
        // copy would be gone with the next snapshot, so the lines wait.
        if companion::role(c)? == companion::Role::Companion {
            return Ok(CaptureSync {
                found: 0,
                posted: 0,
                pending: 0,
                inbox: capture::inbox_path(c).to_string_lossy().into_owned(),
                book: capture::book_text_path(c).to_string_lossy().into_owned(),
            });
        }
        capture::sync(c)
    })
}

/// Claude reads one capture (typed or dictated words, an SMS, or a picture)
/// and it is filed: posted when Claude is sure and capture auto mode is on,
/// otherwise left in the Inbox. Saved before Claude is called, so a failed
/// call never loses it.
#[tauri::command]
async fn capture_ingest(
    db: State<'_, Db>,
    text: Option<String>,
    image: Option<capture_ai::Image>,
    source: Option<String>,
    account: Option<String>,
    asked: Option<ShareAsked>,
) -> R<capture::Ingested> {
    ingest(&db, text, image, source, account, asked.unwrap_or_default()).await
}

/// What the share sheet's Advanced options asked for, beside the card.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct ShareAsked {
    /// YYYY-MM-DD: the day the money moved, whatever the picture says.
    when: Option<String>,
    /// Wait in the Inbox for a look, however sure Claude is.
    hold: bool,
    folder_id: Option<String>,
    label_ids: Vec<String>,
    /// Where it came from, when it wasn't typed: `sms` for a bank message
    /// the Shortcuts automation passed on, `watch` for what was said to the
    /// Watch and couldn't be read at the time.
    source: Option<String>,
}

/// `account`, when the share sheet named one: the money came out of (or
/// went into) that account, whatever Claude makes of the picture.
async fn ingest(
    db: &State<'_, Db>,
    text: Option<String>,
    image: Option<capture_ai::Image>,
    source: Option<String>,
    account: Option<String>,
    asked: ShareAsked,
) -> R<capture::Ingested> {
    let account = account.map(|a| a.trim().to_string()).filter(|a| !a.is_empty());
    // What was said to the Watch is read by the Watch's model, and is a voice
    // capture like any other from there on.
    let watch = asked.source.as_deref() == Some("watch");
    let model = if watch { with_db(db, ai::watch_model)? } else { capture_ai::MODEL };
    let source = if watch { Some("voice".into()) } else { source };
    let source = asked.source.clone().filter(|s| matches!(s.as_str(), "sms")).or(source);
    let when = asked
        .when
        .as_deref()
        .map(str::trim)
        .filter(|w| chrono::NaiveDate::parse_from_str(w, "%Y-%m-%d").is_ok())
        .map(str::to_string);
    let on_account = |r: Result<capture_ai::Reading, String>| {
        r.map(|mut read| {
            if read.is_transaction {
                if let Some(a) = &account {
                    read.account = Some(a.clone());
                }
                if let Some(w) = &when {
                    read.when = Some(w.clone());
                }
            }
            read
        })
    };
    let kept = capture::Asked {
        hold: asked.hold,
        folder_id: asked.folder_id.clone().filter(|f| !f.trim().is_empty()),
        label_ids: asked.label_ids.iter().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect(),
    };
    let text = text.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
    if text.is_none() && image.is_none() {
        return Err("Nothing to log: type something or attach a picture.".into());
    }
    let source = source.unwrap_or_else(|| if image.is_some() { "image" } else { "typed" }.into());
    let placeholder = text.clone().unwrap_or_else(|| "A picture".into());
    // On a Mac working on a copy, Claude reads it here and what it made of
    // it goes to the iPhone with the words, to be filed there as it would
    // have been here. Nothing is saved first: a reading that fails is filed
    // as one, the same as on the iPhone.
    let queued = with_db(db, |c| Ok(companion::queue(c)?.is_some()))?;
    if queued {
        let ctx = with_db(db, capture_ai::context)?;
        let reading = on_account(capture_ai::read(&ctx, model, text.as_deref(), image.as_ref(), usage::CAPTURE).await);
        let (reading, error) = match reading {
            Ok(r) => (Some(r), None),
            Err(e) => (None, Some(e)),
        };
        return write(
            db,
            "capture_reading",
            serde_json::json!({ "said": placeholder, "source": source, "reading": reading, "error": error }),
            |_| Err("This device stopped working on a copy partway through.".into()),
        );
    }
    let (id, ctx) = with_db(db, |c| {
        let id = capture::save_unread(c, &placeholder, &source)?;
        capture::save_asked(c, &id, &kept)?;
        Ok((id, capture_ai::context(c)?))
    })?;
    let reading = on_account(capture_ai::read(&ctx, model, text.as_deref(), image.as_ref(), usage::CAPTURE).await);
    with_db(db, |c| capture::file_reading(c, &id, reading))
}

/* ------------------------------------------------------- the share sheet */

/// Everything the share extension has left and the app hasn't dealt with
/// yet, oldest first. Empty off the phone, and until the App Group is signed.
#[tauri::command]
fn shared_list() -> Vec<shared::Share> {
    shared::root().map(|r| shared::list(&r)).unwrap_or_default()
}

/// Reads one shared file (a picture or a PDF) as a capture, the way the
/// Inbox's Attach does, with whatever was typed in the share sheet beside it.
#[tauri::command]
async fn shared_log_file(
    db: State<'_, Db>,
    path: String,
    note: Option<String>,
    account: Option<String>,
    asked: Option<ShareAsked>,
) -> R<capture::Ingested> {
    use base64::Engine;
    let root = shared::root().ok_or("There is nothing shared to read.")?;
    let file = std::path::PathBuf::from(&path);
    // Only ever a file the extension left.
    if !file.starts_with(&root) {
        return Err("That file wasn't shared to Flow.".into());
    }
    let media = shared::media_type(&file)
        .ok_or_else(|| format!("{} isn't a picture or a PDF, so it can't be logged.", file.display()))?;
    let bytes = std::fs::read(&file).map_err(|e| format!("The shared file could not be read: {e}"))?;
    let image = capture_ai::Image {
        media_type: media.into(),
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
    };
    ingest(&db, note, Some(image), Some("share".into()), account, asked.unwrap_or_default()).await
}

/// A picture attached to a chat, as a data URL for its preview: only
/// pictures, and only up to a size a preview is worth reading.
#[tauri::command]
fn file_preview(path: String) -> Option<String> {
    use base64::Engine;
    let file = std::path::PathBuf::from(&path);
    let ext = file.extension()?.to_str()?.to_ascii_lowercase();
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "heic" => "image/heic",
        _ => return None,
    };
    let size = std::fs::metadata(&file).ok()?.len();
    if size > 20 * 1024 * 1024 {
        return None;
    }
    let bytes = std::fs::read(&file).ok()?;
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// Moves a share's files into the app's own folder, for a chat in Ask to
/// read, and clears the share. Returns where they went.
#[tauri::command]
fn shared_claim(app: tauri::AppHandle, id: String) -> R<Vec<String>> {
    let root = shared::root().ok_or("There is nothing shared to take in.")?;
    let keep = app.path().app_data_dir().map_err(|e| e.to_string())?.join("shared");
    shared::claim(&root, &id, &keep)
}

/// Clears a share once the app has dealt with it.
#[tauri::command]
fn shared_done(id: String) -> R<()> {
    let root = shared::root().ok_or("There is nothing shared to clear.")?;
    shared::remove(&root, &id)
}

/// Where the phone's half of the book stands: the folder, the last
/// snapshot, how far each device has been applied, and what is held.
#[tauri::command]
fn companion_status(db: State<Db>) -> R<companion::Status> {
    with_db(&db, companion::status)
}

/// Takes in the phone's changes now and publishes the book.
#[tauri::command]
fn companion_sync(db: State<Db>) -> R<Option<companion::Applied>> {
    with_db(&db, companion::sync)
}

/// On a companion: takes in the owner's newer snapshot now.
#[tauri::command]
fn companion_catch_up(db: State<Db>, book: State<chat::BookPath>) -> R<Option<companion::CaughtUp>> {
    swap_book(&db, &book, companion::catch_up)
}

/// On the owner: publishes a last snapshot and becomes a companion.
#[tauri::command]
fn companion_hand_over(db: State<Db>) -> R<companion::Snapshot> {
    with_db(&db, companion::hand_over)
}

/// On a companion, or a fresh install: makes the folder's snapshot this
/// device's book of record.
#[tauri::command]
fn companion_take_over(db: State<Db>, book: State<chat::BookPath>) -> R<companion::CaughtUp> {
    swap_book(&db, &book, companion::take_over)
}

/// The phone's changes that were not applied, waiting on a person.
#[tauri::command]
fn companion_conflicts(db: State<Db>) -> R<Vec<companion::Conflict>> {
    with_db(&db, companion::conflicts)
}

/// Applies a held change over the row as it is now, or drops it.
#[tauri::command]
fn companion_resolve(db: State<Db>, id: String, accept: bool) -> R<()> {
    with_db(&db, |c| companion::resolve(c, &id, accept))
}

/* ------------------------------------------------------------ wifi sync */

/// The book as Wi-Fi sync reaches it: through `with_db` and `swap_book`,
/// the same doors every screen goes through, so cashback is settled and the
/// owner's snapshot published exactly as after any other change.
struct AppHost(tauri::AppHandle);

/// Whether a folder is there, or can be made, and takes a file.
fn writable(dir: &std::path::Path) -> bool {
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(".flow-write-check");
    let ok = std::fs::write(&probe, b"").is_ok();
    let _ = std::fs::remove_file(&probe);
    ok
}

impl wifi::Host for AppHost {
    fn folder(&self) -> R<std::path::PathBuf> {
        let db = self.0.state::<Db>();
        let fallback = self.0.path().app_data_dir().map_err(|e| e.to_string())?.join("wifi-sync");
        with_db(&db, |c| {
            // A folder set earlier may not be there to write to any more: on
            // the iPhone an app's data folder moves when the app is updated,
            // so a path written down by an older build points at nothing.
            // One that can't be written is replaced by this build's own.
            let usable = companion::dir(c)?.is_some_and(|d| writable(&d));
            if !usable {
                std::fs::create_dir_all(&fallback).map_err(|e| e.to_string())?;
                db::set_setting(c, companion::DIR_SETTING, &fallback.to_string_lossy())?;
            }
            companion::dir(c)?.ok_or_else(|| "No shared folder.".into())
        })
    }
    fn role(&self) -> R<companion::Role> {
        with_db(&self.0.state::<Db>(), companion::role)
    }
    fn round(&self) -> R<wifi::Round> {
        let db = self.0.state::<Db>();
        let book = self.0.state::<chat::BookPath>();
        let caught = swap_book(&db, &book, companion::catch_up)?;
        let applied = with_db(&db, companion::sync)?.unwrap_or_default();
        Ok(wifi::Round { applied: applied.applied, held: applied.held, caught_up: caught.map(|c| c.version) })
    }
    fn hand_over(&self) -> R<()> {
        with_db(&self.0.state::<Db>(), companion::hand_over).map(|_| ())
    }
    fn take_over(&self) -> R<()> {
        let db = self.0.state::<Db>();
        let book = self.0.state::<chat::BookPath>();
        swap_book(&db, &book, companion::take_over).map(|_| ())
    }
    fn backup(&self) -> R<()> {
        let dir = self.0.state::<backup::BackupDir>().0.clone();
        with_db(&self.0.state::<Db>(), |c| backup::take(c, &dir).map(|_| ()))
    }
    fn combine(&self, from: &std::path::Path, their_version: u64) -> R<merge::Combined> {
        with_db(&self.0.state::<Db>(), |c| companion::combine(c, from, their_version))
    }
    fn changed(&self) {
        use tauri::Emitter;
        let _ = self.0.emit("book-changed", ());
    }
}

/// Wi-Fi sync as Settings shows it: who this device is paired with, the
/// Mac's address while it listens, and a pairing code while one is open.
#[tauri::command]
fn wifi_status(wifi: State<std::sync::Arc<wifi::Wifi>>) -> R<wifi::Status> {
    Ok(wifi.status())
}

/// On the Mac: opens a pairing window and returns its six digits.
#[tauri::command]
fn wifi_start_pairing(wifi: State<std::sync::Arc<wifi::Wifi>>) -> R<wifi::PairingView> {
    wifi.start_pairing()
}

#[tauri::command]
fn wifi_stop_pairing(wifi: State<std::sync::Arc<wifi::Wifi>>) -> R<()> {
    wifi.stop_pairing();
    Ok(())
}

/// On the phone: Macs running flow on this Wi-Fi.
#[tauri::command]
async fn wifi_browse() -> R<Vec<wifi::Found>> {
    tauri::async_runtime::spawn_blocking(wifi::browse).await.map_err(|e| e.to_string())
}

/// On the phone: pairs with the Mac at `target` using the code it shows.
#[tauri::command]
async fn wifi_pair(wifi: State<'_, std::sync::Arc<wifi::Wifi>>, target: String, code: String) -> R<String> {
    let wifi = wifi.inner().clone();
    tauri::async_runtime::spawn_blocking(move || wifi::pair(&wifi, &target, &code))
        .await
        .map_err(|e| e.to_string())?
}

/// One round with a paired device (the first, when `peer` is left out).
/// The first round with a Mac, when both devices
/// have a book of their own, combines them into one.
#[tauri::command]
async fn wifi_sync(
    app: tauri::AppHandle,
    wifi: State<'_, std::sync::Arc<wifi::Wifi>>,
    peer: Option<String>,
) -> R<wifi::Report> {
    let wifi = wifi.inner().clone();
    tauri::async_runtime::spawn_blocking(move || wifi::sync(&wifi, &AppHost(app), peer.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn wifi_forget(wifi: State<std::sync::Arc<wifi::Wifi>>, id: String) -> R<()> {
    wifi.forget(&id)
}

#[tauri::command]
fn wifi_set_auto(wifi: State<std::sync::Arc<wifi::Wifi>>, on: bool) -> R<()> {
    wifi.set_auto(on)
}

#[tauri::command]
fn list_captures(db: State<Db>) -> R<Vec<Capture>> {
    with_db(&db, capture::pending)
}

/// Everything said out loud that made it into the ledger, newest first.
#[tauri::command]
fn capture_history(db: State<Db>) -> R<Vec<Capture>> {
    with_db(&db, capture::history)
}

/// Everyone this book has paid or been paid by, most seen first — what the
/// merchant field offers as you type.
#[tauri::command]
fn known_merchants(db: State<Db>) -> R<Vec<String>> {
    with_db(&db, |c| capture::known_merchants(c, None))
}

/// Writes one waiting capture into the ledger, with whatever the Inbox
/// filled in for what the resolver could not work out.
#[tauri::command]
fn post_capture(db: State<Db>, id: String, input: TransactionInput) -> R<Transaction> {
    write(&db, "post_capture", serde_json::json!({ "id": id, "input": input }), |c| capture::post(c, &id, input))
}

#[tauri::command]
fn dismiss_capture(db: State<Db>, id: String) -> R<()> {
    write(&db, "dismiss_capture", serde_json::json!({ "id": id }), |c| capture::dismiss(c, &id))
}

/* --------------------------------------------------------------- signals */

/// Reads one email with Claude and links it, asks about it, lets it wait or
/// logs it: the one door for every email adapter. `None` when it has been
/// taken in before. A reading that fails leaves it unread, for the adapter
/// to bring again.
async fn email_ingest(db: &State<'_, Db>, found: &mail::Found) -> R<Option<capture::Ingested>> {
    let kept = with_db(db, |c| {
        let Some(id) = signals::save_email(c, &found.email)? else { return Ok(None) };
        Ok(Some((id, capture_ai::context(c)?)))
    })?;
    let Some((id, ctx)) = kept else { return Ok(None) };
    let words = found.email.words();
    let reading = capture_ai::read(&ctx, capture_ai::MODEL, Some(&words), found.invoice.as_ref(), usage::EMAIL).await?;
    with_db(db, |c| signals::file_email(c, &id, &reading)).map(Some)
}

/// The mailboxes this device reads, and whose emails it looks for.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct MailStatus {
    accounts: Vec<mail::Account>,
    senders: Vec<String>,
    /// Whether this device is the one that reads mail: the book's holder.
    here: bool,
}

#[tauri::command]
fn mail_status(db: State<Db>) -> R<MailStatus> {
    with_db(&db, |c| {
        Ok(MailStatus {
            accounts: mail::accounts(c)?,
            senders: mail::senders(c)?,
            here: companion::queue(c)?.is_none(),
        })
    })
}

/// Signs in to a mailbox and, only if that works, keeps it.
#[tauri::command]
async fn mail_add(db: State<'_, Db>, provider: mail::Provider, address: String, password: String) -> R<()> {
    with_db(&db, |c| match companion::queue(c)? {
        Some(_) => Err("Email is read on your iPhone, which holds the book. Add it there.".into()),
        None => Ok(()),
    })?;
    let address = address.trim().to_lowercase();
    if !address.contains('@') {
        return Err("Type the whole email address.".into());
    }
    let password = mail::tidy_password(&password);
    let mut session = mail::connect(provider, &address, &password).await?;
    let _ = session.logout().await;
    mail::save_password(&address, &password)?;
    with_db(&db, |c| mail::add(c, provider, &address))
}

#[tauri::command]
fn mail_remove(db: State<Db>, address: String) -> R<()> {
    mail::forget_password(&address)?;
    with_db(&db, |c| mail::remove(c, &address))
}

#[tauri::command]
fn mail_set_senders(db: State<Db>, senders: Vec<String>) -> R<()> {
    let value = mail::tidy_senders(&senders.join("\n")).join("\n");
    write(&db, "set_setting", serde_json::json!({ "key": mail::SENDERS_SETTING, "value": value }), |c| {
        db::set_setting(c, mail::SENDERS_SETTING, &value)
    })
}

/// Who seems to send receipts, across every mailbox here.
#[tauri::command]
async fn mail_suggest(db: State<'_, Db>) -> R<Vec<mail::Suggestion>> {
    let (accounts, have) = with_db(&db, |c| Ok((mail::accounts(c)?, mail::senders(c)?)))?;
    let mut all: Vec<mail::Suggestion> = Vec::new();
    for a in &accounts {
        for s in mail::suggest(a).await? {
            match all.iter_mut().find(|x| x.address == s.address) {
                Some(x) => x.count += s.count,
                None => all.push(s),
            }
        }
    }
    all.retain(|s| !have.contains(&s.address));
    all.sort_by(|a, b| b.count.cmp(&a.count));
    Ok(all)
}

/// What one look through the mailboxes came to.
#[derive(Debug, Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct MailChecked {
    read: usize,
    /// Joined to an entry or logged as one.
    filed: usize,
    /// Waiting in the Inbox for a person.
    asking: usize,
    problems: Vec<String>,
}

static MAIL_BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Looks through every mailbox for new emails from the senders listed, and
/// takes each one in. One mailbox failing doesn't stop the others.
#[tauri::command]
async fn mail_check(db: State<'_, Db>) -> R<MailChecked> {
    use std::sync::atomic::Ordering;
    let mut done = MailChecked::default();
    let (accounts, senders, here) =
        with_db(&db, |c| Ok((mail::accounts(c)?, mail::senders(c)?, companion::queue(c)?.is_none())))?;
    if !here || accounts.is_empty() || senders.is_empty() || MAIL_BUSY.swap(true, Ordering::SeqCst) {
        return Ok(done);
    }
    struct Free;
    impl Drop for Free {
        fn drop(&mut self) {
            MAIL_BUSY.store(false, Ordering::SeqCst);
        }
    }
    let _free = Free;
    for a in &accounts {
        let room = mail::PER_CHECK.saturating_sub(done.read);
        if room == 0 {
            break;
        }
        let looked = mail::look(a, &senders, room, |id| with_db(&db, |c| mail::known(c, id))).await;
        let mut problem = None;
        match looked {
            Ok(found) => {
                // One email Claude can't read mustn't hold up the rest. Two in
                // a row is Claude out of reach, and the next would fail too.
                let mut failed = 0;
                for f in &found {
                    match email_ingest(&db, f).await {
                        Ok(Some(i)) => {
                            failed = 0;
                            done.read += 1;
                            match (i.status.as_str(), i.transaction_id.is_some()) {
                                ("posted", true) => done.filed += 1,
                                ("pending", _) => {
                                    let shown = with_db(&db, |c| Ok(capture::pending(c)?.iter().any(|c| c.id == i.id)))?;
                                    done.asking += shown as usize;
                                }
                                _ => {}
                            }
                        }
                        Ok(None) => {}
                        Err(e) => {
                            problem = Some(e);
                            failed += 1;
                            if failed == 2 {
                                break;
                            }
                        }
                    }
                }
            }
            Err(e) => problem = Some(e),
        }
        if let Some(e) = &problem {
            done.problems.push(format!("{}: {e}", a.address));
        }
        with_db(&db, |c| mail::checked(c, &a.address, problem))?;
    }
    Ok(done)
}

/// Every account of one payment, for its page.
#[tauri::command]
fn signal_sources(db: State<Db>, id: String) -> R<Vec<signals::Source>> {
    with_db(&db, |c| signals::sources(c, &id))
}

#[tauri::command]
fn signal_link(db: State<Db>, id: String, transaction_id: String) -> R<()> {
    write(&db, "signal_link", serde_json::json!({ "id": id, "transactionId": transaction_id }), |c| {
        signals::link(c, &id, &transaction_id)
    })
}

#[tauri::command]
fn signal_unlink(db: State<Db>, id: String) -> R<()> {
    write(&db, "signal_unlink", serde_json::json!({ "id": id }), |c| signals::unlink(c, &id))
}

#[tauri::command]
fn signal_apart(db: State<Db>, id: String) -> R<()> {
    write(&db, "signal_apart", serde_json::json!({ "id": id }), |c| signals::apart(c, &id))
}

#[tauri::command]
fn signal_take(db: State<Db>, id: String, field: String) -> R<()> {
    write(&db, "signal_take", serde_json::json!({ "id": id, "field": field }), |c| signals::take(c, &id, &field))
}

/// What matching would make of everything captured so far. Changes nothing.
#[tauri::command]
fn signal_dry_run(db: State<Db>) -> R<signals::DryRun> {
    with_db(&db, signals::dry_run)
}

/// Where the drop file and the word list live, so Settings can say so.
#[tauri::command]
fn capture_paths(db: State<Db>) -> R<(String, String)> {
    with_db(&db, |c| {
        Ok((
            capture::inbox_path(c).to_string_lossy().into_owned(),
            capture::book_text_path(c).to_string_lossy().into_owned(),
        ))
    })
}

/* ------------------------------------------------------- planned payments */

/// Every plan, with what the ledger says about each: when it next falls due,
/// what it has actually been costing, and whether anything has been missed.
#[tauri::command]
fn list_plans(db: State<Db>) -> R<Vec<Plan>> {
    with_db(&db, plans::list_plans)
}

#[tauri::command]
fn save_plan(db: State<Db>, input: PlanInput) -> R<Plan> {
    write(&db, "save_plan", serde_json::json!({ "input": input }), |c| plans::save_plan(c, input))
}

#[tauri::command]
fn delete_plan(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_plan", serde_json::json!({ "id": id }), |c| plans::delete_plan(c, &id))
}

#[tauri::command]
fn set_plan_archived(db: State<Db>, id: String, archived: bool) -> R<()> {
    write(&db, "set_plan_archived", serde_json::json!({ "id": id, "archived": archived }), |c| plans::set_plan_archived(c, &id, archived))
}

/// Lets the cycle now due go by unpaid — a waived bill, a month off.
#[tauri::command]
fn skip_plan(db: State<Db>, id: String) -> R<Plan> {
    write(&db, "skip_plan", serde_json::json!({ "id": id }), |c| plans::skip_plan(c, &id))
}

/// Writes the posting this cycle was reviewed into and points the plan at it.
#[tauri::command]
fn pay_plan(db: State<Db>, id: String, input: TransactionInput) -> R<Transaction> {
    write(&db, "pay_plan", serde_json::json!({ "id": id, "input": input }), |c| plans::pay_plan(c, &id, input))
}

/// Every turn of every live plan between two dates, paid ones included.
#[tauri::command]
fn plan_calendar(db: State<Db>, from: String, to: String) -> R<Vec<PlanOccurrence>> {
    with_db(&db, |c| plans::plan_calendar(c, &from, &to))
}

/// The whole life of one plan, oldest cycle first — paid, let go and missed
/// alike. The holes are the interesting part, so they come back too.
#[tauri::command]
fn plan_timeline(db: State<Db>, id: String) -> R<Vec<PlanOccurrence>> {
    with_db(&db, |c| plans::plan_timeline(c, &id))
}

/// Says these postings belong to this plan. Nothing counts for a plan until
/// it does — a plan never claims a payment on its own.
#[tauri::command]
fn link_plan_postings(db: State<Db>, plan_id: String, ids: Vec<String>) -> R<i64> {
    write(&db, "link_plan_postings", serde_json::json!({ "planId": plan_id, "ids": ids }), |c| plans::link_postings(c, &plan_id, &ids))
}

/// Takes a posting back off a plan. The posting itself is untouched.
#[tauri::command]
fn unlink_plan_posting(db: State<Db>, plan_id: String, transaction_id: String) -> R<()> {
    write(&db, "unlink_plan_posting", serde_json::json!({ "planId": plan_id, "transactionId": transaction_id }), |c| plans::unlink_posting(c, &plan_id, &transaction_id))
}

/// Which plan each of these postings already backs, keyed by posting id.
#[tauri::command]
fn plans_of_postings(
    db: State<Db>,
    ids: Vec<String>,
) -> R<std::collections::HashMap<String, String>> {
    with_db(&db, |c| plans::plans_of_postings(c, &ids))
}

#[tauri::command]
fn list_debts(db: State<Db>) -> R<Vec<Debt>> {
    with_db(&db, db::list_debts)
}

#[tauri::command]
fn save_debt(db: State<Db>, input: DebtInput) -> R<()> {
    write(&db, "save_debt", serde_json::json!({ "input": input }), |c| db::save_debt(c, input))
}

/// The postings one debt is made of.
#[tauri::command]
fn debt_entries(db: State<Db>, id: String) -> R<Vec<Transaction>> {
    with_db(&db, |c| db::debt_entries(c, &id))
}

#[tauri::command]
fn delete_debt(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_debt", serde_json::json!({ "id": id }), |c| db::delete_debt(c, &id))
}

#[tauri::command]
fn save_debt_payment(db: State<Db>, input: DebtPaymentInput) -> R<()> {
    write(&db, "save_debt_payment", serde_json::json!({ "input": input }), |c| db::save_debt_payment(c, input))
}

#[tauri::command]
fn delete_debt_payment(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_debt_payment", serde_json::json!({ "id": id }), |c| db::delete_debt_payment(c, &id))
}

/// One repayment laid over everything a person owes, oldest first.
#[tauri::command]
fn save_person_repayment(db: State<Db>, input: PersonRepaymentInput) -> R<String> {
    write(&db, "save_person_repayment", serde_json::json!({ "input": input }), |c| db::save_person_repayment(c, input))
}

#[tauri::command]
fn delete_person_repayment(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_person_repayment", serde_json::json!({ "id": id }), |c| db::delete_person_repayment(c, &id))
}

/// More handed over against a debt already open.
#[tauri::command]
fn save_debt_addition(db: State<Db>, input: DebtAdditionInput) -> R<()> {
    write(&db, "save_debt_addition", serde_json::json!({ "input": input }), |c| db::save_debt_addition(c, input))
}

#[tauri::command]
fn delete_debt_addition(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_debt_addition", serde_json::json!({ "id": id }), |c| db::delete_debt_addition(c, &id))
}

#[tauri::command]
fn list_holdings(db: State<Db>) -> R<Vec<Holding>> {
    with_db(&db, db::list_holdings)
}

#[tauri::command]
fn save_holding(db: State<Db>, input: HoldingInput) -> R<()> {
    write(&db, "save_holding", serde_json::json!({ "input": input }), |c| db::save_holding(c, input))
}

#[tauri::command]
fn delete_holding(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_holding", serde_json::json!({ "id": id }), |c| db::delete_holding(c, &id))
}

#[tauri::command]
fn save_investment_lot(db: State<Db>, input: InvestmentLotInput) -> R<()> {
    write(&db, "save_investment_lot", serde_json::json!({ "input": input }), |c| db::save_investment_lot(c, input))
}

#[tauri::command]
fn delete_investment_lot(db: State<Db>, id: String) -> R<()> {
    write(&db, "delete_investment_lot", serde_json::json!({ "id": id }), |c| db::delete_investment_lot(c, &id))
}

/// Fetches prices for whatever is held and caches them.
///
/// The lock is taken twice around the network call rather than held across
/// it: a `MutexGuard` is not `Send`, so keeping one over an `await` would not
/// compile, and holding it would freeze every other command besides.
#[tauri::command]
async fn refresh_prices(db: State<'_, Db>) -> R<()> {
    let (want_gold, schemes, backfill_gold, backfill_schemes) = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let (want_gold, schemes) = db::price_keys_needed(&conn)?;
        let (backfill_gold, backfill_schemes) = db::price_backfill_needed(&conn)?;
        (want_gold, schemes, backfill_gold, backfill_schemes)
    };
    let fetched =
        prices::fetch(want_gold, &schemes, backfill_gold, &backfill_schemes).await?;
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    for series in &fetched.history {
        db::store_history(&conn, &series.key, &series.points)?;
    }
    db::store_prices(&conn, &fetched.quotes)
}

/// One holding's price line, for its own page. `days` bounds the window;
/// leaving it off asks for everything on file.
#[tauri::command]
fn holding_series(db: State<Db>, id: String, days: Option<i64>) -> R<Vec<PricePoint>> {
    with_db(&db, |c| db::holding_series(c, &id, days))
}

/// Every holding's line at once, keyed by holding id — one call behind a
/// screen full of sparklines.
#[tauri::command]
fn holding_series_all(
    db: State<Db>,
    days: Option<i64>,
) -> R<std::collections::HashMap<String, Vec<PricePoint>>> {
    with_db(&db, |c| db::holding_series_all(c, days))
}

/// What one holding of yours has been worth, day by day — the units you held
/// at each day's price, rather than the scheme's own NAV line.
#[tauri::command]
fn holding_value_series(db: State<Db>, id: String, days: Option<i64>) -> R<Vec<ValuePoint>> {
    with_db(&db, |c| db::holding_value_series(c, &id, days))
}

/// The same, for every holding at once.
#[tauri::command]
fn holding_value_series_all(
    db: State<Db>,
    days: Option<i64>,
) -> R<std::collections::HashMap<String, Vec<ValuePoint>>> {
    with_db(&db, |c| db::holding_value_series_all(c, days))
}

/// What the gold in the book has been worth, day by day.
#[tauri::command]
fn gold_value_series(
    db: State<Db>,
    days: Option<i64>,
    purity_e4: Option<i64>,
) -> R<Vec<ValuePoint>> {
    with_db(&db, |c| db::gold_value_series(c, days, purity_e4))
}

/// What a gram of gold has gone for, day by day, at the fineness asked for —
/// the market behind every piece, rather than what any one locker holds.
#[tauri::command]
fn gold_rate_series(
    db: State<Db>,
    days: Option<i64>,
    purity_e4: Option<i64>,
) -> R<Vec<PricePoint>> {
    with_db(&db, |c| db::gold_rate_series(c, days, purity_e4))
}

/// What everything in the book has been worth, day by day, as one line.
#[tauri::command]
fn portfolio_value_series(db: State<Db>, days: Option<i64>) -> R<Vec<ValuePoint>> {
    with_db(&db, |c| db::portfolio_value_series(c, days))
}

/// The same, for one sleeve of it: funds, gold or deposits.
#[tauri::command]
fn sleeve_value_series(
    db: State<Db>,
    days: Option<i64>,
    sleeve: String,
) -> R<Vec<ValuePoint>> {
    with_db(&db, |c| db::sleeve_value_series(c, days, Some(&sleeve)))
}

#[tauri::command]
async fn search_schemes(query: String) -> R<Vec<Scheme>> {
    prices::search_schemes(&query).await
}

#[tauri::command]
fn overview(db: State<Db>, month: String, span: Option<u32>) -> R<Overview> {
    with_db(&db, |c| db::overview(c, &month, span.unwrap_or(1)))
}

#[tauri::command]
fn get_setting(db: State<Db>, key: String) -> R<Option<String>> {
    with_db(&db, |c| db::setting(c, &key))
}

#[tauri::command]
fn list_settings(db: State<Db>) -> R<std::collections::HashMap<String, String>> {
    with_db(&db, db::settings)
}

#[tauri::command]
fn set_setting(db: State<Db>, key: String, value: String) -> R<()> {
    if dev::reaches_out(&key) {
        return Err("This is flow dev, which stays apart from your real book.".into());
    }
    // What is about this device (its role, its folder) stays here; anything
    // about the book goes to the device that holds it too.
    if db::is_device_setting(&key) {
        return with_db(&db, |c| db::set_setting(c, &key, &value));
    }
    write(&db, "set_setting", serde_json::json!({ "key": key, "value": value }), |c| db::set_setting(c, &key, &value))
}

/// Whether this is flow dev, for the page to say so.
#[tauri::command]
fn is_dev() -> bool {
    dev::on()
}

/// Writes the whole book to a file of the user's choosing.
#[tauri::command]
fn export_book(db: State<Db>, to: String) -> R<String> {
    let path = picked_path(&to);
    with_db(&db, |c| db::export_book(c, &path))?;
    Ok(to)
}

/// A path from the file dialog, as the filesystem knows it.
///
/// On the Mac the dialog hands back a plain path. On iOS it hands back a
/// `file://` URL (percent-encoded, so a space is `%20`) to the copy it made in
/// the app's own tmp folder; read as a path that names nothing, and the import
/// said the file "is not there any more".
fn picked_path(picked: &str) -> std::path::PathBuf {
    picked
        .starts_with("file://")
        .then(|| tauri::Url::parse(picked).ok()?.to_file_path().ok())
        .flatten()
        .unwrap_or_else(|| std::path::PathBuf::from(picked))
}

/// Reads one back over this book, keeping a copy of what was here beside it.
///
/// "Beside it" means beside the book being replaced, not beside the file
/// being read. A picked file is somewhere we were handed rather than
/// somewhere we own — on iOS it arrives as a security-scoped URL into another
/// app's storage, which generally cannot be written next to at all, and even
/// on the Mac it may be a read-only volume or a download folder that gets
/// swept. The book's own directory is ours on every platform, and it is where
/// somebody looking for what they just overwrote would think to look.
#[tauri::command]
fn import_book(db: State<Db>, from: String) -> R<String> {
    read_in(&db, picked_path(&from))
}

/// Reads `source` over the book, keeping what was here beside it, and says
/// where that copy went. What "Read one in" and restoring a daily copy share.
fn read_in(db: &State<Db>, source: std::path::PathBuf) -> R<String> {
    let name = format!(
        "midas-replaced-{}.sqlite3",
        chrono::Local::now().format("%Y%m%d-%H%M%S")
    );
    let backup = with_db(db, |c| {
        companion::refuse_on_companion(c, "Reading a book in")?;
        // The live connection knows where it was opened from; falling back on
        // the source's own directory keeps the old behaviour for the case
        // where it somehow does not.
        let beside = c.path().map(std::path::PathBuf::from).unwrap_or(source.clone());
        let backup = beside.with_file_name(&name);
        db::import_book(c, &source, &backup)?;
        let _ = capture::write_book(c);
        Ok(backup)
    })?;
    Ok(backup.to_string_lossy().into_owned())
}

/* ---------------------------------------------------------- daily backups */

/// The daily copies on this device, newest first, and where they are kept.
#[tauri::command]
fn backup_status(dir: State<backup::BackupDir>) -> backup::Status {
    backup::status(&dir.0)
}

/// Takes today's copy if it has not been taken yet. The page asks on coming
/// back to the front, which is when a midnight slept through is noticed.
#[tauri::command]
fn backup_if_due(app: tauri::AppHandle) -> R<Option<backup::Backup>> {
    backup::run_if_due(&app)
}

/// Takes a copy now, whatever the day already has.
#[tauri::command]
fn backup_now(db: State<Db>, dir: State<backup::BackupDir>) -> R<backup::Backup> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    backup::take(&conn, &dir.0)
}

/// Reads one of the daily copies back over the book, as "Read one in" does.
#[tauri::command]
fn restore_backup(db: State<Db>, dir: State<backup::BackupDir>, name: String) -> R<String> {
    let source = backup::path_of(&dir.0, &name)?;
    read_in(&db, source)
}

#[tauri::command]
fn reset_all(db: State<Db>) -> R<()> {
    with_db(&db, |c| {
        companion::refuse_on_companion(c, "A clean start")?;
        db::reset(c)?;
        // Conversations are about the book that was there; they go with it.
        chat::clear_chats(c)?;
        let _ = capture::write_book(c);
        Ok(())
    })
}

/// Where the book lives.
///
/// On the phone, the App Group container when the native shell found one
/// (`FLOW_BOOK_DIR`, set in `main.mm`): the share extension, the widgets and
/// the Log transaction intent open the book from there, and they can't see
/// the app's own data folder. Everywhere else, and until the App Group is
/// signed in, the app's data folder as before. A book already in the data
/// folder is copied across the first time the group folder appears.
fn book_path(app_data: std::path::PathBuf) -> std::io::Result<std::path::PathBuf> {
    std::fs::create_dir_all(&app_data)?;
    let legacy = app_data.join("midas.sqlite3");
    let Some(group) = std::env::var_os("FLOW_BOOK_DIR").map(std::path::PathBuf::from) else {
        return Ok(legacy);
    };
    std::fs::create_dir_all(&group)?;
    let book = group.join("midas.sqlite3");
    if !book.exists() && legacy.exists() {
        // Folded into one file first, so the copy holds everything.
        let old = db::open(&legacy).map_err(std::io::Error::other)?;
        old.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);").map_err(std::io::Error::other)?;
        drop(old);
        std::fs::copy(&legacy, &book)?;
    }
    Ok(book)
}

/// iOS 26 lays a blur over whatever scrolls under the status bar and the
/// home indicator, tinted from the webview rather than from the page — so a
/// screen in any theme wore a band of navy at the top. The page already keeps
/// its own content clear of both, so the effect has nothing to do but tint.
/// Older iOS has no such effect and nothing to hide.
///
/// The web view's own scroll view is also told not to bounce, here, while
/// it is in hand.
#[cfg(target_os = "ios")]
fn hide_edge_blur(app: &tauri::App) {
    let Some(window) = app.get_webview_window("main") else { return };
    let _ = window.with_webview(|webview| unsafe {
        use objc2::{msg_send, runtime::AnyObject, sel};
        let Some(web) = (webview.inner() as *mut AnyObject).as_ref() else { return };
        let scroll: *mut AnyObject = msg_send![web, scrollView];
        let Some(scroll) = scroll.as_ref() else { return };
        // The page never scrolls as a whole: every screen scrolls inside a
        // pane of its own. The web view's own scroll view still rubber-banded
        // when dragged, so a page with nothing to scroll moved anyway.
        let _: () = msg_send![scroll, setBounces: false];
        let _: () = msg_send![scroll, setAlwaysBounceVertical: false];
        for edge in [sel!(topEdgeEffect), sel!(bottomEdgeEffect)] {
            let has: bool = msg_send![scroll, respondsToSelector: edge];
            if !has {
                continue;
            }
            let effect: *mut AnyObject = msg_send![scroll, performSelector: edge];
            if let Some(effect) = effect.as_ref() {
                let _: () = msg_send![effect, setHidden: true];
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // Picking where a copy of the book goes, and which one to read back.
        .plugin(tauri_plugin_dialog::init())
        // The phone's tab bar, drawn by UIKit so iOS can make it glass.
        // Registers nothing off iOS, where the page draws its own.
        .plugin(tauri_plugin_native_tabs::init())
        .setup(|app| {
            dev::begin(&app.config().identifier);
            let book = book_path(app.path().app_data_dir()?)?;
            let conn = db::open(&book).map_err(std::io::Error::other)?;
            if dev::on() {
                dev::cut_off(&conn, &app.path().app_data_dir()?).map_err(std::io::Error::other)?;
                println!("flow dev, on {}", book.display());
            }
            // A companion starts from the owner's latest snapshot.
            let conn = match companion::catch_up(conn, &book) {
                Ok((conn, _)) => conn,
                Err(e) => {
                    eprintln!("the owner's snapshot could not be taken in: {e}");
                    db::open(&book).map_err(std::io::Error::other)?
                }
            };
            // Cycles that closed while the app was shut are credited now.
            cashback::settle(&conn).map_err(std::io::Error::other)?;

            // A brand-new book gets sample data once, so the first launch has
            // something to show. Wiping from Settings sets the flag and sticks.
            let seeded = db::setting(&conn, "seeded").map_err(std::io::Error::other)?;
            // Not on the phone: its book arrives from the Mac with a hand-over,
            // and thirteen months of sample data would only be in the way.
            if !cfg!(target_os = "ios")
                && seeded.is_none()
                && !db::has_any_data(&conn).map_err(std::io::Error::other)?
            {
                demo::seed(&conn).map_err(std::io::Error::other)?;
                db::set_setting(&conn, "seeded", "1").map_err(std::io::Error::other)?;
            }

            // The phone reads this book's accounts and categories out of a
            // file beside the drop. Written at launch as well as on every
            // change, so a fresh install has one before the first sentence.
            let _ = capture::write_book(&conn);

            app.manage(Db(Mutex::new(conn)));
            app.manage(chat::BookPath(book));
            // Daily copies: today's is taken now if it is missing, then
            // checked for every minute the app stays open.
            app.manage(backup::BackupDir(app.path().app_data_dir()?.join("backups")));
            backup::start(app.handle().clone());

            // Wi-Fi sync. The Mac listens for the phone for as long as the
            // app is open; the phone never listens, it only calls.
            let wifi = std::sync::Arc::new(wifi::Wifi::open(
                app.path().app_data_dir()?.join(wifi::STORE_FILE),
                wifi::device_name(),
            ));
            app.manage(wifi.clone());
            // Never in dev: the iPhone would find two Macs, one of them a copy.
            #[cfg(desktop)]
            if !dev::on() {
                if let Err(e) = wifi::listen(wifi, std::sync::Arc::new(AppHost(app.handle().clone()))) {
                    eprintln!("wifi sync could not listen: {e}");
                }
            }
            #[cfg(target_os = "ios")]
            hide_edge_blur(app);
            // The book is open: Back Tap's screenshot can be read into the
            // Dynamic Island now (island.rs).
            island::ready(app.handle());
            usage::ready(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            shared_list,
            shared_log_file,
            file_preview,
            take_open_url,
            is_dev,
            log_error,
            shared_claim,
            shared_done,
            list_accounts,
            save_account,
            set_account_archived,
            delete_account,
            reorder_accounts,
            list_categories,
            save_category,
            reorder_categories,
            category_usage,
            reassign_category,
            delete_category,
            list_transactions,
            transaction_summary,
            transaction,
            save_transaction,
            delete_transaction,
            update_transactions,
            delete_transactions,
            overview,
            cards,
            card_terms,
            cashback_quote,
            save_card_term,
            delete_card_term,
            tax_year,
            tax_years,
            tax_map,
            set_tax_tag,
            tax_export,
            parse_statement,
            preview_statement_import,
            commit_statement_import,
            ai_status,
            ai_save_key,
            ai_forget_key,
            claude_usage,
            ai_test,
            ai_read_statements,
            ai_chat,
            ai_chat_stop,
            chat_list,
            chat_load,
            chat_save,
            chat_delete,
            chat_rename,
            list_labels,
            label_transactions,
            save_label,
            delete_label,
            list_people,
            save_person,
            save_people,
            delete_person,
            list_folders,
            save_folder,
            delete_folder,
            add_to_folder,
            remove_from_folder,
            confirm_triage,
            sync_captures,
            capture_ingest,
            companion_status,
            companion_sync,
            companion_catch_up,
            companion_hand_over,
            companion_take_over,
            companion_conflicts,
            companion_resolve,
            wifi_status,
            wifi_start_pairing,
            wifi_stop_pairing,
            wifi_browse,
            wifi_pair,
            wifi_sync,
            wifi_forget,
            wifi_set_auto,
            list_captures,
            capture_history,
            known_merchants,
            post_capture,
            dismiss_capture,
            mail_status,
            mail_add,
            mail_remove,
            mail_set_senders,
            mail_suggest,
            mail_check,
            signal_sources,
            signal_link,
            signal_unlink,
            signal_apart,
            signal_take,
            signal_dry_run,
            capture_paths,
            list_templates,
            save_template,
            delete_template,
            use_template,
            list_plans,
            save_plan,
            delete_plan,
            set_plan_archived,
            skip_plan,
            pay_plan,
            plan_calendar,
            plan_timeline,
            link_plan_postings,
            unlink_plan_posting,
            plans_of_postings,
            list_debts,
            save_debt,
            delete_debt,
            debt_entries,
            save_debt_payment,
            delete_debt_payment,
            save_person_repayment,
            delete_person_repayment,
            save_debt_addition,
            delete_debt_addition,
            list_holdings,
            save_holding,
            delete_holding,
            save_investment_lot,
            delete_investment_lot,
            refresh_prices,
            holding_series,
            holding_value_series,
            holding_value_series_all,
            holding_series_all,
            gold_value_series,
            gold_rate_series,
            portfolio_value_series,
            sleeve_value_series,
            search_schemes,
            get_setting,
            list_settings,
            set_setting,
            export_book,
            import_book,
            backup_status,
            backup_if_due,
            backup_now,
            restore_backup,
            reset_all,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            // A `flowapp://` link (the Lock Screen's Log an expense): kept
            // for a page still loading, and told to one already up.
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = &_event {
                use tauri::Emitter;
                for url in urls {
                    if url.scheme() == "flowapp" {
                        *OPENED.lock().unwrap() = Some(url.to_string());
                        let _ = _app.emit("open-url", url.to_string());
                    }
                }
            }
        });
}

/// An error the page couldn't recover from, kept in `errors.log` in the
/// app's data folder (the newest 200 KB), so a crash that can't be made to
/// happen on demand can still be read afterwards.
#[tauri::command]
fn log_error(app: tauri::AppHandle, text: String) {
    let Ok(dir) = app.path().app_data_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("errors.log");
    // Also on stdout, which a console attached from a Mac (`devicectl
    // device process launch --console`) shows as it happens.
    println!("[flow error] {}", text.trim());
    let mut log = std::fs::read_to_string(&path).unwrap_or_default();
    log.push_str(&format!("--- {}\n{}\n", chrono::Local::now().to_rfc3339(), text.trim()));
    const KEEP: usize = 200 * 1024;
    if log.len() > KEEP {
        let cut = log.len() - KEEP;
        let cut = (cut..log.len()).find(|&i| log.is_char_boundary(i)).unwrap_or(log.len());
        log = log[cut..].to_string();
    }
    let _ = std::fs::write(&path, log);
}

/// The last `flowapp://` link the app was opened with, until the page has
/// taken it (`take_open_url`): one that launched the app arrives before the
/// page is listening.
static OPENED: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// Where the app was asked to open to, taken once: a `flowapp://` link it
/// was opened with, or the note the Lock Screen's control leaves in the App
/// Group (`<group>/Siri/open.json`) before opening the app, which also
/// covers a cold launch, when the link arrives before anyone is listening.
/// A note more than a minute old is stale and only cleared.
#[tauri::command]
fn take_open_url() -> Option<String> {
    let link = OPENED.lock().unwrap().take();
    let note = capture::siri_dir().map(|d| d.join("open.json")).and_then(|path| {
        let raw = std::fs::read_to_string(&path).ok()?;
        let _ = std::fs::remove_file(&path);
        let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
        let at = v["at"].as_f64()?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .ok()?
            .as_secs_f64();
        (now - at < 60.0).then(|| v["to"].as_str().map(|t| format!("flowapp://{t}")))?
    });
    link.or(note)
}

#[cfg(test)]
mod picked_path_tests {
    use super::picked_path;
    use std::path::PathBuf;

    #[test]
    fn an_ios_file_url_becomes_its_path() {
        assert_eq!(
            picked_path("file:///private/var/mobile/tmp/com.mohanraj.midas-Inbox/midas%202026.sqlite3"),
            PathBuf::from("/private/var/mobile/tmp/com.mohanraj.midas-Inbox/midas 2026.sqlite3"),
        );
    }

    #[test]
    fn a_plain_path_is_left_alone() {
        assert_eq!(
            picked_path("/Users/me/midas 2026.sqlite3"),
            PathBuf::from("/Users/me/midas 2026.sqlite3"),
        );
    }
}
