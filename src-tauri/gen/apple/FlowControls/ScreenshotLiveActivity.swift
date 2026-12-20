import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

/*
 The Dynamic Island and Lock Screen for Back Tap's screenshot and the voice
 widget. Open, flow's icon sits top left and the amount top right, beside
 the camera, with the words below:

   Reading        [flow]  Reading screenshot / A few seconds     spinner
   Logged         [flow]  Starbucks / (HDFC) HDFC Millennia · Coffee
                                                    ₹450 / ✓ Logged
   Needs review   [flow]  Which card was this on?     ₹1,240 / Swiggy
                          [ Add context ]
   Listening      red waveform filling into dots        0:04  (stop)
   Updating       [flow]  Updating Swiggy / “It was the ICICI card”

 Listening is Voice Memos' one row, with no icon. Logged has no button and
 goes by itself (ScreenshotIsland.show); only an entry that wasn't logged
 offers Add context. Tapping anywhere else opens flow on the entry
 (`flowapp://capture?id=…`). Bank marks are the extension's own assets
 (Assets.xcassets, bank-*). Drawn by the widget extension; the app moves
 it from one phase to the next (ScreenshotIsland.swift, VoiceCapture.swift).
 */

private let flowPurple = Color(red: 0.42, green: 0.36, blue: 0.95)
private let red = Color(red: 1.0, green: 0.353, blue: 0.31)
private let amber = Color(red: 1.0, green: 0.702, blue: 0.251)
private let green = Color(red: 0.188, green: 0.82, blue: 0.345)
private let faint = Color(red: 0.92, green: 0.92, blue: 0.96).opacity(0.6)
private let dim = Color(red: 0.92, green: 0.92, blue: 0.96).opacity(0.35)
private let navy = Color(red: 0.125, green: 0.161, blue: 0.298)

@available(iOS 18.0, *)
private typealias State = ScreenshotActivityAttributes.ContentState

/// flow's script, as on the app icon, at a given height.
@available(iOS 18.0, *)
private struct Mark: View {
  var height: CGFloat
  var color: Color = .white
  var body: some View {
    FlowWordmark().fill(color).frame(width: height * FlowWordmark.aspect, height: height)
  }
}

/// Claude reading: a ring that fills over the time a read takes.
@available(iOS 18.0, *)
private struct Spinner: View {
  /// Turns so far: the app ticks them (ScreenshotIsland.spin) and
  /// the Island animates from one to the next.
  let turns: Int
  var size: CGFloat
  var body: some View {
    ZStack {
      Circle().stroke(Color.white.opacity(0.18), lineWidth: max(2, size * 0.12))
      Circle()
        .trim(from: 0, to: 0.3)
        .stroke(Color.white, style: StrokeStyle(lineWidth: max(2, size * 0.12), lineCap: .round))
        .rotationEffect(.degrees(Double(turns) * 360))
        .animation(.linear(duration: 1), value: turns)
    }
    .frame(width: size, height: size)
  }
}

/// The time since listening started, in red.
@available(iOS 18.0, *)
private struct Clock: View {
  let from: Date
  var size: CGFloat
  var body: some View {
    Text(timerInterval: from...Date.distantFuture, countsDown: false)
      .font(.system(size: size, weight: .medium, design: .rounded))
      .monospacedDigit()
      .foregroundStyle(red)
      .multilineTextAlignment(.trailing)
      .lineLimit(1)
      .frame(width: size * 2.2, alignment: .trailing)
  }
}

/// What was heard, as Voice Memos draws it: red bars up to a red cursor,
/// then, in the open Island, grey dots for the room still left.
@available(iOS 18.0, *)
private struct Waveform: View {
  let levels: [Int]
  /// Bars that fit, cursor included.
  var slots: Int
  var bar: CGFloat
  var gap: CGFloat
  /// The tallest bar.
  var tall: CGFloat
  var dots = false

