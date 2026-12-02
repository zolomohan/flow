//! The shared book over Wi-Fi: the phone and the Mac talk to each other
//! directly when they are on the same network, with no iCloud in between.
//!
//! This is a way of carrying the shared folder, not a second kind of sync.
//! `companion.rs` already keeps one book on two devices through a folder: the
//! owner publishes a snapshot (`book.sqlite3` + `book.json`) and each
//! companion appends its changes to `ops/<device>.jsonl`. Every file there
//! has exactly one writer, so two copies of the folder can be brought level
//! by plain rules: a snapshot goes from the owner to the companion, and of
//! two copies of an ops file the one that has got further wins. A round over
//! Wi-Fi does just that, then has each side do what it does with a folder
//! anyway: the owner applies the ops and publishes, the companion takes the
//! snapshot in and lays its own pending changes back over it.
//!
//! ```text
//!   phone (client)                                      Mac (server, always listening)
//!   ─────────────                                       ──────────────────────────────
//!   hello + nonce          ───────────────────────▶
//!                          ◀───────────────────────    hello + nonce
//!   ── every frame from here sealed with the pair key and both nonces ──
//!   manifest               ───────────────────────▶    (role, snapshot version, ops seqs)
//!   put ops / snapshot     ───────────────────────▶
//!   round                  ───────────────────────▶    apply + publish, or catch up
//!   get snapshot / ops     ◀───────────────────────
//!   (local round, and a last push when the phone holds the book)
//! ```
//!
//! **Pairing.** The Mac shows a six-digit code for a few minutes. The phone
//! sends a SPAKE2 message made from the code, the Mac answers with its own,
//! and both arrive at the same key without the code ever crossing the
//! network; someone listening learns nothing they can guess the code from
//! offline. Each side then proves it has the key before anything is saved.
//! Three wrong tries close the window. The key is kept in a small file in
//! the app's data folder, not in the book: the book is copied to the other
//! device and into backups, and the key has no business in either.
//!
//! **Finding each other.** The Mac advertises `_flow-sync._tcp` over Bonjour.
//! The phone remembers the Mac's `.local` name and its last address from
//! pairing and tries those first, and looks it up over Bonjour when neither
//! answers (a new address after a router restart).
//!
//! The phone never listens: iOS stops an app's sockets once it is in the
//! background, so the phone always starts a round and the Mac always answers.

use base64::Engine as _;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::companion::{self, Role};
use crate::db::{oops, Result};

/// The Bonjour service type both apps use.
#[cfg_attr(not(target_vendor = "apple"), allow(dead_code))]
pub const SERVICE: &str = "_flow-sync._tcp";
/// The port the Mac asks for first. Any free one does if it is taken; the
/// port goes out in Bonjour and in pairing either way.
pub const PORT: u16 = 47821;
/// Bumped when a frame or a request changes shape.
const PROTOCOL: u64 = 1;
/// How long a pairing code stays good.
const PAIR_WINDOW: Duration = Duration::from_secs(300);
/// Wrong codes allowed before the window shuts.
const PAIR_TRIES: u8 = 3;
/// What the two sides tie the pairing exchange to.
const PAIR_IDENTITY: &[u8] = b"flow wifi sync pairing v1";
/// No frame is bigger than this: a book is a few megabytes.
const MAX_FRAME: usize = 512 * 1024 * 1024;
/// How long a connect may take before the next address is tried.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
/// How long either side waits for the next frame.
const IO_TIMEOUT: Duration = Duration::from_secs(60);
/// The file in the app's data folder that holds who this device is paired
/// with.
pub const STORE_FILE: &str = "wifi-sync.json";

// ---------------------------------------------------------------- the store

/// A device this one is paired with.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Peer {
    id: String,
    name: String,
    /// The pair key, hex. Never leaves this file.
    key: String,
    /// The Mac's `.local` name, when the peer is the one that listens.
    #[serde(default)]
    host: Option<String>,
    /// Its address when it was last reached.
    #[serde(default)]
    addr: Option<String>,
    #[serde(default)]
    port: u16,
    paired_at: String,
    #[serde(default)]
    last_sync: Option<String>,
    #[serde(default)]
    last_error: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Store {
    /// This device's id for pairing. Made once.
    #[serde(default)]
    id: String,
    #[serde(default)]
    peers: Vec<Peer>,
    /// Sync on its own as well as on Sync now.
    #[serde(default = "yes")]
    auto: bool,
}

fn yes() -> bool {
    true
}

/// A device this one is paired with, as Settings shows it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PeerView {
    pub id: String,
    pub name: String,
    pub host: Option<String>,
    pub addr: Option<String>,
    pub port: u16,
    pub paired_at: String,
    pub last_sync: Option<String>,
    pub last_error: Option<String>,
}

/// Where the Mac can be reached, while it listens.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Listening {
    pub host: Option<String>,
    pub addr: Option<String>,
    pub port: u16,
}

/// An open pairing window, for the Mac to show.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PairingView {
    pub code: String,
    pub seconds_left: u64,
}

/// Wi-Fi sync as Settings sees it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub name: String,
    pub listening: Option<Listening>,
    pub pairing: Option<PairingView>,
    pub peers: Vec<PeerView>,
    pub auto: bool,
    /// A round is running now.
    pub syncing: bool,
}

struct Pairing {
    code: String,
    until: Instant,
    failures: u8,
}

/// Everything Wi-Fi sync keeps while the app runs.
pub struct Wifi {
    path: PathBuf,
    name: String,
    store: Mutex<Store>,
    pairing: Mutex<Option<Pairing>>,
    listening: Mutex<Option<Listening>>,
    /// One round at a time, whichever side started it.
    busy: Mutex<()>,
    syncing: std::sync::atomic::AtomicBool,
}

impl Wifi {
    /// Opens the store at `path`, making this device's id the first time.
    pub fn open(path: PathBuf, name: String) -> Wifi {
        let mut store: Store = std::fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or(Store { auto: true, ..Default::default() });
        let fresh = store.id.is_empty();
        if fresh {
            store.id = uuid::Uuid::new_v4().to_string();
        }
        let wifi = Wifi {
            path,
            name,
            store: Mutex::new(store),
            pairing: Mutex::new(None),
            listening: Mutex::new(None),
            busy: Mutex::new(()),
            syncing: Default::default(),
        };
        if fresh {
            let _ = wifi.save();
        }
        wifi
    }

    fn save(&self) -> Result<()> {
        let store = self.store.lock().map_err(oops)?.clone();
        let tmp = self.path.with_extension("json.tmp");
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir).map_err(oops)?;
        }
        std::fs::write(&tmp, serde_json::to_vec_pretty(&store).map_err(oops)?).map_err(oops)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
        }
        std::fs::rename(&tmp, &self.path).map_err(oops)
    }

    fn id(&self) -> String {
        self.store.lock().map(|s| s.id.clone()).unwrap_or_default()
    }

    fn peer(&self, id: &str) -> Option<Peer> {
        self.store.lock().ok()?.peers.iter().find(|p| p.id == id).cloned()
    }

    fn update_peer(&self, id: &str, f: impl FnOnce(&mut Peer)) -> Result<()> {
        {
            let mut store = self.store.lock().map_err(oops)?;
            if let Some(p) = store.peers.iter_mut().find(|p| p.id == id) {
                f(p);
            }
        }
        self.save()
    }

    fn add_peer(&self, peer: Peer) -> Result<()> {
        {
            let mut store = self.store.lock().map_err(oops)?;
            store.peers.retain(|p| p.id != peer.id);
            store.peers.push(peer);
        }
        self.save()
    }

    /// Unpairs a device. Its key is gone; it has to pair again to sync.
    pub fn forget(&self, id: &str) -> Result<()> {
        self.store.lock().map_err(oops)?.peers.retain(|p| p.id != id);
        self.save()
    }

    pub fn set_auto(&self, on: bool) -> Result<()> {
        self.store.lock().map_err(oops)?.auto = on;
        self.save()
    }

    pub fn status(&self) -> Status {
        let store = self.store.lock().map(|s| s.clone()).unwrap_or_default();
        let pairing = self.pairing.lock().ok().and_then(|p| {
            p.as_ref().and_then(|p| {
                let left = p.until.saturating_duration_since(Instant::now()).as_secs();
                (left > 0).then(|| PairingView { code: p.code.clone(), seconds_left: left })
            })
        });
        Status {
            name: self.name.clone(),
            listening: self.listening.lock().ok().and_then(|l| l.clone()),
            pairing,
            peers: store
                .peers
                .iter()
                .map(|p| PeerView {
                    id: p.id.clone(),
                    name: p.name.clone(),
                    host: p.host.clone(),
                    addr: p.addr.clone(),
                    port: p.port,
                    paired_at: p.paired_at.clone(),
                    last_sync: p.last_sync.clone(),
                    last_error: p.last_error.clone(),
                })
                .collect(),
            auto: store.auto,
            syncing: self.syncing.load(std::sync::atomic::Ordering::Relaxed),
        }
    }

    /// Opens a pairing window and returns its code.
    pub fn start_pairing(&self) -> Result<PairingView> {
        let n = u32::from_be_bytes(random::<4>()) % 1_000_000;
        let code = format!("{n:06}");
        *self.pairing.lock().map_err(oops)? =
            Some(Pairing { code: code.clone(), until: Instant::now() + PAIR_WINDOW, failures: 0 });
        Ok(PairingView { code, seconds_left: PAIR_WINDOW.as_secs() })
    }

    pub fn stop_pairing(&self) {
        if let Ok(mut p) = self.pairing.lock() {
            *p = None;
        }
    }

    fn open_code(&self) -> Option<String> {
        let p = self.pairing.lock().ok()?;
        p.as_ref().filter(|p| p.until > Instant::now()).map(|p| p.code.clone())
    }

    fn pairing_failed(&self) {
        if let Ok(mut guard) = self.pairing.lock() {
            if let Some(p) = guard.as_mut() {
                p.failures += 1;
                if p.failures >= PAIR_TRIES {
                    *guard = None;
                }
            }
        }
    }
}

