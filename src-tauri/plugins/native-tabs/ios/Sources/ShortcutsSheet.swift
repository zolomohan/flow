import AppIntents
import SwiftUI
import UIKit

/// flow's ready-made shortcuts, shown from Settings, with Apple's own
/// "Shortcuts" button (`ShortcutsLink`) that opens them in the Shortcuts app.
///
/// The shortcuts themselves are the App Shortcuts the Siri extension declares
/// (`FlowIntents.swift`, `FlowShortcuts`): there from install, nothing to
/// build. iOS lets no app add an automation or a Back Tap for you, so those
/// two say exactly which of these to pick.
enum ShortcutsSheet {
  static func present(from host: UIViewController?) {
    guard let host, #available(iOS 16, *) else { return }
    let sheet = UIHostingController(rootView: ShortcutsList { [weak host] in
      host?.presentedViewController?.dismiss(animated: true)
    })
    if let s = sheet.sheetPresentationController {
      s.detents = [.large()]
      s.prefersGrabberVisible = true
    }
    var top = host
    while let next = top.presentedViewController { top = next }
    top.present(sheet, animated: true)
  }
}

private struct Shortcut: Identifiable {
  let id: String
  let symbol: String
  let say: String
  let does: String
}

private let shortcuts: [Shortcut] = [
  Shortcut(id: "tell", symbol: "text.bubble", say: "Tell flow",
           does: "Say what you spent in a sentence. Claude logs it."),
  Shortcut(id: "spend", symbol: "indianrupeesign.circle", say: "Log a spend in flow",
           does: "Siri asks for the amount, account and category."),
  Shortcut(id: "income", symbol: "arrow.down.left.circle", say: "Log income in flow",
           does: "The same, for money coming in."),
  Shortcut(id: "sms", symbol: "message.badge", say: "Log bank message",
           does: "Passes a bank or UPI SMS to Claude. Made for the automation below."),
]

@available(iOS 16, *)
private struct ShortcutsList: View {
  let done: () -> Void

  var body: some View {
    NavigationStack {
      List {
        Section {
          ForEach(shortcuts) { s in
            HStack(alignment: .top, spacing: 12) {
              Image(systemName: s.symbol)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(.purple)
                .frame(width: 28)
              VStack(alignment: .leading, spacing: 3) {
                Text(s.say).font(.body.weight(.semibold))
                Text(s.does).font(.subheadline).foregroundStyle(.secondary)
              }
            }
            .padding(.vertical, 2)
          }
        } header: {
          Text("Ready to use")
        } footer: {
          Text("Already installed with flow. Say them to Siri, find them in Spotlight, or add them to the Home Screen from the Shortcuts app.")
        }

        Section {
          ShortcutsLink()
            .shortcutsLinkStyle(.automaticOutline)
            .frame(maxWidth: .infinity, alignment: .center)
            .listRowBackground(Color.clear)
        }

        Section {
          step(1, "Open **Shortcuts** → **Automation** → **+** → **Message**.")
          step(2, "**Message Contains** `debited`, then **Run Immediately**.")
          step(3, "Pick **Log bank message**, and set Message to **Shortcut Input**.")
          step(4, "Again for `spent`, `sent` and `credited`.")
        } header: {
          Text("Log bank SMS automatically")
        } footer: {
          Text("iOS asks you to make automations yourself; flow can't add one for you.")
        }

        Section {
          step(1, "In **Shortcuts**, tap **+** and add **Tell flow**.")
          step(2, "**Settings** → **Accessibility** → **Touch** → **Back Tap** → **Double Tap**.")
          step(3, "Choose that shortcut.")
        } header: {
          Text("Back Tap")
        }
      }
      .navigationTitle("Shortcuts")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done", action: done)
        }
        ToolbarItem(placement: .bottomBar) {
          Button {
            if let url = URL(string: "shortcuts://") { UIApplication.shared.open(url) }
          } label: {
            Label("Open the Shortcuts app", systemImage: "square.2.layers.3d")
          }
        }
      }
    }
  }

  private func step(_ n: Int, _ text: LocalizedStringKey) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Text("\(n)").font(.subheadline.weight(.bold)).foregroundStyle(.purple).frame(width: 16)
      Text(text).font(.subheadline)
    }
  }
}
