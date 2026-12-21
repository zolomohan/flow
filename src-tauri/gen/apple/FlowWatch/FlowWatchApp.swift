import SwiftUI
import WatchKit

/*
 flow on the Apple Watch: Log Expense, from the Action button.

 "Big number": one screen that follows Capture (Capture.swift). The amount
 is the hero, at the top; what it was and where it went sit at the bottom.
 The whole screen turns green once it's logged and amber when Claude has a
 question, so a glance at the wrist says how it went. A question is
 answered by voice: flow listens for it at once, no buttons.
 */

private let purple = Color(red: 0.42, green: 0.36, blue: 0.95)
private let red = Color(red: 1.0, green: 0.353, blue: 0.31)
private let amber = Color(red: 1.0, green: 0.702, blue: 0.251)
private let amberInk = Color(red: 0.169, green: 0.094, blue: 0)
private let green = Color(red: 0.188, green: 0.82, blue: 0.345)
private let greenInk = Color(red: 0.012, green: 0.129, blue: 0.047)
private let greenSub = Color(red: 0.039, green: 0.239, blue: 0.102)
private let graphite = Color(red: 0.11, green: 0.11, blue: 0.118)
private let faint = Color.white.opacity(0.6)

private func rounded(_ size: CGFloat) -> Font {
  .system(size: size, weight: .bold, design: .rounded)
}

@main
struct FlowWatchApp: App {
  @StateObject private var capture = Capture.shared

  var body: some Scene {
    WindowGroup {
      CaptureView().environmentObject(capture)
    }
  }
}


struct CaptureView: View {
  @EnvironmentObject var capture: Capture
  @Namespace private var space

  var body: some View {
    ZStack {
      // One background for every screen, so its colour sweeps from one to
      // the next rather than cutting.
      background.ignoresSafeArea()
      glow.ignoresSafeArea().opacity(capture.phase == .idle ? 1 : 0)
      screen
    }
    .environment(\.heroSpace, space)
    .animation(.spring(response: 0.55, dampingFraction: 0.86), value: capture.phase)
    .animation(.spring(response: 0.55, dampingFraction: 0.86), value: capture.asking)
  }

  private var background: Color {
    switch capture.phase {
    case .recording: capture.asking == nil ? .black : amber
    case .result(let s):
      switch s.phase {
      case "logged": green
      case "duplicate": Color(white: 0.23)
      case "check": amber
      default: graphite
      }
    default: .black
    }
  }

  private var glow: some View {
    RadialGradient(
      stops: [
        .init(color: purple.opacity(0.55), location: 0),
        .init(color: purple.opacity(0.12), location: 0.45),
        .init(color: .clear, location: 0.75),
      ],
      center: UnitPoint(x: 0.5, y: 0.45), startRadius: 0, endRadius: 170)
  }

  @ViewBuilder private var screen: some View {
    Group {
      switch capture.phase {
      case .idle: Ready()
      case .recording:
        if let s = capture.asking { Asking(s: s) } else { Recording() }
      case .sending: Reading(line: "Sending to iPhone")
      case .reading: Reading(line: "Working it out")
      case .queued: Queued()
      case .result(let s):
        switch s.phase {
        case "logged", "duplicate": Logged(s: s)
        case "check": Asking(s: s)
        default: Missed(s: s)
        }
      }
    }
    .transition(.opacity)
  }
}

// MARK: Morphing

/// The parts every screen shares morph from one screen to the next: the
/// big number (₹, the timer, the amount), the badge above it, the line at
/// the bottom, and the waveform. The rest fades.
private struct HeroSpace: EnvironmentKey {
  static let defaultValue: Namespace.ID? = nil
}

extension EnvironmentValues {
  fileprivate var heroSpace: Namespace.ID? {
    get { self[HeroSpace.self] }
    set { self[HeroSpace.self] = newValue }
  }
}

/// Words glide to their new place and cross-fade at their own size (a
/// frame that morphs would cut them short mid-way); shapes morph whole.
private struct Hero: ViewModifier {
  @Environment(\.heroSpace) private var space
  let id: String
  let properties: MatchedGeometryProperties

  func body(content: Content) -> some View {
    if let space {
      content.matchedGeometryEffect(id: id, in: space, properties: properties)
    } else {
      content
    }
  }
}

extension View {
  fileprivate func hero(_ id: String, whole: Bool = false) -> some View {
    modifier(Hero(id: id, properties: whole ? .frame : .position))
  }
}

/// A screen of the flow: its colour to the edges, the words at the bottom.
private struct Screen<Content: View>: View {
  @ViewBuilder var content: Content

