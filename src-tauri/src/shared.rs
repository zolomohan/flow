//! What the share extension leaves for the app.
//!
//! Share a receipt, a screenshot, a statement or a few words to Flow from any
//! app and the extension (`src-tauri/share-extension`) copies it into the App
//! Group container, one folder per share:
//!
//! ```text
//! <group>/Shared/<id>/share.json      written last, so a folder without it
//! <group>/Shared/<id>/<the files>     is a share still being written
//! ```
//!
//! The extension never opens the book and never calls Claude: it only drops.
//! The app picks the folders up when it comes to the front, and does what
//! the share asked: `log` reads each one as a capture, the way the Inbox's
//! Attach does; `ask` attaches the files to a new chat in Ask.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// The folder in the App Group container the extension writes to.
pub const FOLDER: &str = "Shared";
/// The file that says a share is complete, and what it is.
pub const MANIFEST: &str = "share.json";

/// One share, as the extension wrote it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Share {
    /// The folder's name: the manifest's own copy isn't trusted.
    #[serde(default)]
    pub id: String,
    /// When it was shared, RFC 3339.
    #[serde(default)]
    pub at: String,
    /// `log` (Claude logs it as a transaction) or `ask` (attach it to a chat).
    #[serde(default = "default_intent")]
    pub intent: String,
    /// What was typed in the sheet, if anything.
    #[serde(default)]
    pub note: String,
    /// Shared text or a link, if that is what was shared.
    #[serde(default)]
    pub text: String,
    /// The account picked in the sheet, by name. Empty: Claude picks.
    #[serde(default)]
    pub account: String,
    /// Split the bill one part per line item, from the sheet's Advanced.
    /// Off, Claude decides whether to split it.
    #[serde(default)]
    pub split: bool,
    /// The day the money moved, YYYY-MM-DD, from Advanced. Empty: Claude
    /// reads it off the picture.
    #[serde(default)]
    pub when: String,
    /// Hold for review: wait in the Inbox however sure Claude is.
    #[serde(default)]
    pub hold: bool,
    /// The folder it goes into, by id. Empty: none.
    #[serde(default)]
    pub folder_id: String,
    /// The labels it wears, by id.
    #[serde(default)]
    pub label_ids: Vec<String>,
    /// Where it came from when not the share sheet: `sms` for a bank
    /// message the Shortcuts automation passed on, `watch` for words said to
    /// the Watch.
    #[serde(default)]
    pub source: String,
    /// Absolute paths, filled in on reading: the manifest holds file names.
    #[serde(default)]
    pub files: Vec<String>,
}

fn default_intent() -> String {
    "log".into()
}

/// Where shares land: `FLOW_BOOK_DIR` is the App Group container, set by
/// `main.mm` when the entitlement is signed in. None anywhere else.
pub fn root() -> Option<PathBuf> {
    std::env::var_os("FLOW_BOOK_DIR").map(|d| PathBuf::from(d).join(FOLDER))
}

/// A share id names a folder. Anything that could step out of it is refused.
fn folder(root: &Path, id: &str) -> Result<PathBuf, String> {
    let ok = !id.is_empty()
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && !id.starts_with('.');
    if !ok {
        return Err("That share isn't one of Flow's.".into());
    }
    Ok(root.join(id))
}

/// Every complete share, oldest first. A folder still being written, or one
/// whose manifest can't be read, is left for next time.
pub fn list(root: &Path) -> Vec<Share> {
    let Ok(entries) = std::fs::read_dir(root) else { return Vec::new() };
    let mut shares: Vec<Share> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let dir = e.path();
            let raw = std::fs::read_to_string(dir.join(MANIFEST)).ok()?;
            let mut share: Share = serde_json::from_str(&raw).ok()?;
            share.id = dir.file_name()?.to_string_lossy().into_owned();
            share.files = share
                .files
                .iter()
                // Names only: a path in the manifest can't point elsewhere.
                .filter_map(|f| Path::new(f).file_name().map(|n| dir.join(n)))
                .filter(|p| p.is_file())
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            Some(share)
        })
        .collect();
    shares.sort_by(|a, b| a.at.cmp(&b.at).then_with(|| a.id.cmp(&b.id)));
    shares
}

