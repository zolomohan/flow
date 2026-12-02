# People and the iPhone's Contacts

Debts, split bills and payees name people by plain text, and the ledger still
files by that name. Beside it, the book keeps a `people` table
(`src-tauri/src/people.rs`): one row per name, with the contact it is on the
iPhone, a phone number, an email and a 96 px photo as a JPEG data URL.

## On the iPhone

The native plugin (`src-tauri/plugins/native-tabs/ios/Sources/ContactsBridge.swift`)
gives the page four commands, wrapped by `src/lib/contacts.ts`:

- `pick_contact`: iOS's own contact picker. Needs no permission; the app sees
  only the person picked. This is the Contacts button beside a name field.
- `contacts_access`: how access stands, and asks once when told to.
- `search_contacts`: contacts whose name holds what is typed, offered under
  the field with their photos.
- `get_contacts`: contacts by id (to refresh), or every id and name (to match).

Name fields that offer Contacts: who a debt is with, who is on a split bill,
who paid a bill, and the merchant or payee of an expense or income.

When flow opens on the phone with access granted, everyone linked is read
again (new photo or number), and names already in the book (debts and
payees) that match exactly one contact by full name are linked. Settings ›
Contacts asks for access, matches on demand, and lists everyone with Unlink.

## On a Mac

A Mac can't read the iPhone's Contacts. `save_person`, `save_people` and
`delete_person` go through the op queue like every other change, so the
people table rides along in each snapshot and a Mac draws the same faces.
Combining two books matches people by name (`merge.rs`).
