#if FLOW_APP
  import Foundation
  import UIKit
  import WatchConnectivity

  /*
   The Apple Watch's side of Say an expense, on the iPhone.

   The Watch app (FlowWatch/) records what you say when you press the
   Action button and sends the recording here. flow on the iPhone does what
   it does for the Island: turns it into words on the phone, has Claude read
   them (island.rs), logs it when it's complete, and sends back what went in
   for the Watch to show. An entry that needs a look stays on the Watch with
   Add context, which records again and has Claude correct the same entry,
   and Dismiss.

   The recording comes as a message when the iPhone is in reach, which iOS
   wakes flow in the background for, or as a file transfer otherwise, which
   is taken in the next time flow runs. What goes back is a message while
   the Watch app is open, or queued user info for when it next is.

   Wire format, both ways a plain dictionary:
     Watch → iPhone  kind voice: id, adding (capture id or ""), audio (m4a)
                     kind dismiss: capture
     iPhone → Watch  kind state: id, phase, captureID, words, figure, title,
                     detail, summary, headline
   */

  @available(iOS 17.0, *)
  final class WatchLink: NSObject, WCSessionDelegate {
    static let shared = WatchLink()

    /// Recordings already taken in: one can come both as a message and as
    /// a file, if the message's answer was lost.
    private var handled: Set<String> = []
    /// What each entry the Watch has shown looked like, for Add context.
    private var entries: [String: ScreenshotIsland.State] = [:]

    static func activate() {
      guard WCSession.isSupported() else { return }
      WCSession.default.delegate = shared
      WCSession.default.activate()
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
      IslandLog.note("watch: session \(state.rawValue)\(error.map { " (\($0))" } ?? "")")
    }
    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) { WCSession.default.activate() }

    func session(
      _ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void
    ) {
      replyHandler(["ok": true])
      take(message, audio: message["audio"] as? Data)
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
      take(message, audio: message["audio"] as? Data)
    }

    func session(_ session: WCSession, didReceive file: WCSessionFile) {
      // The file is gone once this returns.
      take(file.metadata ?? [:], audio: try? Data(contentsOf: file.fileURL))
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
      take(userInfo, audio: nil)
    }

    private func take(_ message: [String: Any], audio: Data?) {
      switch message["kind"] as? String {
      case "voice":
        guard let id = message["id"] as? String, let audio else { return }
        let adding = (message["adding"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        Task { @MainActor in self.voice(id: id, adding: adding, audio: audio) }
      case "dismiss":
        // The entry stays in the Inbox as it is; an Island for it goes.
        guard let capture = message["capture"] as? String else { return }
        Task { _ = try? await DismissIslandIntent(captureID: capture).perform() }
      case "wake":
        // A recording too long for a message is coming as a file, which
        // doesn't wake flow by itself: stay up for it to arrive.
        IslandLog.note("watch: woken for a file")
        ScreenshotIsland.running { try? await Task.sleep(for: .seconds(20)) }
      default:
        break
      }
    }

    @MainActor
    private func voice(id: String, adding: String?, audio: Data) {
      guard !handled.contains(id) else { return }
      handled.insert(id)
      IslandLog.note("watch: \(audio.count) bytes, adding to \(adding ?? "nothing")")
      let url = FileManager.default.temporaryDirectory.appendingPathComponent("watch-\(id).m4a")
      do {
        try audio.write(to: url, options: .atomic)
      } catch {
        send(id, ScreenshotIsland.State(phase: "failed", summary: "flow on your iPhone couldn't keep the recording."))
        return
      }
      ScreenshotIsland.running {
        let words = await VoiceRecorder.transcribe(url)
        try? FileManager.default.removeItem(at: url)
        let was = adding.map { self.entries[$0] ?? ScreenshotIsland.State(phase: "check", captureID: $0) }
        guard let words, !words.isEmpty else {
          IslandLog.note("watch: nothing heard (\(words == nil ? "recognizer gave up" : "empty"))")
          var s = was ?? ScreenshotIsland.State(phase: "skipped")
          s.summary =
            was == nil
            ? "Nothing was heard. Try again a little closer."
            : "Nothing was heard, so it's kept as it was."
          self.send(id, s)
          return
        }
        self.send(id, ScreenshotIsland.State(phase: "reading"), words: words)
        let s: ScreenshotIsland.State
        if let was {
          s = await ScreenshotIsland.amended(was, words: words, onWatch: true)
        } else {
          s = await ScreenshotIsland.said(words, onWatch: true)
        }
        IslandLog.note("watch: \(s.phase) \(s.captureID) \(s.summary)")
        if !s.captureID.isEmpty { self.entries[s.captureID] = s }
        self.send(id, s, words: words)
      }
    }

    private func send(_ id: String, _ s: ScreenshotIsland.State, words: String = "") {
      let message: [String: Any] = [
        "kind": "state", "id": id, "phase": s.phase, "captureID": s.captureID, "words": words,
        "figure": s.amount == 0 ? "" : s.figure, "title": s.title, "detail": s.detail,
        "summary": s.summary, "headline": s.headline, "account": s.kind == "transfer" && !s.toAccount.isEmpty ? "\(s.account) → \(s.toAccount)" : s.account,
        "category": s.category,
      ]
      let session = WCSession.default
      guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return }
      if session.isReachable {
        session.sendMessage(message, replyHandler: nil) { _ in
          // Not open any more: it reads this when it next is.
          session.transferUserInfo(message)
        }
      } else {
        session.transferUserInfo(message)
      }
    }
  }
#endif
