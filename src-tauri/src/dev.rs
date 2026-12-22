//! Flow dev: this code run beside the real app, on a copy of its book.
//!
//! An app whose identifier ends in `.dev` (`tauri.dev.conf.json`) has a data
//! folder of its own, so a book of its own. But a copied book remembers where
//! the real one reaches: the folder it shares with the iPhone, the file
//! Shortcuts writes to. `cut_off` takes those out before anything reads them,
//! on every launch, and `reaches_out` keeps them from being put back.
//! `scripts/dev.sh` makes the copy. See `docs/dev.md`.

use rusqlite::Connection;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::db::{self, oops, Result};
use crate::{capture, companion, mail};

static ON: AtomicBool = AtomicBool::new(false);

pub fn on() -> bool {
    ON.load(Ordering::Relaxed)
}

pub fn begin(identifier: &str) {
    ON.store(identifier.ends_with(".dev"), Ordering::Relaxed);
}

/// A Keychain service's name here: dev's own, so nothing saved or forgotten
/// in dev is the real app's.
pub fn service(name: &str) -> String {
    if on() { format!("{name}.dev") } else { name.into() }
}

/// Settings that would point dev at files outside its own folder.
pub fn reaches_out(key: &str) -> bool {
    on() && [companion::DIR_SETTING, companion::ROLE_SETTING, capture::INBOX_SETTING].contains(&key)
}

/// Whether this book has been through here before, or was just copied in.
const MARK: &str = "dev_book";

/// Makes a book stand alone: it holds itself, shares with nobody, and its
/// drop file sits in `data`, dev's own folder.
pub fn cut_off(conn: &Connection, data: &Path) -> Result<()> {
    conn.execute(
        "DELETE FROM settings WHERE key IN (?1, ?2, ?3, 'companion_version') OR key LIKE 'companion_applied:%'",
        [companion::DIR_SETTING, companion::ROLE_SETTING, companion::DEVICE_SETTING],
    )
    .map_err(oops)?;
    let inbox = data.join("inbox").join("midas-inbox.json");
    db::set_setting(conn, capture::INBOX_SETTING, &inbox.to_string_lossy())?;
    if db::setting(conn, MARK)?.is_none() {
        // The real app's mailboxes: their passwords aren't here.
        conn.execute("DELETE FROM settings WHERE key = ?1", [mail::ACCOUNTS_SETTING]).map_err(oops)?;
        db::set_setting(conn, MARK, "1")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copied_book_forgets_everywhere_the_real_one_reaches() {
        let conn = Connection::open_in_memory().unwrap();
        db::migrate(&conn).unwrap();
        for (k, v) in [
            (companion::ROLE_SETTING, "companion"),
            (companion::DIR_SETTING, "/real/shared"),
            (companion::DEVICE_SETTING, "mac-1"),
            ("companion_applied:iphone-1", "9"),
            (capture::INBOX_SETTING, "/real/inbox.json"),
            (mail::ACCOUNTS_SETTING, "[]"),
        ] {
            db::set_setting(&conn, k, v).unwrap();
        }
        let data = Path::new("/dev-data");
        cut_off(&conn, data).unwrap();
        assert!(companion::dir(&conn).unwrap().is_none());
        assert!(companion::queue(&conn).unwrap().is_none());
        assert!(companion::publishes(&conn).unwrap().is_none());
        assert!(capture::inbox_path(&conn).starts_with(data));
        let left: i64 = conn
            .query_row("SELECT COUNT(*) FROM settings WHERE value LIKE '%/real/%' OR key LIKE 'companion_applied%'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
        assert!(db::setting(&conn, mail::ACCOUNTS_SETTING).unwrap().is_none());

        // A mailbox added in dev is still there at the next launch.
        db::set_setting(&conn, mail::ACCOUNTS_SETTING, "[1]").unwrap();
        cut_off(&conn, data).unwrap();
        assert!(db::setting(&conn, mail::ACCOUNTS_SETTING).unwrap().is_some());
    }
}
