import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

/*
 The Dynamic Island and Lock Screen for Back Tap's screenshot and the voice
 widget: listening, Claude reading, then what was logged with one button,
 Add context. Tapping anywhere else opens flow on the entry
 (`flowapp://capture?id=…`). Drawn by the widget extension; the app moves
 it from one phase to the next (ScreenshotIsland.swift, VoiceCapture.swift).
 */

private let flowPurple = Color(red: 0.42, green: 0.36, blue: 0.95)

@available(iOS 18.0, *)
private struct PhaseIcon: View {
  let state: ScreenshotActivityAttributes.ContentState

  var body: some View {
    switch state.phase {
    case "recording":
      Image(systemName: "mic.fill").foregroundStyle(.red)
    case "reading":
      Image(systemName: "sparkles").foregroundStyle(flowPurple)
    case "logged":
      Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
    case "check":
      Image(systemName: "tray.full.fill").foregroundStyle(.orange)
    case "duplicate":
      Image(systemName: "checkmark.circle").foregroundStyle(.secondary)
    default:
      Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.orange)
    }
  }
}

@available(iOS 18.0, *)
private struct Elapsed: View {
  let from: Date
  var body: some View {
    Text(timerInterval: from...Date.distantFuture, countsDown: false)
      .monospacedDigit()
      .frame(maxWidth: 44)
  }
}

@available(iOS 18.0, *)
private struct PillLabel: View {
  let title: String
  let symbol: String
  var tint: Color = flowPurple
  var body: some View {
    Label(title, systemImage: symbol)
      .font(.subheadline.weight(.semibold))
      .padding(.horizontal, 14)
      .padding(.vertical, 8)
      .frame(maxWidth: .infinity)
      .background(tint.opacity(0.22), in: Capsule())
      .foregroundStyle(tint == .red ? Color.red : Color.white)
  }
}

/// The buttons under the figures: Done and Cancel while listening, Add
/// context once there is an entry to add to.
@available(iOS 18.0, *)
private struct Actions: View {
  let state: ScreenshotActivityAttributes.ContentState

  var body: some View {
    switch state.phase {
    case "recording":
      HStack(spacing: 8) {
        Button(intent: CancelVoiceIntent()) {
          PillLabel(title: "Cancel", symbol: "xmark", tint: .gray)
        }
        .buttonStyle(.plain)
        Button(intent: StopVoiceIntent()) {
          PillLabel(title: "Done", symbol: "stop.fill", tint: .red)
        }
        .buttonStyle(.plain)
      }
    case "logged", "check":
      if !state.captureID.isEmpty {
        Button(intent: StartVoiceIntent(addingTo: state.captureID)) {
          PillLabel(title: "Add context", symbol: "mic.fill")
        }
        .buttonStyle(.plain)
      }
    default:
      EmptyView()
    }
  }
}

/// The line under the title, for the phase it is in.
@available(iOS 18.0, *)
private func caption(_ s: ScreenshotActivityAttributes.ContentState) -> String {
  switch s.phase {
  case "recording":
    return s.adding ? "Say what to change or add" : "Say what you spent"
  case "reading":
    return s.summary.isEmpty ? "Claude is reading it…" : s.summary
  case "logged":
    return [s.detail, s.summary].filter { !$0.isEmpty }.joined(separator: " · ")
  default:
    return s.summary.isEmpty ? s.detail : s.summary
  }
}

@available(iOS 18.0, *)
private func heading(_ s: ScreenshotActivityAttributes.ContentState) -> String {
  switch s.phase {
  case "recording": return s.adding ? "Add context" : "Listening"
  case "reading": return s.adding ? "Updating \(s.title)" : "Claude is reading"
  case "failed": return "Not read yet"
  case "skipped": return "Nothing logged"
  default: return s.title
  }
}

@available(iOS 18.0, *)
private func hasFigure(_ s: ScreenshotActivityAttributes.ContentState) -> Bool {
  s.amount > 0 && !["recording", "failed", "skipped"].contains(s.phase)
}

/// The Lock Screen, and the banner on a phone without the Island.
@available(iOS 18.0, *)
private struct LockView: View {
  let context: ActivityViewContext<ScreenshotActivityAttributes>

