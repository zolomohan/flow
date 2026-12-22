//! Email receipts, out of any number of Gmail and iCloud mailboxes.
//!
//! The first adapter behind `signals.rs`: it finds emails from the senders
//! you list and hands each one over as a `signals::Email`. It knows nothing
//! about money, and nothing past it knows about mailboxes.
//!
//! Both services speak IMAP and take a password made for one app, so one
//! connection serves both. Every mailbox is opened read-only (`EXAMINE`) and
//! every message peeked at, so nothing here can mark, move or delete one.
//!
//! An app password belongs to the Keychain of the device that reads the
//! mail, and never to the book. Which mailboxes there are is kept as a
//! setting of that device; which senders to look for is the book's.

use async_imap::types::{Fetch, NameAttribute};
use chrono::{DateTime, Duration as Days, Local, SecondsFormat};
use futures_util::TryStreamExt;
use mail_parser::{MessageParser, MimeHeaders};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpStream;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::rustls::ClientConfig;
use tokio_rustls::{client::TlsStream, TlsConnector};

use crate::capture_ai::Image;
use crate::db::{self, Result};
use crate::signals::Email;

/// The mailboxes this device reads. A device setting: the passwords that go
/// with them are in this device's Keychain and nowhere else.
pub const ACCOUNTS_SETTING: &str = "mail_accounts";
/// Whose emails are read, one address or domain a line.
pub const SENDERS_SETTING: &str = "mail_senders";

const KEYCHAIN_SERVICE: &str = "flow.mail";
/// How far back every check looks. What has been taken in before is known
/// by its id, so looking again costs a header and nothing more.
const LOOK_BACK_DAYS: i64 = 30;
/// Read by Claude in one check, across every mailbox. The rest wait for the next.
pub const PER_CHECK: usize = 15;
/// An email with a bigger body than this isn't a receipt.
const SIZE_LIMIT: u32 = 12 * 1024 * 1024;
/// The biggest invoice sent on to be read.
const PDF_LIMIT: usize = 5 * 1024 * 1024;
const STEP: Duration = Duration::from_secs(30);

type Session<T = TlsStream<TcpStream>> = async_imap::Session<T>;

/// What a session runs over: TLS to a mail server, or a script in the tests.
trait Wire: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + std::fmt::Debug + Send {}
impl<T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + std::fmt::Debug + Send> Wire for T {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Gmail,
    Icloud,
}

impl Provider {
    fn host(self) -> &'static str {
        match self {
            Provider::Gmail => "imap.gmail.com",
            Provider::Icloud => "imap.mail.me.com",
        }
    }

    fn refused(self) -> &'static str {
        match self {
            Provider::Gmail => "Gmail didn't accept that. Use an app password, not your Google password.",
            Provider::Icloud => "iCloud didn't accept that. Use an app-specific password, not your Apple Account password.",
        }
    }
}

/// One mailbox, and how its last check went.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub provider: Provider,
    pub address: String,
    #[serde(default)]
    pub checked_at: Option<String>,
    #[serde(default)]
    pub problem: Option<String>,
}

