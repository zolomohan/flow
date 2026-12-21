import AVFoundation
import Foundation
import WatchConnectivity
import WatchKit

/*
 Log Expense on the Watch: records, sends the recording to flow on the
 iPhone, and shows what came back.

 The iPhone does the rest, as it does for the Dynamic Island
 (FlowControls/WatchLink.swift): the words, Claude's reading, the entry in
 the book. The Watch only listens and shows. Listening stops by itself
 once you have said something and paused, as on the iPhone, or when the
 Action button or the stop button is pressed.

   idle ─press─▶ recording ─pause / press / stop─▶ sending ─▶ reading
        ◀──────────── closes / after a while ◀─ result (logged, …)
                                                  │ check: Claude's question
                                                  ▼ recording (adding), at once
 */

/// What the iPhone sent back, as the Watch shows it.
struct Shown: Equatable {
  /// logged | check | duplicate | skipped | failed
  var phase: String
  var captureID = ""
  var figure = ""
  var title = ""
  var detail = ""
  var summary = ""
  /// The account it went on, for its bank's mark.
  var account = ""
  var category = ""

  init(phase: String, summary: String = "") {
    self.phase = phase
    self.summary = summary
  }

  init(_ m: [String: Any]) {
    phase = m["phase"] as? String ?? "failed"
    captureID = m["captureID"] as? String ?? ""
    figure = m["figure"] as? String ?? ""
    title = m["title"] as? String ?? ""
    detail = m["detail"] as? String ?? ""
    summary = m["summary"] as? String ?? ""
    account = m["account"] as? String ?? ""
    category = m["category"] as? String ?? ""
  }
}

@MainActor
final class Capture: NSObject, ObservableObject {
  static let shared = Capture()

  enum Phase: Equatable {
    case idle
    case recording
    /// On its way to the iPhone.
    case sending
    /// Claude is reading; `words` once the iPhone has heard them.
    case reading
    /// Queued for the iPhone, which isn't in reach.
    case queued
    case result(Shown)
  }

  @Published private(set) var phase: Phase = .idle
  @Published private(set) var since = Date()
  @Published private(set) var levels: [Int] = []
  @Published private(set) var words = ""
  /// Adding context to this entry rather than logging a new one.
  @Published private(set) var adding: String?
  /// Claude's question, shown while flow listens for the answer.
  @Published private(set) var asking: Shown?

  private var recorder: AVAudioRecorder?
  private var meter: Task<Void, Never>?
  private var waiting: Task<Void, Never>?
  private var current = ""
  /// The entry whose answer flow last listened for: it asks once.
  private var answered = ""
  /// The question it asked then. An answer files the entry afresh, under a
  /// new id, so the same question back is how an unsettled one is known.
  private var question = ""

  /// Long enough for a sentence or three.
  private let longest: TimeInterval = 45
  /// Once something was said, this long a pause is Done.
  private let pause: TimeInterval = 1.6
  /// Nothing said at all in this long, and it stops.
  private let nothingSaid: TimeInterval = 15

  override init() {
    super.init()
    if WCSession.isSupported() {
      WCSession.default.delegate = self
      WCSession.default.activate()
    }
  }

  /// The Action button (or the app's own mic button): starts listening,
  /// or, while listening, is Done.
  func press() {
    if phase == .recording {
      finish()
    } else {
      Task { await start(adding: nil) }
    }
  }

  func reset() {
    waiting?.cancel()
    adding = nil
    asking = nil
    words = ""
    phase = .idle
  }

  // MARK: Listening

  private func start(adding captureID: String?) async {
    guard phase != .recording else { return }
    guard await AVAudioApplication.requestRecordPermission() else {
      phase = .result(Shown(phase: "failed", summary: "Allow the Microphone for flow in the Watch app on your iPhone."))
      return
    }
    waiting?.cancel()
    let session = AVAudioSession.sharedInstance()
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("say-\(UUID().uuidString).m4a")
    do {
      try session.setCategory(.record, mode: .default)
      try session.setActive(true)
      // Small enough to go to the iPhone as one message: about 2 KB a second.
      let r = try AVAudioRecorder(
        url: url,
        settings: [
          AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
          AVSampleRateKey: 16_000,
          AVNumberOfChannelsKey: 1,
          AVEncoderBitRateKey: 16_000,
        ])
      r.isMeteringEnabled = true
      guard r.record() else { throw CaptureError.wontStart }
      recorder = r
    } catch {
      phase = .result(Shown(phase: "failed", summary: "flow couldn't listen (\(error.localizedDescription))."))
      return
    }
    adding = captureID
    words = ""
    levels = []
    since = Date()
    phase = .recording
    WKInterfaceDevice.current().play(.start)
    meter = Task { await listen() }
  }

