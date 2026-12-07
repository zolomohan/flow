import AppIntents
import ExtensionFoundation
import Foundation
import SwiftUI
import UIKit
import UniformTypeIdentifiers
import UserNotifications

/*
 Flow, spoken to directly: Siri's own "Log a spend in flow".

 This extension never opens the book. It reads what to offer (accounts,
 categories) from a catalog the app keeps in the App Group container, lets
 Siri ask for whatever wasn't said, shows the entry on a card to confirm,
 and leaves it, filled in, as one line in an inbox beside the catalog. The
 app files that line the next time it syncs (on opening, or coming to the
 front), through the same door every capture takes (`capture.rs`), and a
 line that names an amount and an account goes straight into the ledger.
 */

private let groupID = "group.com.mohanraj.midas"

private var siriFolder: URL? {
  FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID)?
    .appendingPathComponent("Siri", isDirectory: true)
}

// MARK: - The catalog the app writes

struct Catalog: Decodable {
  struct Account: Decodable { let id: String; let name: String; let kind: String }
  struct Category: Decodable {
    let id: String
    let name: String
    let group: String?
    let path: String
    let kind: String
  }
  let accounts: [Account]
  let categories: [Category]

  static func load() -> Catalog {
    guard let url = siriFolder?.appendingPathComponent("catalog.json"),
      let data = try? Data(contentsOf: url),
      let catalog = try? JSONDecoder().decode(Catalog.self, from: data)
    else { return Catalog(accounts: [], categories: []) }
    return catalog
  }
}

/// Matching what was said against names, loosely: "hdfc" finds "HDFC Card".
private func matches(_ name: String, _ said: String) -> Bool {
  let n = name.lowercased()
  let s = said.lowercased().trimmingCharacters(in: .whitespaces)
  return n.contains(s) || s.contains(n)
}

// MARK: - Accounts

struct AccountEntity: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Account"
  static var defaultQuery = AccountQuery()
  var id: String
  var name: String
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct AccountQuery: EntityStringQuery {
  private func all() -> [AccountEntity] {
    Catalog.load().accounts.map { AccountEntity(id: $0.id, name: $0.name) }
  }
  func entities(for identifiers: [String]) async throws -> [AccountEntity] {
    all().filter { identifiers.contains($0.id) }
  }
  func suggestedEntities() async throws -> [AccountEntity] { all() }
  func entities(matching string: String) async throws -> [AccountEntity] {
    all().filter { matches($0.name, string) }
  }
}

// MARK: - Categories, one kind each so the pickers only offer what applies

protocol CategoryEntityKind {
  static var kind: String { get }
}

struct SpendCategory: AppEntity, CategoryEntityKind {
  static let kind = "expense"
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Category"
  static var defaultQuery = SpendCategoryQuery()
  var id: String
  var name: String
  var path: String
  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(name)", subtitle: path == name ? nil : "\(path)")
  }
  init(id: String, name: String, path: String) {
    self.id = id
    self.name = name
    self.path = path
  }
}

struct IncomeCategory: AppEntity, CategoryEntityKind {
  static let kind = "income"
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Income category"
  static var defaultQuery = IncomeCategoryQuery()
  var id: String
  var name: String
  var path: String
  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(name)", subtitle: path == name ? nil : "\(path)")
  }
  init(id: String, name: String, path: String) {
    self.id = id
    self.name = name
    self.path = path
  }
}

protocol CategoryLike: AppEntity, CategoryEntityKind where ID == String {
  init(id: String, name: String, path: String)
  var name: String { get }
  var path: String { get }
}
extension SpendCategory: CategoryLike {}
extension IncomeCategory: CategoryLike {}

/// Every category of one kind, as entities of that kind. App Intents wants
/// each query concrete, so each kind has its own, both drawing on this.
private func categories<C: CategoryLike>(_ type: C.Type) -> [C] {
  Catalog.load().categories
    .filter { $0.kind == C.kind }
    .map { C(id: $0.id, name: $0.name, path: $0.path) }
}

