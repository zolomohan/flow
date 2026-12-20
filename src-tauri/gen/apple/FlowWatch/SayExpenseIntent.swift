import AppIntents
import Foundation

/*
 Say an expense, on the Watch: what the Action button runs.

 Built into the Watch app and into its controls extension both
 (FlowWatchControls): a control that opens its app has to name an intent
 the app itself carries, which watchOS runs inside the app once it is open
 (`openAppWhenRun`). In the app it starts listening at once; pressed again
 while listening, it is Done. What only the app can do is behind
 FLOW_WATCH_APP, set for the app target alone.
 */

struct SayExpenseIntent: AppIntent {
  static var title: LocalizedStringResource = "Say an expense"
  static var description = IntentDescription(
    "flow listens on your Watch. Say what you spent, and Claude logs it on your iPhone.")
  static var openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    #if FLOW_WATCH_APP
      Capture.shared.press()
    #endif
    return .result()
  }
}

#if FLOW_WATCH_APP
  /// "Say an expense in flow" to Siri, and Say an expense in Shortcuts, for
  /// the Action button's Shortcut setting where Controls aren't offered.
  struct FlowWatchShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
      AppShortcut(
        intent: SayExpenseIntent(),
        phrases: ["Say an expense in \(.applicationName)", "Log an expense in \(.applicationName)"],
        shortTitle: "Say an expense",
        systemImageName: "mic.fill")
    }
  }
#endif