// ------------------------------------------------------------------- crypto

fn random<const N: usize>() -> [u8; N] {
    let mut out = [0u8; N];
    getrandom::getrandom(&mut out).expect("the system has no randomness to give");
    out
}

fn sha(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    for p in parts {
        h.update((p.len() as u64).to_be_bytes());
        h.update(p);
    }
    h.finalize().into()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(s: &str) -> Result<Vec<u8>> {
    if s.len() % 2 != 0 {
        return Err("A key that isn't one.".into());
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).map_err(oops))
        .collect()
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn unb64(v: &Value) -> Result<Vec<u8>> {
    base64::engine::general_purpose::STANDARD
        .decode(v.as_str().unwrap_or_default())
        .map_err(oops)
}

// ------------------------------------------------------------------ framing

/// One connection. Frames are a four-byte length and then the bytes; once
/// `seal` has been called every frame is sealed, each with its own nonce
/// from a counter, so a frame can't be replayed, reordered or carried over
/// from another connection.
struct Channel {
    stream: TcpStream,
    cipher: Option<ChaCha20Poly1305>,
    /// 0 for the side that connected, 1 for the side that answered.
    side: u8,
    sent: u64,
    received: u64,
}

impl Channel {
    fn new(stream: TcpStream, side: u8) -> Result<Channel> {
        stream.set_read_timeout(Some(IO_TIMEOUT)).map_err(oops)?;
        stream.set_write_timeout(Some(IO_TIMEOUT)).map_err(oops)?;
        let _ = stream.set_nodelay(true);
        Ok(Channel { stream, cipher: None, side, sent: 0, received: 0 })
    }

    fn seal(&mut self, key: &[u8; 32]) {
        self.cipher = Some(ChaCha20Poly1305::new(Key::from_slice(key)));
    }

    fn nonce(side: u8, n: u64) -> [u8; 12] {
        let mut out = [0u8; 12];
        out[0] = side;
        out[4..].copy_from_slice(&n.to_be_bytes());
        out
    }

    fn write_frame(&mut self, bytes: &[u8]) -> Result<()> {
        let bytes = match &self.cipher {
            Some(c) => {
                let nonce = Self::nonce(self.side, self.sent);
                self.sent += 1;
                c.encrypt(Nonce::from_slice(&nonce), Payload { msg: bytes, aad: b"flow" })
                    .map_err(|_| "A frame could not be sealed.".to_string())?
            }
            None => bytes.to_vec(),
        };
        self.stream.write_all(&(bytes.len() as u32).to_be_bytes()).map_err(lost)?;
        self.stream.write_all(&bytes).map_err(lost)?;
        self.stream.flush().map_err(lost)
    }

    fn read_frame(&mut self) -> Result<Vec<u8>> {
        let mut len = [0u8; 4];
        self.stream.read_exact(&mut len).map_err(lost)?;
        let len = u32::from_be_bytes(len) as usize;
        if len > MAX_FRAME {
            return Err("The other device sent more than a book's worth at once.".into());
        }
        let mut buf = vec![0u8; len];
        self.stream.read_exact(&mut buf).map_err(lost)?;
        match &self.cipher {
            Some(c) => {
                let nonce = Self::nonce(1 - self.side, self.received);
                self.received += 1;
                c.decrypt(Nonce::from_slice(&nonce), Payload { msg: &buf, aad: b"flow" })
                    .map_err(|_| "The other device isn't using the key this one paired with. Pair them again.".into())
            }
            None => Ok(buf),
        }
    }

    /// A message: a JSON head and, after it, raw bytes (a book, an ops file).
    fn send(&mut self, head: &Value, body: &[u8]) -> Result<()> {
        let head = serde_json::to_vec(head).map_err(oops)?;
        let mut frame = Vec::with_capacity(4 + head.len() + body.len());
        frame.extend_from_slice(&(head.len() as u32).to_be_bytes());
        frame.extend_from_slice(&head);
        frame.extend_from_slice(body);
        self.write_frame(&frame)
    }

    fn recv(&mut self) -> Result<(Value, Vec<u8>)> {
        let frame = self.read_frame()?;
        if frame.len() < 4 {
            return Err("The other device sent something this one can't read.".into());
        }
        let n = u32::from_be_bytes(frame[..4].try_into().unwrap()) as usize;
        if frame.len() < 4 + n {
            return Err("The other device sent something this one can't read.".into());
        }
        let head: Value = serde_json::from_slice(&frame[4..4 + n]).map_err(oops)?;
        if head["t"] == "err" {
            return Err(head["msg"].as_str().unwrap_or("The other device said no.").to_string());
        }
        Ok((head, frame[4 + n..].to_vec()))
    }

    fn ask(&mut self, head: Value, body: &[u8]) -> Result<(Value, Vec<u8>)> {
        self.send(&head, body)?;
        self.recv()
    }

    fn refuse(&mut self, msg: &str) {
        let _ = self.send(&json!({ "t": "err", "msg": msg }), &[]);
    }
}

fn lost(e: std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => {
            "The other device stopped answering.".into()
        }
        std::io::ErrorKind::UnexpectedEof | std::io::ErrorKind::ConnectionReset => {
            "The other device closed the connection.".into()
        }
        _ => format!("The connection dropped: {e}"),
    }
}

fn session_key(key: &[u8], client: &[u8], server: &[u8]) -> [u8; 32] {
    sha(&[b"flow wifi session", key, client, server])
}

// ------------------------------------------------------------------- folder

/// What one copy of the shared folder holds: the snapshot's version, and how
/// far each device's ops file has got.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub role: Option<Role>,
    pub snapshot: Option<u64>,
    pub ops: BTreeMap<String, u64>,
}

/// A device name is a file name in the folder, so only plain ones pass.
fn plain(name: &str) -> Result<&str> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok { Ok(name) } else { Err(format!("Not a device name: {name}")) }
}

fn snapshot_version(dir: &Path) -> Option<u64> {
    let meta = std::fs::read(dir.join(companion::SNAPSHOT_META)).ok()?;
    let meta: companion::Snapshot = serde_json::from_slice(&meta).ok()?;
    dir.join(companion::SNAPSHOT).exists().then_some(meta.version)
}

fn last_seq(text: &str) -> u64 {
    companion::parse_ops(text).last().map(|op| op.seq).unwrap_or(0)
}

pub fn manifest(dir: &Path, role: Role) -> Result<Manifest> {
    let mut ops = BTreeMap::new();
    if let Ok(entries) = std::fs::read_dir(dir.join(companion::OPS_DIR)) {
        for e in entries.flatten() {
            let path = e.path();
            if path.extension().is_some_and(|x| x == "jsonl") {
                let name = path.file_stem().unwrap().to_string_lossy().into_owned();
                if plain(&name).is_ok() {
                    let text = std::fs::read_to_string(&path).unwrap_or_default();
                    ops.insert(name, last_seq(&text));
                }
            }
        }
    }
    Ok(Manifest { role: Some(role), snapshot: snapshot_version(dir), ops })
}

