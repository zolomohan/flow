//! What Claude costs: the tokens of every request flow makes, and what they
//! came to at Anthropic's prices.
//!
//! Each reply from the API says what it used. A `Meter` reads that as the
//! reply comes in and writes it down when the request is over, however it
//! ended: answered, stopped by the person, or cut off. The cost is worked
//! out then and kept, so a later change of price doesn't rewrite what was
//! already spent.
//!
//! The rows are in the book, so the iPhone and the Macs that share it add up
//! to one figure. A companion sends its own across like any other change.
//!
//! What this is not is the bill. It covers the requests flow makes from this
//! version on, at list prices; the Claude Console has the account's own.

use std::collections::{BTreeMap, HashMap};
use std::sync::OnceLock;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::Manager;

use crate::companion;
use crate::db::{self, oops, Result};

pub const TABLE: &str = "claude_usage";

/// What a request was for.
pub const ASK: &str = "ask";
pub const STATEMENT: &str = "statement";
/// Typed in the Inbox, or sent by the share sheet.
pub const CAPTURE: &str = "capture";
/// Read for the Dynamic Island: said out loud, or Back Tap's screenshot.
pub const ISLAND: &str = "island";
pub const EMAIL: &str = "email";

// ----------------------------------------------------------------- prices

/// Billionths of a dollar for one token. $1 per million tokens is 1,000.
struct Price {
    input: i64,
    cache_write: i64,
    cache_read: i64,
    output: i64,
}

/// Anthropic's list prices, from platform.claude.com/docs/en/about-claude/pricing
/// as of 23 December 2026. Cache writes are the five-minute kind, the only
/// one flow asks for. `None` for a model that isn't here: better no figure
/// than a wrong one.
///
/// The older models are here because a declined request can be answered by one.
fn price(model: &str, prompt: i64) -> Option<Price> {
    let p = |input, cache_write, cache_read, output| Some(Price { input, cache_write, cache_read, output });
    match undated(model) {
        // The one model priced by the length of its prompt, cached part and all.
        "claude-haiku-5-5" if prompt > 100_000 => p(500, 625, 50, 2_500),
        "claude-haiku-5-5" => p(100, 125, 10, 500),
        "claude-haiku-4-5" => p(1_000, 1_250, 100, 5_000),
        "claude-sonnet-5-6" | "claude-sonnet-5-5" => p(2_000, 2_500, 100, 10_000),
        "claude-sonnet-5" => p(2_000, 2_500, 200, 10_000),
        "claude-sonnet-4-6" => p(3_000, 3_750, 300, 15_000),
        "claude-opus-5-6" | "claude-opus-5-5" => p(4_000, 5_000, 200, 20_000),
        "claude-opus-5" | "claude-opus-4-8" | "claude-opus-4-7" | "claude-opus-4-6" | "claude-opus-4-5" => {
            p(5_000, 6_250, 500, 25_000)
        }
        "claude-fable-5-2" => p(8_000, 10_000, 200, 40_000),
        "claude-fable-5-1" => p(10_000, 12_500, 250, 50_000),
        "claude-fable-5" => p(10_000, 12_500, 1_000, 50_000),
        _ => None,
    }
}

/// `claude-haiku-4-5-20251001` is `claude-haiku-4-5`.
fn undated(model: &str) -> &str {
    match model.rsplit_once('-') {
        Some((name, date)) if date.len() == 8 && date.bytes().all(|b| b.is_ascii_digit()) => name,
        _ => model,
    }
}

// ---------------------------------------------------------------- entries

/// One attempt by one model. A request that was declined and answered by
/// another model is two of these, each at its own model's price.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub at: String,
    pub source: String,
    pub model: String,
    /// Tokens sent that were neither read from the cache nor written to it.
    pub input: i64,
    pub cache_write: i64,
    pub cache_read: i64,
    pub output: i64,
    /// Billionths of a dollar. `None` when the model's price isn't known.
    pub cost: Option<i64>,
    /// The request ended before the API said what it came to, so this is
    /// less than was used.
    pub partial: bool,
}

impl Entry {
    fn priced(&self) -> Option<i64> {
        let p = price(&self.model, self.input + self.cache_write + self.cache_read)?;
        Some(
            self.input * p.input
                + self.cache_write * p.cache_write
                + self.cache_read * p.cache_read
                + self.output * p.output,
        )
    }
}

/// Reads what one request used out of its reply, and writes it down when it
/// is dropped, which is however the request ends.
pub struct Meter {
    source: &'static str,
    model: String,
    /// The API's `usage`, the later word over the earlier.
    usage: Map<String, Value>,
    /// Models that declined, and the category each gave.
    declined: HashMap<String, Option<String>>,
    finished: bool,
}