pub fn accounts(conn: &Connection) -> Result<Vec<Account>> {
    Ok(db::setting(conn, ACCOUNTS_SETTING)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}

fn keep(conn: &Connection, all: &[Account]) -> Result<()> {
    db::set_setting(conn, ACCOUNTS_SETTING, &serde_json::to_string(all).map_err(|e| e.to_string())?)
}

/// Adds a mailbox, or puts a new password's clean slate on one already here.
pub fn add(conn: &Connection, provider: Provider, address: &str) -> Result<()> {
    let mut all = accounts(conn)?;
    all.retain(|a| a.address != address);
    all.push(Account { provider, address: address.into(), checked_at: None, problem: None });
    keep(conn, &all)
}

pub fn remove(conn: &Connection, address: &str) -> Result<()> {
    let mut all = accounts(conn)?;
    all.retain(|a| a.address != address);
    keep(conn, &all)
}

/// Writes down how a check went. A mailbox removed meanwhile stays removed.
pub fn checked(conn: &Connection, address: &str, problem: Option<String>) -> Result<()> {
    let mut all = accounts(conn)?;
    if let Some(a) = all.iter_mut().find(|a| a.address == address) {
        if problem.is_none() {
            a.checked_at = Some(db::now());
        }
        a.problem = problem;
        keep(conn, &all)?;
    }
    Ok(())
}

pub fn senders(conn: &Connection) -> Result<Vec<String>> {
    Ok(tidy_senders(&db::setting(conn, SENDERS_SETTING)?.unwrap_or_default()))
}

/// Addresses and domains, one each, in lower case. Anything that is neither
/// is dropped: it goes into a search the server runs.
pub fn tidy_senders(raw: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for s in raw.split(['\n', ',', ' ']) {
        let s = s.trim().trim_start_matches('@').to_lowercase();
        let ok = s.contains('.')
            && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '+' | '@' | '='))
            && s.matches('@').count() <= 1
            && !s.ends_with('.');
        if ok && !out.contains(&s) {
            out.push(s);
        }
    }
    out
}

/// Whether an address is one of a listed sender's: the address itself, or
/// anything at the domain or under it. The server's own search also matches
/// display names, which anybody can write.
fn is_from(address: &str, sender: &str) -> bool {
    let address = address.trim().to_lowercase();
    if sender.contains('@') {
        return address == sender;
    }
    address.rsplit_once('@').is_some_and(|(_, d)| d == sender || d.ends_with(&format!(".{sender}")))
}

// -------------------------------------------------------------- the password

fn entry(address: &str) -> Result<keyring::Entry> {
    keyring::Entry::new(&crate::dev::service(KEYCHAIN_SERVICE), address).map_err(|e| e.to_string())
}

pub fn save_password(address: &str, password: &str) -> Result<()> {
    entry(address)?.set_password(password).map_err(|e| format!("The Keychain refused the password: {e}"))
}

pub fn forget_password(address: &str) -> Result<()> {
    match entry(address)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn password(address: &str) -> Result<String> {
    entry(address)?
        .get_password()
        .map_err(|_| "Its app password isn't on this device. Add the mailbox again.".to_string())
}

/// Both services show app passwords in groups, which are not part of them.
/// Apple's hyphens are, so only the spaces go.
pub fn tidy_password(p: &str) -> String {
    p.chars().filter(|c| !c.is_whitespace()).collect()
}

// ------------------------------------------------------------ the connection

async fn step<T, E: std::fmt::Display>(what: &str, f: impl std::future::Future<Output = std::result::Result<T, E>>) -> Result<T> {
    match tokio::time::timeout(STEP, f).await {
        Ok(Ok(v)) => Ok(v),
        Ok(Err(e)) => Err(format!("{what}: {e}")),
        Err(_) => Err(format!("{what}: it took too long to answer.")),
    }
}

/// Signs in and leaves the session with no mailbox open.
pub async fn connect(provider: Provider, address: &str, password: &str) -> Result<Session> {
    let host = provider.host();
    let tcp = step("Couldn't reach the mail server", TcpStream::connect((host, 993))).await?;
    let config = {
        use rustls_platform_verifier::ConfigVerifierExt;
        ClientConfig::with_platform_verifier().map_err(|e| format!("Couldn't set up a secure connection: {e}"))?
    };
    let name = ServerName::try_from(host).map_err(|e| e.to_string())?;
    let tls = step("Couldn't open a secure connection", TlsConnector::from(Arc::new(config)).connect(name, tcp)).await?;
    let mut client = async_imap::Client::new(tls);
    step("The mail server didn't answer", async {
        client.read_response().await?.ok_or_else(|| std::io::Error::other("it hung up"))
    })
    .await?;
    for name in usernames(provider, address) {
        match tokio::time::timeout(STEP, client.login(name, password)).await {
            Ok(Ok(session)) => return Ok(session),
            Ok(Err((async_imap::error::Error::No(_), same))) => client = same,
            Ok(Err((e, _))) => return Err(format!("Couldn't sign in: {e}")),
            Err(_) => return Err("Couldn't sign in: it took too long to answer.".into()),
        }
    }
    Err(provider.refused().into())
}

/// What to sign in as, in the order to try. Apple says iCloud usually wants
/// only the part before the @, and otherwise the whole address.
fn usernames(provider: Provider, address: &str) -> Vec<&str> {
    match (provider, address.split_once('@')) {
        (Provider::Icloud, Some((name, _))) => vec![name, address],
        _ => vec![address],
    }
}

/// Where receipts are: everything, where the service keeps such a folder
/// (Gmail), or else the inbox and the archive.
async fn folders<T: Wire>(session: &mut Session<T>) -> Result<Vec<String>> {
    let names = step("Couldn't list the folders", async {
        session.list(Some(""), Some("*")).await?.try_collect::<Vec<_>>().await
    })
    .await?;
    let with = |want: NameAttribute<'static>| {
        names.iter().find(|n| n.attributes().contains(&want)).map(|n| n.name().to_string())
    };
    if let Some(all) = with(NameAttribute::All) {
        return Ok(vec![all]);
    }
    Ok(std::iter::once("INBOX".to_string()).chain(with(NameAttribute::Archive)).collect())
}