/// Writes beside and renames over, so a reader sees the old file or the new.
fn put_file(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(oops)?;
    }
    let name = path.file_name().unwrap().to_string_lossy();
    let tmp = path.with_file_name(format!(".{name}.incoming"));
    std::fs::write(&tmp, bytes).map_err(oops)?;
    std::fs::rename(&tmp, path).map_err(oops)
}

fn read_snapshot(dir: &Path) -> Result<(Vec<u8>, Vec<u8>)> {
    let meta = std::fs::read(dir.join(companion::SNAPSHOT_META)).map_err(oops)?;
    let book = std::fs::read(dir.join(companion::SNAPSHOT)).map_err(oops)?;
    Ok((meta, book))
}

fn write_snapshot(dir: &Path, meta: &[u8], book: &[u8]) -> Result<()> {
    serde_json::from_slice::<companion::Snapshot>(meta).map_err(oops)?;
    if !book.starts_with(b"SQLite format 3\0") {
        return Err("The book that arrived isn't a book.".into());
    }
    // The book before its label: a reader that sees the new label always
    // finds the new book under it.
    put_file(&dir.join(companion::SNAPSHOT), book)?;
    put_file(&dir.join(companion::SNAPSHOT_META), meta)
}

fn ops_path(dir: &Path, device: &str) -> Result<PathBuf> {
    Ok(dir.join(companion::OPS_DIR).join(format!("{}.jsonl", plain(device)?)))
}

fn read_ops_file(dir: &Path, device: &str) -> Result<Vec<u8>> {
    match std::fs::read(ops_path(dir, device)?) {
        Ok(b) => Ok(b),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(oops(e)),
    }
}

/// Takes a copy of an ops file only when it has got further than the one
/// here. Each file has one writer, so the further one is the newer one.
fn write_ops_file(dir: &Path, device: &str, bytes: &[u8]) -> Result<bool> {
    let path = ops_path(dir, device)?;
    let text = std::str::from_utf8(bytes).map_err(oops)?;
    let here = std::fs::read_to_string(&path).unwrap_or_default();
    if last_seq(text) <= last_seq(&here) {
        return Ok(false);
    }
    put_file(&path, bytes)?;
    Ok(true)
}

// --------------------------------------------------------------------- host

/// What a round did on one device.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Round {
    /// Changes from the other device applied to the book of record.
    pub applied: u64,
    /// Changes held for a person.
    pub held: u64,
    /// The snapshot version taken in, on a companion.
    pub caught_up: Option<u64>,
}

impl Round {
    fn add(&mut self, other: &Round) {
        self.applied += other.applied;
        self.held += other.held;
        self.caught_up = other.caught_up.or(self.caught_up);
    }
}

/// The book, as Wi-Fi sync needs to reach it. The app hands its open book
/// over through this; the tests hand over a pair of books on disk.
pub trait Host: Send + Sync {
    /// The shared folder, set to a folder of the app's own first if none is.
    fn folder(&self) -> Result<PathBuf>;
    fn role(&self) -> Result<Role>;
    /// What the device does with the folder: the owner applies and
    /// publishes, a companion catches up.
    fn round(&self) -> Result<Round>;
    /// The owner publishes a last snapshot and becomes a companion.
    fn hand_over(&self) -> Result<()>;
    /// The folder's snapshot becomes this device's book of record.
    fn take_over(&self) -> Result<()>;
    /// A copy of the book as it is, into the device's backups, before
    /// anything replaces or adds to it.
    fn backup(&self) -> Result<()>;
    /// The other device's book, at `from`, read into this one's (see
    /// `merge.rs`); this device keeps holding the result.
    fn combine(&self, from: &Path, their_version: u64) -> Result<crate::merge::Combined>;
    /// Something in the book changed under the screens.
    fn changed(&self) {}
}

// ------------------------------------------------------------------- server

/// What the Mac's own name and address look like on the network.
#[derive(Debug, Clone)]
pub struct Me {
    pub host: Option<String>,
    pub addr: Option<String>,
}

/// This machine's `.local` name and its address on the network, as the
/// phone should try them.
pub fn me() -> Me {
    let host = local_host_name();
    // A UDP socket "connected" to an outside address sends nothing, but says
    // which of this machine's addresses the route out goes from.
    let addr = UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| {
            s.connect("10.254.254.254:9")?;
            s.local_addr()
        })
        .ok()
        .map(|a| a.ip())
        .filter(|ip| !ip.is_loopback() && !ip.is_unspecified())
        .map(|ip| ip.to_string());
    Me { host, addr }
}

fn local_host_name() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("/usr/sbin/scutil").args(["--get", "LocalHostName"]).output().ok()?;
        let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
        (!name.is_empty()).then(|| format!("{name}.local"))
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

/// This device's name for the other one to show.
pub fn device_name() -> String {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = std::process::Command::new("/usr/sbin/scutil").args(["--get", "ComputerName"]).output() {
            let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !name.is_empty() {
                return name;
            }
        }
        "Mac".into()
    }
    #[cfg(target_os = "ios")]
    {
        "iPhone".into()
    }
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    {
        "This computer".into()
    }
}

/// Starts listening, on the usual port when it is free, and advertises the
/// service over Bonjour. Returns where it listens.
pub fn listen(wifi: Arc<Wifi>, host: Arc<dyn Host>) -> Result<Listening> {
    let listener = TcpListener::bind(("0.0.0.0", PORT))
        .or_else(|_| TcpListener::bind(("0.0.0.0", 0)))
        .map_err(oops)?;
    let port = listener.local_addr().map_err(oops)?.port();
    let me = me();
    let here = Listening { host: me.host, addr: me.addr, port };
    *wifi.listening.lock().map_err(oops)? = Some(here.clone());
    bonjour::advertise(&wifi.name, port, &wifi.id());

    std::thread::Builder::new()
        .name("wifi-sync".into())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                let wifi = wifi.clone();
                let host = host.clone();
                let _ = std::thread::Builder::new().name("wifi-sync-peer".into()).spawn(move || {
                    let _ = serve(stream, &wifi, host.as_ref());
                });
            }
        })
        .map_err(oops)?;
    Ok(here)
}

/// One connection from the phone, start to end.
pub fn serve(stream: TcpStream, wifi: &Wifi, host: &dyn Host) -> Result<()> {
    let mut ch = Channel::new(stream, 1)?;
    let (hello, _) = ch.recv()?;
    if hello["v"].as_u64() != Some(PROTOCOL) {
        ch.refuse("The two apps are different versions. Update flow on both.");
        return Err("A different version tried to sync.".into());
    }
    match hello["t"].as_str() {
        Some("pair") => serve_pairing(ch, wifi, &hello),
        Some("hello") => serve_sync(ch, wifi, host, &hello),
        _ => {
            ch.refuse("This one doesn't know what that is.");
            Ok(())
        }
    }
}

fn serve_pairing(mut ch: Channel, wifi: &Wifi, hello: &Value) -> Result<()> {
    let Some(code) = wifi.open_code() else {
        ch.refuse("Pairing isn't open on the Mac. Choose Pair a phone there first.");
        return Ok(());
    };
    let their_msg = unb64(&hello["spake"])?;
    let (spake, ours) = spake2::Spake2::<spake2::Ed25519Group>::start_symmetric(
        &spake2::Password::new(code.as_bytes()),
        &spake2::Identity::new(PAIR_IDENTITY),
    );
    let shared = match spake.finish(&their_msg) {
        Ok(k) => k,
        Err(_) => {
            wifi.pairing_failed();
            ch.refuse("That didn't look like a pairing request.");
            return Ok(());
        }
    };
    let their_id = hello["id"].as_str().unwrap_or_default().to_string();
    let their_name = hello["name"].as_str().unwrap_or("Phone").to_string();
    let nonce = random::<16>();
    ch.send(&json!({ "t": "pair", "id": wifi.id(), "name": wifi.name, "spake": b64(&ours), "nonce": b64(&nonce) }), &[])?;

    // Both sides prove they hold the same key before either keeps it. A
    // wrong code shows up here as a frame that won't open.
    let key = sha(&[b"flow wifi pair key", &shared]);
    ch.seal(&session_key(&key, their_id.as_bytes(), &nonce));
    match ch.recv() {
        Ok((head, _)) if head["t"] == "confirm" => {}
        _ => {
            wifi.pairing_failed();
            return Err("A pairing try with the wrong code.".into());
        }
    }
    wifi.add_peer(Peer {
        id: their_id,
        name: their_name,
        key: hex(&key),
        host: None,
        addr: None,
        port: 0,
        paired_at: chrono::Utc::now().to_rfc3339(),
        last_sync: None,
        last_error: None,
    })?;
    wifi.stop_pairing();
    ch.send(&json!({ "t": "confirm" }), &[])?;
    Ok(())
}