impl Meter {
    pub fn new(source: &'static str, model: &str) -> Self {
        Meter {
            source,
            model: model.into(),
            usage: Map::new(),
            declined: HashMap::new(),
            finished: false,
        }
    }

    /// One server-sent event of a streamed reply.
    pub fn feed(&mut self, event: &str) {
        // Nearly every event is a few words of the answer.
        if !["message_start", "message_delta", "\"fallback\""].iter().any(|w| event.contains(w)) {
            return;
        }
        let data: String = event.lines().filter_map(|l| l.strip_prefix("data:")).collect();
        let Ok(v) = serde_json::from_str::<Value>(&data) else { return };
        match v["type"].as_str() {
            Some("message_start") => self.take(&v["message"]),
            Some("content_block_start") => self.block(&v["content_block"]),
            Some("message_delta") => {
                self.count(&v["usage"]);
                self.stopped(&v["delta"]);
                self.finished = true;
            }
            _ => {}
        }
    }

    /// A reply that came all at once.
    pub fn whole(&mut self, response: &Value) {
        self.take(response);
        for block in response["content"].as_array().into_iter().flatten() {
            self.block(block);
        }
        self.stopped(response);
        self.finished = true;
    }

    fn take(&mut self, message: &Value) {
        if let Some(m) = message["model"].as_str() {
            self.model = m.into();
        }
        self.count(&message["usage"]);
    }

    fn count(&mut self, usage: &Value) {
        for (k, v) in usage.as_object().into_iter().flatten().filter(|(_, v)| !v.is_null()) {
            self.usage.insert(k.clone(), v.clone());
        }
    }

    fn block(&mut self, block: &Value) {
        if block["type"] != "fallback" {
            return;
        }
        if let Some(from) = block["from"]["model"].as_str() {
            self.declined.insert(from.into(), block["trigger"]["category"].as_str().map(String::from));
        }
        if let Some(to) = block["to"]["model"].as_str() {
            self.model = to.into();
        }
    }

    fn stopped(&mut self, end: &Value) {
        if end["stop_reason"] == "refusal" {
            let category = end["stop_details"]["category"].as_str().map(String::from);
            self.declined.insert(self.model.clone(), category);
        }
    }

    /// The API reports a declined attempt's tokens whether or not it bills
    /// them. It doesn't when nothing was written, except in these categories.
    fn billed(&self, e: &Entry) -> bool {
        e.output > 0
            || match self.declined.get(&e.model) {
                None => true,
                Some(category) => {
                    matches!(category.as_deref(), Some("bio" | "frontier_llm" | "reasoning_extraction"))
                }
            }
    }

    fn entries(&self) -> Vec<Entry> {
        let one = |usage: &Value, model: &str| {
            let n = |key: &str| usage[key].as_i64().unwrap_or(0);
            let mut e = Entry {
                id: uuid::Uuid::new_v4().to_string(),
                at: db::now(),
                source: self.source.into(),
                model: undated(model).into(),
                input: n("input_tokens"),
                cache_write: n("cache_creation_input_tokens"),
                cache_read: n("cache_read_input_tokens"),
                output: n("output_tokens"),
                cost: None,
                partial: !self.finished,
            };
            e.cost = e.priced();
            // A workspace kept to the US pays a tenth more.
            if self.usage.get("inference_geo").is_some_and(|g| g == "us") {
                e.cost = e.cost.map(|c| c * 11 / 10);
            }
            e
        };
        // The top-level counts are the answering model's alone; with a
        // fallback, `iterations` has every attempt.
        let attempts: Vec<Entry> = match self.usage.get("iterations").and_then(Value::as_array) {
            Some(list) if !list.is_empty() => list
                .iter()
                .map(|i| one(i, i["model"].as_str().unwrap_or(&self.model)))
                .collect(),
            _ if self.usage.is_empty() => vec![],
            _ => vec![one(&Value::Object(self.usage.clone()), &self.model)],
        };
        attempts.into_iter().filter(|e| self.billed(e)).collect()
    }
}

impl Drop for Meter {
    fn drop(&mut self) {
        keep(self.entries());
    }
}

/// A request that was sent and never answered in time. Claude may well have
/// read it, so it is counted as one whose tokens aren't known.
pub fn unanswered(source: &'static str, model: &str) {
    let mut meter = Meter::new(source, model);
    meter.usage.insert("output_tokens".into(), json!(0));
}

// ------------------------------------------------------------ writing down

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

/// Called once the book is open. Before that, and in tests, nothing is kept.
pub fn ready(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
}

/// Written on the app's own connection and without publishing the book, as a
/// chat is: it goes across with the next change. Losing a count is no reason
/// to fail the request it is about. Takes the book's lock, so a `Meter` must
/// not be dropped by anything holding it.
fn keep(entries: Vec<Entry>) {
    if entries.is_empty() {
        return;
    }
    let Some(app) = APP.get() else { return };
    let db = app.state::<db::Db>();
    let kept = db.0.lock().map_err(oops).and_then(|conn| {
        companion::through(&conn, "claude_usage_add", json!({ "entries": entries }), |c| add(c, &entries))
    });
    if let Err(e) = kept {
        eprintln!("what Claude used could not be written down: {e}");
    }
}