async fn search<T: Wire>(session: &mut Session<T>, query: &str) -> Result<Vec<u32>> {
    let mut found: Vec<u32> = step("Couldn't search the mailbox", session.uid_search(query)).await?.into_iter().collect();
    // Newest first: what just arrived matters more than last month's.
    found.sort_unstable_by(|a, b| b.cmp(a));
    Ok(found)
}

async fn fetch<T: Wire>(session: &mut Session<T>, uids: &[u32], what: &str) -> Result<Vec<Fetch>> {
    if uids.is_empty() {
        return Ok(Vec::new());
    }
    let set = uids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    step("Couldn't fetch from the mailbox", async {
        session.uid_fetch(set, what).await?.try_collect::<Vec<_>>().await
    })
    .await
}

fn since(days: i64) -> String {
    (Local::now() - Days::days(days)).format("%d-%b-%Y").to_string()
}

/// An email ready to be read, with its invoice when it carried one.
#[derive(Debug, Clone)]
pub struct Found {
    pub email: Email,
    pub invoice: Option<Image>,
}

/// The id an email is known by, whichever mailbox it is found in: its own
/// Message-ID, so one forwarded from Gmail to iCloud is one email.
fn id_of(message_id: Option<&str>, address: &str, folder: &str, uid: u32) -> String {
    match message_id.map(str::trim).filter(|m| !m.is_empty()) {
        Some(m) => format!("mid:{}", m.trim_matches(['<', '>'])),
        None => format!("{address}/{folder}/{uid}"),
    }
}

/// New emails in one mailbox from the senders asked for, newest first, at
/// most `room` of them. `known` says which have been dealt with.
pub async fn look(
    account: &Account,
    senders: &[String],
    room: usize,
    known: impl Fn(&str) -> Result<bool>,
) -> Result<Vec<Found>> {
    let password = password(&account.address)?;
    let mut session = connect(account.provider, &account.address, &password).await?;
    let out = look_in(&mut session, account, senders, room, known).await;
    let _ = tokio::time::timeout(Duration::from_secs(5), session.logout()).await;
    out
}