fn serve_sync(mut ch: Channel, wifi: &Wifi, host: &dyn Host, hello: &Value) -> Result<()> {
    let their_id = hello["id"].as_str().unwrap_or_default().to_string();
    let Some(peer) = wifi.peer(&their_id) else {
        ch.refuse("This Mac isn't paired with this phone any more. Pair them again.");
        return Ok(());
    };
    let client_nonce = unb64(&hello["nonce"])?;
    let nonce = random::<16>();
    ch.send(&json!({ "t": "hello", "id": wifi.id(), "name": wifi.name, "nonce": b64(&nonce) }), &[])?;
    ch.seal(&session_key(&unhex(&peer.key)?, &client_nonce, &nonce));

    let _busy = match wifi.busy.try_lock() {
        Ok(g) => g,
        Err(_) => {
            ch.refuse("The Mac is in the middle of another sync. Try again in a moment.");
            return Ok(());
        }
    };
    wifi.syncing.store(true, std::sync::atomic::Ordering::Relaxed);
    let out = serve_requests(&mut ch, host);
    wifi.syncing.store(false, std::sync::atomic::Ordering::Relaxed);
    let at = chrono::Utc::now().to_rfc3339();
    let _ = wifi.update_peer(&their_id, |p| match &out {
        Ok(true) => {
            p.last_sync = Some(at);
            p.last_error = None;
        }
        Ok(false) => {}
        Err(e) => p.last_error = Some(e.clone()),
    });
    out.map(|_| ())
}

/// Answers requests until the phone says it is done. `Ok(true)` when it
/// finished cleanly.
fn serve_requests(ch: &mut Channel, host: &dyn Host) -> Result<bool> {
    let mut changed = false;
    let out = loop {
        let (req, body) = ch.recv()?;
        let answer = (|| -> Result<(Value, Vec<u8>)> {
            let dir = host.folder()?;
            Ok(match req["op"].as_str().unwrap_or_default() {
                "manifest" => (json!(manifest(&dir, host.role()?)?), Vec::new()),
                "put_snapshot" => {
                    if host.role()? == Role::Owner {
                        return Err("The Mac holds the book, so it only sends copies of it.".into());
                    }
                    let meta = unb64(&req["meta"])?;
                    write_snapshot(&dir, &meta, &body)?;
                    (json!({ "ok": true }), Vec::new())
                }
                "get_snapshot" => {
                    let (meta, book) = read_snapshot(&dir)?;
                    (json!({ "meta": b64(&meta) }), book)
                }
                "put_ops" => {
                    let device = req["device"].as_str().unwrap_or_default();
                    (json!({ "taken": write_ops_file(&dir, device, &body)? }), Vec::new())
                }
                "get_ops" => {
                    let device = req["device"].as_str().unwrap_or_default();
                    (json!({}), read_ops_file(&dir, device)?)
                }
                "round" => {
                    let r = host.round()?;
                    changed = true;
                    (json!(r), Vec::new())
                }
                "hand_over" => {
                    // Its book is about to be replaced by the combined one.
                    host.backup()?;
                    host.hand_over()?;
                    changed = true;
                    (json!({ "ok": true }), Vec::new())
                }
                "bye" => (json!({ "bye": true }), Vec::new()),
                other => return Err(format!("This Mac doesn't know how to {other}.")),
            })
        })();
        match answer {
            Ok((head, body)) => {
                ch.send(&head, &body)?;
                if head["bye"] == true {
                    break Ok(true);
                }
            }
            Err(e) => ch.refuse(&e),
        }
    };
    if changed {
        host.changed();
    }
    out
}

// ------------------------------------------------------------------- client

/// Where to try the other device, best first.
fn addresses(peer: &Peer) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(a) = &peer.addr {
        out.push(format!("{a}:{}", peer.port));
    }
    if let Some(h) = &peer.host {
        out.push(format!("{h}:{}", peer.port));
    }
    out
}

fn connect_any(targets: &[String]) -> Option<(TcpStream, SocketAddr)> {
    for t in targets {
        let Ok(addrs) = t.to_socket_addrs() else { continue };
        let mut addrs: Vec<SocketAddr> = addrs.collect();
        // IPv4 first: a link-local IPv6 address from a .local lookup is the
        // one most often unreachable.
        addrs.sort_by_key(|a| a.is_ipv6());
        for a in addrs {
            if let Ok(s) = TcpStream::connect_timeout(&a, CONNECT_TIMEOUT) {
                return Some((s, a));
            }
        }
    }
    None
}

/// A Mac found on the network.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub name: String,
    pub host: String,
    pub port: u16,
    /// Its pairing id, from the Bonjour record.
    pub id: Option<String>,
}

/// Looks for Macs running flow on this network.
pub fn browse() -> Vec<Found> {
    bonjour::browse(Duration::from_millis(2500))
}

/// Pairs with the Mac at `target` ("name.local:47821" or an address), using
/// the code it shows. Returns the Mac's name.
pub fn pair(wifi: &Wifi, target: &str, code: &str) -> Result<String> {
    let code: String = code.chars().filter(|c| c.is_ascii_digit()).collect();
    if code.len() != 6 {
        return Err("The code is the six digits the Mac shows.".into());
    }
    let target = target.trim();
    let target = if target.contains(':') && !target.starts_with('[') && target.matches(':').count() == 1 {
        target.to_string()
    } else {
        format!("{target}:{PORT}")
    };
    let (stream, addr) = connect_any(&[target.clone()])
        .ok_or_else(|| format!("Couldn't reach {target}. Check both are on the same Wi-Fi and flow is open on the Mac."))?;
    let mut ch = Channel::new(stream, 0)?;
    let (spake, ours) = spake2::Spake2::<spake2::Ed25519Group>::start_symmetric(
        &spake2::Password::new(code.as_bytes()),
        &spake2::Identity::new(PAIR_IDENTITY),
    );
    let my_id = wifi.id();
    let (reply, _) = ch.ask(
        json!({ "t": "pair", "v": PROTOCOL, "id": my_id, "name": wifi.name, "spake": b64(&ours) }),
        &[],
    )?;
    let shared = spake.finish(&unb64(&reply["spake"])?).map_err(|_| "The Mac's answer didn't make sense.".to_string())?;
    let key = sha(&[b"flow wifi pair key", &shared]);
    ch.seal(&session_key(&key, my_id.as_bytes(), &unb64(&reply["nonce"])?));
    ch.send(&json!({ "t": "confirm" }), &[])?;
    match ch.recv() {
        Ok((head, _)) if head["t"] == "confirm" => {}
        _ => return Err("That code didn't match. Check the six digits on the Mac and try again.".into()),
    }
    let name = reply["name"].as_str().unwrap_or("Mac").to_string();
    let host = target.rsplit_once(':').map(|(h, _)| h.to_string()).filter(|h| h.ends_with(".local"));
    wifi.add_peer(Peer {
        id: reply["id"].as_str().unwrap_or_default().to_string(),
        name: name.clone(),
        key: hex(&key),
        host,
        addr: Some(addr.ip().to_string()),
        port: addr.port(),
        paired_at: chrono::Utc::now().to_rfc3339(),
        last_sync: None,
        last_error: None,
    })?;
    Ok(name)
}

