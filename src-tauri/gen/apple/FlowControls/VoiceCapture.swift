import ActivityKit
import AppIntents
import Foundation

#if FLOW_APP
  import AVFoundation
  import Security
  import Speech
  import UIKit
#endif

/*
 Say it to the Island: the voice widget.

 Tap the Home Screen widget, the Control Center control or the Action
 button, and flow starts listening without opening: the Dynamic Island
 shows a red waveform and a timer, as Voice Memos does. Say what you spent
 ("450 auto to office, paid cash"), tap the stop button (Done), and the
 words are transcribed on the phone and read by Claude like the screenshot
 is, and logged. The Island then shows what went in.

 The same intent is the Island's Add context, with the capture it adds to:
 it listens in the Island that is already up, and on Done Claude reads the
 screenshot or the first words again with what was added, and the same
 entry is changed to match.

 StartVoiceIntent is an AudioRecordingIntent, the one kind of intent iOS
 lets start the microphone from a widget, provided a Live Activity shows
 for as long as it records. It and the Island's Done (StopVoiceIntent) are
 built into the app and the widget extension both; iOS runs them inside
 the app, and what only the app can do is behind FLOW_APP.

 The first time, iOS has to ask for the microphone and for speech
 recognition, which it only does with flow open, so that first tap opens
 flow to ask, then listens.
 */

/// Also a LiveActivityIntent so that iOS runs it in the app, where the
/// recorder is, when it is tapped in the Island or the widget. As an
/// AudioRecordingIntent alone it would run in the widget extension, which
/// can't record, and nothing would happen.
@available(iOS 18.0, *)
struct StartVoiceIntent: AudioRecordingIntent, LiveActivityIntent {
  static var title: LocalizedStringResource = "Say an expense"
  static var description = IntentDescription(
    "Listens in the Dynamic Island. Say what you spent, tap Done, and Claude reads it into a transaction.")
  static var openAppWhenRun = false

  /// Set by the Island's Add context: the capture what is said adds to.
  @Parameter(title: "Adding to")
  var captureID: String?

  init() {}

  init(addingTo captureID: String) {
    self.captureID = captureID
  }

  func perform() async throws -> some IntentResult {
    #if FLOW_APP
      IslandLog.note("start ran in the app, adding to \(captureID ?? "nothing")")
      if !(await VoiceRecorder.allowed()) {
        // Not "continue in flow" to ask: from the Island or a widget iOS
        // can't bring flow forward, and the tap did nothing at all. flow
        // asks when it is next opened (flowVoiceLaunched); until then the
        // Island says so.
        IslandLog.note("not allowed yet: \(VoiceRecorder.permissions())")
        await VoiceRecorder.tell(captureID, VoiceRecorder.howToAllow())
        return .result()
      }
      do {
        try await VoiceRecorder.start(addingTo: captureID)
        IslandLog.note("start finished")
      } catch {
        IslandLog.note("start threw: \(error)")
        throw error
      }
    #else
      IslandLog.note("start ran in the widget extension, which can't record")
    #endif
    return .result()
  }
}

/// The Island's Dismiss: puts it away. The entry stays in flow, in the
/// Inbox, as it was; only the Island goes. A LiveActivityIntent, so it runs
/// in the app, which can end its Live Activities.
@available(iOS 17.0, *)
struct DismissIslandIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Dismiss"
  static var openAppWhenRun = false
  static var isDiscoverable = false

  @Parameter(title: "Capture")
  var captureID: String

  init() { captureID = "" }

  init(captureID: String) {
    self.captureID = captureID
  }

  func perform() async throws -> some IntentResult {
    #if FLOW_APP
      for activity in Activity<ScreenshotActivityAttributes>.activities
      where activity.content.state.captureID == captureID {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    #endif
    return .result()
  }
}

#if FLOW_APP
  /// Lets the first run open flow to ask for the microphone, then listen.
  /// Only the app may continue in the foreground, so the widget's copy of
  /// this intent leaves it out.
  @available(iOS 18.0, *)
  extension StartVoiceIntent: ForegroundContinuableIntent {}
#endif