  var body: some View {
    VStack(alignment: .leading, spacing: 4) { content }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
      .padding(.horizontal, 6)
      .padding(.bottom, 4)
  }
}

// MARK: Ready

/// A glass ₹ in a purple ring, on a purple glow.
private struct Ready: View {
  @EnvironmentObject var capture: Capture

  var body: some View {
    VStack(spacing: 12) {
      Button {
        capture.press()
      } label: {
        Text("₹")
          .font(.system(size: 56, weight: .semibold, design: .rounded))
          .foregroundStyle(.white)
          .hero("figure")
          .frame(width: 128, height: 128)
          .contentShape(Circle())
      }
      .buttonStyle(.plain)
      .glassEffect(.regular.tint(purple.opacity(0.35)).interactive(), in: Circle())
      .padding(8)
      .overlay(Circle().strokeBorder(purple, lineWidth: 8))
      .accessibilityLabel("Log Expense")
      Text("Log Expense").font(.system(size: 17, weight: .bold)).hero("title")
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

// MARK: Listening

/// The timer big and red, the voice across the screen; a tap is Done.
private struct Recording: View {
  @EnvironmentObject var capture: Capture

  var body: some View {
    Screen {
      Text(timerInterval: capture.since...Date.distantFuture, countsDown: false)
        .font(rounded(44))
        .monospacedDigit()
        .foregroundStyle(red)
        .hero("figure")
      Waveform(levels: capture.levels, color: red, bar: 5, gap: 4)
        .frame(height: 70)
        .hero("wave", whole: true)
        .frame(maxHeight: .infinity)
      Text("Tap to finish").font(.system(size: 13)).foregroundStyle(faint).hero("title")
    }
    .contentShape(Rectangle())
    .onTapGesture { capture.finish() }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isButton)
    .accessibilityHint("Finishes listening")
  }
}

/// Bars for the voice level, filling the width, the latest on the right.
private struct Waveform: View {
  let levels: [Int]
  let color: Color
  let bar: CGFloat
  let gap: CGFloat

  var body: some View {
    GeometryReader { g in
      let slots = max(1, Int((g.size.width + gap) / (bar + gap)))
      let shown = Array(levels.suffix(slots))
      let padded = Array(repeating: 0, count: slots - shown.count) + shown
      HStack(spacing: gap) {
        ForEach(Array(padded.enumerated()), id: \.offset) { _, level in
          RoundedRectangle(cornerRadius: bar / 2)
            .fill(color.opacity(level == 0 ? 0.35 : 1))
            .frame(width: bar, height: max(bar * 0.6, g.size.height * CGFloat(min(level, 100)) / 100))
        }
      }
      .frame(width: g.size.width, height: g.size.height)
      .animation(.linear(duration: 0.25), value: levels)
    }
    .accessibilityHidden(true)
  }
}

// MARK: Reading

/// Where the amount will land: a purple ₹ and three dots breathing.
private struct Reading: View {
  @EnvironmentObject var capture: Capture
  let line: String

  var body: some View {
    Screen {
      HStack(alignment: .lastTextBaseline, spacing: 6) {
        Text("₹").font(rounded(56)).foregroundStyle(purple).hero("figure")
        Dots().padding(.bottom, 8)
      }
      Spacer(minLength: 0)
      if !capture.words.isEmpty {
        Text("“\(capture.words)”")
          .font(.system(size: 12))
          .foregroundStyle(faint)
          .lineLimit(3)
      }
      Text(line).font(.system(size: 18, weight: .bold)).hero("title")
    }
  }
}

private struct Dots: View {
  var color: Color = purple

  var body: some View {
    TimelineView(.animation) { t in
      let now = t.date.timeIntervalSinceReferenceDate
      HStack(spacing: 6) {
        ForEach(0..<3) { i in
          // A wave runs left to right: each dot is brightest at its
          // biggest, so the one swelling leads and the ones behind it fade.
          let phase = (now / 1.2 - Double(i) * 0.17).truncatingRemainder(dividingBy: 1)
          let k = 0.5 - 0.5 * cos(phase * 2 * .pi)
          Circle()
            .fill(color.opacity(1 - 0.75 * k))
            .frame(width: 10, height: 10)
            .scaleEffect(1 - 0.4 * k)
        }
      }
    }
    .accessibilityHidden(true)
  }
}

// MARK: Results

/// Logged: the screen goes green, the amount on top with the account it
/// went on, then what it was and its category.
/// Already logged: the same, in grey.
private struct Logged: View {
  let s: Shown

  var body: some View {
    let fresh = s.phase == "logged"
    let ink = fresh ? greenInk : Color.white
    Screen {
      Label(fresh ? "Logged" : "Already logged", systemImage: fresh ? "checkmark" : "equal")
        .font(.system(size: 15, weight: .bold))
        .foregroundStyle(ink)
        .hero("badge")
      Text(s.figure.isEmpty ? "₹" : s.figure)
        .font(rounded(56))
        .foregroundStyle(ink)
        .lineLimit(1)
        .minimumScaleFactor(0.5)
        .hero("figure")
        .padding(.top, 6)
      if !s.account.isEmpty {
        Account(s: s, color: ink).padding(.top, -6)
      }
      Spacer(minLength: 0)
      Text(s.title).font(.system(size: 18, weight: .bold)).foregroundStyle(ink).lineLimit(2).hero("title")
      // An older iPhone build sends no category: show what it sent.
      let below = s.account.isEmpty && s.category.isEmpty ? s.detail : s.category
      if !below.isEmpty {
        Text(below).font(.system(size: 12)).foregroundStyle(fresh ? greenSub : faint).lineLimit(1)
      }
    }
  }
}

/// Under the amount: the bank's mark and the account it went on.
private struct Account: View {
  let s: Shown
  let color: Color

  var body: some View {
    HStack(spacing: 6) {
      if let mark = bankMark(s.account) {
        Image(mark)
          .resizable()
          .scaledToFit()
          .frame(width: 20, height: 20)
          .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
          .accessibilityHidden(true)
      }
      Text(s.account).font(.system(size: 13, weight: .semibold)).foregroundStyle(color).lineLimit(1)
    }
  }
}

/// The bank's mark for an account, by its name. The same marks, and the
/// same matching, as the iPhone's Island (FlowControls/ScreenshotLiveActivity.swift).
private func bankMark(_ account: String) -> String? {
  let key = account.lowercased().filter { $0.isLetter }
  if key.isEmpty { return nil }
  if key.hasPrefix("cash") { return "bank-wallet" }
  let marks: [(String, String)] = [
    ("axis", "bank-axis"), ("hdfc", "bank-hdfc"), ("icici", "bank-icici"), ("federal", "bank-federal"),
    ("indianbank", "bank-indian"), ("swiggy", "bank-swiggy"), ("amazon", "bank-amazon"),
    ("starbucks", "bank-starbucks"), ("groww", "bank-groww"),
  ]
  return marks.first { key.contains($0.0) }?.1
}

/// Needs a look: amber, Claude's question at the bottom, and flow already
/// listening for the answer.
private struct Asking: View {
  @EnvironmentObject var capture: Capture
  let s: Shown

  var body: some View {
    Screen {
      Label("Needs a look", systemImage: "exclamationmark.triangle")
        .font(.system(size: 15, weight: .bold))
        .hero("badge")
      if !s.figure.isEmpty {
        Text(s.figure)
          .font(rounded(44))
          .lineLimit(1)
          .minimumScaleFactor(0.5)
          .hero("figure")
          .padding(.top, 6)
      }
      Spacer(minLength: 0)
      Text(s.summary.isEmpty ? "Tell flow what's missing" : s.summary)
        .font(.system(size: 16, weight: .bold))
        .lineLimit(3)
        .fixedSize(horizontal: false, vertical: true)
        .hero("title")
      HStack(spacing: 8) {
        Circle()
          .fill(Color(red: 0.784, green: 0.063, blue: 0.18))
          .frame(width: 8, height: 8)
          .opacity(capture.phase == .recording ? 1 : 0.4)
        Waveform(levels: capture.levels, color: amberInk, bar: 3, gap: 3)
          .frame(height: 18)
          .hero("wave", whole: true)
      }
      .padding(.vertical, 8)
      .padding(.horizontal, 12)
      .background(Color.black.opacity(0.12), in: Capsule())
      .padding(.top, 8)
      .contentShape(Capsule())
      .onTapGesture { if capture.phase == .recording { capture.finish() } }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(capture.phase == .recording ? "Listening for your answer" : "About to listen")
    }
    .foregroundStyle(amberInk)
  }
}

/// Nothing heard, or not logged: a puzzled face and Try again.
private struct Missed: View {
  @EnvironmentObject var capture: Capture
  let s: Shown

  var body: some View {
    Screen {
      PuzzledFace().frame(width: 64, height: 64).hero("figure")
      Spacer(minLength: 0)
      Text(s.phase == "failed" ? "Not logged yet" : "Didn’t catch that")
        .font(.system(size: 22, weight: .bold))
        .hero("title")
      if !s.summary.isEmpty {
        Text(s.summary)
          .font(.system(size: 13))
          .foregroundStyle(faint)
          .fixedSize(horizontal: false, vertical: true)
          .padding(.bottom, 8)
      }
      Button {
        capture.press()
      } label: {
        Text("Try again")
          .font(.system(size: 14, weight: .semibold))
          .foregroundStyle(.black)
          .frame(maxWidth: .infinity, minHeight: 38)
          .background(.white, in: Capsule())
      }
      .buttonStyle(.plain)
    }
  }
}

/// The iPhone isn't in reach: a paper plane waiting to fly.
private struct Queued: View {
  var body: some View {
    Screen {
      PaperPlane().frame(width: 76, height: 60).hero("figure")
      Spacer(minLength: 0)
      Text("Saved for later").font(.system(size: 22, weight: .bold)).hero("title")
      Text("Logs when iPhone’s near").font(.system(size: 13)).foregroundStyle(faint)
    }
  }
}

// MARK: Drawings

private struct PuzzledFace: View {
  var body: some View {
    Canvas { c, size in
      let k = size.width / 64
      func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x * k, y: y * k) }
      func dot(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ color: Color) {
        c.fill(Path(ellipseIn: CGRect(x: (x - r) * k, y: (y - r) * k, width: 2 * r * k, height: 2 * r * k)), with: .color(color))
      }
      func stroke(_ path: Path, _ color: Color, _ w: CGFloat) {
        c.stroke(path, with: .color(color), style: StrokeStyle(lineWidth: w * k, lineCap: .round))
      }
      dot(28, 34, 24, purple)
      dot(20, 31, 3.2, .white)
      dot(36, 29, 3.2, .white)
      var brows = Path()
      brows.move(to: p(15, 24.5)); brows.addLine(to: p(22, 22))
      brows.move(to: p(32, 21.5)); brows.addLine(to: p(39, 23))
      stroke(brows, .white, 2.6)
      var mouth = Path()
      mouth.move(to: p(20, 44))
      mouth.addCurve(to: p(35, 43), control1: p(24, 41), control2: p(30, 40.5))
      stroke(mouth, .white, 2.8)
      var question = Path()
      question.move(to: p(50, 8.5))
      question.addCurve(to: p(55.3, 3.5), control1: p(50, 5.5), control2: p(52.4, 3.5))
      question.addCurve(to: p(60.5, 8.2), control1: p(58.2, 3.5), control2: p(60.5, 5.5))
      question.addCurve(to: p(55.5, 15.6), control1: p(60.5, 11.8), control2: p(55.5, 12.1))
      stroke(question, amber, 3)
      dot(55.5, 21, 1.9, amber)
    }
    .accessibilityLabel("A puzzled face")
  }
}