struct SpendCategoryQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [SpendCategory] {
    categories(SpendCategory.self).filter { identifiers.contains($0.id) }
  }
  func suggestedEntities() async throws -> [SpendCategory] { categories(SpendCategory.self) }
  func entities(matching string: String) async throws -> [SpendCategory] {
    categories(SpendCategory.self).filter { matches($0.name, string) || matches($0.path, string) }
  }
}

struct IncomeCategoryQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [IncomeCategory] {
    categories(IncomeCategory.self).filter { identifiers.contains($0.id) }
  }
  func suggestedEntities() async throws -> [IncomeCategory] { categories(IncomeCategory.self) }
  func entities(matching string: String) async throws -> [IncomeCategory] {
    categories(IncomeCategory.self).filter { matches($0.name, string) || matches($0.path, string) }
  }
}

// MARK: - Leaving it for the app

private enum Inbox {
  static func stamp(_ date: Date = Date()) -> String {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
    return f.string(from: date)
  }

  /// One line, already read: the app takes `model` as the answer.
  static func append(
    kind: String, amount: Double, account: String, category: String?, payee: String?, note: String?
  ) throws {
    guard let folder = siriFolder else {
      throw FlowIntentError.noGroup
    }
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let url = folder.appendingPathComponent("midas-inbox.json")
    var said = "\(rupees(amount))"
    if let payee, !payee.isEmpty { said += kind == "income" ? " from \(payee)" : " at \(payee)" }
    var model: [String: Any] = ["kind": kind, "amount": amount, "account": account]
    if let category { model["category"] = category }
    if let payee, !payee.isEmpty { model["merchant"] = payee }
    if let note, !note.isEmpty { model["note"] = note }
    let line: [String: Any] = ["said": said, "at": stamp(), "src": "siri", "model": model]
    var data = try JSONSerialization.data(withJSONObject: line)
    data.append(0x0A)
    if FileManager.default.fileExists(atPath: url.path) {
      let handle = try FileHandle(forWritingTo: url)
      defer { try? handle.close() }
      try handle.seekToEnd()
      try handle.write(contentsOf: data)
    } else {
      try data.write(to: url)
    }
  }
}

enum FlowIntentError: Error, CustomLocalizedStringResourceConvertible {
  case noGroup
  case unreadable
  var localizedStringResource: LocalizedStringResource {
    switch self {
    case .noGroup: return "Flow couldn't reach its folder. Open Flow once, then try again."
    case .unreadable: return "Flow can read screenshots, photos and PDFs, not that file."
    }
  }
}

/// ₹1,234.50, the Indian way, without paise when there are none.
func rupees(_ amount: Double) -> String {
  let f = NumberFormatter()
  f.numberStyle = .currency
  f.currencyCode = "INR"
  f.locale = Locale(identifier: "en_IN")
  f.maximumFractionDigits = amount.rounded() == amount ? 0 : 2
  return f.string(from: NSNumber(value: amount)) ?? "₹\(amount)"
}

// MARK: - The card Siri shows

struct EntryCard: View {
  let amount: Double
  let kind: String
  let payee: String?
  let category: String?
  let account: String
  let done: Bool

  var body: some View {
    HStack(alignment: .center, spacing: 14) {
      ZStack {
        Circle()
          .fill((kind == "income" ? Color.green : Color.indigo).opacity(0.16))
        Image(systemName: done ? "checkmark" : (kind == "income" ? "arrow.down.left" : "indianrupeesign"))
          .font(.system(size: 17, weight: .semibold))
          .foregroundStyle(kind == "income" ? Color.green : Color.indigo)
      }
      .frame(width: 42, height: 42)
      VStack(alignment: .leading, spacing: 3) {
        Text(payee?.isEmpty == false ? payee! : (kind == "income" ? "Income" : "Expense"))
          .font(.headline)
          .lineLimit(1)
        Text([category, account].compactMap { $0 }.joined(separator: " · "))
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .lineLimit(1)
      }
      Spacer(minLength: 8)
      Text((kind == "income" ? "+" : "") + rupees(amount))
        .font(.title3.weight(.semibold))
        .monospacedDigit()
        .foregroundStyle(kind == "income" ? Color.green : Color.primary)
    }
    .padding(16)
  }
}