/// Moves a share's files somewhere that outlives it, for a chat that will
/// read them again later, and clears the share. Returns the new paths.
pub fn claim(root: &Path, id: &str, keep: &Path) -> Result<Vec<String>, String> {
    let from = folder(root, id)?;
    let share = list(root).into_iter().find(|s| s.id == id).ok_or("That share has already been taken in.")?;
    let to = keep.join(id);
    std::fs::create_dir_all(&to).map_err(|e| format!("The shared files could not be kept: {e}"))?;
    let mut kept = Vec::new();
    for file in &share.files {
        let src = PathBuf::from(file);
        let Some(name) = src.file_name() else { continue };
        let dst = to.join(name);
        if std::fs::rename(&src, &dst).is_err() {
            std::fs::copy(&src, &dst).map_err(|e| format!("The shared files could not be kept: {e}"))?;
        }
        kept.push(dst.to_string_lossy().into_owned());
    }
    let _ = std::fs::remove_dir_all(&from);
    Ok(kept)
}

/// Clears a share once it has been dealt with.
pub fn remove(root: &Path, id: &str) -> Result<(), String> {
    let dir = folder(root, id)?;
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("The share could not be cleared: {e}"))?;
    }
    Ok(())
}

/// What Claude is sent for a shared file read as a capture: pictures and
/// PDFs, as themselves. Anything else isn't something a capture can read.
pub fn media_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_string_lossy().to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "pdf" => "application/pdf",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("flow-shared-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn share(root: &Path, id: &str, manifest: &str, files: &[&str]) {
        let dir = root.join(id);
        std::fs::create_dir_all(&dir).unwrap();
        for f in files {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        if !manifest.is_empty() {
            std::fs::write(dir.join(MANIFEST), manifest).unwrap();
        }
    }

    #[test]
    fn lists_complete_shares_oldest_first() {
        let root = temp();
        share(&root, "b", r#"{"at":"2026-11-30T10:00:00Z","intent":"ask","files":["s.pdf"]}"#, &["s.pdf"]);
        share(&root, "a", r#"{"at":"2026-11-30T09:00:00Z","files":["r.jpg"],"note":"lunch","account":"HDFC Card","when":"2026-11-29","hold":true,"folderId":"f1","labelIds":["l1"]}"#, &["r.jpg"]);
        // Still being written: no manifest yet.
        share(&root, "c", "", &["half.png"]);
        let got = list(&root);
        assert_eq!(got.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!(got[0].intent, "log");
        assert_eq!(got[0].note, "lunch");
        assert_eq!(got[0].account, "HDFC Card");
        assert_eq!(got[1].account, "");
        assert_eq!((got[0].when.as_str(), got[0].hold), ("2026-11-29", true));
        assert_eq!((got[0].folder_id.as_str(), got[0].label_ids.clone()), ("f1", vec!["l1".to_string()]));
        assert!(!got[1].hold);
        assert_eq!(got[1].files, [root.join("b/s.pdf").to_string_lossy().into_owned()]);
    }

    #[test]
    fn a_manifest_cannot_point_outside_its_folder() {
        let root = temp();
        share(&root, "a", r#"{"files":["../../etc/passwd","missing.png","r.png"]}"#, &["r.png"]);
        let got = list(&root);
        assert_eq!(got[0].files, [root.join("a/r.png").to_string_lossy().into_owned()]);
        assert!(remove(&root, "../a").is_err());
    }

    #[test]
    fn claiming_moves_the_files_and_clears_the_share() {
        let root = temp();
        let keep = temp();
        share(&root, "a", r#"{"intent":"ask","files":["s.pdf"]}"#, &["s.pdf"]);
        let kept = claim(&root, "a", &keep).unwrap();
        assert_eq!(kept, [keep.join("a/s.pdf").to_string_lossy().into_owned()]);
        assert!(keep.join("a/s.pdf").is_file());
        assert!(!root.join("a").exists());
        assert!(list(&root).is_empty());
    }

    #[test]
    fn media_types() {
        assert_eq!(media_type(Path::new("a.JPG")), Some("image/jpeg"));
        assert_eq!(media_type(Path::new("a.pdf")), Some("application/pdf"));
        assert_eq!(media_type(Path::new("a.csv")), None);
    }
}