private struct PaperPlane: View {
  var body: some View {
    Canvas { c, size in
      let k = size.width / 76
      func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x * k, y: y * k) }
      func shape(_ points: [CGPoint], _ color: Color) {
        var path = Path()
        path.addLines(points)
        path.closeSubpath()
        c.fill(path, with: .color(color))
      }
      var trail = Path()
      trail.move(to: p(4, 50))
      trail.addCurve(to: p(16, 33), control1: p(14, 48), control2: p(18, 40))
      trail.addCurve(to: p(28, 23), control1: p(14, 26), control2: p(20, 21))
      c.stroke(
        trail, with: .color(amber),
        style: StrokeStyle(lineWidth: 2.6 * k, lineCap: .round, dash: [1 * k, 6 * k]))
      shape([p(30, 24), p(70, 6), p(58, 50), p(46, 36)], purple)
      shape([p(30, 24), p(46, 36), p(70, 6)], Color(red: 0.604, green: 0.561, blue: 0.969))
      shape([p(46, 36), p(48, 48), p(54, 40)], Color(red: 0.294, green: 0.247, blue: 0.769))
      c.fill(Path(ellipseIn: CGRect(x: 53.8 * k, y: 19.8 * k, width: 4.4 * k, height: 4.4 * k)), with: .color(.white))
      var smile = Path()
      smile.move(to: p(52, 29))
      smile.addCurve(to: p(58.5, 28.4), control1: p(54, 30.6), control2: p(57, 30.4))
      c.stroke(smile, with: .color(.white), style: StrokeStyle(lineWidth: 2 * k, lineCap: .round))
    }
    .accessibilityLabel("A paper plane waiting to fly")
  }
}
