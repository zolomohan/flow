import ActivityKit
import AppIntents
import Foundation

/*
 Back Tap's screenshot and the voice widget in the Dynamic Island: what the
 Live Activity holds.

 Built into the app and into the widget extension both. The extension draws
 the Island (ScreenshotLiveActivity.swift) and needs these types to do it;
 the app starts and updates the activity. Its buttons, Add context when an
 entry needs review and Done while listening, are StartVoiceIntent and
 StopVoiceIntent (VoiceCapture.swift), which iOS runs inside the app, where
 the book is. What only the app can do is behind FLOW_APP, set for the app
 target alone.
 */

@available(iOS 16.1, *)
struct ScreenshotActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// recording | reading | logged | check | duplicate | skipped | failed
    var phase: String
    /// The capture in flow's Inbox. Empty until Claude has read it.
    var captureID: String = ""
    /// income | expense | transfer
    var kind: String = "expense"
    /// Paise.
    var amount: Int64 = 0
    var merchant: String = ""
    var account: String = ""
    var toAccount: String = ""
    var category: String = ""
    /// What to check, or what happened, in one line.
    var summary: String = ""
    var transactionID: String = ""
    /// The screenshot, kept in the app's temporary folder while the Island
    /// is up, so Add context can have Claude look at it again. Empty for
    /// words.
    var picture: String = ""
    /// While recording: adding context to `captureID` rather than starting
    /// a new capture.
    var adding: Bool = false
    /// When recording or reading started, for the timer and the spinner.
    var since: Date? = nil
    /// While recording: how loud each quarter second was, 0–100, the most
    /// recent last. The Island draws these as its waveform.
    var levels: [Int] = []
    /// While reading: half turns of the spinner, ticked by the app (an
    /// Island can't animate by itself, only between updates).
    var spin: Int = 0
  }

  /// When the screenshot was taken: the reading timer counts from here.
  var startedAt: Date
}

@available(iOS 16.1, *)
extension ScreenshotActivityAttributes.ContentState {
  /// ₹1,234.50, the Indian way, without paise when there are none.
  var figure: String {
    let rupees = Double(amount) / 100
    let f = NumberFormatter()
    f.numberStyle = .currency
    f.currencyCode = "INR"
    f.locale = Locale(identifier: "en_IN")
    f.maximumFractionDigits = amount % 100 == 0 ? 0 : 2
    let text = f.string(from: NSNumber(value: rupees)) ?? "₹\(rupees)"
    return kind == "income" ? "+" + text : text
  }

  /// Who it was paid to, or what it was.
  var title: String {
    if !merchant.isEmpty { return merchant }
    switch kind {
    case "income": return "Income"
    case "transfer": return toAccount.isEmpty ? "Transfer" : "To \(toAccount)"
    default: return "Expense"
    }
  }

  /// The Island's alert, when the reading lands.
  var headline: String {
    switch phase {
    case "failed": return "flow couldn't read it in time"
    case "skipped": return "No payment in that"
    case "duplicate": return "Already logged: \(figure) \(title)"
    case "check": return "\(figure) \(title) is waiting in your Inbox"
    case "logged": return "Logged \(figure) \(title)"
    default: return "\(figure) \(title)"
    }
  }

  /// Account and category, under the title.
  var detail: String {
    let from = kind == "transfer" && !toAccount.isEmpty ? "\(account) → \(toAccount)" : account
    return [from, category].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  /// Where Open in flow goes: the draft in the Inbox, or the posting it became.
  var openURL: URL {
    var parts = URLComponents()
    parts.scheme = "flowapp"
    parts.host = captureID.isEmpty ? "inbox" : "capture"
    var query: [URLQueryItem] = []
    if !captureID.isEmpty { query.append(URLQueryItem(name: "id", value: captureID)) }
    if !transactionID.isEmpty { query.append(URLQueryItem(name: "tx", value: transactionID)) }
    parts.queryItems = query.isEmpty ? nil : query
    return parts.url ?? URL(string: "flowapp://inbox")!
  }
}