pub fn add(conn: &Connection, entries: &[Entry]) -> Result<()> {
    for e in entries {
        conn.execute(
            "INSERT OR IGNORE INTO claude_usage
               (id, at, source, model, input, cache_write, cache_read, output, cost, partial)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                e.id, e.at, e.source, e.model, e.input, e.cache_write, e.cache_read, e.output, e.cost, e.partial
            ],
        )
        .map_err(oops)?;
    }
    Ok(())
}

// ---------------------------------------------------------------- reading

/// One day's requests to one model for one purpose, added up.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageRow {
    /// YYYY-MM-DD, by this device's clock.
    pub day: String,
    pub source: String,
    pub model: String,
    pub requests: i64,
    pub input: i64,
    pub cache_write: i64,
    pub cache_read: i64,
    pub output: i64,
    /// Billionths of a dollar, of the requests that have a price.
    pub cost: i64,
    pub unpriced: i64,
    pub partial: i64,
}

/// Everything counted so far, by day, purpose and model, oldest first.
pub fn by_day(conn: &Connection) -> Result<Vec<UsageRow>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, at, source, model, input, cache_write, cache_read, output, cost, partial
             FROM claude_usage",
        )
        .map_err(oops)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Entry {
                id: r.get(0)?,
                at: r.get(1)?,
                source: r.get(2)?,
                model: r.get(3)?,
                input: r.get(4)?,
                cache_write: r.get(5)?,
                cache_read: r.get(6)?,
                output: r.get(7)?,
                cost: r.get(8)?,
                partial: r.get(9)?,
            })
        })
        .map_err(oops)?;
    let mut out: BTreeMap<(String, String, String), UsageRow> = BTreeMap::new();
    for e in rows {
        let e = e.map_err(oops)?;
        let day = chrono::DateTime::parse_from_rfc3339(&e.at)
            .map(|t| t.with_timezone(&chrono::Local).format("%Y-%m-%d").to_string())
            .unwrap_or_else(|_| e.at.chars().take(10).collect());
        // A model this build has learnt the price of since is priced now.
        let cost = e.cost.or_else(|| e.priced());
        let row = out
            .entry((day.clone(), e.source.clone(), e.model.clone()))
            .or_insert_with(|| UsageRow { day, source: e.source, model: e.model, ..Default::default() });
        row.requests += 1;
        row.input += e.input;
        row.cache_write += e.cache_write;
        row.cache_read += e.cache_read;
        row.output += e.output;
        row.cost += cost.unwrap_or(0);
        row.unpriced += cost.is_none() as i64;
        row.partial += e.partial as i64;
    }
    Ok(out.into_values().collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(v: Value) -> String {
        format!("event: {}\ndata: {v}", v["type"].as_str().unwrap())
    }

    fn entry(id: &str, model: &str, input: i64, output: i64) -> Entry {
        let mut e = Entry {
            id: id.into(),
            at: "2026-12-23T12:00:00+00:00".into(),
            source: ASK.into(),
            model: model.into(),
            input,
            output,
            ..Default::default()
        };
        e.cost = e.priced();
        e
    }

    #[test]
    fn a_stream_is_counted_once_at_its_last_word() {
        let mut m = Meter::new(ASK, "claude-opus-5-5");
        m.feed(&event(json!({ "type": "message_start", "message": { "model": "claude-opus-5-5", "usage": {
            "input_tokens": 1000, "cache_creation_input_tokens": 2000, "cache_read_input_tokens": 10000, "output_tokens": 1 } } })));
        assert!(m.entries()[0].partial);
        m.feed(&event(json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "Hi" } })));
        m.feed(&event(json!({ "type": "message_delta", "delta": { "stop_reason": "end_turn" }, "usage": { "output_tokens": 500 } })));
        let e = m.entries();
        assert_eq!(e.len(), 1);
        assert_eq!((e[0].input, e[0].cache_write, e[0].cache_read, e[0].output), (1000, 2000, 10000, 500));
        assert!(!e[0].partial);
        // $0.004 + $0.010 + $0.002 + $0.010
        assert_eq!(e[0].cost, Some(26_000_000));
    }

    #[test]
    fn each_model_has_its_own_price() {
        let cost = |model: &str| entry("a", model, 100_000, 10_000).cost;
        assert_eq!(cost("claude-haiku-5-5"), Some(15_000_000));
        assert_eq!(cost("claude-sonnet-5-6"), Some(300_000_000));
        assert_eq!(cost("claude-opus-5-6"), Some(600_000_000));
        assert_eq!(cost("claude-haiku-4-5-20251001"), Some(150_000_000));
        assert_eq!(cost("claude-next-9"), None);
        // Past 100,000 tokens of prompt, cached ones included, Haiku costs more.
        let mut long = entry("a", "claude-haiku-5-5", 1, 0);
        long.cache_read = 100_000;
        assert_eq!(long.priced(), Some(500 + 5_000_000));
    }

    #[test]
    fn a_fallback_is_each_models_own_tokens() {
        let reply = |category: &str, wrote: i64| {
            json!({
                "model": "claude-opus-4-8",
                "content": [{ "type": "fallback", "from": { "model": "claude-opus-5-5" },
                              "to": { "model": "claude-opus-4-8" }, "trigger": { "type": "refusal", "category": category } }],
                "stop_reason": "end_turn",
                "usage": { "input_tokens": 412, "output_tokens": 264, "iterations": [
                    { "type": "message", "model": "claude-opus-5-5", "input_tokens": 535, "output_tokens": wrote },
                    { "type": "fallback_message", "model": "claude-opus-4-8", "input_tokens": 412, "output_tokens": 264 },
                ] },
            })
        };
        let models = |category, wrote| {
            let mut m = Meter::new(ASK, "claude-opus-5-5");
            m.whole(&reply(category, wrote));
            m.entries().into_iter().map(|e| (e.model, e.input)).collect::<Vec<_>>()
        };
        let answered = ("claude-opus-4-8".to_string(), 412);
        let declined = ("claude-opus-5-5".to_string(), 535);
        // Declined before a word was written: billed only in some categories.
        assert_eq!(models("cyber", 0), vec![answered.clone()]);
        assert_eq!(models("bio", 0), vec![declined.clone(), answered.clone()]);
        assert_eq!(models("cyber", 20), vec![declined, answered]);
    }

    #[test]
    fn a_request_that_never_got_going_costs_nothing() {
        assert!(Meter::new(CAPTURE, "claude-haiku-5-5").entries().is_empty());
    }

    #[test]
    fn a_days_requests_add_up_and_are_never_counted_twice() {
        let conn = Connection::open_in_memory().unwrap();
        db::migrate(&conn).unwrap();
        let odd = entry("c", "claude-next-9", 10, 10);
        let list = [entry("a", "claude-haiku-5-5", 1000, 100), entry("b", "claude-haiku-5-5", 1000, 100), odd];
        add(&conn, &list).unwrap();
        add(&conn, &list).unwrap();
        let rows = by_day(&conn).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!((rows[0].requests, rows[0].cost, rows[0].unpriced), (2, 300_000, 0));
        assert_eq!((rows[1].requests, rows[1].cost, rows[1].unpriced), (1, 0, 1));
    }

    /// What the Mac used, counted on its copy and then once on the iPhone.
    #[test]
    fn a_companions_count_reaches_the_book() {
        let dir = std::env::temp_dir().join(format!("flow-usage-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let (mac, phone) = (Connection::open_in_memory().unwrap(), Connection::open_in_memory().unwrap());
        for conn in [&mac, &phone] {
            db::migrate(conn).unwrap();
            db::set_setting(conn, companion::DIR_SETTING, &dir.to_string_lossy()).unwrap();
        }
        db::set_setting(&mac, companion::ROLE_SETTING, "companion").unwrap();
        let list = [entry("a", "claude-opus-5-5", 1000, 100), entry("b", "claude-next-9", 5, 5)];
        companion::through(&mac, "claude_usage_add", json!({ "entries": list }), |_| Err::<(), _>("not queued".into())).unwrap();
        companion::apply(&phone, &dir).unwrap();
        companion::apply(&phone, &dir).unwrap();
        assert_eq!(by_day(&mac).unwrap(), by_day(&phone).unwrap());
        assert_eq!(by_day(&phone).unwrap().len(), 2);
        std::fs::remove_dir_all(&dir).ok();
    }

    /// Putting an old backup back must not lose what was spent since.
    #[test]
    fn reading_a_book_in_keeps_both_counts() {
        let dir = std::env::temp_dir().join(format!("flow-usage-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = db::open(&dir.join("book.sqlite3")).unwrap();
        add(&conn, &[entry("a", "claude-haiku-5-5", 1000, 100)]).unwrap();
        db::export_book(&conn, &dir.join("old.sqlite3")).unwrap();
        add(&conn, &[entry("b", "claude-haiku-5-5", 1000, 100)]).unwrap();
        db::import_book(&conn, &dir.join("old.sqlite3"), &dir.join("kept.sqlite3")).unwrap();
        assert_eq!(by_day(&conn).unwrap()[0].requests, 2);
        std::fs::remove_dir_all(&dir).ok();
    }
}
