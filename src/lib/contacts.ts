/**
 * The iPhone's Contacts, for the people money moves between.
 *
 * Three ways in, all through the native plugin
 * (`src-tauri/plugins/native-tabs/ios/Sources/ContactsBridge.swift`):
 *
 * - **Pick** one person with iOS's own picker. Needs no permission.
 * - **Search** as a name is typed, so a contact turns up under the field the
 *   way a name already in the book does. Asks for access the first time.
 * - **Refresh** everyone already linked, and link the names the book has
 *   that match exactly one contact, so faces stay current.
 *
 * What is learnt is written to the book's `people` table (`api.savePerson`),
 * which goes to every paired Mac with the rest of the book. A Mac can't read
 * the iPhone's Contacts, so there it only draws what the phone saved.
 */
import { invoke } from '@tauri-apps/api/core';
import { onIOS } from './nativeTabs';
import type { Person, PersonInput } from './types';

const PLUGIN = 'native-tabs';

/** A contact as the phone reads it. */
export interface Contact {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  photo?: string;
}

export type ContactsStatus = 'authorized' | 'limited' | 'denied' | 'restricted' | 'notDetermined' | 'unavailable';

/** Whether this device has Contacts to offer at all. */
export const contactsAvailable = onIOS;

export function canRead(status: ContactsStatus) {
  return status === 'authorized' || status === 'limited';
}

/** How access stands; with `request`, asks the first time. */
export async function contactsAccess(request = false): Promise<ContactsStatus> {
  if (!onIOS) return 'unavailable';
  try {
    const r = await invoke<{ status: ContactsStatus }>(`plugin:${PLUGIN}|contacts_access`, { request });
    return r.status;
  } catch {
    return 'unavailable';
  }
}

/** One person from iOS's picker, or null when cancelled. */
export async function pickContact(): Promise<Contact | null> {
  if (!onIOS) return null;
  try {
    const r = await invoke<{ contact?: Contact }>(`plugin:${PLUGIN}|pick_contact`);
    return r?.contact ?? null;
  } catch {
    return null;
  }
}

/** Contacts whose name holds `query`, best first. Empty without access. */
export async function searchContacts(query: string, limit = 5): Promise<Contact[]> {
  if (!onIOS || query.trim().length < 2) return [];
  try {
    const r = await invoke<{ contacts?: Contact[] }>(`plugin:${PLUGIN}|search_contacts`, { query, limit });
    return r?.contacts ?? [];
  } catch {
    return [];
  }
}

/** These contacts as they are now; with no ids, everyone's id and name. */
async function getContacts(ids?: string[]): Promise<Contact[]> {
  if (!onIOS) return [];
  try {
    const r = await invoke<{ contacts?: Contact[] }>(`plugin:${PLUGIN}|get_contacts`, ids ? { ids } : {});
    return r?.contacts ?? [];
  } catch {
    return [];
  }
}

/** What to write for a contact, under the name the book knows them by. */
export function personFromContact(contact: Contact, name = contact.name, id?: string): PersonInput {
  return {
    id: id ?? null,
    name,
    contactId: contact.id,
    phone: contact.phone ?? null,
    email: contact.email ?? null,
    photo: contact.photo ?? null,
  };
}

const key = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** The person filed under a name, case and spacing aside. */
export function personNamed(people: Person[], name: string): Person | undefined {
  const k = key(name);
  return k ? people.find((p) => key(p.name) === k) : undefined;
}

/**
 * Brings the book's people level with Contacts: everyone linked is read
 * again (a new photo, a new number), and every name in `names` that isn't
 * linked yet and matches exactly one contact by full name is linked. Only
 * what changed is written, as one change. Answers how many were written.
 */
export async function refreshPeople(
  people: Person[],
  names: string[],
  save: (inputs: PersonInput[]) => Promise<unknown>,
): Promise<number> {
  if (!onIOS) return 0;
  if (!canRead(await contactsAccess())) return 0;
  const out: PersonInput[] = [];

  const linked = people.filter((p) => p.contactId);
  if (linked.length) {
    const now = new Map((await getContacts(linked.map((p) => p.contactId!))).map((c) => [c.id, c]));
    for (const p of linked) {
      const c = now.get(p.contactId!);
      if (!c) continue; // Deleted from Contacts: keep what we had.
      const fresh = personFromContact(c, p.name, p.id);
      if (
        (fresh.photo ?? null) !== p.photo ||
        (fresh.phone ?? null) !== p.phone ||
        (fresh.email ?? null) !== p.email
      ) {
        out.push(fresh);
      }
    }
  }

  const known = new Set(linked.map((p) => key(p.name)));
  const waiting = [...new Set(names.map(key))].filter((k) => k && !known.has(k));
  if (waiting.length) {
    const byName = new Map<string, Contact[]>();
    for (const c of await getContacts()) {
      const k = key(c.name);
      byName.set(k, [...(byName.get(k) ?? []), c]);
    }
    const matches = waiting
      .map((k) => ({ k, found: byName.get(k) ?? [] }))
      .filter((m) => m.found.length === 1);
    if (matches.length) {
      const full = new Map(
        (await getContacts(matches.map((m) => m.found[0].id))).map((c) => [c.id, c]),
      );
      for (const { k, found } of matches) {
        const c = full.get(found[0].id) ?? found[0];
        // Under the book's own spelling, so it matches the debts it is for.
        const name = names.find((n) => key(n) === k) ?? c.name;
        out.push(personFromContact(c, name.trim(), personNamed(people, name)?.id));
      }
    }
  }

  if (out.length) await save(out);
  return out.length;
}
