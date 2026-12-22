# Flow dev

`yarn tauri dev` on its own opens the **real book**: it has the same identifier
as the installed app, so the same data folder. To try something out, run:

```bash
scripts/dev.sh           # on the copy it has, making one the first time
scripts/dev.sh --fresh   # copy the real book again first
```

It runs this code as `com.mohanraj.midas.dev` (`tauri.dev.conf.json`), with a
data folder of its own and a DEV mark in the corner.

What keeps it apart (`src-tauri/src/dev.rs`):

- **The book** is a copy. The real one is only read, never opened for writing.
- **The iPhone.** The copy forgets the shared folder and its role on every
  launch, and Wi-Fi sync doesn't listen. It can't publish or queue a change.
- **Shortcuts.** Its drop file is in its own folder, not the iCloud one.
- **The Keychain.** Mailbox passwords and the Claude key are saved under names
  of their own, so mailboxes, and a Claude key if you use one, are added again.

It still uses real services: Claude, prices, and any mailbox added to it.
Mailboxes are only ever read.
