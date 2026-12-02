//! The people money moves between, tied to the phone's Contacts.
//!
//! Debts, split bills and payees name people by plain text, and that stays
//! the case: a name is what the ledger files by. This table sits beside it,
//! one row per name, holding what the phone's address book knows about that
//! person: which contact they are, a number, an address and a small photo.
//! The app reads it to draw a face where it used to draw initials, and to
//! offer the names in Contacts while one is being typed.
//!
//! Only the iPhone can read Contacts. A row is written through the op queue
//! like any other change, so it is in the book the Macs are handed and their
//! own edits (a name unlinked) come back the same way.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::db::{new_id, now, oops, Result};

/// The largest photo kept: a thumbnail a phone made small already. Anything
/// bigger is left out rather than carried to every device in every snapshot.
const MAX_PHOTO: usize = 64 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub id: String,
    pub name: String,
    /// The contact's identifier in the phone's address book. Only means
    /// anything on the phone it came from; elsewhere it says "linked".
    pub contact_id: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    /// A `data:image/jpeg;base64,…` thumbnail.
    pub photo: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonInput {
    /// Left out, the person is found by name, or made.
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub contact_id: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub photo: Option<String>,
}

pub(crate) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS people (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
        contact_id  TEXT,
        phone       TEXT,
        email       TEXT,
        photo       TEXT,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
    );
";

fn row(r: &rusqlite::Row) -> rusqlite::Result<Person> {
    Ok(Person {
        id: r.get(0)?,
        name: r.get(1)?,
        contact_id: r.get(2)?,
        phone: r.get(3)?,
        email: r.get(4)?,
        photo: r.get(5)?,
        updated_at: r.get(6)?,
    })
}

const COLUMNS: &str = "id, name, contact_id, phone, email, photo, updated_at";

pub fn list_people(conn: &Connection) -> Result<Vec<Person>> {
    let mut stmt = conn
        .prepare(&format!("SELECT {COLUMNS} FROM people ORDER BY name COLLATE NOCASE"))
        .map_err(oops)?;
    let rows = stmt
        .query_map([], row)
        .map_err(oops)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(oops)?;
    Ok(rows)
}

fn clean(s: Option<String>) -> Option<String> {
    s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// Writes one person: by id when given, otherwise onto whoever already has
/// that name, otherwise as someone new. A fresh id is taken either way, so
/// the phone and a Mac replaying this take the same ids in the same order.
pub fn save_person(conn: &Connection, input: PersonInput) -> Result<Person> {
    let fresh = new_id();
    let name = input.name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return Err("A person needs a name.".into());
    }
    let photo = clean(input.photo).filter(|p| p.len() <= MAX_PHOTO && p.starts_with("data:image/"));
    let (contact_id, phone, email) = (clean(input.contact_id), clean(input.phone), clean(input.email));
    let at = now();

    let by_id = match input.id.filter(|i| !i.is_empty()) {
        Some(id) => conn
            .query_row("SELECT id FROM people WHERE id = ?1", params![id], |r| r.get::<_, String>(0))
            .optional()
            .map_err(oops)?,
        None => None,
    };
    let existing = match by_id {
        Some(id) => Some(id),
        None => conn
            .query_row("SELECT id FROM people WHERE name = ?1 COLLATE NOCASE", params![name], |r| {
                r.get::<_, String>(0)
            })
            .optional()
            .map_err(oops)?,
    };

    let id = match existing {
        Some(id) => {
            conn.execute(
                "UPDATE people SET name = ?2, contact_id = ?3, phone = ?4, email = ?5, photo = ?6,
                        updated_at = ?7
                 WHERE id = ?1",
                params![id, name, contact_id, phone, email, photo, at],
            )
            .map_err(|e| {
                if e.to_string().contains("UNIQUE") {
                    format!("Someone called \"{name}\" is already here.")
                } else {
                    e.to_string()
                }
            })?;
            id
        }
        None => {
            conn.execute(
                "INSERT INTO people (id, name, contact_id, phone, email, photo, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                params![fresh, name, contact_id, phone, email, photo, at],
            )
            .map_err(oops)?;
            fresh
        }
    };
    conn.query_row(&format!("SELECT {COLUMNS} FROM people WHERE id = ?1"), params![id], row)
        .map_err(oops)
}

/// Many at once, as a refresh from Contacts writes them: one change in the
/// queue rather than one per person.
pub fn save_people(conn: &Connection, inputs: Vec<PersonInput>) -> Result<Vec<Person>> {
    let tx = crate::db::begin(conn).map_err(oops)?;
    let mut out = Vec::with_capacity(inputs.len());
    for input in inputs {
        out.push(save_person(conn, input)?);
    }
    tx.commit().map_err(oops)?;
    Ok(out)
}

/// Lets go of what Contacts said about someone. Their debts and postings
/// name them as before; only the face and the link go.
pub fn delete_person(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM people WHERE id = ?1", params![id]).map_err(oops)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(SCHEMA).unwrap();
        conn
    }

    fn input(name: &str, contact: Option<&str>) -> PersonInput {
        PersonInput {
            id: None,
            name: name.into(),
            contact_id: contact.map(String::from),
            phone: Some(" +91 98450 00000 ".into()),
            email: None,
            photo: Some("data:image/jpeg;base64,AAAA".into()),
        }
    }

    #[test]
    fn a_name_is_one_person_whatever_its_case() {
        let conn = book();
        let a = save_person(&conn, input("Suhruth  Reddy", Some("c1"))).unwrap();
        assert_eq!(a.name, "Suhruth Reddy");
        assert_eq!(a.phone.as_deref(), Some("+91 98450 00000"));
        let b = save_person(&conn, input("suhruth reddy", Some("c2"))).unwrap();
        assert_eq!(a.id, b.id);
        assert_eq!(b.contact_id.as_deref(), Some("c2"));
        assert_eq!(list_people(&conn).unwrap().len(), 1);
    }

    #[test]
    fn a_photo_that_is_not_one_is_left_out() {
        let conn = book();
        let mut bad = input("Asha", None);
        bad.photo = Some("javascript:alert(1)".into());
        assert_eq!(save_person(&conn, bad).unwrap().photo, None);
        let mut big = input("Ravi", None);
        big.photo = Some(format!("data:image/jpeg;base64,{}", "A".repeat(MAX_PHOTO)));
        assert_eq!(save_person(&conn, big).unwrap().photo, None);
    }

    #[test]
    fn many_at_once_and_letting_go() {
        let conn = book();
        let saved = save_people(&conn, vec![input("Asha", Some("1")), input("Ravi", Some("2"))]).unwrap();
        assert_eq!(saved.len(), 2);
        delete_person(&conn, &saved[0].id).unwrap();
        let left = list_people(&conn).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].name, "Ravi");
    }
}