async fn look_in<T: Wire>(
    session: &mut Session<T>,
    account: &Account,
    senders: &[String],
    room: usize,
    known: impl Fn(&str) -> Result<bool>,
) -> Result<Vec<Found>> {
    let mut out: Vec<Found> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for folder in folders(session).await? {
        step("Couldn't open the mailbox", session.examine(&folder)).await?;
        let mut wanted: Vec<u32> = Vec::new();
        for sender in senders {
            let uids = search(session, &format!("SINCE {} FROM \"{sender}\"", since(LOOK_BACK_DAYS))).await?;
            for f in fetch(session, &uids, "(UID RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM MESSAGE-ID)])").await? {
                let (Some(uid), Some(head)) = (f.uid, f.header()) else { continue };
                let Some(head) = MessageParser::default().parse_headers(head) else { continue };
                let from = head.from().and_then(|a| a.first()).and_then(|a| a.address()).unwrap_or_default();
                let id = id_of(head.message_id(), &account.address, &folder, uid);
                if is_from(from, sender) && f.size.unwrap_or(0) <= SIZE_LIMIT && !seen.contains(&id) && !known(&id)? {
                    seen.insert(id);
                    wanted.push(uid);
                }
            }
        }
        wanted.sort_unstable_by(|a, b| b.cmp(a));
        // One at a time: a body can be large, and each is dropped once read.
        for uid in wanted {
            if out.len() >= room {
                return Ok(out);
            }
            for f in fetch(session, &[uid], "(UID INTERNALDATE BODY.PEEK[])").await? {
                let Some(raw) = f.body() else { continue };
                out.extend(open(raw, f.internal_date().map(|d| d.with_timezone(&Local)), account, &folder, uid));
            }
        }
    }
    Ok(out)
}

/// Opens one message as it came off the server.
fn open(raw: &[u8], arrived: Option<DateTime<Local>>, account: &Account, folder: &str, uid: u32) -> Option<Found> {
    let m = MessageParser::default().parse(raw)?;
    let from = m.from().and_then(|a| a.first());
    let address = from.and_then(|a| a.address()).unwrap_or_default();
    let name = from.and_then(|a| a.name()).unwrap_or_default();
    let at = arrived
        .or_else(|| m.date().and_then(|d| DateTime::parse_from_rfc3339(&d.to_rfc3339()).ok()).map(|d| d.with_timezone(&Local)))
        .unwrap_or_else(Local::now);
    // The plain half, or the HTML one with its tags taken off.
    let text = m.body_text(0).map(|t| squeeze(&t)).unwrap_or_default();
    let invoice = m
        .attachments()
        .find(|p| {
            let pdf = p.content_type().is_some_and(|t| t.subtype().is_some_and(|s| s.eq_ignore_ascii_case("pdf")))
                || p.attachment_name().is_some_and(|n| n.to_lowercase().ends_with(".pdf"));
            pdf && p.contents().starts_with(b"%PDF") && p.contents().len() <= PDF_LIMIT
        })
        .map(|p| Image {
            media_type: "application/pdf".into(),
            data: {
                use base64::Engine;
                base64::engine::general_purpose::STANDARD.encode(p.contents())
            },
        });
    let link = match (account.provider, m.message_id()) {
        // Gmail finds any message by its own id. iCloud has no such address.
        (Provider::Gmail, Some(id)) => format!(
            "https://mail.google.com/mail/?authuser={}#search/rfc822msgid%3A{}",
            escape(&account.address),
            escape(id)
        ),
        _ => String::new(),
    };
    Some(Found {
        email: Email {
            id: id_of(m.message_id(), &account.address, folder, uid),
            from: if name.is_empty() { address.to_string() } else { format!("{name} <{address}>") },
            subject: m.subject().unwrap_or_default().to_string(),
            at: at.to_rfc3339_opts(SecondsFormat::Secs, false),
            text,
            link,
        },
        invoice,
    })
}