/// Opens a sealed connection to a paired Mac.
fn open_session(wifi: &Wifi, peer: &Peer) -> Result<Channel> {
    let (stream, addr) = match connect_any(&addresses(peer)) {
        Some(found) => found,
        None => {
            // The address may have changed since pairing: ask Bonjour.
            let found = browse()
                .into_iter()
                .filter(|f| f.id.as_deref() == Some(&peer.id) || f.id.is_none())
                .map(|f| format!("{}:{}", f.host.trim_end_matches('.'), f.port))
                .collect::<Vec<_>>();
            connect_any(&found).ok_or_else(|| {
                format!("Couldn't find {} on this Wi-Fi. Check flow is open on it and both are on the same network.", peer.name)
            })?
        }
    };
    if peer.addr.as_deref() != Some(&addr.ip().to_string()) || peer.port != addr.port() {
        let _ = wifi.update_peer(&peer.id, |p| {
            p.addr = Some(addr.ip().to_string());
            p.port = addr.port();
        });
    }
    let mut ch = Channel::new(stream, 0)?;
    let nonce = random::<16>();
    let (reply, _) = ch.ask(json!({ "t": "hello", "v": PROTOCOL, "id": wifi.id(), "nonce": b64(&nonce) }), &[])?;
    if reply["id"].as_str() != Some(&peer.id) {
        return Err(format!("Something else answered where {} was. Pair again if it is a new Mac.", peer.name));
    }
    ch.seal(&session_key(&unhex(&peer.key)?, &nonce, &unb64(&reply["nonce"])?));
    Ok(ch)
}

fn remote_manifest(ch: &mut Channel) -> Result<Manifest> {
    let (head, _) = ch.ask(json!({ "op": "manifest" }), &[])?;
    serde_json::from_value(head).map_err(oops)
}

fn remote_round(ch: &mut Channel) -> Result<Round> {
    let (head, _) = ch.ask(json!({ "op": "round" }), &[])?;
    serde_json::from_value(head).map_err(oops)
}

/// Sends what this side has that the other lacks: the snapshot, when this
/// side holds the book, and any ops file that has got further here.
fn push(ch: &mut Channel, dir: &Path, local: &Manifest, remote: &Manifest) -> Result<bool> {
    let mut sent = false;
    if local.role == Some(Role::Owner) && local.snapshot.is_some() && local.snapshot != remote.snapshot {
        let (meta, book) = read_snapshot(dir)?;
        ch.ask(json!({ "op": "put_snapshot", "meta": b64(&meta) }), &book)?;
        sent = true;
    }
    for (device, seq) in &local.ops {
        if *seq > remote.ops.get(device).copied().unwrap_or(0) {
            ch.ask(json!({ "op": "put_ops", "device": device }), &read_ops_file(dir, device)?)?;
            sent = true;
        }
    }
    Ok(sent)
}

/// Takes what the other side has that this one lacks.
fn pull(ch: &mut Channel, dir: &Path, local: &Manifest, remote: &Manifest) -> Result<bool> {
    let mut took = false;
    if local.role == Some(Role::Companion) && remote.snapshot.is_some() && remote.snapshot != local.snapshot {
        let (head, book) = ch.ask(json!({ "op": "get_snapshot" }), &[])?;
        write_snapshot(dir, &unb64(&head["meta"])?, &book)?;
        took = true;
    }
    for (device, seq) in &remote.ops {
        if *seq > local.ops.get(device).copied().unwrap_or(0) {
            let (_, body) = ch.ask(json!({ "op": "get_ops", "device": device }), &[])?;
            took |= write_ops_file(dir, device, &body)?;
        }
    }
    Ok(took)
}

/// What a round from this side did, for Settings to say.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub peer: String,
    /// Changes the book of record took in, on either side.
    pub applied: u64,
    pub held: u64,
    /// Whether this device's book was replaced with a newer copy.
    pub caught_up: bool,
    /// The first round, when both devices had a book of their own: what
    /// came across from the other one into the shared book.
    #[serde(default)]
    pub combined: Option<crate::merge::Combined>,
    pub at: String,
}

fn peer_or_only(wifi: &Wifi, id: Option<&str>) -> Result<Peer> {
    let store = wifi.store.lock().map_err(oops)?;
    match id {
        Some(id) => store.peers.iter().find(|p| p.id == id).cloned(),
        None => store.peers.first().cloned(),
    }
    .ok_or_else(|| "This device isn't paired with anything yet.".into())
}

/// One whole round with a paired device: what each has that the other
/// lacks goes across, and each does its part with the folder.
pub fn sync(wifi: &Wifi, host: &dyn Host, peer: Option<&str>) -> Result<Report> {
    let peer = peer_or_only(wifi, peer)?;
    let _busy = wifi.busy.try_lock().map_err(|_| "A sync is already running.".to_string())?;
    wifi.syncing.store(true, std::sync::atomic::Ordering::Relaxed);
    let out = sync_with(wifi, host, &peer);
    wifi.syncing.store(false, std::sync::atomic::Ordering::Relaxed);
    let at = chrono::Utc::now().to_rfc3339();
    let _ = wifi.update_peer(&peer.id, |p| match &out {
        Ok(_) => {
            p.last_sync = Some(at.clone());
            p.last_error = None;
        }
        Err(e) => p.last_error = Some(e.clone()),
    });
    out.map(|mut r| {
        r.at = at;
        r
    })
}

fn sync_with(wifi: &Wifi, host: &dyn Host, peer: &Peer) -> Result<Report> {
    let dir = host.folder()?;
    let mut ch = open_session(wifi, peer)?;
    let mut report = Report { peer: peer.name.clone(), ..Default::default() };

    // The phone always ends up holding the book: it is the device that is
    // always to hand, and the one that can't be reached is the Mac. What
    // each side had before is kept either way.
    let remote = remote_manifest(&mut ch)?;
    match (host.role()?, remote.role) {
        // Both have a book of their own, the first time they meet: the
        // Mac's is read into the phone's, and the two share the result.
        (Role::Owner, Some(Role::Owner)) => {
            // Everything that can fail here fails before the Mac is asked to
            // give anything up.
            let incoming = ready_for_combine(&dir)?;
            host.backup()?;
            ch.ask(json!({ "op": "hand_over" }), &[])?;
            report.combined = Some(combine_from(&mut ch, host, &incoming)?);
            host.changed();
        }
        // The Mac has handed its book over but it was never combined here:
        // a first round that stopped partway. Its last copy is still in its
        // folder, so the combine is picked up where it stopped. Combining is
        // safe to repeat: what is already here is matched, not doubled.
        (Role::Owner, Some(Role::Companion)) if peer.last_sync.is_none() && remote.snapshot.is_some() => {
            let incoming = ready_for_combine(&dir)?;
            host.backup()?;
            report.combined = Some(combine_from(&mut ch, host, &incoming)?);
            host.changed();
        }
        // The Mac holds it (paired before the phone held it): it moves here.
        // The Mac's book becomes the phone's, with the phone's queued
        // changes laid on top; nothing the phone had is lost, because what
        // it had was a copy of the Mac's.
        (Role::Companion, Some(Role::Owner)) => {
            host.backup()?;
            ch.ask(json!({ "op": "hand_over" }), &[])?;
            let remote = remote_manifest(&mut ch)?;
            let (head, book) = ch.ask(json!({ "op": "get_snapshot" }), &[])?;
            write_snapshot(&dir, &unb64(&head["meta"])?, &book)?;
            let local = manifest(&dir, Role::Companion)?;
            pull(&mut ch, &dir, &Manifest { snapshot: remote.snapshot, ..local }, &remote)?;
            host.take_over()?;
            host.changed();
            report.caught_up = true;
        }
        // Neither holds it (one was handed over and not taken): the phone
        // takes the last copy it has, and both queues are applied to it.
        (Role::Companion, Some(Role::Companion)) => {
            let remote = remote_manifest(&mut ch)?;
            let local = manifest(&dir, Role::Companion)?;
            pull(&mut ch, &dir, &local, &remote)?;
            host.backup()?;
            host.take_over()?;
            host.changed();
            report.caught_up = true;
        }
        _ => {}
    }

    // First across: this side's news. The other side then does its part.
    let remote = remote_manifest(&mut ch)?;
    let local = manifest(&dir, host.role()?)?;
    // Always a round there, even with nothing sent: the owner may have no
    // snapshot in its folder yet. A round with nothing to do costs nothing.
    push(&mut ch, &dir, &local, &remote)?;
    report_add(&mut report, &remote_round(&mut ch)?);

    // Back: the other side's news, and this side does its part.
    let remote = remote_manifest(&mut ch)?;
    let local = manifest(&dir, host.role()?)?;
    if pull(&mut ch, &dir, &local, &remote)? || local.role == Some(Role::Owner) {
        let r = host.round()?;
        report.caught_up |= r.caught_up.is_some();
        report_add(&mut report, &r);
        host.changed();
    }

    // When this side holds the book, what it just applied goes back once
    // more, so the other device ends the round level with it.
    let remote = remote_manifest(&mut ch)?;
    let local = manifest(&dir, host.role()?)?;
    if push(&mut ch, &dir, &local, &remote)? {
        report_add(&mut report, &remote_round(&mut ch)?);
    }
    ch.ask(json!({ "op": "bye" }), &[])?;
    Ok(report)
}