  /// The waveform, and the end: a pause after speaking, or nothing said.
  private func listen() async {
    var tick = 0
    var loudest = 0
    var peak = 0
    var heard = false
    var quietFor: TimeInterval = 0
    let step: TimeInterval = 0.125
    // The room's own level: the quietest of the last 3 s. A pause is
    // measured against it, so a street or a TV in the background doesn't
    // keep it listening to the 45 s limit.
    var recent: [Int] = []
    while !Task.isCancelled, let r = recorder {
      try? await Task.sleep(for: .milliseconds(125))
      r.updateMeters()
      let db = r.averagePower(forChannel: 0)
      let level = Int((max(0, min(1, (db + 50) / 40)) * 100).rounded())
      loudest = max(loudest, level)
      peak = max(peak, level)
      tick += 1
      recent.append(level)
      if recent.count > 24 { recent.removeFirst() }
      let floor = recent.min() ?? 0
      if level >= max(35, floor + 20) { heard = true }
      let quiet = level < max(12, floor + (peak - floor) * 2 / 5)
      quietFor = quiet ? quietFor + step : 0
      let elapsed = Double(tick) * step
      if (heard && quietFor >= pause) || (!heard && elapsed >= nothingSaid) || elapsed >= longest {
        finish(heard: heard)
        return
      }
      if tick % 2 == 0 {
        levels.append(loudest)
        loudest = 0
        if levels.count > 40 { levels.removeFirst(levels.count - 40) }
      }
    }
  }

  /// Stops and sends what was said to the iPhone.
  func finish(heard: Bool = true) {
    meter?.cancel()
    meter = nil
    guard let r = recorder else { return }
    r.stop()
    recorder = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    WKInterfaceDevice.current().play(.stop)
    guard heard else {
      try? FileManager.default.removeItem(at: r.url)
      show(
        Shown(
          phase: "skipped",
          summary: adding == nil ? "Try a little closer." : "Nothing was heard, so it's kept in your Inbox."))
      return
    }
    send(r.url)
  }

  // MARK: To and from the iPhone

  private func send(_ url: URL) {
    let id = UUID().uuidString
    current = id
    phase = .sending
    let about: [String: Any] = ["kind": "voice", "id": id, "adding": adding ?? ""]
    let session = WCSession.default
    guard session.activationState == .activated else {
      show(Shown(phase: "failed", summary: "flow can't reach your iPhone yet. Try again in a moment."))
      return
    }
    guard let audio = try? Data(contentsOf: url) else {
      show(Shown(phase: "failed", summary: "The recording couldn't be read."))
      return
    }
    let queue = {
      // Taken in the next time flow runs on the iPhone; the file has to
      // stay until it has gone, so it's left to the temporary folder.
      session.transferFile(url, metadata: about)
      // A file doesn't wake flow on the iPhone; a message does, and once
      // it's running the file comes straight in.
      if session.isReachable {
        session.sendMessage(["kind": "wake"], replyHandler: { _ in }, errorHandler: nil)
      }
      Task { @MainActor in
        if self.current == id, self.phase == .sending { self.later(id) }
      }
    }
    if session.isReachable, audio.count < 60_000 {
      var message = about
      message["audio"] = audio
      // Answered as soon as the iPhone has it; what Claude made of it comes
      // after, as a message of its own.
      session.sendMessage(
        message,
        replyHandler: { _ in
          Task { @MainActor in
            try? FileManager.default.removeItem(at: url)
            if self.current == id, self.phase == .sending { self.reading(id) }
          }
        },
        errorHandler: { _ in queue() })
    } else {
      queue()
    }
  }

  /// Claude is reading. If the iPhone goes quiet, say so rather than spin.
  private func reading(_ id: String) {
    phase = .reading
    waiting?.cancel()
    waiting = Task {
      try? await Task.sleep(for: .seconds(45))
      guard !Task.isCancelled, current == id, phase == .reading else { return }
      queued(id)
    }
  }