/// Blank lines and runs of spaces, which marketing layouts are mostly made of.
fn squeeze(text: &str) -> String {
    text.lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn escape(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

// ----------------------------------------------------------- finding senders

/// Somebody who seems to send receipts.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    pub address: String,
    pub name: String,
    pub count: usize,
}

/// Who has lately sent emails with a receipt's words in the subject. Only
/// headers are fetched, and nothing leaves the device: it is a list to pick
/// senders from, not mail to be read.
pub async fn suggest(account: &Account) -> Result<Vec<Suggestion>> {
    let password = password(&account.address)?;
    let mut session = connect(account.provider, &account.address, &password).await?;
    let out = suggest_in(&mut session).await;
    let _ = tokio::time::timeout(Duration::from_secs(5), session.logout()).await;
    out
}

async fn suggest_in<T: Wire>(session: &mut Session<T>) -> Result<Vec<Suggestion>> {
    let mut by: BTreeMap<String, (String, usize)> = BTreeMap::new();
    for folder in folders(session).await? {
        step("Couldn't open the mailbox", session.examine(&folder)).await?;
        let mut uids: HashSet<u32> = HashSet::new();
        for word in ["invoice", "receipt", "order", "payment", "transaction", "bill", "debited"] {
            uids.extend(search(session, &format!("SINCE {} SUBJECT \"{word}\"", since(60))).await?);
        }
        let mut uids: Vec<u32> = uids.into_iter().collect();
        uids.sort_unstable_by(|a, b| b.cmp(a));
        uids.truncate(600);
        for some in uids.chunks(200) {
            for f in fetch(session, some, "(UID BODY.PEEK[HEADER.FIELDS (FROM)])").await? {
                let Some(head) = f.header().and_then(|h| MessageParser::default().parse_headers(h)) else { continue };
                let Some(from) = head.from().and_then(|a| a.first()) else { continue };
                let address = from.address().unwrap_or_default().to_lowercase();
                if tidy_senders(&address).len() != 1 {
                    continue;
                }
                let one = by.entry(address).or_default();
                one.1 += 1;
                if one.0.is_empty() {
                    one.0 = from.name().unwrap_or_default().to_string();
                }
            }
        }
    }
    let mut out: Vec<Suggestion> =
        by.into_iter().map(|(address, (name, count))| Suggestion { address, name, count }).collect();
    out.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.address.cmp(&b.address)));
    out.truncate(40);
    Ok(out)
}