/// Where the other device's book is put while it is read in, with the
/// folder made and known to be writable.
fn ready_for_combine(dir: &Path) -> Result<PathBuf> {
    let cant = |e: std::io::Error| format!("The sync folder can't be written ({}): {e}", dir.display());
    std::fs::create_dir_all(dir).map_err(cant)?;
    let incoming = dir.join(".combine.sqlite3");
    clear_incoming(&incoming);
    std::fs::write(&incoming, b"").map_err(cant)?;
    clear_incoming(&incoming);
    Ok(incoming)
}

fn clear_incoming(incoming: &Path) {
    for side in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{side}", incoming.display()));
    }
}

/// Takes the other device's last published copy and reads it into this
/// device's book.
fn combine_from(ch: &mut Channel, host: &dyn Host, incoming: &Path) -> Result<crate::merge::Combined> {
    let (head, book) = ch.ask(json!({ "op": "get_snapshot" }), &[])?;
    let meta: companion::Snapshot = serde_json::from_slice(&unb64(&head["meta"])?).map_err(oops)?;
    if !book.starts_with(b"SQLite format 3\0") {
        return Err("The book that arrived isn't a book.".into());
    }
    std::fs::write(incoming, &book).map_err(oops)?;
    let out = host.combine(incoming, meta.version);
    clear_incoming(incoming);
    out
}

fn report_add(report: &mut Report, r: &Round) {
    let mut sum = Round { applied: report.applied, held: report.held, caught_up: None };
    sum.add(r);
    report.applied = sum.applied;
    report.held = sum.held;
}

/// Whether this device should sync on its own: paired, and auto is on.
#[allow(dead_code)]
pub fn auto_peer(wifi: &Wifi) -> Option<String> {
    let store = wifi.store.lock().ok()?;
    if !store.auto {
        return None;
    }
    store.peers.first().map(|p| p.id.clone())
}

/// The ops files present in either manifest, for tests and logs.
#[allow(dead_code)]
fn devices(a: &Manifest, b: &Manifest) -> BTreeSet<String> {
    a.ops.keys().chain(b.ops.keys()).cloned().collect()
}

// ------------------------------------------------------------------ bonjour

#[cfg(target_vendor = "apple")]
mod bonjour {
    //! Bonjour through the system's own DNS-SD calls (`dns_sd.h`, in
    //! libSystem on both macOS and iOS). On the phone this is what the Local
    //! Network permission and `NSBonjourServices` cover; a socket of our own
    //! on the multicast address would need an entitlement Apple hands out
    //! by request.
    use super::{Found, SERVICE};
    use std::ffi::{c_char, c_int, c_void, CStr, CString};
    use std::time::{Duration, Instant};

    type Ref = *mut c_void;

    type RegisterReply =
        extern "C" fn(Ref, u32, i32, *const c_char, *const c_char, *const c_char, *mut c_void);
    type BrowseReply =
        extern "C" fn(Ref, u32, u32, i32, *const c_char, *const c_char, *const c_char, *mut c_void);
    type ResolveReply = extern "C" fn(
        Ref,
        u32,
        u32,
        i32,
        *const c_char,
        *const c_char,
        u16,
        u16,
        *const u8,
        *mut c_void,
    );

    extern "C" {
        fn DNSServiceRegister(
            sd: *mut Ref,
            flags: u32,
            interface: u32,
            name: *const c_char,
            regtype: *const c_char,
            domain: *const c_char,
            host: *const c_char,
            port: u16,
            txt_len: u16,
            txt: *const c_void,
            reply: Option<RegisterReply>,
            context: *mut c_void,
        ) -> i32;
        fn DNSServiceBrowse(
            sd: *mut Ref,
            flags: u32,
            interface: u32,
            regtype: *const c_char,
            domain: *const c_char,
            reply: BrowseReply,
            context: *mut c_void,
        ) -> i32;
        fn DNSServiceResolve(
            sd: *mut Ref,
            flags: u32,
            interface: u32,
            name: *const c_char,
            regtype: *const c_char,
            domain: *const c_char,
            reply: ResolveReply,
            context: *mut c_void,
        ) -> i32;
        fn DNSServiceRefSockFD(sd: Ref) -> c_int;
        fn DNSServiceProcessResult(sd: Ref) -> i32;
        fn DNSServiceRefDeallocate(sd: Ref);
        fn poll(fds: *mut PollFd, nfds: u32, timeout: c_int) -> c_int;
    }

    #[repr(C)]
    struct PollFd {
        fd: c_int,
        events: i16,
        revents: i16,
    }
    const POLLIN: i16 = 0x0001;

    /// A TXT record: one `id=…` entry, length-prefixed.
    fn txt(id: &str) -> Vec<u8> {
        let entry = format!("id={id}");
        let entry = &entry.as_bytes()[..entry.len().min(255)];
        let mut out = vec![entry.len() as u8];
        out.extend_from_slice(entry);
        out
    }

    fn read_txt(txt: &[u8]) -> Option<String> {
        let mut i = 0;
        while i < txt.len() {
            let n = txt[i] as usize;
            let entry = txt.get(i + 1..i + 1 + n)?;
            if let Some(v) = entry.strip_prefix(b"id=") {
                return Some(String::from_utf8_lossy(v).into_owned());
            }
            i += 1 + n;
        }
        None
    }

    /// Advertises the service for as long as the app runs.
    pub fn advertise(name: &str, port: u16, id: &str) {
        let name = CString::new(format!("flow on {name}").replace('\0', "")).unwrap_or_default();
        let regtype = CString::new(SERVICE).unwrap();
        let record = txt(id);
        let mut sd: Ref = std::ptr::null_mut();
        let err = unsafe {
            DNSServiceRegister(
                &mut sd,
                0,
                0,
                name.as_ptr(),
                regtype.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                port.to_be(),
                record.len() as u16,
                record.as_ptr() as *const c_void,
                None,
                std::ptr::null_mut(),
            )
        };
        if err != 0 {
            eprintln!("Bonjour could not advertise wifi sync: {err}");
            return;
        }
        // The registration lasts as long as its connection to the daemon,
        // which is the life of the app. Its replies are read off on a thread
        // so the daemon's socket never fills.
        let sd = sd as usize;
        let _ = std::thread::Builder::new().name("bonjour".into()).spawn(move || loop {
            let sd = sd as Ref;
            if !wait(sd, Duration::from_secs(3600)) {
                continue;
            }
            if unsafe { DNSServiceProcessResult(sd) } != 0 {
                break;
            }
        });
    }

    fn wait(sd: Ref, for_: Duration) -> bool {
        let mut fd = PollFd { fd: unsafe { DNSServiceRefSockFD(sd) }, events: POLLIN, revents: 0 };
        let ms = for_.as_millis().min(i32::MAX as u128) as c_int;
        unsafe { poll(&mut fd, 1, ms) > 0 && fd.revents & POLLIN != 0 }
    }

    struct Seen {
        name: String,
        regtype: CString,
        domain: CString,
        interface: u32,
    }

    extern "C" fn on_browse(
        _sd: Ref,
        flags: u32,
        interface: u32,
        err: i32,
        name: *const c_char,
        regtype: *const c_char,
        domain: *const c_char,
        context: *mut c_void,
    ) {
        const ADD: u32 = 0x2;
        if err != 0 || flags & ADD == 0 || name.is_null() {
            return;
        }
        let seen = unsafe { &mut *(context as *mut Vec<Seen>) };
        unsafe {
            seen.push(Seen {
                name: CStr::from_ptr(name).to_string_lossy().into_owned(),
                regtype: CStr::from_ptr(regtype).to_owned(),
                domain: CStr::from_ptr(domain).to_owned(),
                interface,
            });
        }
    }

    extern "C" fn on_resolve(
        _sd: Ref,
        _flags: u32,
        _interface: u32,
        err: i32,
        _full: *const c_char,
        host: *const c_char,
        port: u16,
        txt_len: u16,
        txt: *const u8,
        context: *mut c_void,
    ) {
        if err != 0 || host.is_null() {
            return;
        }
        let out = unsafe { &mut *(context as *mut Option<(String, u16, Option<String>)>) };
        let record = if txt.is_null() { &[][..] } else { unsafe { std::slice::from_raw_parts(txt, txt_len as usize) } };
        let host = unsafe { CStr::from_ptr(host) }.to_string_lossy().into_owned();
        *out = Some((host, u16::from_be(port), read_txt(record)));
    }

