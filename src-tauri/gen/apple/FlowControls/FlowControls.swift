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
    // Say it instead: listens in the Dynamic Island (VoiceCapture.swift).
    VoiceControl()
    VoiceWidget()
    // Back Tap's screenshot and the voice widget, in the Island.
    ScreenshotLiveActivity()
  }
}