  var body: some View {
    // With dots, the cursor walks to three fifths of the way and then the
    // bars scroll under it; without, the bars fill to the end.
    let room = dots ? slots * 3 / 5 : slots - 1
    let shown = Array(levels.suffix(room))
    let left = dots ? slots - shown.count - 1 : 0
    HStack(spacing: gap) {
      ForEach(Array(shown.enumerated()), id: \.offset) { _, level in
        Capsule()
          .fill(red)
          .frame(width: bar, height: max(bar, tall * CGFloat(min(level, 100)) / 100))
      }
      Capsule().fill(red).frame(width: bar, height: tall)
      ForEach(0..<max(left, 0), id: \.self) { _ in
        Circle().fill(dim).frame(width: bar, height: bar)
      }
    }
    .frame(height: tall)
  }
}

/// The one round button: a white ring around what it does.
@available(iOS 18.0, *)
private struct Ring<Inner: View>: View {
  @ViewBuilder var inner: Inner
  var body: some View {
    ZStack {
      Circle().strokeBorder(.white, lineWidth: 3)
      inner
    }
    .frame(width: 40, height: 40)
  }
}

@available(iOS 18.0, *)
private func heading(_ s: State) -> String {
  switch s.phase {
  case "reading":
    if s.adding { return "Updating \(s.title)" }
    return s.summary.isEmpty ? "Reading screenshot" : "Reading what you said"
  case "check": return s.summary.isEmpty ? "Needs a look in flow" : s.summary
  case "skipped": return "Nothing logged"
  case "failed": return "Not read yet"
  default: return s.title
  }
}

/// flow's app icon: the script on its navy tile.
@available(iOS 18.0, *)
private struct AppTile: View {
  var size: CGFloat
  var body: some View {
    RoundedRectangle(cornerRadius: size * 0.29, style: .continuous)
      .fill(navy)
      .overlay { Mark(height: size * 0.4) }
      .frame(width: size, height: size)
  }
}

/// The bank's mark for an account, by its name, from the extension's own
/// assets (the app's are in its web bundle, out of reach here). The same
/// marks as `accountLogo` in src/components/MerchantLogo.tsx.
@available(iOS 18.0, *)
private func bankMark(_ account: String) -> String? {
  let key = account.lowercased().filter { $0.isLetter }
  if key.hasPrefix("cash") { return "bank-wallet" }
  let marks: [(String, String)] = [
    ("axis", "bank-axis"), ("hdfc", "bank-hdfc"), ("icici", "bank-icici"), ("federal", "bank-federal"),
    ("indianbank", "bank-indian"), ("swiggy", "bank-swiggy"), ("amazon", "bank-amazon"),
    ("starbucks", "bank-starbucks"), ("groww", "bank-groww"),
  ]
  return marks.first { key.contains($0.0) }?.1
}

/// The amount, in General Sans, flow's own type (bundled with the
/// extension, FlowControls/GeneralSans-Semibold.ttf).
@available(iOS 18.0, *)
private struct Figure: View {
  let s: State
  var size: CGFloat
  var color: Color = .white
  var body: some View {
    Text(s.figure)
      .font(.custom("GeneralSans-Semibold", fixedSize: size))
      .contentTransition(.numericText())
      .foregroundStyle(color)
      .lineLimit(1)
      .minimumScaleFactor(0.6)
  }
}

/// Under the title: the bank's mark, then account and category.
@available(iOS 18.0, *)
private struct Where: View {
  let s: State
  var body: some View {
    HStack(spacing: 6) {
      if let mark = bankMark(s.account) {
        Image(mark).resizable().scaledToFit().frame(width: 16, height: 16)
      }
      Text(s.detail).font(.system(size: 14)).foregroundStyle(faint).lineLimit(1)
    }
  }
}

/// The open Island's top right, and the Lock Screen's: the amount and how
/// it went, or the spinner while Claude reads.
@available(iOS 18.0, *)
private struct Status: View {
  let s: State
  let startedAt: Date