// MARK: - The intents

struct LogSpendIntent: AppIntent {
  static var title: LocalizedStringResource = "Add an expense"
  static var description = IntentDescription("Add something you paid for to your flow ledger.")
  static var openAppWhenRun = false

  @Parameter(title: "Amount", requestValueDialog: "How much was it?")
  var amount: Double

  @Parameter(title: "Paid to", requestValueDialog: "Where did you spend it?")
  var payee: String?

  @Parameter(title: "Category", requestValueDialog: "What was it for?")
  var category: SpendCategory?

  @Parameter(title: "Account", requestValueDialog: "Which account did it come out of?")
  var account: AccountEntity

  @Parameter(title: "Note")
  var note: String?

  static var parameterSummary: some ParameterSummary {
    Summary("Log \(\.$amount) at \(\.$payee) from \(\.$account)") {
      \.$category
      \.$note
    }
  }

  func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
    guard let payee, !payee.trimmingCharacters(in: .whitespaces).isEmpty else {
      throw $payee.needsValueError("Where did you spend it?")
    }
    guard let category else {
      throw $category.needsValueError("What was it for?")
    }
    try await requestConfirmation(
      result: .result(
        dialog: "Log \(rupees(amount)) at \(payee)?",
        view: EntryCard(
          amount: amount, kind: "expense", payee: payee, category: category.name,
          account: account.name, done: false)
      ),
      confirmationActionName: .add
    )
    try Inbox.append(
      kind: "expense", amount: amount, account: account.name, category: category.path,
      payee: payee, note: note)
    return .result(
      dialog: "Logged \(rupees(amount)) at \(payee).",
      view: EntryCard(
        amount: amount, kind: "expense", payee: payee, category: category.name,
        account: account.name, done: true)
    )
  }
}

struct LogIncomeIntent: AppIntent {
  static var title: LocalizedStringResource = "Log income"
  static var description = IntentDescription("Add money that came in to your flow ledger.")
  static var openAppWhenRun = false

  @Parameter(title: "Amount", requestValueDialog: "How much came in?")
  var amount: Double

  @Parameter(title: "From", requestValueDialog: "Who was it from?")
  var payee: String?

  @Parameter(title: "Category", requestValueDialog: "What was it?")
  var category: IncomeCategory?

  @Parameter(title: "Account", requestValueDialog: "Which account did it go into?")
  var account: AccountEntity

  @Parameter(title: "Note")
  var note: String?

  static var parameterSummary: some ParameterSummary {
    Summary("Log \(\.$amount) from \(\.$payee) into \(\.$account)") {
      \.$category
      \.$note
    }
  }

  func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
    guard let category else {
      throw $category.needsValueError("What was it?")
    }
    let from = payee?.trimmingCharacters(in: .whitespaces)
    try await requestConfirmation(
      result: .result(
        dialog: "Log \(rupees(amount)) coming in?",
        view: EntryCard(
          amount: amount, kind: "income", payee: from, category: category.name,
          account: account.name, done: false)
      ),
      confirmationActionName: .add
    )
    try Inbox.append(
      kind: "income", amount: amount, account: account.name, category: category.path,
      payee: from, note: note)
    return .result(
      dialog: "Logged \(rupees(amount)) coming in.",
      view: EntryCard(
        amount: amount, kind: "income", payee: from, category: category.name,
        account: account.name, done: true)
    )
  }
}

// MARK: - Said in a sentence, read by Claude

