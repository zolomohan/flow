# Wi-Fi sync: the phone and the Mac, with no iCloud in between

When the iPhone and the Mac are on the same Wi-Fi they bring the shared book
level with each other directly. Code: `src-tauri/src/wifi.rs` (Rust),
`WifiCard` in `src/screens/Settings.tsx` and `src/lib/wifiSync.ts`.

## It carries the shared folder, it doesn't replace it

`docs/companion.md` describes how one book lives on two devices: the owner
publishes a snapshot (`book.sqlite3` + `book.json`), and the companion
appends each change it makes to `ops/<device>.jsonl`. That protocol is
unchanged. Wi-Fi sync is a second way to move that folder's files between
the two devices, alongside iCloud:

- Each device keeps its own copy of the folder. If none was set, pairing sets
  it to `wifi-sync/` in the app's data folder. One that was set (an iCloud
  folder) is used as it is.
- Every file has one writer, so two copies are brought level by plain rules:
  the snapshot goes from the owner to the companion, and of two copies of an
  ops file, the one with the higher last `seq` wins.
- After the files have moved, each side does what it always does with the
  folder: the owner applies the ops and publishes; the companion swaps in the
  newer snapshot and lays its pending changes back over it.

So conflicts, pinned ids and times, and the conflicts inbox all work exactly
as before.

## Who calls whom

The **Mac listens** (port 47821, or any free port if that one is taken) for
as long as flow is open, and advertises `_flow-sync._tcp` over Bonjour.
The **phone always calls**: iOS stops an app's sockets in the background, so
it can't wait to be called. A round, started on the phone:

1. Hello, each side sends a random nonce; from here every frame is sealed.
2. Manifest of the Mac's folder (its role, snapshot version, ops seqs).
3. The phone sends what it has that the Mac lacks; the Mac does its round.
4. The phone takes what the Mac has that it lacks; the phone does its round.
5. If the phone holds the book, what it just applied goes back once more.

A round with nothing new costs three small manifests.

## Pairing and security

- The Mac shows a six-digit code for five minutes (Settings › Shared book ›
  Pair a phone). The phone finds the Mac over Bonjour, or takes its
  `.local` name or address, and asks for the code.
- The code is never sent. Both sides run SPAKE2 with it and arrive at the
  same 256-bit key; someone listening on the network can't test guesses
  offline. Each side proves it holds the key before either saves it, and
  three wrong codes close the window.
- Every frame after the hello is sealed with ChaCha20-Poly1305 under a key
  made from the pair key and both nonces, with a counter for the nonce, so a
  frame can't be read, changed, replayed or reordered.
- The pair key lives in `wifi-sync.json` in the app's data folder (mode
  0600), not in the book: the book goes to the other device and into
  backups, and the key has no business in either. Forget removes it.

## The first round: which book to keep

A fresh install holds a book of its own, so the first round finds both
devices holding one and the phone asks:

- **Keep it on the Mac.** The phone becomes a companion and takes a copy of
  the Mac's book.
- **Move it to this iPhone.** The Mac applies what it has queued, hands its
  book over and becomes a companion; the phone takes that book and holds it.

Either way what was on the phone is replaced by the Mac's book.

## When it syncs

- **Sync now** in Settings › Shared book, on the phone.
- **On its own** (on by default, switchable), once a Sync now has worked:
  when the app opens or comes back to the front, five seconds after a
  change, and every three minutes while it stays open. If the Mac can't be
  reached the round gives up quietly and the next one tries again; Settings
  shows the last error.
- The Mac never starts a round. Its own changes reach the phone the next
  time the phone syncs.

## Finding the Mac

The phone tries the Mac's last address, then its `.local` name, then looks
it up over Bonjour (`DNSServiceBrowse`, the system's own API, which is what
`NSBonjourServices` and the Local Network permission cover on iOS). Both
apps' Info.plists carry `NSLocalNetworkUsageDescription` and
`NSBonjourServices`; iOS asks once, the first time the phone looks.

## Not yet

- No QR code; the code is typed.
- One paired phone is synced at a time (the first in the list).
