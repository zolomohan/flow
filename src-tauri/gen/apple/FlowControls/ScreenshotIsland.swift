#if FLOW_APP
  import ActivityKit
  import AppIntents
  import Foundation
  import UIKit
  import UniformTypeIdentifiers

  /*
   Back Tap → screenshot → the Dynamic Island. Runs inside the app only
   (FLOW_APP); the widget extension builds this file empty.

   A Shortcut ("Take Screenshot", then flow's "Read screenshot") hands the
   picture to ReadScreenshotIntent. iOS runs it in the app, in the
   background, without bringing flow forward. It puts up a Live Activity
   saying Claude is reading, hands the picture to the Rust side
   (`src-tauri/src/island.rs`), and returns at once so the Shortcut is done.
   Claude's reading is logged as soon as it is complete, and the Island opens
   out to show what went in, with one button: Add context, which listens
   (VoiceCapture.swift) and has Claude correct the same entry. Doing nothing
   leaves it logged. Tapping the Island opens flow on it.

   iOS lets an app woken this way run for about thirty seconds, so the read
   asks Claude for medium effort and gives up after 22 seconds. A screenshot
   that couldn't be read in time is left where the share sheet leaves its
   pictures, and flow reads it the next time it opens.
   */

  // The Rust side, linked into the app (libapp.a). Each answers JSON,
  // {"draft": …} or {"error": "…"}, to be handed back to flow_island_free.
  @_silgen_name("flow_island_read")
  private func flow_island_read(_ path: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>?
  @_silgen_name("flow_island_say")
  private func flow_island_say(_ words: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>?
  @_silgen_name("flow_island_amend")
  private func flow_island_amend(
    _ id: UnsafePointer<CChar>, _ context: UnsafePointer<CChar>, _ picture: UnsafePointer<CChar>
  ) -> UnsafeMutablePointer<CChar>?
  // The Watch's own, read by the model picked for it in Settings.
  @_silgen_name("flow_watch_say")
  private func flow_watch_say(_ words: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>?
  @_silgen_name("flow_watch_amend")
  private func flow_watch_amend(
    _ id: UnsafePointer<CChar>, _ context: UnsafePointer<CChar>
  ) -> UnsafeMutablePointer<CChar>?
  @_silgen_name("flow_island_free")
  private func flow_island_free(_ s: UnsafeMutablePointer<CChar>?)

  private let groupID = "group.com.mohanraj.midas"

  @available(iOS 17.0, *)
  enum ScreenshotIsland {
    struct Draft: Decodable {
      let captureId: String
      let state: String
      let kind: String
      let amount: Int64
      let merchant: String
      let account: String
      let toAccount: String
      let category: String
      let summary: String
      let transactionId: String?
    }

    private struct Answer: Decodable {
      let draft: Draft?
      let error: String?
    }

    typealias State = ScreenshotActivityAttributes.ContentState

    /// One of the Rust calls, off the main thread: they wait on Claude.
    private static func call(
      _ f: @escaping (UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>?, _ arg: String
    ) async -> Result<Draft, Error> {
      await call { arg.withCString { f($0) } }
    }

    private static func call(_ f: @escaping () -> UnsafeMutablePointer<CChar>?) async -> Result<Draft, Error> {
      await withCheckedContinuation { done in
        DispatchQueue.global(qos: .userInitiated).async {
          let raw = f()
          defer { flow_island_free(raw) }
          guard let raw, let answer = try? JSONDecoder().decode(Answer.self, from: Data(String(cString: raw).utf8))
          else {
            done.resume(returning: .failure(IslandError.message("flow couldn't read it.")))
            return
          }
          if let draft = answer.draft {
            done.resume(returning: .success(draft))
          } else {
            done.resume(returning: .failure(IslandError.message(answer.error ?? "flow couldn't read it.")))
          }
        }
      }
    }

    static func state(_ d: Draft, picture: String = "") -> State {
      State(
        phase: d.state, captureID: d.captureId, kind: d.kind, amount: d.amount, merchant: d.merchant,
        account: d.account, toAccount: d.toAccount, category: d.category, summary: d.summary,
        transactionID: d.transactionId ?? "", picture: picture)
    }

    static var enabled: Bool { ActivityAuthorizationInfo().areActivitiesEnabled }

    /// The spinner: an Island only animates between updates, so while it
    /// says reading the app turns it once a second. Seldom, so iOS doesn't
    /// throttle the Island and cut short the result's alert after it.
    @MainActor private static var spinners: [String: Task<Void, Never>] = [:]

    @MainActor static func spin(_ activity: Activity<ScreenshotActivityAttributes>?) {
      guard let activity, spinners[activity.id] == nil else { return }
      spinners[activity.id] = Task { @MainActor in
        defer { if Task.isCancelled == false { spinners[activity.id] = nil } }
        while !Task.isCancelled {
          try? await Task.sleep(for: .seconds(1))
          if Task.isCancelled { return }
          var s = activity.content.state
          guard s.phase == "reading", activity.activityState == .active else { return }
          s.spin += 1
          await activity.update(ActivityContent(state: s, staleDate: Date().addingTimeInterval(15 * 60)))
        }
      }
    }

    /// Stops the spinner before what was read goes up, waiting out a turn
    /// in flight so it can't land after it and put reading back.
    @MainActor static func stopSpinning(_ activity: Activity<ScreenshotActivityAttributes>?) async {
      guard let activity, let task = spinners.removeValue(forKey: activity.id) else { return }
      task.cancel()
      await task.value
    }

    /// Puts up the Island, saying Claude is reading.
    static func start(_ phase: String = "reading", summary: String = "") -> Activity<ScreenshotActivityAttributes>? {
      guard enabled else { return nil }
      let state = State(phase: phase, summary: summary)
      return try? Activity.request(
        attributes: ScreenshotActivityAttributes(startedAt: Date()),
        content: ActivityContent(state: state, staleDate: Date().addingTimeInterval(15 * 60)),
        pushType: nil)
    }

    /// Shows what Claude found, opening the Island out so it is seen.
    static func show(_ activity: Activity<ScreenshotActivityAttributes>?, _ state: State) async {
      guard let activity else { return }
      await stopSpinning(activity)
      // A breath after the last turn, so the alert isn't folded into it
      // and the Island stays open for Add context.
      try? await Task.sleep(for: .milliseconds(300))
      let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(30 * 60))
      let alert = AlertConfiguration(
        title: "\(state.headline)",
        body: "\(state.phase == "ready" ? state.detail : state.summary)",
        sound: .default)
      await activity.update(content, alertConfiguration: alert)
      Task { @MainActor in watch() }
      // Only an entry that needs a look stays up, for Add context. The rest
      // have nothing to do: they show for a few seconds and go. Ending takes
      // the Island down at once, so it waits first.
      if state.phase != "check" {
        try? await Task.sleep(for: .seconds(state.phase == "failed" ? 8 : 5))
        if activity.content.state.phase == state.phase {
          await activity.end(content, dismissalPolicy: .immediate)
        }
      }
    }

    /// Reads a screenshot into the Island. Returns once it has started.
    static func read(_ jpeg: Data) {
      let activity = start()
      Task { @MainActor in spin(activity) }
      let file = FileManager.default.temporaryDirectory
        .appendingPathComponent("island-\(UUID().uuidString).jpg")
      do {
        try jpeg.write(to: file, options: .atomic)
      } catch {
        Task { await failed(activity, jpeg: jpeg, why: "The screenshot couldn't be saved.") }
        return
      }
      running {
        // Kept for Add context while the Island is up; the temporary folder
        // is iOS's to clear.
        let result = await call(flow_island_read, file.path)
        switch result {
        case .success(let draft): await show(activity, state(draft, picture: file.path))
        case .failure(let error): await failed(activity, jpeg: jpeg, why: error.localizedDescription)
        }
      }
    }

    /// Reads what was said into the Island, which is already up (recording).
    static func say(_ words: String, activity: Activity<ScreenshotActivityAttributes>?) async {
      await show(activity, await said(words))
    }

    /// What Claude made of the words, as the Island (or the Watch) shows it.
    static func said(_ words: String, onWatch: Bool = false) async -> State {
      let result = await call(onWatch ? flow_watch_say : flow_island_say, words)
      switch result {
      case .success(let draft): return state(draft)
      case .failure(let error):
        // The words are kept for flow to read when it opens.
        try? leaveForFlow(text: words, files: [], source: onWatch ? "watch" : "")
        var s = State(phase: "failed", summary: "\(error.localizedDescription) flow will read it when you open it.")
        s.merchant = words
        return s
      }
    }

    /// Couldn't be read in time: left for the app, which reads it on opening.
    private static func failed(_ activity: Activity<ScreenshotActivityAttributes>?, jpeg: Data, why: String) async {
      try? leaveForFlow(text: "", files: [("Screenshot.jpg", jpeg)])
      await show(activity, State(phase: "failed", summary: "\(why) flow will read it when you open it."))
    }

    /// Add context: Claude reads the screenshot or the first words again
    /// with what was just said, and the same entry is changed to match.
    static func amend(_ was: State, words: String, activity: Activity<ScreenshotActivityAttributes>?) async {
      await show(activity, await amended(was, words: words))
    }

    /// The entry as it stands once what was added has been read.
    static func amended(_ was: State, words: String, onWatch: Bool = false) async -> State {
      let result = await call {
        was.captureID.withCString { id in
          words.withCString { w in onWatch ? flow_watch_amend(id, w) : was.picture.withCString { p in flow_island_amend(id, w, p) } }
        }
      }
      switch result {
      case .success(let draft): return state(draft, picture: was.picture)
      case .failure(let error):
        var s = was
        s.adding = false
        s.since = nil
        s.summary = "\(error.localizedDescription) It's kept as it was."
        return s
      }
    }

    /// Keeps the app running while Claude reads: iOS would otherwise suspend
    /// it as soon as the Shortcut's action returns.
    static func running(_ work: @escaping () async -> Void) {
      Task { @MainActor in
        var task: UIBackgroundTaskIdentifier = .invalid
        task = UIApplication.shared.beginBackgroundTask(withName: "flow.island") {
          UIApplication.shared.endBackgroundTask(task)
          task = .invalid
        }
        await work()
        if task != .invalid { UIApplication.shared.endBackgroundTask(task) }
      }
    }

    /// Once you've gone to flow (Open in flow, or any other way), the draft
    /// is in front of you and the Island has done its job.
    private static var watching: NSObjectProtocol?
    @MainActor private static func watch() {
      guard watching == nil else { return }
      watching = NotificationCenter.default.addObserver(
        forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
      ) { _ in
        Task {
          for activity in Activity<ScreenshotActivityAttributes>.activities
          where !["reading", "recording"].contains(activity.content.state.phase) {
            await activity.end(nil, dismissalPolicy: .immediate)
          }
        }
      }
    }

    /// The share sheet's drop (`<group>/Shared/<id>/`, `share.json` last),
    /// which the app reads as it opens (`src/lib/shared.ts`).
    static func leaveForFlow(text: String, files: [(String, Data)], source: String = "") throws {
      guard let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID)
      else { throw IslandError.message("flow couldn't reach its folder.") }
      let id = UUID().uuidString
      let folder = group.appendingPathComponent("Shared", isDirectory: true)
        .appendingPathComponent(id, isDirectory: true)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      for (name, data) in files {
        try data.write(to: folder.appendingPathComponent(name), options: .atomic)
      }
      let iso = ISO8601DateFormatter()
      iso.formatOptions = [.withInternetDateTime]
      iso.timeZone = .current
      let manifest: [String: Any] = [
        "id": id, "at": iso.string(from: Date()), "intent": "log", "note": "", "text": text,
        "source": source, "files": files.map(\.0),
      ]
      let data = try JSONSerialization.data(withJSONObject: manifest)
      try data.write(to: folder.appendingPathComponent("share.json"), options: .atomic)
    }
  }

  enum IslandError: LocalizedError {
    case message(String)
    var errorDescription: String? {
      switch self {
      case .message(let m): return m
      }
    }
  }

  /// A screenshot as a JPEG Claude reads quickly: no longer than 2000 px,
  /// which keeps a full-size iPhone screenshot well inside what one request
  /// may carry.
  func islandJPEG(_ data: Data) -> Data? {
    guard let image = UIImage(data: data) else { return nil }
    let long = max(image.size.width * image.scale, image.size.height * image.scale)
    let scale = long > 2000 ? 2000 / long : 1
    let size = CGSize(
      width: (image.size.width * image.scale * scale).rounded(),
      height: (image.size.height * image.scale * scale).rounded())
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in
      image.draw(in: CGRect(origin: .zero, size: size))
    }
    return resized.jpegData(compressionQuality: 0.85)
  }

  /// "Read screenshot": what Back Tap's Shortcut runs after Take Screenshot.
  @available(iOS 18.0, *)
  struct ReadScreenshotIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Read screenshot"
    static var description = IntentDescription(
      "Claude reads a screenshot of a payment and logs it. The Dynamic Island shows what went in, with Add context to correct it.")
    static var openAppWhenRun = false

    /// Wired to whatever the action before it gave, so Take Screenshot →
    /// Read screenshot needs nothing set.
    @Parameter(
      title: "Screenshot",
      description: "A screenshot or photo of a payment.",
      supportedContentTypes: [.image],
      inputConnectionBehavior: .connectToPreviousIntentResult)
    var screenshot: IntentFile

    static var parameterSummary: some ParameterSummary {
      Summary("Read \(\.$screenshot) with flow")
    }

    func perform() async throws -> some IntentResult {
      guard let jpeg = islandJPEG(screenshot.data) else {
        throw IslandError.message("flow can read screenshots and photos, not that file.")
      }
      guard ScreenshotIsland.enabled else {
        // No Island to show it in: left for flow, like the share sheet.
        try ScreenshotIsland.leaveForFlow(text: "", files: [("Screenshot.jpg", jpeg)])
        throw IslandError.message(
          "Live Activities are off for flow, so it'll be read when you open flow. Turn them on in Settings → flow.")
      }
      ScreenshotIsland.read(jpeg)
      return .result()
    }
  }
#endif
