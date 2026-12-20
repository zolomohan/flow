import AppIntents
import SwiftUI
import WidgetKit

/*
 flow's control on the Apple Watch: Say an expense. Put it on the Action
 button (Settings → Action Button on the Watch), in Control Center or in
 the Smart Stack. It opens flow on the Watch listening (SayExpenseIntent,
 FlowWatch/), and pressing it again while listening is Done.

 A Watch control of its own rather than the iPhone's, which watchOS 26 also
 offers: the iPhone's listens on the iPhone, which is in a pocket.
 */

struct SayExpenseControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "com.mohanraj.midas.watchkitapp.controls.say-expense") {
      ControlWidgetButton(action: SayExpenseIntent()) {
        Label("Say an expense", systemImage: "mic.fill")
      }
    }
    .displayName("Say an expense")
    .description("flow listens on your Watch. Claude logs what you say.")
  }
}

@main
struct FlowWatchControlsBundle: WidgetBundle {
  var body: some Widget {
    SayExpenseControl()
  }
}