  var body: some View {
    let s = context.state
    VStack(alignment: .leading, spacing: 12) {
      HStack(alignment: .center, spacing: 12) {
        PhaseIcon(state: s).font(.title2)
        VStack(alignment: .leading, spacing: 2) {
          Text(heading(s)).font(.headline).lineLimit(1)
          Text(caption(s)).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
        }
        Spacer(minLength: 8)
        if s.phase == "recording", let since = s.since {
          Elapsed(from: since).font(.title3.weight(.semibold)).foregroundStyle(.red)
        } else if hasFigure(s) {
          Text(s.figure).font(.title3.weight(.semibold)).monospacedDigit()
        } else if s.phase == "reading" {
          Elapsed(from: context.attributes.startedAt).font(.subheadline).foregroundStyle(.secondary)
        }
      }
      Actions(state: s)
    }
    .padding(16)
    .activityBackgroundTint(Color.black.opacity(0.55))
    .activitySystemActionForegroundColor(.white)
    .widgetURL(s.openURL)
  }
}

@available(iOS 18.0, *)
struct ScreenshotLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: ScreenshotActivityAttributes.self) { context in
      LockView(context: context)
    } dynamicIsland: { context in
      let s = context.state
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          PhaseIcon(state: s).font(.title2).padding(.leading, 4)
        }
        DynamicIslandExpandedRegion(.trailing) {
          if s.phase == "recording", let since = s.since {
            Elapsed(from: since).font(.title3.weight(.semibold)).foregroundStyle(.red)
          } else if hasFigure(s) {
            Text(s.figure).font(.title3.weight(.semibold)).monospacedDigit().lineLimit(1)
          }
        }
        DynamicIslandExpandedRegion(.center) {
          VStack(spacing: 2) {
            Text(heading(s)).font(.headline).lineLimit(1)
            Text(caption(s)).font(.caption).foregroundStyle(.secondary).lineLimit(2)
              .multilineTextAlignment(.center)
          }
        }
        DynamicIslandExpandedRegion(.bottom) {
          Actions(state: s).padding(.top, 4)
        }
      } compactLeading: {
        PhaseIcon(state: s)
      } compactTrailing: {
        if s.phase == "recording", let since = s.since {
          Elapsed(from: since).foregroundStyle(.red)
        } else if s.phase == "reading" {
          Elapsed(from: context.attributes.startedAt).foregroundStyle(flowPurple)
        } else if hasFigure(s) {
          Text(s.figure).monospacedDigit().lineLimit(1)
        }
      } minimal: {
        PhaseIcon(state: s)
      }
      .widgetURL(s.openURL)
      .keylineTint(s.phase == "recording" ? .red : flowPurple)
    }
  }
}

// MARK: - The voice widget

/// Home Screen: one tap and flow listens in the Island.
@available(iOS 18.0, *)
struct VoiceWidget: Widget {
  struct Entry: TimelineEntry { let date: Date }

  struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date: Date()) }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
      completion(Entry(date: Date()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
      completion(Timeline(entries: [Entry(date: Date())], policy: .never))
    }
  }

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "com.mohanraj.midas.controls.voice", provider: Provider()) { _ in
      Button(intent: StartVoiceIntent()) {
        VStack(alignment: .leading, spacing: 8) {
          Image(systemName: "mic.fill")
            .font(.system(size: 26, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: 52, height: 52)
            .background(flowPurple, in: Circle())
          Spacer(minLength: 0)
          Text("Say an expense").font(.headline)
          Text("flow listens in the Island").font(.caption).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      }
      .buttonStyle(.plain)
      .containerBackground(.fill.tertiary, for: .widget)
    }
    .configurationDisplayName("Say an expense")
    .description("Tap and say what you spent. Claude logs it, and the Dynamic Island shows what went in.")
    .supportedFamilies([.systemSmall])
  }
}

/// Control Center, the Lock Screen and the Action button.
@available(iOS 18.0, *)
struct VoiceControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "com.mohanraj.midas.controls.say-expense") {
      ControlWidgetButton(action: StartVoiceIntent()) {
        Label("Say an expense", systemImage: "mic.fill")
      }
    }
    .displayName("Say an expense")
    .description("flow listens in the Dynamic Island. Claude logs what you say.")
  }
}