/// Leaves a sentence for Claude: the same drop the share sheet uses for
/// words (`<group>/Shared/<id>/share.json`, written last), which the app
/// hands to Claude when it next comes to the front. Claude reads it into a
/// transaction, and files it straight away when it is sure.
@discardableResult
private func leaveForClaude(
  _ sentence: String, source: String = "", files: [(name: String, data: Data)] = []
) throws -> String {
  guard let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID)
  else { throw FlowIntentError.noGroup }
  let id = UUID().uuidString
  let folder = group.appendingPathComponent("Shared", isDirectory: true)
    .appendingPathComponent(id, isDirectory: true)
  try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  // The files first: the manifest, written last, is what says the share
  // is complete, and it names them.
  for file in files {
    try file.data.write(to: folder.appendingPathComponent(file.name), options: .atomic)
  }
  let iso = ISO8601DateFormatter()
  iso.formatOptions = [.withInternetDateTime]
  iso.timeZone = .current
  let manifest: [String: Any] = [
    "id": id, "at": iso.string(from: Date()), "intent": "log", "note": "", "text": sentence,
    "source": source, "files": files.map(\.name),
  ]
  let data = try JSONSerialization.data(withJSONObject: manifest)
  try data.write(to: folder.appendingPathComponent("share.json"), options: .atomic)
  return id
}

/// A screenshot, a photo or a PDF handed to an intent, as a file Claude can
/// read: PNG, JPEG, WebP, GIF and PDF as they are, any other picture (HEIC,
/// a TIFF) as a JPEG. Nil for anything else.
private func readable(_ file: IntentFile) -> (name: String, data: Data)? {
  let data = file.data
  guard !data.isEmpty else { return nil }
  let given = (file.filename as NSString).pathExtension.lowercased()
  let ext = given.isEmpty ? (file.type?.preferredFilenameExtension?.lowercased() ?? "") : given
  let stem = ((file.filename as NSString).deletingPathExtension).isEmpty
    ? "Screenshot" : (file.filename as NSString).deletingPathExtension
  if ["png", "jpg", "jpeg", "webp", "gif", "pdf"].contains(ext) {
    return ("\(stem).\(ext)", data)
  }
  let isImage = file.type?.conforms(to: .image) ?? (UIImage(data: data) != nil)
  guard isImage, let image = UIImage(data: data), let jpeg = image.jpegData(compressionQuality: 0.9)
  else { return nil }
  return ("\(stem).jpg", jpeg)
}

struct SentenceCard: View {
  let sentence: String
  var picture: String? = nil
  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      Image(systemName: picture == nil ? "text.bubble" : "photo")
        .font(.system(size: 18, weight: .semibold))
        .foregroundStyle(Color.indigo)
        .frame(width: 28)
      VStack(alignment: .leading, spacing: 4) {
        if let picture {
          Text(picture)
            .font(.body.weight(.semibold))
            .lineLimit(1)
        }
        if !sentence.isEmpty {
          Text("“\(sentence)”")
            .font(.body)
            .lineLimit(4)
        }
        Text("Claude will read this when flow next opens")
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
      Spacer(minLength: 0)
    }
    .padding(16)
  }
}

struct TellFlowIntent: AppIntent {
  static var title: LocalizedStringResource = "Tell flow"
  static var description = IntentDescription(
    "Say what you spent or received in a sentence. Claude reads it into a transaction.")
  static var openAppWhenRun = false

  @Parameter(title: "What happened", requestValueDialog: "Go ahead, what did you spend?")
  var sentence: String?

  /// A screenshot of a payment, a photo of a bill, a PDF: what a Shortcut
  /// passes in (Take Screenshot, Shortcut Input from the share sheet).
  /// Without this the picture reached the sentence as the word "Image".
  /// Wired to whatever the action before it gave by itself, so Take
  /// Screenshot → Tell flow needs nothing set.
  @Parameter(
    title: "Screenshot or file",
    description: "A screenshot, photo or PDF of a payment for Claude to read.",
    supportedContentTypes: [.image, .pdf],
    inputConnectionBehavior: .connectToPreviousIntentResult)
  var file: IntentFile?

  static var parameterSummary: some ParameterSummary {
    Summary("Tell flow \(\.$sentence)") {
      \.$file
    }
  }

