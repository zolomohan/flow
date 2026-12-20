import SwiftUI
import WatchKit

/*
 flow on the Apple Watch: Say an expense, from the Action button.

 One screen that follows Capture (Capture.swift) the way the Dynamic Island
 follows the iPhone's listening: a red waveform, timer and stop while
 listening, a spinner while Claude reads, then what went in. Logged shows
 a green tick and goes back to ready by itself. An entry that needs a look
 shows Claude's question in amber with Add context and Dismiss.
 */

private let flowPurple = Color(red: 0.42, green: 0.36, blue: 0.95)
private let red = Color(red: 1.0, green: 0.353, blue: 0.31)
private let amber = Color(red: 1.0, green: 0.702, blue: 0.251)
private let green = Color(red: 0.188, green: 0.82, blue: 0.345)
private let faint = Color.white.opacity(0.6)
private let dim = Color.white.opacity(0.3)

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

  var body: some View {
    Group {
      switch capture.phase {
      case .idle: Ready()
      case .recording: Recording()
      case .sending: Reading(line: capture.adding == nil ? "Sending to your iPhone" : "Updating")
      case .reading: Reading(line: capture.adding == nil ? "Reading what you said" : "Updating")
      case .queued: Queued()
      case .result(let s): Outcome(s: s)
      }
    }
    .animation(.smooth(duration: 0.3), value: capture.phase)
  }
}

/// Ready: one big button, as the Action button does.
private struct Ready: View {
  @EnvironmentObject var capture: Capture

  var body: some View {
    VStack(spacing: 10) {
      Button {
        capture.press()
      } label: {
        Image(systemName: "mic.fill")
          .font(.system(size: 34, weight: .semibold))
          .foregroundStyle(.white)
          .frame(width: 84, height: 84)
          .background(flowPurple, in: Circle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Say an expense")
      Text("Say an expense").font(.headline)
      Text("Or press the Action button").font(.footnote).foregroundStyle(faint)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/// Listening, as Voice Memos draws it: waveform, timer, stop.
private struct Recording: View {
  @EnvironmentObject var capture: Capture

  var body: some View {
    VStack(spacing: 12) {
      Text(capture.adding == nil ? "Say what you spent" : "What should change?")
        .font(.footnote)
        .foregroundStyle(faint)
      Waveform(levels: capture.levels)
        .frame(height: 40)
      Text(timerInterval: capture.since...Date.distantFuture, countsDown: false)
        .font(.system(size: 28, weight: .medium, design: .rounded))
        .monospacedDigit()
        .foregroundStyle(red)
      Button {
        capture.finish()
      } label: {
        ZStack {
          Circle().strokeBorder(.white, lineWidth: 3)
          RoundedRectangle(cornerRadius: 6, style: .continuous).fill(red).frame(width: 22, height: 22)
        }
        .frame(width: 52, height: 52)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Done")
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/// Red bars up to a red cursor, the most recent on the right.
private struct Waveform: View {
  let levels: [Int]
  private let slots = 26

  var body: some View {
    let shown = Array(levels.suffix(slots - 1))
    HStack(spacing: 2.5) {
      ForEach(0..<max(0, slots - 1 - shown.count), id: \.self) { _ in
        Circle().fill(dim).frame(width: 3, height: 3)
      }
      ForEach(Array(shown.enumerated()), id: \.offset) { _, level in
        Capsule().fill(red).frame(width: 3, height: max(3, 40 * CGFloat(min(level, 100)) / 100))
      }
      Capsule().fill(red).frame(width: 3, height: 40)
    }
  }
}

/// Claude reading: a turning ring and what was heard.
private struct Reading: View {
  @EnvironmentObject var capture: Capture
  let line: String
  @State private var turning = false

  var body: some View {
    VStack(spacing: 12) {
      ZStack {
        Circle().stroke(Color.white.opacity(0.18), lineWidth: 5)
        Circle()
          .trim(from: 0, to: 0.3)
          .stroke(Color.white, style: StrokeStyle(lineWidth: 5, lineCap: .round))
          .rotationEffect(.degrees(turning ? 360 : 0))
          .animation(.linear(duration: 1).repeatForever(autoreverses: false), value: turning)
      }
      .frame(width: 40, height: 40)
      .onAppear { turning = true }
      Text(line).font(.headline)
      if !capture.words.isEmpty {
        Text("“\(capture.words)”")
          .font(.footnote)
          .foregroundStyle(faint)
          .multilineTextAlignment(.center)
          .lineLimit(3)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/// The iPhone isn't in reach: it goes when it is.
private struct Queued: View {
  @EnvironmentObject var capture: Capture

  var body: some View {
    VStack(spacing: 10) {
      Image(systemName: "iphone.radiowaves.left.and.right")
        .font(.system(size: 30))
        .foregroundStyle(faint)
      Text("Sent to your iPhone").font(.headline)
      Text("flow logs it when your iPhone is near.")
        .font(.footnote)
        .foregroundStyle(faint)
        .multilineTextAlignment(.center)
      Button("OK") { capture.reset() }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/// What went in, as the open Island shows it.
private struct Outcome: View {
  @EnvironmentObject var capture: Capture
  let s: Shown

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 6) {
        switch s.phase {
        case "logged", "check", "duplicate":
          if !s.figure.isEmpty {
            Text(s.figure)
              .font(.system(size: 34, weight: .semibold, design: .rounded))
              .foregroundStyle(s.phase == "check" ? amber : s.phase == "duplicate" ? faint : .white)
              .minimumScaleFactor(0.6)
              .lineLimit(1)
          }
          Text(s.title).font(.headline).lineLimit(2)
          if !s.detail.isEmpty {
            Text(s.detail).font(.footnote).foregroundStyle(faint).lineLimit(2)
          }
          if s.phase == "logged" {
            Label("Logged", systemImage: "checkmark")
              .font(.system(size: 15, weight: .semibold))
              .foregroundStyle(green)
              .padding(.top, 2)
          } else if s.phase == "duplicate" {
            Text("Already logged").font(.system(size: 15, weight: .semibold)).foregroundStyle(faint)
          } else {
            Text(s.summary.isEmpty ? "Needs a look in flow" : s.summary)
              .font(.system(size: 15, weight: .semibold))
              .foregroundStyle(amber)
              .fixedSize(horizontal: false, vertical: true)
              .padding(.top, 2)
          }
        default:
          Image(systemName: s.phase == "failed" ? "exclamationmark.circle.fill" : "mic.slash")
            .font(.system(size: 28))
            .foregroundStyle(s.phase == "failed" ? amber : faint)
          Text(s.phase == "failed" ? "Not logged yet" : "Nothing logged").font(.headline)
          if !s.summary.isEmpty {
            Text(s.summary).font(.footnote).foregroundStyle(faint).fixedSize(horizontal: false, vertical: true)
          }
        }
        buttons.padding(.top, 6)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  @ViewBuilder private var buttons: some View {
    if s.phase == "check", !s.captureID.isEmpty {
      Button {
        capture.addContext(s.captureID)
      } label: {
        Text("Add context").font(.system(size: 16, weight: .semibold)).foregroundStyle(.black)
          .frame(maxWidth: .infinity)
      }
      .buttonStyle(.borderedProminent)
      .tint(.white)
      Button("Dismiss") { capture.dismiss() }
    } else if s.phase == "skipped" {
      Button("Try again") { capture.press() }
    } else {
      Button("Done") { capture.reset() }
    }
  }
}
