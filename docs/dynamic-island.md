# Logging from the Dynamic Island

Two ways to log without opening flow. Both show their progress in the
Dynamic Island (or on the Lock Screen of a phone without one), and both
**log by default**: once Claude has read it, it is in the ledger. Doing
nothing, or swiping the Island away, leaves it logged.

- **Back Tap a screenshot.** Double-tap the back of the phone on a payment
  screen (GPay, a bank app, an order). The Island shows Claude reading, then
  opens out with what went in: amount, merchant, account, category.
- **Say an expense.** Tap the Home Screen widget, the Control Center control
  or the Action button. The Island records the way Voice Memos does: a red
  waveform, a timer and a stop button. Say "450 auto to office, paid cash"
  and tap stop (**Done**).

Open, the Island has flow's icon top left and the amount top right, with
the words below: the merchant, then the bank's mark, account and category.
**Logged** shows a green tick and no button, and closes by itself after a
few seconds: it is in the ledger. Listening is Voice Memos' one row.

What can't be logged unaided waits in the Inbox instead, and the Island
stays up with the question in amber and one button, **Add context**: no
account Claude could name, a bill split between people, or a screenshot
that may not be a payment. Add context listens in the Island; say what's
missing ("it was the HDFC card") and tap stop. Claude reads the screenshot,
or the first words, again with what you added, and **the same entry is
changed** to match, and logged once it's complete. Tapping anywhere else
opens flow on the entry. A payment that is already in the book isn't logged
twice.

## From the Apple Watch

**Log Expense** is Say an expense on the Watch, for the Action button on an Apple
Watch Ultra. Press it and flow opens on the Watch listening: the same red
waveform, timer and stop. Say what you spent; it stops by itself when you
pause, or press the Action button again. The recording goes to flow on the
iPhone, which turns it into words, has Claude read them and logs it, just
as from the Island, and the Watch shows what went in. **Logged** gets a
green tick and a tap on the wrist. What needs a look shows Claude's question
in amber with **Add context** (say what's missing, and the same entry is
changed) and **Dismiss** (it stays in the Inbox as it is).

The Watch has a Claude model of its own, Haiku unless you pick Sonnet or Opus
in **Settings → Claude → Apple Watch**. The Island's own captures stay on
Opus.

The iPhone has to be in reach (Bluetooth or the same Wi-Fi). Out of reach,
the recording waits on the Watch and goes when it can.

Set it up on the Watch: **Settings → Action Button → Action → Control**,
then the **Control** row → **All Controls → flow → Log Expense** (not the
flow under "From Your iPhone", which listens on the phone). The first press
asks for the microphone. Once it's logged, flow closes back to the watch
face after a few seconds.

The Watch app is `FlowWatch/` (Capture.swift records and talks to the
iPhone), its control is `FlowWatchControls/`, and the iPhone's side is
`FlowControls/WatchLink.swift`.

## Setting it up (once)

**Back Tap**

1. Open **Shortcuts** → **+**. Add **Take Screenshot**, then search "flow"
   and add **Read screenshot**. It takes the screenshot by itself, so
   nothing needs setting. Name the shortcut "Log screenshot".
2. **Settings → Accessibility → Touch → Back Tap → Double Tap** →
   "Log screenshot".

**Voice**

- Home Screen: hold an empty spot → **Edit → Add Widget** → flow →
  **Say an expense**.
- Control Center or the Lock Screen: edit them → **Add a Control** → flow →
  **Say an expense**.
- Action button (iPhone 15 Pro and later): **Settings → Action Button →
  Controls** → **Say an expense**.

The first tap opens flow once, so iOS can ask for the microphone and speech
recognition. After that it never opens flow. Live Activities have to be on
for flow (**Settings → flow → Live Activities**, on by default).

## How it fits together

```
Shortcut / widget  ──▶  App Intent, run inside flow in the background
                         (ReadScreenshotIntent / StartVoiceIntent)
                           │ puts up the Live Activity
                           ▼
                        island.rs (Rust, through C functions)
                           Claude reads it (capture_ai, medium effort)
                           filed as a capture; logged when complete
                           │
                           ▼
                        Live Activity updated: Logged ₹450 Third Wave
                           Add context ─▶ StartVoiceIntent(addingTo:)
                                           Done ─▶ island.rs amend():
                                           read again, same posting updated
```

- **Time.** iOS lets an app woken in the background run for about 30
  seconds, so the Island's read asks Claude for medium effort and stops
  waiting after 22 seconds. A screenshot (or words) that couldn't be read
  in time is left where the share sheet leaves things, and flow reads it as
  it opens; the Island says so.
- **Voice** is turned into words on the phone (Speech framework, Indian
  English first), and the words go to Claude. Recording stops by itself
  after 45 seconds.
- **The screenshot** is kept in the app's temporary folder while the Island
  is up, so Add context can have Claude look at it again.
- **Ending.** Logged, already logged, nothing found and couldn't-read go
  after a few seconds. An entry that needs review stays up for Add context
  until you open flow or it goes stale; opening flow clears it, since the
  entry is in front of you then.
- **The waveform** is the recorder's level, a bar every quarter second, sent
  to the Island twice a second (`ContentState.levels`). flow's script is
  drawn from the app icon's path (`FlowWordmark.swift`). Bank marks are
  bundled in the extension (`FlowControls/Assets.xcassets`, `bank-*`), the
  same marks as `public/accounts`, matched by account name.

Source: `src-tauri/src/island.rs`, `src-tauri/gen/apple/FlowControls/`
(`ScreenshotActivity.swift`, `ScreenshotIsland.swift`, `VoiceCapture.swift`,
`ScreenshotLiveActivity.swift`, `FlowWordmark.swift`). The app target compiles the shared Swift
files with `FLOW_APP`; the widget extension builds only the parts it draws.

## Not yet tried on a phone

This was written without a Mac to build it on. The first build should
confirm:

- the app target compiles the three shared Swift files, and links the Rust
  functions (`flow_island_*` in `libapp.a`);
- a Shortcut can wake flow in the background and the book opens (`setup`
  runs) before the read starts. If it doesn't, the Island says "flow is
  still starting" and the screenshot is read when flow next opens;
- Add context can listen in the Island that is already up. If iOS wants a
  fresh Live Activity for every recording, `VoiceRecorder.start` needs to
  start one instead.
