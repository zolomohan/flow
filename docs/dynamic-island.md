# Logging from the Dynamic Island

Two ways to log without opening flow. Both show their progress in the
Dynamic Island (or on the Lock Screen of a phone without one), and both
**log by default**: once Claude has read it, it is in the ledger. Doing
nothing, or swiping the Island away, leaves it logged.

- **Back Tap a screenshot.** Double-tap the back of the phone on a payment
  screen (GPay, a bank app, an order). The Island shows Claude reading, then
  opens out with what went in: amount, merchant, account, category.
- **Say an expense.** Tap the Home Screen widget, the Control Center control
  or the Action button. The Island shows a red mic and a timer. Say "450
  auto to office, paid cash" and tap **Done**.

The card that comes back has one button, **Add context**. It listens in the
Island; say what Claude got wrong or left out ("it was the HDFC card",
"that's groceries, not dining") and tap Done. Claude reads the screenshot,
or the first words, again with what you added, and **the same transaction
is changed** to match. Tapping anywhere else on the card opens flow on the
transaction.

What can't be logged unaided waits in the Inbox instead, and the card says
so: no account Claude could name, a bill split between people, or a
screenshot that may not be a payment. Add context can fill that in, and it
is logged then. A payment that is already in the book isn't logged twice.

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
- **Ending.** A logged card stays up for Add context until you open flow or
  it goes stale; opening flow clears it, since the entry is in front of you
  then.

Source: `src-tauri/src/island.rs`, `src-tauri/gen/apple/FlowControls/`
(`ScreenshotActivity.swift`, `ScreenshotIsland.swift`, `VoiceCapture.swift`,
`ScreenshotLiveActivity.swift`). The app target compiles the shared Swift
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
