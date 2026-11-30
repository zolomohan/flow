# Sharing to flow from other apps

flow appears in the iOS share sheet. Share a receipt photo, a screenshot, a
PDF statement, a spreadsheet or a few words to it, and pick one of two things:

- **Log it.** Claude reads it as a capture, the same way the Inbox's Attach
  does: posted when Claude is sure and auto mode is on, otherwise left in the
  Inbox. A toast says which. The default for pictures and words.
- **Ask Claude about it.** The files are attached to a new chat in Ask, with
  the note waiting in the box. Good for a statement to import. The default
  for documents.

## How it fits together

```
share sheet (FlowShare.appex)                     the app
─────────────────────────────                     ───────
copies into the App Group container:              on open and on coming to the front,
  Shared/<id>/<files>                    ──▶      src/lib/shared.ts lists the shares
  Shared/<id>/share.json  (written last)          (shared_list), logs them
then opens flowapp://shared                       (shared_log_file / capture_ingest) or
                                                  claims them for Ask (shared_claim),
                                                  and clears them (shared_done)
```

- The extension never opens the book and never calls Claude. It only drops,
  so it is fast and can't corrupt anything.
- `share.json` is written last and atomically; a folder without it is a share
  still being written and is left alone.
- Pictures are saved as JPEG no longer than 2000 px, since Claude can't read
  HEIC and a full-size photo is needlessly large.
- A share that fails to log (on a companion phone, say) stays where it is and
  is tried again on the next launch.
- Files claimed for Ask move into the app's data folder (`shared/<id>/`),
  because a chat reads its attachments again later.

## Signing

Both the app (`com.mohanraj.midas`) and the extension
(`com.mohanraj.midas.share`) carry the App Group `group.com.mohanraj.midas`.
With automatic signing and the paid team, Xcode registers the extension's App
ID and the group on the first device build. The group is also where the book
moves on the phone (see `book_path` in `lib.rs` and `docs/companion.md`): on
the first launch with the entitlement, the book in the app's data folder is
copied across.

Source: `src-tauri/gen/apple/FlowShare/`, `src-tauri/src/shared.rs`,
`src/lib/shared.ts`.
