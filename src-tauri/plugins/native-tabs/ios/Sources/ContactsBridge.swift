import Contacts
import ContactsUI
import Tauri
import UIKit

/// The phone's address book, for the people money moves between: a payee,
/// someone on a split bill, who a debt is with.
///
/// Picking one person goes through iOS's own contact picker, which needs no
/// permission at all (the app only ever sees the one contact chosen).
/// Searching as a name is typed, and refreshing the people already linked,
/// read the store directly and so ask for access the first time.
enum ContactsBridge {
  static let keys: [CNKeyDescriptor] = [
    CNContactFormatter.descriptorForRequiredKeys(for: .fullName),
    CNContactIdentifierKey as CNKeyDescriptor,
    CNContactOrganizationNameKey as CNKeyDescriptor,
    CNContactPhoneNumbersKey as CNKeyDescriptor,
    CNContactEmailAddressesKey as CNKeyDescriptor,
    CNContactThumbnailImageDataKey as CNKeyDescriptor,
    CNContactImageDataAvailableKey as CNKeyDescriptor,
  ]

  static let store = CNContactStore()

  static func status() -> String {
    let s = CNContactStore.authorizationStatus(for: .contacts)
    switch s {
    case .authorized: return "authorized"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "notDetermined"
    default:
      // iOS 18's limited access: some contacts, chosen by the person.
      return "limited"
    }
  }

  static func canRead() -> Bool {
    let s = status()
    return s == "authorized" || s == "limited"
  }

  /// Asks once, when iOS hasn't been told yet; otherwise says how it stands.
  static func request(_ done: @escaping (String) -> Void) {
    if status() != "notDetermined" { return done(status()) }
    store.requestAccess(for: .contacts) { _, _ in
      DispatchQueue.main.async { done(status()) }
    }
  }

  /// A small square JPEG, as a data URL: small enough to ride along in every
  /// snapshot of the book.
  static func photo(_ data: Data?) -> String? {
    guard let data = data, let image = UIImage(data: data) else { return nil }
    let side: CGFloat = 96
    let scale = max(side / image.size.width, side / image.size.height)
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let small = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
      image.draw(in: CGRect(
        x: (side - size.width) / 2, y: (side - size.height) / 2,
        width: size.width, height: size.height))
    }
    guard let jpeg = small.jpegData(compressionQuality: 0.72) else { return nil }
    return "data:image/jpeg;base64," + jpeg.base64EncodedString()
  }

  static func json(_ c: CNContact) -> [String: Any]? {
    var name = CNContactFormatter.string(from: c, style: .fullName) ?? ""
    if name.trimmingCharacters(in: .whitespaces).isEmpty { name = c.organizationName }
    name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if name.isEmpty { return nil }
    var out: [String: Any] = ["id": c.identifier, "name": name]
    if c.isKeyAvailable(CNContactPhoneNumbersKey), let phone = c.phoneNumbers.first?.value.stringValue {
      out["phone"] = phone
    }
    if c.isKeyAvailable(CNContactEmailAddressesKey), let email = c.emailAddresses.first {
      out["email"] = email.value as String
    }
    if c.isKeyAvailable(CNContactThumbnailImageDataKey), let p = photo(c.thumbnailImageData) {
      out["photo"] = p
    }
    return out
  }

  /// Everyone whose name holds `query`, best first: names that start with it
  /// before names that only contain it.
  static func search(_ query: String, limit: Int) -> [[String: Any]] {
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !q.isEmpty else { return [] }
    let predicate = CNContact.predicateForContacts(matchingName: q)
    let found = (try? store.unifiedContacts(matching: predicate, keysToFetch: keys)) ?? []
    let lower = q.lowercased()
    let rows = found.compactMap(json)
    let ranked = rows.sorted { a, b in
      let an = (a["name"] as? String ?? "").lowercased()
      let bn = (b["name"] as? String ?? "").lowercased()
      let ap = an.hasPrefix(lower), bp = bn.hasPrefix(lower)
      if ap != bp { return ap }
      return an < bn
    }
    return Array(ranked.prefix(limit))
  }

  /// The contacts with these identifiers, as they are now. One that has been
  /// deleted is simply missing from the answer.
  static func fetch(_ ids: [String]) -> [[String: Any]] {
    guard !ids.isEmpty else { return [] }
    let predicate = CNContact.predicateForContacts(withIdentifiers: ids)
    let found = (try? store.unifiedContacts(matching: predicate, keysToFetch: keys)) ?? []
    return found.compactMap(json)
  }

  /// Everyone with a name, for matching names already in the book.
  static func all() -> [[String: Any]] {
    var out: [[String: Any]] = []
    let request = CNContactFetchRequest(keysToFetch: [
      CNContactFormatter.descriptorForRequiredKeys(for: .fullName),
      CNContactIdentifierKey as CNKeyDescriptor,
      CNContactOrganizationNameKey as CNKeyDescriptor,
    ])
    try? store.enumerateContacts(with: request) { c, _ in
      var name = CNContactFormatter.string(from: c, style: .fullName) ?? ""
      if name.trimmingCharacters(in: .whitespaces).isEmpty { name = c.organizationName }
      name = name.trimmingCharacters(in: .whitespacesAndNewlines)
      if !name.isEmpty { out.append(["id": c.identifier, "name": name]) }
    }
    return out
  }
}

/// iOS's contact picker, kept alive while it is up.
final class ContactPicker: NSObject, CNContactPickerDelegate {
  private let finish: ([String: Any]?) -> Void
  private var done = false

  init(finish: @escaping ([String: Any]?) -> Void) {
    self.finish = finish
  }

  private func end(_ contact: [String: Any]?) {
    guard !done else { return }
    done = true
    DispatchQueue.main.async { self.finish(contact) }
  }

  func present(from top: UIViewController) {
    let picker = CNContactPickerViewController()
    picker.delegate = self
    picker.displayedPropertyKeys = [CNContactPhoneNumbersKey, CNContactEmailAddressesKey]
    top.present(picker, animated: true)
  }

  func contactPicker(_ picker: CNContactPickerViewController, didSelect contact: CNContact) {
    // The picker hands over whatever keys it fetched; read the one chosen
    // again with ours when the store can be read, so the photo comes too.
    if ContactsBridge.canRead(),
      let full = try? ContactsBridge.store.unifiedContact(
        withIdentifier: contact.identifier, keysToFetch: ContactsBridge.keys)
    {
      return end(ContactsBridge.json(full))
    }
    end(ContactsBridge.json(contact))
  }

  func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
    end(nil)
  }
}

struct ContactsAccessArgs: Decodable {
  let request: Bool?
}

struct SearchContactsArgs: Decodable {
  let query: String
  let limit: Int?
}

struct GetContactsArgs: Decodable {
  let ids: [String]
}
