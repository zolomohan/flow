import AppIntents
import SwiftUI
import WidgetKit

/*
 Flow on the Lock Screen, in Control Center and on the Action Button: one
 control, Log an expense, that opens flow straight into quick chat, ready to
 say or type what was spent. Claude reads it there and then, since the app
 is open.

 It leaves a note in the App Group (`Siri/open.json`) saying where to open
 before it opens the app, so the app finds it whether it was already running
 or is starting cold (when the link itself can arrive before the page is
 listening).
 */

private let groupID = "group.com.mohanraj.midas"

struct OpenQuickChatIntent: AppIntent {
  static var title: LocalizedStringResource = "Log an expense"
  static var description = IntentDescription("Opens flow's quick chat, ready to log something.")
  static var isDiscoverable = false

  func perform() async throws -> some IntentResult & OpensIntent {
    if let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID)?
      .appendingPathComponent("Siri", isDirectory: true)
    {
      try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let note: [String: Any] = ["to": "quick", "at": Date().timeIntervalSince1970]
      if let data = try? JSONSerialization.data(withJSONObject: note) {
        try? data.write(to: folder.appendingPathComponent("open.json"), options: .atomic)
      }
    }
    return .result(opensIntent: OpenURLIntent(URL(string: "flowapp://quick")!))
  }
}

struct LogExpenseControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "com.mohanraj.midas.controls.log-expense") {
      ControlWidgetButton(action: OpenQuickChatIntent()) {
        Label("Log an expense", systemImage: "indianrupeesign.circle")
      }
    }
    .displayName("Log an expense")
    .description("Open flow's quick chat to log what you spent.")
  }
}

@main
struct FlowControlsBundle: WidgetBundle {
  var body: some Widget {
    LogExpenseControl()
  }
}