  var body: some View {
    switch s.phase {
    case "reading":
      Spinner(turns: s.spin, size: 28)
    case "logged", "check", "duplicate":
      VStack(alignment: .trailing, spacing: 2) {
        if s.amount > 0 {
          Figure(s: s, size: 24, color: s.phase == "check" ? amber : s.phase == "duplicate" ? faint : .white)
        }
        switch s.phase {
        case "logged":
          Label("Logged", systemImage: "checkmark")
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(green)
            .labelStyle(.titleAndIcon)
        case "duplicate":
          Text("Already logged").font(.system(size: 13, weight: .semibold)).foregroundStyle(faint)
        default:
          Text(s.title).font(.system(size: 13)).foregroundStyle(faint).lineLimit(1)
        }
      }
    case "failed":
      Image(systemName: "exclamationmark.circle.fill")
        .font(.system(size: 22))
        .foregroundStyle(amber)
    default:
      EmptyView()
    }
  }
}

/// Below the camera, or on the Lock Screen beside the tile: what it is, and
/// Add context when it wasn't logged.
@available(iOS 18.0, *)
private struct Words: View {
  let s: State

  var body: some View {
    // The open Island stops at about 160 points, so a two-line question and
    // Add context have to share what is left under the icon.
    VStack(alignment: .leading, spacing: 6) {
      VStack(alignment: .leading, spacing: 3) {
        Text(heading(s))
          .font(.system(size: s.phase == "check" ? 15 : 17, weight: .semibold))
          .foregroundStyle(.white)
          // A question from Claude can run long: two lines rather than cut.
          .lineLimit(s.phase == "check" ? 2 : 1)
          .fixedSize(horizontal: false, vertical: true)
        switch s.phase {
        case "logged", "duplicate":
          if !s.detail.isEmpty { Where(s: s) }
        case "reading":
          Text(s.summary.isEmpty ? "A few seconds" : s.summary)
            .font(.system(size: 14)).foregroundStyle(faint).lineLimit(1)
        case "check":
          EmptyView()
        default:
          if !s.summary.isEmpty {
            Text(s.summary).font(.system(size: 14)).foregroundStyle(faint).lineLimit(2)
          }
        }
      }
      if s.phase == "check", !s.captureID.isEmpty {
        HStack(spacing: 8) {
          Button(intent: DismissIslandIntent(captureID: s.captureID)) {
            Text("Dismiss")
              .font(.system(size: 15, weight: .semibold))
              .foregroundStyle(.white.opacity(0.9))
              .frame(maxWidth: .infinity)
              .frame(height: 40)
              .background(Color.white.opacity(0.12), in: Capsule())
          }
          .buttonStyle(.plain)
          Button(intent: StartVoiceIntent(addingTo: s.captureID)) {
            Text("Add context")
              .font(.system(size: 15, weight: .semibold))
              .foregroundStyle(.black)
              .frame(maxWidth: .infinity)
              .frame(height: 40)
              .background(Color.white, in: Capsule())
          }
          .buttonStyle(.plain)
        }
        .padding(.top, 2)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Listening, as Voice Memos draws it: the waveform, the timer and stop.
@available(iOS 18.0, *)
private struct Listening: View {
  let s: State

  var body: some View {
    HStack(spacing: 12) {
      Waveform(levels: s.levels, slots: 34, bar: 3, gap: 3, tall: 26, dots: true)
        .frame(maxWidth: .infinity, alignment: .leading)
      if let since = s.since { Clock(from: since, size: 22) }
      DoneButton()
    }
    .frame(minHeight: 40)
  }
}

/// Stops listening: the red square in a ring, as in Voice Memos.
@available(iOS 18.0, *)
private struct DoneButton: View {
  var body: some View {
    Button(intent: StopVoiceIntent()) {
      Ring {
        RoundedRectangle(cornerRadius: 5, style: .continuous)
          .fill(red)
          .frame(width: 17, height: 17)
      }
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Done")
  }
}

/// The Lock Screen, and the banner on a phone without the Island.
@available(iOS 18.0, *)
private struct LockView: View {
  let s: State
  let startedAt: Date

  var body: some View {
    if s.phase == "recording" {
      Listening(s: s)
    } else {
      HStack(alignment: .top, spacing: 12) {
        AppTile(size: 40)
        Words(s: s)
        Status(s: s, startedAt: startedAt)
      }
    }
  }
}

/// The closed Island's left: the waveform while listening, otherwise
/// flow's icon, with an amber dot when an entry needs a look.
@available(iOS 18.0, *)
private struct CompactLeading: View {
  let s: State
  var body: some View {
    if s.phase == "recording" {
      Waveform(levels: s.levels, slots: 11, bar: 2, gap: 2, tall: 14)
    } else {
      // The dot beside the icon, not over its corner: the Island clips
      // anything past the edge of its region.
      HStack(spacing: 4) {
        AppTile(size: 22)
        if s.phase == "check" {
          Circle().fill(amber).frame(width: 7, height: 7)
        }
      }
    }
  }
}

/// The closed Island's right: the timer, the spinner or the amount.
@available(iOS 18.0, *)
private struct CompactTrailing: View {
  let s: State
  let startedAt: Date
  var body: some View {
    switch s.phase {
    case "recording":
      if let since = s.since { Clock(from: since, size: 17) }
    case "reading":
      Spinner(turns: s.spin, size: 18)
    case "logged", "check", "duplicate":
      if s.amount > 0 {
        Figure(s: s, size: 15, color: s.phase == "check" ? amber : s.phase == "duplicate" ? faint : .white)
      }
    case "failed":
      Image(systemName: "exclamationmark.circle.fill").foregroundStyle(amber)
    default:
      EmptyView()
    }
  }
}

@available(iOS 18.0, *)
struct ScreenshotLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: ScreenshotActivityAttributes.self) { context in
      LockView(s: context.state, startedAt: context.attributes.startedAt)
        .padding(.horizontal, 20)
        .padding(.vertical, 16)
        .activityBackgroundTint(Color.black.opacity(0.8))
        .activitySystemActionForegroundColor(.white)
        .widgetURL(context.state.openURL)
    } dynamicIsland: { context in
      let s = context.state
      let listening = s.phase == "recording"
      return DynamicIsland {
        // The icon top left and the amount top right, beside the camera;
        // the words below it. Listening is one row, with no icon.
        // Listening is like Voice Memos: the waveform left of the camera,
        // the timer and Done right of it, one row with nothing below.
        // Both sides keep the same views in every phase, one faded over
        // the other, so a change of phase is a crossfade in place rather
        // than one view tree swapped for another.
        DynamicIslandExpandedRegion(.leading) {
          ZStack(alignment: .leading) {
            AppTile(size: 40)
              .padding(.leading, 6)
              .opacity(listening ? 0 : 1)
            Waveform(levels: s.levels, slots: 18, bar: 3, gap: 3, tall: 26, dots: true)
              .padding(.leading, 8)
              .opacity(listening ? 1 : 0)
          }
          .frame(height: 44)
          .animation(.smooth(duration: 0.35), value: listening)
        }
        DynamicIslandExpandedRegion(.trailing) {
          ZStack(alignment: .trailing) {
            Status(s: s, startedAt: context.attributes.startedAt)
              .opacity(listening ? 0 : 1)
            HStack(spacing: 10) {
              if let since = s.since { Clock(from: since, size: 20) }
              DoneButton()
            }
            .opacity(listening ? 1 : 0)
          }
          .padding(.trailing, 6)
          .frame(height: 44)
          .animation(.smooth(duration: 0.35), value: listening)
          .animation(.smooth(duration: 0.35), value: s.phase)
        }
        DynamicIslandExpandedRegion(.bottom) {
          // Nothing at all while listening: even an empty region leaves a
          // gap under the row, and the row sits high.
          if !listening {
            Words(s: s)
              .padding(.horizontal, 6)
              .padding(.top, 4)
              .transition(.opacity)
          }
        }
      } compactLeading: {
        CompactLeading(s: s)
      } compactTrailing: {
        CompactTrailing(s: s, startedAt: context.attributes.startedAt)
      } minimal: {
        switch s.phase {
        case "recording": Waveform(levels: s.levels, slots: 4, bar: 2, gap: 2, tall: 12)
        case "reading": Spinner(turns: s.spin, size: 16)
        default: AppTile(size: 20)
        }
      }
      .widgetURL(s.openURL)
      .keylineTint(s.phase == "recording" ? red : s.phase == "check" ? amber : .white)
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