  /// A message didn't get through, so it's going as a file. The iPhone is
  /// often near anyway and answers within a moment, so "Saved for later"
  /// waits a little rather than flashing up just before "Working it out".
  private func later(_ id: String) {
    waiting?.cancel()
    let grace: Duration = WCSession.default.isReachable ? .seconds(8) : .seconds(3)
    waiting = Task {
      try? await Task.sleep(for: grace)
      guard !Task.isCancelled, current == id, phase == .sending else { return }
      queued(id)
    }
  }

  /// Saved for later: watchOS sends it on by itself, so flow closes to the
  /// watch face after a glance, as it does once something is logged.
  private func queued(_ id: String) {
    phase = .queued
    waiting?.cancel()
    waiting = Task {
      try? await Task.sleep(for: .seconds(4))
      guard !Task.isCancelled, current == id, phase == .queued else { return }
      exit(0)
    }
  }

  private func show(_ s: Shown) {
    waiting?.cancel()
    let unsettled = s.captureID == answered || (adding != nil && s.summary == question)
    adding = nil
    asking = nil
    phase = .result(s)
    let device = WKInterfaceDevice.current()
    switch s.phase {
    case "logged": device.play(.success)
    case "check": device.play(.notification)
    case "failed": device.play(.failure)
    default: device.play(.click)
    }
    // Claude has a question: it shows, and flow listens for the answer
    // straight away, adding it to the same entry. Nothing said, and the
    // entry waits in the Inbox.
    if s.phase == "check", !s.captureID.isEmpty, !unsettled {
      asking = s
      answered = s.captureID
      question = s.summary
      waiting = Task {
        try? await Task.sleep(for: .milliseconds(700))
        guard !Task.isCancelled, phase == .result(s) else { return }
        await start(adding: s.captureID)
        asking = s
      }
      return
    }
    // The same entry or the same question back: the answer didn't settle
    // it (or wasn't heard). It waits in the Inbox rather than listening
    // again and again.
    if s.phase == "check" {
      var kept = s
      kept.phase = "failed"
      kept.summary = s.summary.isEmpty ? "It's waiting in your Inbox." : "\(s.summary) It's in your Inbox."
      phase = .result(kept)
      waiting = Task {
        try? await Task.sleep(for: .seconds(8))
        guard !Task.isCancelled, phase == .result(kept) else { return }
        reset()
      }
      return
    }
    // Nothing to do on a logged entry: it shows long enough to glance at,
    // then flow closes and the watch face is back, as after a timer. watchOS
    // has no call for that; ending the app is the one way, and nothing is
    // left to send by then. Anything else waits to be read, then resets.
    let done = s.phase == "logged" || s.phase == "duplicate"
    waiting = Task {
      try? await Task.sleep(for: .seconds(done ? 3 : 8))
      guard !Task.isCancelled, phase == .result(s) else { return }
      if done { exit(0) }
      reset()
    }
  }

  private func take(_ m: [String: Any]) {
    guard m["kind"] as? String == "state", let id = m["id"] as? String else { return }
    // One from before (queued while away) shows only if nothing is going on.
    if id != current {
      switch phase {
      case .idle, .queued, .result: break
      default: return
      }
      current = id
    }
    // Already showing the question, or listening for its answer: the same
    // state again (sent twice when a message's delivery was in doubt)
    // changes nothing.
    if phase == .recording { return }
    if case .result(let shown) = phase, shown.phase == "check", shown.captureID == m["captureID"] as? String {
      return
    }
    let w = m["words"] as? String ?? ""
    if !w.isEmpty { words = w }
    if m["phase"] as? String == "reading" {
      reading(id)
    } else {
      show(Shown(m))
    }
  }

  private func tell(_ m: [String: Any]) {
    let session = WCSession.default
    guard session.activationState == .activated else { return }
    if session.isReachable {
      session.sendMessage(m, replyHandler: nil) { _ in session.transferUserInfo(m) }
    } else {
      session.transferUserInfo(m)
    }
  }
}

extension Capture: WCSessionDelegate {
  nonisolated func session(
    _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?
  ) {}

  nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    let m = message.compactMapValues { $0 as? String }
    Task { @MainActor in self.take(m) }
  }

  nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    let m = userInfo.compactMapValues { $0 as? String }
    Task { @MainActor in self.take(m) }
  }
}

enum CaptureError: LocalizedError {
  case wontStart
  var errorDescription: String? { "the recorder wouldn't start" }
}