/// A few lines on what Add context and the voice widget did, in the App
/// Group, where the app and the widget extension can both write. Read it
/// off the phone with `xcrun devicectl device copy from --domain-type
/// appGroupDataContainer --domain-identifier group.com.mohanraj.midas
/// --source Library/island.log`.
enum IslandLog {
  static func note(_ line: String) {
    guard
      let dir = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: "group.com.mohanraj.midas")
    else { return }
    // Under Library: the only part of the App Group devicectl can read.
    let url = dir.appendingPathComponent("Library/island.log")
    let data = Data("\(ISO8601DateFormatter().string(from: Date())) \(line)\n".utf8)
    if let h = try? FileHandle(forWritingTo: url) {
      _ = try? h.seekToEnd()
      try? h.write(contentsOf: data)
      try? h.close()
    } else {
      try? data.write(to: url)
    }
  }
}

/// The Island's Done: stops listening and sends what was said to Claude.
@available(iOS 17.0, *)
struct StopVoiceIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Done speaking"
  static var openAppWhenRun = false
  static var isDiscoverable = false

  func perform() async throws -> some IntentResult {
    #if FLOW_APP
      await VoiceRecorder.finish()
    #endif
    return .result()
  }
}

#if FLOW_APP
  /// Called from main.mm before the app starts: each time flow comes to the
  /// front, it asks for the microphone and speech once if it never has, so
  /// Add context and the voice widget can listen from the Island.
  @_cdecl("flow_voice_launched")
  public func flowVoiceLaunched() {
    // The Watch's Say an expense sends its recordings here (WatchLink.swift).
    if #available(iOS 17.0, *) { WatchLink.activate() }
    claudeKeyAfterFirstUnlock()
    NotificationCenter.default.addObserver(
      forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
    ) { _ in
      claudeKeyAfterFirstUnlock()
      if #available(iOS 17.0, *) {
        Task { @MainActor in await VoiceRecorder.askIfNeverAsked() }
      }
    }
  }

  /// The Claude key (saved by `ai.rs` through the keyring crate) is kept
  /// readable once the phone has been unlocked since it started, not only
  /// while it is unlocked. The Watch wakes flow with the iPhone usually
  /// locked in a pocket, and with the Keychain's default the key couldn't be
  /// read then, so Claude looked signed out. Run each time flow comes to the
  /// front (when the phone is unlocked and the key readable), so a key saved
  /// since is moved over too.
  func claudeKeyAfterFirstUnlock() {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "flow.claude",
      kSecAttrAccount as String: "api-key",
    ]
    let change: [String: Any] = [kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock]
    let status = SecItemUpdate(query as CFDictionary, change as CFDictionary)
    if status != errSecSuccess, status != errSecItemNotFound {
      IslandLog.note("claude key: couldn't keep it readable while locked (\(status))")
    }
  }

  @available(iOS 17.0, *)
  @MainActor
  enum VoiceRecorder {
    private static var recorder: Mic?
    private static var activity: Activity<ScreenshotActivityAttributes>?
    /// Adding context: the Island as it stood before listening.
    private static var adding: ScreenshotActivityAttributes.ContentState?
    private static var limit: Task<Void, Never>?
    /// How loud it is, sampled for the Island's waveform.
    private static var meter: Task<Void, Never>?
    private static var levels: [Int] = []
    /// Long enough for a sentence or three; it stops by itself after this.
    private static let longest: TimeInterval = 45

    nonisolated static func permissions() -> String {
      "microphone \(AVAudioApplication.shared.recordPermission.rawValue), speech \(SFSpeechRecognizer.authorizationStatus().rawValue)"
    }

    /// What to do so flow can listen, in the Island's words.
    nonisolated static func howToAllow() -> String {
      let never =
        AVAudioApplication.shared.recordPermission == .undetermined
        || SFSpeechRecognizer.authorizationStatus() == .notDetermined
      return never
        ? "Open flow once to let it hear you, then tap Add context again."
        : "Allow the Microphone and Speech Recognition for flow in Settings."
    }

    /// Puts a line in the Island: on the entry being added to, or a new one.
    static func tell(_ captureID: String?, _ line: String) async {
      if let captureID,
        let a = Activity<ScreenshotActivityAttributes>.activities.first(where: {
          $0.content.state.captureID == captureID
        })
      {
        var s = a.content.state
        s.summary = line
        await a.update(ActivityContent(state: s, staleDate: Date().addingTimeInterval(30 * 60)))
      } else {
        await ScreenshotIsland.show(
          ScreenshotIsland.start("skipped", summary: line), .init(phase: "skipped", summary: line))
      }
    }

    /// Asks for the microphone and speech recognition the first time flow
    /// comes to the front without them, which is the only time iOS will ask.
    static func askIfNeverAsked() async {
      let never =
        AVAudioApplication.shared.recordPermission == .undetermined
        || SFSpeechRecognizer.authorizationStatus() == .notDetermined
      if never {
        let ok = await askToHear()
        IslandLog.note("asked to hear on opening: \(ok ? "allowed" : "not allowed")")
      }
    }

    nonisolated static func allowed() async -> Bool {
      AVAudioApplication.shared.recordPermission == .granted
        && SFSpeechRecognizer.authorizationStatus() == .authorized
    }

    /// Asks for the microphone and speech recognition, with flow open.
    nonisolated static func askToHear() async -> Bool {
      let mic = await AVAudioApplication.requestRecordPermission()
      let speech = await withCheckedContinuation { done in
        SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0 == .authorized) }
      }
      return mic && speech
    }

    static func start(addingTo captureID: String?) async throws {
      // A second tap while listening is Done.
      if recorder != nil {
        await finish()
        return
      }
      guard ScreenshotIsland.enabled else {
        throw IslandError.message("Turn on Live Activities for flow in Settings → flow, so it can listen in the Island.")
      }
      let existing = captureID.flatMap { id in
        Activity<ScreenshotActivityAttributes>.activities.first { $0.content.state.captureID == id }
      }
      if let existing {
        // Add context: the Island that is up listens, figures and all.
        adding = existing.content.state
        var s = existing.content.state
        s.phase = "recording"
        s.adding = true
        s.since = Date()
        s.levels = []
        s.summary = ""
        // The Island that is up listens: changing it in place keeps it
        // showing throughout. Swapping it for a new one emptied the Island
        // between the two, and looked like listening had stopped.
        await existing.update(ActivityContent(state: s, staleDate: Date().addingTimeInterval(15 * 60)))
        activity = existing
      } else {
        adding = nil
        activity = ScreenshotIsland.start("recording")
      }
      let r: Mic
      do {
        r = try await openMic()
      } catch {
        // Say so in the Island rather than leave it listening to nothing:
        // the entry goes back to how it was, with why.
        let why = "flow couldn't listen (\(error.localizedDescription)). Open flow to add it there."
        IslandLog.note("recorder failed: \(error)")
        if var back = adding, let a = activity {
          back.summary = why
          adding = nil
          activity = nil
          await a.update(ActivityContent(state: back, staleDate: Date().addingTimeInterval(30 * 60)))
        } else {
          let a = activity
          activity = nil
          await ScreenshotIsland.show(a, .init(phase: "failed", summary: why))
        }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        return
      }
      recorder = r
      levels = []
      meter = Task { await listen() }
      limit = Task {
        try? await Task.sleep(for: .seconds(longest))
        if !Task.isCancelled { await finish() }
      }
    }

    /// The mic, from the Island that is up. If iOS won't start it from the
    /// background that way ("Session activation failed": it may want an
    /// Island this intent started), a new Island is started and the mic
    /// tried again; the old one goes a second later, once the new one shows,
    /// so the Island never empties.
    private static func openMic() async throws -> Mic {
      do {
        let r = try Mic.open()
        IslandLog.note("mic started from the Island that was up")
        return r
      } catch {
        guard adding != nil, let old = activity, ScreenshotIsland.enabled,
          let fresh = try? Activity.request(attributes: old.attributes, content: old.content, pushType: nil)
        else { throw error }
        IslandLog.note("mic refused from the Island that was up (\(error)); trying a new one")
        activity = fresh
        Task {
          try? await Task.sleep(for: .seconds(1))
          await old.end(nil, dismissalPolicy: .immediate)
        }
        let r = try Mic.open()
        IslandLog.note("mic started from a new Island")
        return r
      }
    }

    /// The waveform: a bar for every quarter second, the loudest of the
    /// two readings in it, sent to the Island twice a second (often enough
    /// to look live, seldom enough for iOS to keep up).
    /// Also listens for the end: once you have said something, a pause of
    /// `pause` seconds is taken as Done, so you needn't tap stop. Quiet is
    /// judged against how loud you were, so a noisy room still ends.
    private static let pause: TimeInterval = 1.6
    /// Nothing said at all in this long, and it stops (and says nothing was
    /// heard) rather than waiting out the 45 seconds.
    private static let nothingSaid: TimeInterval = 15

    private static func listen() async {
      var tick = 0
      var loudest = 0
      var peak = 0
      var heard = false
      var quietFor: TimeInterval = 0
      let step: TimeInterval = 0.125
      while !Task.isCancelled, let r = recorder {
        try? await Task.sleep(for: .milliseconds(125))
        // Speech sits around -30 to -10 dB; a quiet room near -50.
        let db = r.power()
        let level = Int((max(0, min(1, (db + 50) / 40)) * 100).rounded())
        loudest = max(loudest, level)
        tick += 1

        // Speaking is anything well above the room; quiet is under a third
        // of the loudest so far (and never above a fair speaking level).
        peak = max(peak, level)
        if level >= 35 { heard = true }
        let quiet = level < min(30, max(12, peak / 3))
        quietFor = quiet ? quietFor + step : 0
        let elapsed = Double(tick) * step
        if (heard && quietFor >= pause) || (!heard && elapsed >= nothingSaid) {
          // In a task of its own: finish() cancels this one.
          Task { await finish() }
          return
        }

        guard tick % 2 == 0 else { continue }
        levels.append(loudest)
        loudest = 0
        if levels.count > 48 { levels.removeFirst(levels.count - 48) }
        guard tick % 4 == 0, !Task.isCancelled, let a = activity,
          a.content.state.phase == "recording"
        else { continue }
        var s = a.content.state
        s.levels = levels
        await a.update(ActivityContent(state: s, staleDate: Date().addingTimeInterval(15 * 60)))
      }
    }

    private static func stopIsland() async {
      let a = activity ?? Activity<ScreenshotActivityAttributes>.activities
        .first { $0.content.state.phase == "recording" }
      await a?.end(nil, dismissalPolicy: .immediate)
      activity = nil
    }

    /// Stops, transcribes on the phone, and hands the words to Claude.
    static func finish() async {
      limit?.cancel()
      meter?.cancel()
      meter = nil
      guard let r = recorder else { return }
      r.stop()
      recorder = nil
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      let island = activity ?? Activity<ScreenshotActivityAttributes>.activities
        .first { $0.content.state.phase == "recording" }
      let was = adding
      activity = nil
      adding = nil
      // While Claude reads, the Island says so; adding to an entry, its
      // figures stay up.
      let readingSince = Date()
      func reading(_ summary: String) -> ScreenshotActivityAttributes.ContentState {
        var s = was ?? .init(phase: "reading")
        s.phase = "reading"
        s.adding = was != nil
        s.since = readingSince
        s.levels = []
        s.summary = summary
        return s
      }
      await island?.update(
        ActivityContent(state: reading("Listening back…"), staleDate: Date().addingTimeInterval(15 * 60)))
      await ScreenshotIsland.spin(island)
      let url = r.url
      ScreenshotIsland.running {
        let words = await transcribe(url)
        try? FileManager.default.removeItem(at: url)
        guard let words, !words.isEmpty else {
          if var back = was {
            back.summary = "Nothing was heard, so it's kept as it was."
            await ScreenshotIsland.show(island, back)
          } else {
            await ScreenshotIsland.show(
              island, .init(phase: "skipped", summary: "Nothing was heard. Try again a little closer."))
          }
          return
        }
        await ScreenshotIsland.stopSpinning(island)
        await island?.update(
          ActivityContent(state: reading("“\(words)”"), staleDate: Date().addingTimeInterval(15 * 60)))
        await ScreenshotIsland.spin(island)
        if let was {
          await ScreenshotIsland.amend(was, words: words, activity: island)
        } else {
          await ScreenshotIsland.say(words, activity: island)
        }
      }
    }

    /// The recording as words, on the phone where it can be: Indian English
    /// first, for rupees and place names, then the phone's own language.
    nonisolated static func transcribe(_ url: URL) async -> String? {
      let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-IN")) ?? SFSpeechRecognizer()
      guard let recognizer, recognizer.isAvailable else { return nil }
      let request = SFSpeechURLRecognitionRequest(url: url)
      request.shouldReportPartialResults = false
      if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
      request.contextualStrings = ["rupees", "UPI", "GPay", "PhonePe", "Swiggy", "Zomato", "auto", "cash"]
      return await withCheckedContinuation { done in
        var answered = false
        recognizer.recognitionTask(with: request) { result, error in
          guard !answered else { return }
          if let result, result.isFinal {
            answered = true
            done.resume(returning: result.bestTranscription.formattedString)
          } else if error != nil {
            answered = true
            done.resume(returning: nil)
          }
        }
      }
    }
  }

  /// The microphone, recording to a temporary file.
  ///
  /// Through Apple's voice processing where iOS allows it: the same unit
  /// calls use, which cuts background noise, evens out the level, and puts
  /// Mic Mode in Control Center while flow listens, so Voice Isolation can
  /// be chosen there (iOS remembers it for flow; no app can choose it
  /// itself). Where it won't start, a plain recorder, as before.
  @available(iOS 17.0, *)
  final class Mic {
    let url: URL
    private var engine: AVAudioEngine?
    private var recorder: AVAudioRecorder?
    private let lock = NSLock()
    private var lastPower: Float = -160

    private init(url: URL) { self.url = url }

    static func open() throws -> Mic {
      let session = AVAudioSession.sharedInstance()
      // `.spokenAudio` is a playback mode: with `.record` iOS refuses it with
      // OSStatus -50 (a bad parameter), and nothing records. From the
      // background, iOS only activates a session that mixes with others
      // (`.mixWithOthers`, which only `.playAndRecord` takes for recording);
      // a session that would interrupt is refused.
      try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .defaultToSpeaker])
      try session.setActive(true)
      do {
        let mic = try processed()
        IslandLog.note("mic: voice processing")
        return mic
      } catch {
        IslandLog.note("mic: voice processing failed (\(error)), plain recorder instead")
        return try plain()
      }
    }

    /// Voice processing, written as mono to a .caf the speech recogniser reads.
    private static func processed() throws -> Mic {
      let engine = AVAudioEngine()
      let input = engine.inputNode
      try input.setVoiceProcessingEnabled(true)
      let format = input.outputFormat(forBus: 0)
      // Voice processing can hand over more than one channel; the first is
      // the voice.
      guard
        let mono = AVAudioFormat(
          commonFormat: .pcmFormatFloat32, sampleRate: format.sampleRate, channels: 1, interleaved: false)
      else { throw IslandError.message("no mono format") }
      let mic = Mic(url: FileManager.default.temporaryDirectory.appendingPathComponent("voice-\(UUID().uuidString).caf"))
      let file = try AVAudioFile(
        forWriting: mic.url, settings: mono.settings, commonFormat: .pcmFormatFloat32, interleaved: false)
      input.installTap(onBus: 0, bufferSize: 2048, format: format) { [weak mic] buffer, _ in
        guard let mic, let from = buffer.floatChannelData?[0],
          let out = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: buffer.frameLength),
          let to = out.floatChannelData?[0]
        else { return }
        let n = Int(buffer.frameLength)
        out.frameLength = buffer.frameLength
        var sum: Float = 0
        for i in 0..<n {
          to[i] = from[i]
          sum += from[i] * from[i]
        }
        try? file.write(from: out)
        let rms = n > 0 ? (sum / Float(n)).squareRoot() : 0
        let db = rms > 0 ? 20 * log10(rms) : -160
        mic.lock.lock()
        mic.lastPower = db
        mic.lock.unlock()
      }
      engine.prepare()
      do {
        try engine.start()
      } catch {
        input.removeTap(onBus: 0)
        try? input.setVoiceProcessingEnabled(false)
        throw error
      }
      mic.engine = engine
      return mic
    }

    private static func plain() throws -> Mic {
      let mic = Mic(url: FileManager.default.temporaryDirectory.appendingPathComponent("voice-\(UUID().uuidString).m4a"))
      let settings: [String: Any] = [
        AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
        AVSampleRateKey: 16_000,
        AVNumberOfChannelsKey: 1,
        AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
      ]
      let r = try AVAudioRecorder(url: mic.url, settings: settings)
      r.isMeteringEnabled = true
      guard r.record() else { throw IslandError.message("the recorder wouldn't start") }
      mic.recorder = r
      return mic
    }

    /// How loud it is now, in dB (0 is full scale).
    func power() -> Float {
      if let recorder {
        recorder.updateMeters()
        return recorder.averagePower(forChannel: 0)
      }
      lock.lock()
      defer { lock.unlock() }
      return lastPower
    }

    func stop() {
      recorder?.stop()
      if let engine {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        try? engine.inputNode.setVoiceProcessingEnabled(false)
      }
      engine = nil
    }
  }
#endif
