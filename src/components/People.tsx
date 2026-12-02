/**
 * People, with their faces: the avatar drawn wherever a debt or a share of a
 * bill names someone, and the pieces a name field uses to offer the
 * iPhone's Contacts (see `lib/contacts`).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { initials } from '../lib/format';
import {
  canRead, contactsAccess, contactsAvailable, personFromContact, personNamed, pickContact,
  searchContacts, type Contact,
} from '../lib/contacts';
import { IconButton } from './ui';

/**
 * A person's face when Contacts gave one, their initials otherwise. Takes
 * the class of whatever it stands in for (`debt-avatar`, `tx-part-mark`, …)
 * so it sits exactly where the initials did.
 */
export function PersonAvatar({
  name, className = 'debt-avatar', label,
}: {
  name: string;
  className?: string;
  /** What to write instead of initials, such as "You". */
  label?: string;
}) {
  const { people } = useStore();
  const person = useMemo(() => (label ? undefined : personNamed(people, name)), [people, name, label]);
  if (person?.photo) {
    return (
      <span className={`${className} has-photo`} title={name}>
        <img src={person.photo} alt="" draggable={false} />
      </span>
    );
  }
  return <span className={className}>{label ?? initials(name)}</span>;
}

let asked = false;

/**
 * Contacts matching what is typed in a name field, while it has focus. The
 * first focus asks iOS for access once; turned down, this stays empty and
 * the picker button still works. `exclude` is the names already offered from
 * the book, so nobody is listed twice.
 */
export function useContactMatches(term: string, active: boolean, exclude: string[] = []) {
  const [found, setFound] = useState<Contact[]>([]);
  const [readable, setReadable] = useState(false);

  useEffect(() => {
    if (!contactsAvailable || !active) return;
    let stale = false;
    const ask = !asked;
    asked = true;
    contactsAccess(ask).then((status) => !stale && setReadable(canRead(status)));
    return () => { stale = true; };
  }, [active]);

  useEffect(() => {
    if (!readable || !active) return setFound([]);
    let stale = false;
    const timer = setTimeout(() => {
      searchContacts(term).then((list) => !stale && setFound(list));
    }, 120);
    return () => { stale = true; clearTimeout(timer); };
  }, [term, active, readable]);

  const excludeKey = exclude.join('\n').toLowerCase();
  return useMemo(() => {
    const taken = new Set(excludeKey.split('\n'));
    const typed = term.trim().toLowerCase();
    return found.filter((c) => {
      const n = c.name.toLowerCase();
      return !taken.has(n) && n !== typed;
    });
  }, [found, excludeKey, term]);
}

/** Writes what Contacts says about a person to the book, quietly. */
export function useRememberContact() {
  const { savePerson, people } = useStore();
  const latest = useRef(people);
  latest.current = people;
  return (contact: Contact, name = contact.name) => {
    const known = personNamed(latest.current, name);
    savePerson(personFromContact(contact, name, known?.id)).catch(() => {});
  };
}

/** One contact under a name field, with its face. */
export function ContactOption({ contact, onChoose }: { contact: Contact; onChoose: (c: Contact) => void }) {
  return (
    <button
      type="button"
      className="select-option contact-option"
      // Taking the click without taking the focus: a blur would close the
      // menu out from under the pointer.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onChoose(contact)}
    >
      {contact.photo ? (
        <img className="contact-option-face" src={contact.photo} alt="" />
      ) : (
        <span className="contact-option-face">{initials(contact.name)}</span>
      )}
      <span className="select-option-label">{contact.name}</span>
      <span className="contact-option-hint">Contacts</span>
    </button>
  );
}

/**
 * The button beside a name field that opens iOS's contact picker. Only on
 * the iPhone; everywhere else it isn't drawn. The person picked is written to
 * the book as well as handed back.
 */
export function ContactPickButton({ onPick, size = 34 }: { onPick: (name: string) => void; size?: number }) {
  const remember = useRememberContact();
  if (!contactsAvailable) return null;
  return (
    <IconButton
      icon="contact-round"
      label="Choose from Contacts"
      size={size}
      className="contact-pick"
      onClick={async () => {
        const contact = await pickContact();
        if (!contact) return;
        remember(contact);
        onPick(contact.name);
      }}
    />
  );
}