    /// Every flow on the network that answers within `for_`.
    pub fn browse(for_: Duration) -> Vec<Found> {
        let regtype = CString::new(SERVICE).unwrap();
        let mut seen: Vec<Seen> = Vec::new();
        let mut sd: Ref = std::ptr::null_mut();
        let err = unsafe {
            DNSServiceBrowse(
                &mut sd,
                0,
                0,
                regtype.as_ptr(),
                std::ptr::null(),
                on_browse,
                &mut seen as *mut Vec<Seen> as *mut c_void,
            )
        };
        if err != 0 {
            return Vec::new();
        }
        let until = Instant::now() + for_;
        while let Some(left) = until.checked_duration_since(Instant::now()) {
            if wait(sd, left) && unsafe { DNSServiceProcessResult(sd) } != 0 {
                break;
            }
        }
        unsafe { DNSServiceRefDeallocate(sd) };

        let mut found = Vec::new();
        for s in seen {
            let name = CString::new(s.name.clone()).unwrap_or_default();
            let mut out: Option<(String, u16, Option<String>)> = None;
            let mut rd: Ref = std::ptr::null_mut();
            let err = unsafe {
                DNSServiceResolve(
                    &mut rd,
                    0,
                    s.interface,
                    name.as_ptr(),
                    s.regtype.as_ptr(),
                    s.domain.as_ptr(),
                    on_resolve,
                    &mut out as *mut _ as *mut c_void,
                )
            };
            if err != 0 {
                continue;
            }
            let until = Instant::now() + Duration::from_millis(1500);
            while out.is_none() {
                let Some(left) = until.checked_duration_since(Instant::now()) else { break };
                if wait(rd, left) {
                    if unsafe { DNSServiceProcessResult(rd) } != 0 {
                        break;
                    }
                } else {
                    break;
                }
            }
            unsafe { DNSServiceRefDeallocate(rd) };
            if let Some((host, port, id)) = out {
                let name = s.name.strip_prefix("flow on ").unwrap_or(&s.name).to_string();
                if !found.iter().any(|f: &Found| f.host == host && f.port == port) {
                    found.push(Found { name, host: host.trim_end_matches('.').to_string(), port, id });
                }
            }
        }
        found
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn a_txt_record_reads_back() {
            assert_eq!(super::read_txt(&super::txt("abc")), Some("abc".into()));
        }
    }
}

#[cfg(not(target_vendor = "apple"))]
mod bonjour {
    //! Bonjour is Apple's; elsewhere there is nothing to advertise or find,
    //! and the phone is reached by its address.
    use super::Found;
    use std::time::Duration;

    pub fn advertise(_name: &str, _port: u16, _id: &str) {}

    pub fn browse(_for: Duration) -> Vec<Found> {
        Vec::new()
    }
}

