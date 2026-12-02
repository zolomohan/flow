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

- The Mac shows a QR code and a six-digit code for five minutes (Settings ›
  Sync › Show QR code). The QR code is a link,
  `flowapp://pair?code=…&host=…&addr=…&port=…&name=…` (`src/lib/pairLink.ts`):
  the iPhone scans it in Settings › Sync › Scan QR code
  (`src/components/QrScanner.tsx`, the camera through the web view read by
  jsQR, or a photo of the code where the live camera isn't available) and
  pairs with no typing. Typing the code, with the Mac found over Bonjour or
  its `.local` name or address typed, still works. Either way the code is
  only good while the window is open.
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

## The iPhone holds the book

The iPhone is always the main copy; every Mac paired with it is a companion
that works on a copy and queues its changes. Nobody is asked which device
holds it. The phone settles it on its first round with a Mac:

- **Both have a book of their own** (the usual first pairing): the phone
  backs its book up, asks the Mac to hand over (the Mac backs up too, applies
  anything it had queued, publishes a last snapshot and becomes a companion),
  takes that snapshot and **combines** it into its own book
  (`src-tauri/src/merge.rs`). Nothing is deleted on either side:
  - the same id is the same row;
  - accounts and categories are matched by kind and name, and labels,
    folders, templates, import rules, holdings and plans by name, ignoring
    case and spacing, so two "HDFC" accounts become one;
  - transactions are matched on kind, amount, account(s), day and payee, one
    for one, so a coffee typed on both is kept once but two real coffees stay
    two;
  - everything else (splits, repayments, lots, …) is matched on every column
    but its id and timestamps once its parent is settled;
  - the phone's settings win; the Mac's fill in only the ones the phone
    doesn't have, never the device's own.
  The phone then publishes the combined book numbered past the Mac's last
  snapshot, so the Mac takes it in as newer on the same round.
  Everything on the phone that can fail (its folder, its backup) is checked
  before the Mac is asked to hand over.
- **The Mac already handed over, but the phone never combined it** (a first
  round that stopped partway): the next first round with that Mac combines
  the copy the Mac left in its folder. Combining twice is harmless: what is
  already there is matched, not doubled.
- **The Mac holds it** (paired before this change): the book moves to the
  phone, with the phone's queued changes laid on top.
- **Neither holds it**: the phone takes the last copy it has.

Pairing always says it will combine, on both devices. Someone who wants only
one device's data erases the other first (Settings › Your data).

More than one Mac can be paired. Each is a companion with its own ops file;
the phone syncs with each in turn. Pairing a second Mac that has its own book
combines that one in the same way.

## When it syncs

- **Right after pairing**, which is the round that combines.
- **Sync now** in Settings › Sync, on the phone (every paired Mac in turn).
- **On its own** (on by default, switchable), with every Mac that has synced once:
  when the app opens or comes back to the front, five seconds after a
  change, and every three minutes while it stays open. If the Mac can't be
  reached the round gives up quietly and the next one tries again; Settings
  shows the last error.
- The Mac never starts a round. Its own changes reach the phone the next
  time the phone syncs.

## The folder

Each device's copy of the folder defaults to `wifi-sync/` in the app's data
folder. On iOS that folder's path changes when the app is updated or
reinstalled, so a path saved by an older build can point outside the app's
sandbox ("Operation not permitted"). Before every round the app checks the
saved folder can be written and falls back to this build's own if not.

## Finding the Mac

The phone tries the Mac's last address, then its `.local` name, then looks
it up over Bonjour (`DNSServiceBrowse`, the system's own API, which is what
`NSBonjourServices` and the Local Network permission cover on iOS). Both
apps' Info.plists carry `NSLocalNetworkUsageDescription` and
`NSBonjourServices`; iOS asks once, the first time the phone looks.

## Not yet

- Scanning the Mac's code with the iPhone's own Camera app doesn't pair yet:
  flow answers to `flowapp://` but doesn't read the link it was opened with.
  Scan from inside flow.
