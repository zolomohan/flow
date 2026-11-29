//! Daily copies of the book, kept on this device.
//!
//! One is taken on the first chance after each local midnight: at midnight
//! itself when the app happens to be open, otherwise the moment it is next
//! opened or brought back to the front. iOS does not run a suspended app at a
//! set time, so "on the next open" is what makes the daily copy dependable
//! there; the minute timer only covers the app sitting open across midnight.
//!
//! A copy is the same file "Save a copy" writes (`VACUUM INTO`), so restoring
//! one goes through the same path as reading any saved book back in.

use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::{Local, NaiveDateTime, TimeZone};
use rusqlite::Connection;
use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::db::{self, Db};

/// How many daily copies are kept. Older ones are removed as new ones land.
pub const KEEP: usize = 14;

const PREFIX: &str = "flow-backup-";
const SUFFIX: &str = ".sqlite3";
const STAMP: &str = "%Y%m%d-%H%M%S";

/// Where the copies live: the app's own data folder, not the App Group the
/// book may sit in, so the share extension and widgets never see them.
pub struct BackupDir(pub PathBuf);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub name: String,
    /// When it was taken, in milliseconds since the epoch.
    pub at: i64,
    pub bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub dir: String,
    pub keep: usize,
    /// Newest first.
    pub backups: Vec<Backup>,
}

fn taken_at(name: &str) -> Option<chrono::DateTime<Local>> {
    let stamp = name.strip_prefix(PREFIX)?.strip_suffix(SUFFIX)?;
    let naive = NaiveDateTime::parse_from_str(stamp, STAMP).ok()?;
    Local.from_local_datetime(&naive).earliest()
}

/// Every copy in the folder, newest first.
pub fn list(dir: &Path) -> Vec<Backup> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out: Vec<Backup> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let at = taken_at(&name)?;
            let bytes = e.metadata().map(|m| m.len()).unwrap_or(0);
            Some(Backup { name, at: at.timestamp_millis(), bytes })
        })
        .collect();
    out.sort_by(|a, b| b.at.cmp(&a.at));
    out
}

pub fn status(dir: &Path) -> Status {
    Status {
        dir: dir.to_string_lossy().into_owned(),
        keep: KEEP,
        backups: list(dir),
    }
}

/// Whether today's copy has not been taken yet: nothing in the folder from
/// this local midnight on.
pub fn is_due(dir: &Path) -> bool {
    let midnight = Local::now()
        .date_naive()
        .and_hms_opt(0, 0, 0)
        .and_then(|n| Local.from_local_datetime(&n).earliest())
        .map(|t| t.timestamp_millis())
        .unwrap_or(i64::MAX);
    list(dir).first().map_or(true, |b| b.at < midnight)
}

/// Takes a copy now and trims the folder back to `KEEP`.
pub fn take(conn: &Connection, dir: &Path) -> Result<Backup, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let now = Local::now();
    let name = format!("{PREFIX}{}{SUFFIX}", now.format(STAMP));
    // Written under a temporary name and moved into place, so a copy cut
    // short never passes for a finished one.
    let partial = dir.join(format!(".{name}.partial"));
    let path = dir.join(&name);
    let _ = std::fs::remove_file(&partial);
    db::export_book(conn, &partial)?;
    std::fs::rename(&partial, &path).map_err(|e| e.to_string())?;
    for old in list(dir).into_iter().skip(KEEP) {
        let _ = std::fs::remove_file(dir.join(old.name));
    }
    let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    Ok(Backup { name, at: now.timestamp_millis(), bytes })
}

/// Takes today's copy if it has not been taken. `None` when it already was.
pub fn run_if_due(app: &AppHandle) -> Result<Option<Backup>, String> {
    let dir = app.state::<BackupDir>().0.clone();
    if !is_due(&dir) {
        return Ok(None);
    }
    let db = app.state::<Db>();
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    // Checked again under the lock: the page and the timer can both ask.
    if !is_due(&dir) {
        return Ok(None);
    }
    take(&conn, &dir).map(Some)
}

/// The path of a copy by its name, refusing anything outside the folder.
pub fn path_of(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if taken_at(name).is_none() || name.contains('/') || name.contains('\\') {
        return Err("That isn't one of the daily copies.".into());
    }
    let path = dir.join(name);
    if !path.exists() {
        return Err("That copy is not there any more.".into());
    }
    Ok(path)
}

/// Checks once a minute for as long as the app runs. While iOS has the app
/// suspended this thread is frozen with it, and the first tick after it wakes
/// takes the copy that was missed; the page also asks on coming back to the
/// front, so that is not left to the next tick.
pub fn start(app: AppHandle) {
    std::thread::spawn(move || loop {
        if let Err(e) = run_if_due(&app) {
            eprintln!("the daily backup could not be taken: {e}");
        }
        std::thread::sleep(Duration::from_secs(60));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copy_is_taken_once_a_day_and_old_ones_are_trimmed() {
        let dir = std::env::temp_dir().join(format!("flow-backups-{}", uuid::Uuid::new_v4()));
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE accounts (id TEXT); INSERT INTO accounts VALUES ('a');")
            .unwrap();
        assert!(is_due(&dir));
        let first = take(&conn, &dir).unwrap();
        assert!(!is_due(&dir));
        assert!(path_of(&dir, &first.name).is_ok());
        assert!(path_of(&dir, "../midas.sqlite3").is_err());

        // Copies from earlier days, more than are kept.
        std::fs::create_dir_all(&dir).unwrap();
        for day in 1..=KEEP + 3 {
            let at = Local::now() - chrono::Duration::days(day as i64);
            let name = format!("{PREFIX}{}{SUFFIX}", at.format(STAMP));
            std::fs::write(dir.join(name), b"").unwrap();
        }
        take(&conn, &dir).unwrap();
        let left = list(&dir);
        assert_eq!(left.len(), KEEP);
        assert!(left.iter().any(|b| b.name == first.name));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