  func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
    let said = (sentence ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let picked = file.flatMap(readable)
    if file != nil && picked == nil {
      throw FlowIntentError.unreadable
    }
    // Something to read: words, a picture, or both.
    guard !said.isEmpty || picked != nil else {
      throw $sentence.needsValueError("What did you spend?")
    }
    try leaveForClaude(said, files: picked.map { [$0] } ?? [])
    return .result(
      dialog: "Got it.",
      view: SentenceCard(sentence: said, picture: picked?.name))
  }
}

// MARK: - A bank message, passed on by a Shortcuts automation

/// For the automation "When I get a message containing *debited* → Log bank
/// message": the message goes to Claude as it is, which logs a payment and
/// ignores an OTP or a balance alert. Silent, so the automation can run
/// without asking; a notification says it was saved, with Log it now and
/// Not a payment on it.
struct LogBankMessageIntent: AppIntent {
  static var title: LocalizedStringResource = "Log bank message"
  static var description = IntentDescription(
    "Pass a bank or UPI SMS to flow. Claude logs the payment in it and ignores OTPs and alerts.")
  static var openAppWhenRun = false
  static var isDiscoverable = true

  @Parameter(title: "Message", inputOptions: String.IntentInputOptions(multiline: true))
  var message: String

  static var parameterSummary: some ParameterSummary {
    Summary("Log bank message \(\.$message)")
  }

  func perform() async throws -> some IntentResult {
    let text = message.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { throw $message.needsValueError("Which message?") }
    let id = try leaveForClaude(text, source: "sms")
    await sayBankMessageSaved(text, share: id)
    return .result()
  }
}

/// "Saved a bank message", with what it said, so an automation that ran
/// unseen still says what it did. Log it now opens Flow, which reads it at
/// once; Not a payment throws it away (`NotificationsBridge.swift`).
private func sayBankMessageSaved(_ text: String, share: String) async {
  let center = UNUserNotificationCenter.current()
  let settings = await center.notificationSettings()
  guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
  else { return }
  let content = UNMutableNotificationContent()
  content.title = "Bank message saved"
  content.body = String(text.prefix(140))
  content.categoryIdentifier = "flow.sms"
  content.threadIdentifier = "flow.sms"
  content.userInfo = ["share": share]
  try? await center.add(UNNotificationRequest(identifier: "flow.sms.\(share)", content: content, trigger: nil))
}

// MARK: - The phrases, there from install with no Shortcut to build

/// Also what Spotlight offers when "flow", "log" or "spend" is searched, and
/// what Siri Suggestions learns to put forward at the times you log.
struct FlowShortcuts: AppShortcutsProvider {
  static var shortcutTileColor: ShortcutTileColor = .purple

  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: LogSpendIntent(),
      phrases: [
        "Add an expense to \(.applicationName)",
        "Add an expense in \(.applicationName)",
      ],
      shortTitle: "Add an expense",
      systemImageName: "indianrupeesign.circle"
    )
    AppShortcut(
      intent: TellFlowIntent(),
      phrases: [
        "Log an expense in \(.applicationName)",
        "Tell \(.applicationName)",
        "Note an expense in \(.applicationName)",
        "Tell \(.applicationName) what I spent",
        "Log a payment in \(.applicationName)",
        "Track an expense in \(.applicationName)",
      ],
      shortTitle: "Tell flow",
      systemImageName: "text.bubble"
    )
    AppShortcut(
      intent: LogBankMessageIntent(),
      phrases: [
        "Log a bank message in \(.applicationName)",
        "Log an SMS in \(.applicationName)",
      ],
      shortTitle: "Log bank message",
      systemImageName: "message.badge"
    )
    AppShortcut(
      intent: LogIncomeIntent(),
      phrases: [
        "Log income in \(.applicationName)",
        "Add income to \(.applicationName)",
      ],
      shortTitle: "Log income",
      systemImageName: "arrow.down.left.circle"
    )
  }
}

// MARK: - The extension

@main
struct FlowIntentsExtension: AppIntentsExtension {}