// -------------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use rusqlite::Connection;

    /// A device for the tests: a book on disk, its folder, and Wi-Fi sync.
    struct Device {
        conn: Mutex<Option<Connection>>,
        book: PathBuf,
        dir: PathBuf,
    }

    impl Device {
        fn new(name: &str) -> Arc<Device> {
            let root = std::env::temp_dir().join(format!("flow-wifi-{name}-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&root).unwrap();
            let book = root.join("midas.sqlite3");
            let conn = db::open(&book).unwrap();
            Arc::new(Device { conn: Mutex::new(Some(conn)), book, dir: root.join("sync") })
        }

        fn with<T>(&self, f: impl FnOnce(&Connection) -> T) -> T {
            f(self.conn.lock().unwrap().as_ref().unwrap())
        }

        fn swap<T>(&self, f: impl FnOnce(Connection, &Path) -> Result<(Connection, T)>) -> Result<T> {
            let mut guard = self.conn.lock().unwrap();
            let conn = guard.take().unwrap();
            match f(conn, &self.book) {
                Ok((c, out)) => {
                    *guard = Some(c);
                    Ok(out)
                }
                Err(e) => {
                    *guard = Some(db::open(&self.book).unwrap());
                    Err(e)
                }
            }
        }
    }

    impl Host for Device {
        fn folder(&self) -> Result<PathBuf> {
            self.with(|c| {
                if companion::dir(c)?.is_none() {
                    db::set_setting(c, companion::DIR_SETTING, &self.dir.to_string_lossy())?;
                }
                Ok(companion::dir(c)?.unwrap())
            })
        }
        fn role(&self) -> Result<Role> {
            self.with(companion::role)
        }
        fn round(&self) -> Result<Round> {
            let caught = self.swap(companion::catch_up)?;
            let applied = self.with(companion::sync)?.unwrap_or_default();
            Ok(Round { applied: applied.applied, held: applied.held, caught_up: caught.map(|c| c.version) })
        }
        fn hand_over(&self) -> Result<()> {
            self.with(companion::hand_over).map(|_| ())
        }
        fn take_over(&self) -> Result<()> {
            self.swap(companion::take_over).map(|_| ())
        }
        fn backup(&self) -> Result<()> {
            Ok(())
        }
        fn combine(&self, from: &Path, their_version: u64) -> Result<crate::merge::Combined> {
            self.with(|c| companion::combine(c, from, their_version))
        }
    }

    fn wifi(name: &str) -> Arc<Wifi> {
        let path = std::env::temp_dir().join(format!("flow-wifi-store-{name}-{}.json", uuid::Uuid::new_v4()));
        Arc::new(Wifi::open(path, name.into()))
    }

    /// The Mac: listening on loopback, on a port of its own.
    fn mac_listening(wifi: Arc<Wifi>, host: Arc<Device>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            for s in listener.incoming().flatten() {
                let w = wifi.clone();
                let h = host.clone();
                std::thread::spawn(move || {
                    let _ = serve(s, &w, h.as_ref());
                });
            }
        });
        addr
    }

    fn account(conn: &Connection) -> String {
        db::save_account(
            conn,
            crate::models::AccountInput {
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

    fn spend(account: &str, merchant: &str) -> Value {
        json!({ "input": {
            "id": null, "kind": "expense", "amount": 450_00, "accountId": account,
            "toAccountId": null, "categoryId": null, "merchant": merchant, "note": null,
            "occurredAt": "2026-11-20T10:00", "splits": null, "shares": null,
        }})
    }

    fn merchants(conn: &Connection) -> Vec<String> {
        let mut stmt = conn.prepare("SELECT merchant FROM transactions ORDER BY merchant").unwrap();
        stmt.query_map([], |r| r.get::<_, Option<String>>(0)).unwrap().flatten().flatten().collect()
    }

    /// Paired, after one round. The Mac has an HDFC account with an Uber
    /// ride on it; `phone` sets up whatever the phone has before it pairs.
    fn paired(phone_setup: impl FnOnce(&Device)) -> (Arc<Wifi>, Arc<Device>, Arc<Wifi>, Arc<Device>, String, Report) {
        let mac_wifi = wifi("mac");
        let mac = Device::new("mac");
        let hdfc = mac.with(account);
        mac.with(|c| db::save_transaction(c, serde_json::from_value(spend(&hdfc, "Uber")["input"].clone()).unwrap()))
            .unwrap();
        let addr = mac_listening(mac_wifi.clone(), mac.clone());

        let phone_wifi = wifi("phone");
        let phone = Device::new("phone");
        phone_setup(&phone);

        // Wrong code first: refused, and nothing is kept on either side.
        let code = mac_wifi.start_pairing().unwrap().code;
        let wrong = if code == "000000" { "111111" } else { "000000" };
        assert!(pair(&phone_wifi, &addr, wrong).is_err());
        assert!(phone_wifi.status().peers.is_empty());
        assert!(mac_wifi.status().peers.is_empty());

        assert_eq!(pair(&phone_wifi, &addr, &code).unwrap(), "mac");
        assert_eq!(mac_wifi.status().peers.len(), 1);
        assert!(mac_wifi.status().pairing.is_none(), "a used code is closed");

        let first = sync(&phone_wifi, phone.as_ref(), None).unwrap();
        (mac_wifi, mac, phone_wifi, phone, hdfc, first)
    }

    #[test]
    fn pairing_combines_both_books_and_the_phone_holds_the_result() {
        let (_mw, mac, pw, phone, _, first) = paired(|phone| {
            let hdfc = phone.with(account);
            phone
                .with(|c| db::save_transaction(c, serde_json::from_value(spend(&hdfc, "Chai")["input"].clone()).unwrap()))
                .unwrap();
        });
        // Nothing either side had is gone, and HDFC is one account.
        let combined = first.combined.expect("the first round combines");
        assert_eq!(combined.transactions, 1);
        assert_eq!(phone.role().unwrap(), Role::Owner);
        assert_eq!(mac.role().unwrap(), Role::Companion);
        assert_eq!(phone.with(merchants), vec!["Chai", "Uber"]);
        assert_eq!(mac.with(merchants), vec!["Chai", "Uber"]);
        let accounts = |c: &Connection| c.query_row("SELECT COUNT(*) FROM accounts", [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(phone.with(accounts), 1);
        let hdfc: String = phone.with(|c| c.query_row("SELECT id FROM accounts", [], |r| r.get(0)).unwrap());

        // Something logged on the phone, as the app does: saved, then published.
        phone
            .with(|c| db::save_transaction(c, serde_json::from_value(spend(&hdfc, "Third Wave")["input"].clone()).unwrap()))
            .unwrap();
        phone.with(|c| companion::publish(c, &companion::dir(c).unwrap().unwrap())).unwrap();
        // And something on the Mac, queued for the phone.
        mac.with(|c| {
            let (dir, device) = companion::queue(c).unwrap().unwrap();
            companion::record(c, &dir, &device, "save_transaction", spend(&hdfc, "Swiggy"))
        })
        .unwrap();

        let r = sync(&pw, phone.as_ref(), None).unwrap();
        assert_eq!(r.applied, 1);
        assert!(r.combined.is_none(), "only the first round combines");
        assert_eq!(phone.with(merchants), vec!["Chai", "Swiggy", "Third Wave", "Uber"]);
        assert_eq!(mac.with(merchants), vec!["Chai", "Swiggy", "Third Wave", "Uber"]);

        // And again with nothing new: nothing is applied twice.
        let r = sync(&pw, phone.as_ref(), None).unwrap();
        assert_eq!(r.applied, 0);
        assert_eq!(phone.with(merchants).len(), 4);
        assert_eq!(mac.with(merchants).len(), 4);
    }

    #[test]
    fn a_fresh_phone_gets_everything_on_the_mac() {
        let (_mw, mac, _pw, phone, _, first) = paired(|_| {});
        assert!(first.combined.is_some());
        assert_eq!(phone.role().unwrap(), Role::Owner);
        assert_eq!(phone.with(merchants), vec!["Uber"]);
        assert_eq!(mac.with(merchants), vec!["Uber"]);
    }

    #[test]
    fn a_first_round_that_stopped_after_the_mac_handed_over_is_finished_next_time() {
        // The Mac handed its book over, and the phone never got to combine
        // it (its folder couldn't be written): the Mac is a companion now,
        // with its last copy in its folder.
        let mac_wifi = wifi("mac");
        let mac = Device::new("mac-half");
        let hdfc = mac.with(account);
        mac.with(|c| db::save_transaction(c, serde_json::from_value(spend(&hdfc, "Uber")["input"].clone()).unwrap()))
            .unwrap();
        mac.folder().unwrap();
        mac.with(companion::hand_over).unwrap();
        assert_eq!(mac.role().unwrap(), Role::Companion);
        let addr = mac_listening(mac_wifi.clone(), mac.clone());

        let phone_wifi = wifi("phone");
        let phone = Device::new("phone-half");
        let p_hdfc = phone.with(account);
        phone
            .with(|c| db::save_transaction(c, serde_json::from_value(spend(&p_hdfc, "Chai")["input"].clone()).unwrap()))
            .unwrap();
        let code = mac_wifi.start_pairing().unwrap().code;
        pair(&phone_wifi, &addr, &code).unwrap();

        let first = sync(&phone_wifi, phone.as_ref(), None).unwrap();
        assert!(first.combined.is_some(), "the combine is picked up again");
        assert_eq!(phone.role().unwrap(), Role::Owner);
        assert_eq!(phone.with(merchants), vec!["Chai", "Uber"]);
        assert_eq!(mac.with(merchants), vec!["Chai", "Uber"]);
        // And only the once.
        let again = sync(&phone_wifi, phone.as_ref(), None).unwrap();
        assert!(again.combined.is_none());
        assert_eq!(phone.with(merchants), vec!["Chai", "Uber"]);
    }

    #[test]
    fn a_phone_that_worked_on_the_macs_copy_takes_the_book_over() {
        // Paired the old way: the Mac held the book and the phone a copy.
        let (_mw, mac, pw, phone, hdfc, _) = paired(|phone| {
            phone.with(companion::become_companion).unwrap();
        });
        assert_eq!(phone.role().unwrap(), Role::Owner);
        assert_eq!(mac.role().unwrap(), Role::Companion);
        assert_eq!(phone.with(merchants), vec!["Uber"]);

        mac.with(|c| {
            let (dir, device) = companion::queue(c).unwrap().unwrap();
            companion::record(c, &dir, &device, "save_transaction", spend(&hdfc, "Metro"))
        })
        .unwrap();
        let r = sync(&pw, phone.as_ref(), None).unwrap();
        assert_eq!(r.applied, 1);
        assert_eq!(phone.with(merchants), vec!["Metro", "Uber"]);
        assert_eq!(mac.with(merchants), vec!["Metro", "Uber"]);
    }

    #[test]
    fn a_device_that_was_forgotten_cant_sync() {
        let (mw, _mac, pw, phone, _, _) = paired(|_| {});
        let id = mw.status().peers[0].id.clone();
        mw.forget(&id).unwrap();
        let err = sync(&pw, phone.as_ref(), None).unwrap_err();
        assert!(err.contains("Pair them again"), "{err}");
        assert!(pw.status().peers[0].last_error.is_some());
    }

    #[test]
    fn pairing_shuts_after_three_wrong_codes() {
        let mw = wifi("mac");
        let mac = Device::new("mac3");
        let addr = mac_listening(mw.clone(), mac);
        let pw = wifi("phone");
        let code = mw.start_pairing().unwrap().code;
        let wrong = if code == "000000" { "111111" } else { "000000" };
        for _ in 0..3 {
            assert!(pair(&pw, &addr, wrong).is_err());
        }
        // Give the Mac's thread a moment to count the last one.
        std::thread::sleep(Duration::from_millis(100));
        assert!(mw.status().pairing.is_none());
        assert!(pair(&pw, &addr, &code).is_err());
    }

    #[test]
    fn an_ops_file_is_only_replaced_by_one_that_got_further() {
        let dir = std::env::temp_dir().join(format!("flow-wifi-ops-{}", uuid::Uuid::new_v4()));
        let line = |seq: u64| format!("{{\"seq\":{seq},\"at\":\"x\",\"cmd\":\"skip_plan\"}}\n");
        assert!(write_ops_file(&dir, "iphone-1", (line(1) + &line(2)).as_bytes()).unwrap());
        assert!(!write_ops_file(&dir, "iphone-1", line(1).as_bytes()).unwrap());
        assert!(write_ops_file(&dir, "iphone-1", (line(1) + &line(2) + &line(3)).as_bytes()).unwrap());
        assert_eq!(manifest(&dir, Role::Owner).unwrap().ops.get("iphone-1"), Some(&3));
        assert!(write_ops_file(&dir, "../escape", b"").is_err());
    }

    #[test]
    fn a_sealed_frame_cant_be_read_with_another_key_or_out_of_order() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let t = std::thread::spawn(move || {
            let (s, _) = listener.accept().unwrap();
            let mut ch = Channel::new(s, 1).unwrap();
            ch.seal(&[7u8; 32]);
            let first = ch.recv().unwrap().0;
            let second = ch.recv();
            (first, second.is_err())
        });
        let mut ch = Channel::new(TcpStream::connect(addr).unwrap(), 0).unwrap();
        ch.seal(&[7u8; 32]);
        ch.send(&json!({ "n": 1 }), &[]).unwrap();
        // Same key, but a frame from later in the stream: the counter is off.
        ch.sent += 1;
        ch.send(&json!({ "n": 2 }), &[]).unwrap();
        let (first, second_refused) = t.join().unwrap();
        assert_eq!(first["n"], 1);
        assert!(second_refused);
    }
}
