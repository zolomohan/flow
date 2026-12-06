import Foundation
import UserNotifications

/// Notifications you can act on without opening Flow.
///
/// Two kinds, each with its own buttons:
///
/// - **The evening reminder** ("Anything to log today?"): long-press and type
///   or dictate a reply, and it is left for Claude exactly as Tell flow leaves
///   a sentence. Open Inbox goes straight to what is waiting.
/// - **A bank message saved** by the SMS automation (posted by the Siri
///   extension, `FlowIntents.swift`): Log it now opens Flow, which reads it;
///   Not a payment throws the message away before Claude ever sees it.
///
/// Replies and Not a payment are handled here, in the app's process, without
/// bringing Flow to the front. What opens Flow leaves a note in the App
/// Group (`Siri/open.json`), the same note the Lock Screen control leaves,
/// which the page takes when it comes forward (`take_open_url`).
final class NotificationsBridge: NSObject, UNUserNotificationCenterDelegate {
  static let shared = NotificationsBridge()
  static let group = "group.com.mohanraj.midas"
  static let reminderId = "flow.reminder"

  /// Becomes the delegate and registers the buttons. Called once, when the
  /// plugin loads, so a tap that launched the app is still heard.
  static func start() {
    let center = UNUserNotificationCenter.current()
    center.delegate = shared
    let tell = UNTextInputNotificationAction(
      identifier: "tell", title: "Tell flow", options: [],
      textInputButtonTitle: "Log", textInputPlaceholder: "450 lunch on the HDFC card")
    let inbox = UNNotificationAction(identifier: "inbox", title: "Open Inbox", options: [.foreground])
    let logNow = UNNotificationAction(identifier: "log", title: "Log it now", options: [.foreground])
    let ignore = UNNotificationAction(identifier: "ignore", title: "Not a payment", options: [.destructive])
    center.setNotificationCategories([
      UNNotificationCategory(identifier: "flow.reminder", actions: [tell, inbox], intentIdentifiers: []),
      UNNotificationCategory(identifier: "flow.sms", actions: [logNow, ignore], intentIdentifiers: []),
    ])
  }

  static func status(_ done: @escaping (String) -> Void) {
    UNUserNotificationCenter.current().getNotificationSettings { s in
      let status: String
      switch s.authorizationStatus {
      case .authorized, .provisional, .ephemeral: status = "authorized"
      case .denied: status = "denied"
      default: status = "notDetermined"
      }
      DispatchQueue.main.async { done(status) }
    }
  }

  static func request(_ done: @escaping (String) -> Void) {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in
      status(done)
    }
  }

  /// The evening reminder, every day at `hour:minute`, or none.
  static func setReminder(on: Bool, hour: Int, minute: Int) {
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: [reminderId])
    guard on else { return }
    let content = UNMutableNotificationContent()
    content.title = "Anything to log today?"
    content.body = "Hold this to tell flow what you spent."
    content.categoryIdentifier = "flow.reminder"
    content.sound = .default
    var when = DateComponents()
    when.hour = hour
    when.minute = minute
    let trigger = UNCalendarNotificationTrigger(dateMatching: when, repeats: true)
    center.add(UNNotificationRequest(identifier: reminderId, content: content, trigger: trigger))
  }

  // MARK: - UNUserNotificationCenterDelegate

  /// Shown even while Flow is open: the reminder is still worth seeing.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    done([.banner, .list, .sound])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler done: @escaping () -> Void
  ) {
    let info = response.notification.request.content.userInfo
    switch response.actionIdentifier {
    case "tell":
      if let reply = (response as? UNTextInputNotificationResponse)?.userText {
        let said = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        if !said.isEmpty { try? Self.leaveForClaude(said) }
      }
    case "inbox":
      Self.open("inbox")
    case "ignore":
      if let share = info["share"] as? String { Self.drop(share) }
    case "log", UNNotificationDefaultActionIdentifier:
      // A saved bank message is read as soon as Flow comes forward; the
      // reminder itself opens on the Inbox.
      if response.notification.request.content.categoryIdentifier == "flow.reminder" {
        Self.open("inbox")
      }
    default:
      break
    }
    done()
  }

  // MARK: - The App Group

  private static var container: URL? {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
  }

  /// The note `take_open_url` reads: where to open, and when it was asked.
  static func open(_ to: String) {
    guard let siri = container?.appendingPathComponent("Siri", isDirectory: true) else { return }
    try? FileManager.default.createDirectory(at: siri, withIntermediateDirectories: true)
    let note: [String: Any] = ["to": to, "at": Date().timeIntervalSince1970]
    if let data = try? JSONSerialization.data(withJSONObject: note) {
      try? data.write(to: siri.appendingPathComponent("open.json"), options: .atomic)
    }
  }

  /// A sentence for Claude, in the same drop Tell flow and the share sheet
  /// use (`Shared/<id>/share.json`, written last).
  static func leaveForClaude(_ sentence: String) throws {
    guard let container else { return }
    let id = UUID().uuidString
    let folder = container.appendingPathComponent("Shared", isDirectory: true)
      .appendingPathComponent(id, isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime]
    iso.timeZone = .current
    let manifest: [String: Any] = [
      "id": id, "at": iso.string(from: Date()), "intent": "log", "note": "", "text": sentence,
    ]
    let data = try JSONSerialization.data(withJSONObject: manifest)
    try data.write(to: folder.appendingPathComponent("share.json"), options: .atomic)
  }

  /// Throws a saved share away before the app reads it.
  static func drop(_ share: String) {
    guard !share.isEmpty, !share.contains("/"), !share.hasPrefix("."),
      let folder = container?.appendingPathComponent("Shared", isDirectory: true)
        .appendingPathComponent(share, isDirectory: true)
    else { return }
    try? FileManager.default.removeItem(at: folder)
  }
}

struct ReminderArgs: Decodable {
  let on: Bool
  let hour: Int
  let minute: Int
}
