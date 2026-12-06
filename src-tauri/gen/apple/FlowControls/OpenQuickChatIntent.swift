import AppIntents
import Foundation

/*
 What the Lock Screen's Log an expense runs. Built into the app and into the
 control's extension both: a control that opens its app has to name an
 intent the app itself carries, which iOS then runs inside the app once it
 has opened it (`openAppWhenRun`).

 It leaves a note in the App Group (`Siri/open.json`) saying where to open,
 which the page takes as it comes forward (`take_open_url`) and opens quick
 chat for, whether the app was running or is starting cold.
 */

struct OpenQuickChatIntent: AppIntent {
  static var title: LocalizedStringResource = "Log an expense"
  static var description = IntentDescription("Opens flow's quick chat, ready to log something.")
  static var openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    if let folder = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: "group.com.mohanraj.midas")?
      .appendingPathComponent("Siri", isDirectory: true)
    {
      try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let note: [String: Any] = ["to": "quick", "at": Date().timeIntervalSince1970]
      if let data = try? JSONSerialization.data(withJSONObject: note) {
        try? data.write(to: folder.appendingPathComponent("open.json"), options: .atomic)
      }
    }
    return .result()
  }
}

/// Opens flow on the Inbox: what is waiting for a look. For Spotlight, the
/// Shortcuts app and Back Tap. Built into the app, like the one above, so iOS
/// can run it there once it has opened the app.
struct OpenInboxIntent: AppIntent {
  static var title: LocalizedStringResource = "Open flow Inbox"
  static var description = IntentDescription("Opens flow on what is waiting for you to review.")
  static var openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    if let folder = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: "group.com.mohanraj.midas")?
      .appendingPathComponent("Siri", isDirectory: true)
    {
      try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let note: [String: Any] = ["to": "inbox", "at": Date().timeIntervalSince1970]
      if let data = try? JSONSerialization.data(withJSONObject: note) {
        try? data.write(to: folder.appendingPathComponent("open.json"), options: .atomic)
      }
    }
    return .result()
  }
}