/// Whether an email has been taken in and read.
pub fn known(conn: &Connection, id: &str) -> Result<bool> {
    let unresolved: Option<String> = conn
        .query_row("SELECT unresolved FROM captures WHERE digest = ?1", [format!("email:{id}")], |r| r.get(0))
        .optional()
        .map_err(db::oops)?;
    Ok(unresolved.is_some_and(|u| u != "reading"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sender_is_an_address_or_a_domain_and_nothing_cleverer() {
        assert_eq!(
            tidy_senders("@Swiggy.in\nalerts@hdfcbank.net, swiggy.in\nbad\" OR ALL\nnodots"),
            vec!["swiggy.in", "alerts@hdfcbank.net"]
        );
        assert!(is_from("noreply@swiggy.in", "swiggy.in"));
        assert!(is_from("noreply@mail.swiggy.in", "swiggy.in"));
        assert!(!is_from("noreply@notswiggy.in", "swiggy.in"));
        assert!(!is_from("swiggy.in@evil.example", "swiggy.in"));
        assert!(!is_from("other@hdfcbank.net", "alerts@hdfcbank.net"));
    }

    #[test]
    fn a_secure_connection_can_be_set_up() {
        use rustls_platform_verifier::ConfigVerifierExt;
        ClientConfig::with_platform_verifier().unwrap();
    }

    #[test]
    fn icloud_is_tried_by_name_and_then_by_address() {
        assert_eq!(usernames(Provider::Icloud, "a.b@icloud.com"), ["a.b", "a.b@icloud.com"]);
        assert_eq!(usernames(Provider::Gmail, "a.b@gmail.com"), ["a.b@gmail.com"]);
    }

    #[test]
    fn app_passwords_lose_their_spaces_and_keep_their_hyphens() {
        assert_eq!(tidy_password(" abcd efgh ijkl mnop "), "abcdefghijklmnop");
        assert_eq!(tidy_password("abcd-efgh-ijkl-mnop"), "abcd-efgh-ijkl-mnop");
    }

    #[test]
    fn a_message_opens_with_its_words_its_invoice_and_a_link() {
        use base64::Engine;
        let pdf = base64::engine::general_purpose::STANDARD.encode(b"%PDF-1.4 hello");
        let raw = format!(
            "From: Swiggy <noreply@swiggy.in>\r\nSubject: =?utf-8?B?{}?=\r\nMessage-ID: <a+1@swiggy.in>\r\n\
             Date: Mon, 21 Dec 2026 20:15:00 +0530\r\nMIME-Version: 1.0\r\n\
             Content-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: text/html; charset=utf-8\r\n\r\n\
             <html><style>p{{color:red}}</style><p>Total&nbsp;paid   <b>₹450</b></p></html>\r\n--x\r\n\
             Content-Type: application/pdf; name=invoice.pdf\r\nContent-Disposition: attachment; filename=invoice.pdf\r\n\
             Content-Transfer-Encoding: base64\r\n\r\n{pdf}\r\n--x--\r\n",
            base64::engine::general_purpose::STANDARD.encode("Your order ₹450"),
        );
        let gmail = Account { provider: Provider::Gmail, address: "a@gmail.com".into(), checked_at: None, problem: None };
        let found = open(raw.as_bytes(), None, &gmail, "INBOX", 7).unwrap();
        assert_eq!(found.email.id, "mid:a+1@swiggy.in");
        assert_eq!(found.email.from, "Swiggy <noreply@swiggy.in>");
        assert_eq!(found.email.subject, "Your order ₹450");
        assert!(found.email.text.contains("₹450"), "{}", found.email.text);
        assert!(!found.email.text.contains("color"), "{}", found.email.text);
        assert_eq!(
            found.email.link,
            "https://mail.google.com/mail/?authuser=a%40gmail.com#search/rfc822msgid%3Aa%2B1%40swiggy.in"
        );
        assert_eq!(found.invoice.unwrap().media_type, "application/pdf");

        let icloud = Account { provider: Provider::Icloud, ..gmail };
        assert_eq!(open(raw.as_bytes(), None, &icloud, "INBOX", 7).unwrap().email.link, "");
    }

    #[test]
    fn mailboxes_are_kept_one_to_an_address() {
        let conn = Connection::open_in_memory().unwrap();
        db::migrate(&conn).unwrap();
        add(&conn, Provider::Gmail, "a@gmail.com").unwrap();
        add(&conn, Provider::Icloud, "a@icloud.com").unwrap();
        checked(&conn, "a@gmail.com", Some("no".into())).unwrap();
        assert_eq!(accounts(&conn).unwrap()[0].problem.as_deref(), Some("no"));
        add(&conn, Provider::Gmail, "a@gmail.com").unwrap();
        let all = accounts(&conn).unwrap();
        assert_eq!(all.len(), 2);
        assert!(all.iter().all(|a| a.problem.is_none()));
        remove(&conn, "a@icloud.com").unwrap();
        checked(&conn, "a@icloud.com", None).unwrap();
        assert_eq!(accounts(&conn).unwrap().len(), 1);
    }

    /// A mail server with one receipt in it, and one from somebody whose
    /// display name only says it is Swiggy. Answers each command in turn and
    /// hands back everything it was asked.
    async fn serve(wire: tokio::io::DuplexStream, gmail: bool) -> Vec<String> {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        let (read, mut write) = tokio::io::split(wire);
        let mut lines = BufReader::new(read).lines();
        let mut asked = Vec::new();
        write.write_all(b"* OK ready\r\n").await.unwrap();
        let head = |from: &str, id: &str| format!("From: {from}\r\nMessage-ID: <{id}>\r\n\r\n");
        let (real, fake) = (head("Swiggy <noreply@swiggy.in>", "one"), head("\"swiggy.in\" <x@evil.example>", "two"));
        let body = "From: Swiggy <noreply@swiggy.in>\r\nMessage-ID: <one>\r\nSubject: Order\r\n\r\nPaid 450\r\n";
        while let Ok(Some(line)) = lines.next_line().await {
            let (tag, cmd) = line.split_once(' ').unwrap();
            let answer = if cmd.starts_with("LIST") {
                if gmail {
                    "* LIST (\\HasNoChildren) \"/\" \"INBOX\"\r\n* LIST (\\All \\HasNoChildren) \"/\" \"[Gmail]/All Mail\"\r\n".into()
                } else {
                    "* LIST (\\HasNoChildren) \"/\" \"INBOX\"\r\n* LIST (\\HasNoChildren \\Archive) \"/\" \"Archive\"\r\n".into()
                }
            } else if cmd.starts_with("EXAMINE") {
                "* 2 EXISTS\r\n* 0 RECENT\r\n* FLAGS ()\r\n* OK [UIDVALIDITY 1] ok\r\n".into()
            } else if cmd.starts_with("UID SEARCH") {
                "* SEARCH 7 8\r\n".into()
            } else if cmd.contains("BODY.PEEK[]") {
                format!(
                    "* 1 FETCH (UID 7 INTERNALDATE \"20-Dec-2026 20:15:00 +0530\" BODY[] {{{}}}\r\n{body})\r\n",
                    body.len()
                )
            } else if cmd.starts_with("UID FETCH") {
                let fields = if cmd.contains("MESSAGE-ID") { "FROM MESSAGE-ID" } else { "FROM" };
                [(7, &real), (8, &fake)]
                    .map(|(uid, h)| {
                        format!(
                            "* {} FETCH (UID {uid} RFC822.SIZE 900 BODY[HEADER.FIELDS ({fields})] {{{}}}\r\n{h})\r\n",
                            uid - 6,
                            h.len()
                        )
                    })
                    .concat()
            } else {
                String::new()
            };
            asked.push(cmd.to_string());
            write.write_all(format!("{answer}{tag} OK done\r\n").as_bytes()).await.unwrap();
        }
        asked
    }

    #[test]
    fn a_mailbox_gives_up_its_receipts_and_is_only_ever_read() {
        let run = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        run.block_on(async {
            for (provider, folders) in [(Provider::Gmail, 1), (Provider::Icloud, 2)] {
                let (ours, theirs) = tokio::io::duplex(64 * 1024);
                let server = tokio::spawn(serve(theirs, provider == Provider::Gmail));
                let mut client = async_imap::Client::new(ours);
                client.read_response().await.unwrap().unwrap();
                let mut session = client.login("a", "b").await.map_err(|(e, _)| e).unwrap();
                let account =
                    Account { provider, address: "a@example.com".into(), checked_at: None, problem: None };
                let senders = ["swiggy.in".to_string()];

                let found = look_in(&mut session, &account, &senders, 10, |_| Ok(false)).await.unwrap();
                assert_eq!(found.len(), 1, "once, though it is in both folders, and not the impostor");
                assert_eq!(found[0].email.id, "mid:one");
                assert_eq!(found[0].email.text, "Paid 450");
                let at = DateTime::parse_from_rfc3339(&found[0].email.at).unwrap();
                assert_eq!(at.to_utc().to_rfc3339(), "2026-12-20T14:45:00+00:00");
                assert!(look_in(&mut session, &account, &senders, 10, |_| Ok(true)).await.unwrap().is_empty());

                let who = suggest_in(&mut session).await.unwrap();
                assert!(who.iter().any(|s| s.address == "noreply@swiggy.in" && s.name == "Swiggy"));

                drop(session);
                let asked = server.await.unwrap();
                assert_eq!(asked.iter().filter(|c| c.starts_with("EXAMINE")).count(), folders * 3);
                for c in &asked {
                    let reads = ["LOGIN", "LIST", "EXAMINE", "UID SEARCH", "UID FETCH"].iter().any(|r| c.starts_with(r));
                    assert!(reads && (!c.contains("BODY") || c.contains("BODY.PEEK")), "{c}");
                }
            }
        });
    }
}
