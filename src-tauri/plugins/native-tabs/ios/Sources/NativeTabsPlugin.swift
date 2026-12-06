import Tauri
import UIKit
import WebKit

struct SelectArgs: Decodable {
  let id: String
}

struct TabArg: Decodable, Equatable {
  let id: String
  let symbol: String
}

struct ShowArgs: Decodable {
  let tabs: [TabArg]?
}

struct HiddenArgs: Decodable {
  let hidden: Bool
  /// Whether the glass buttons go down too. Left out, they follow the bar;
  /// a page that only hides the bar keeps its own buttons.
  let buttons: Bool?
}

struct TintArgs: Decodable {
  let color: String
}

struct GroundArgs: Decodable {
  let color: String
  /// The app's own `light` or `dark`, which UIKit's glass is drawn in, or
  /// `system` to follow the phone's. Left out, nothing changes.
  let scheme: String?
  /// What the tab bar's glass is tinted with, as `#rrggbbaa`: the header
  /// glass's tint, so the two match. Empty for none; left out, unchanged.
  let tint: String?
  /// The Liquid Glass the app draws its own glass in, `regular` or `clear`
  /// (Settings, Accessibility): the buttons, capsules and switches on a head.
  /// The bar behind the head is told with `set_bar`. Left out, unchanged.
  let glass: String?
  /// The ground the splash in index.html opens on, as `#rrggbb`: kept for
  /// the next launch (`launchGround`). Left out, unchanged.
  let splash: String?
}

/// A glass button laid over the page at a place the page measured: its id,
/// the SF Symbol it shows, and its frame in the web view's points.
struct ButtonArgs: Decodable {
  let id: String
  let symbol: String
  let x: Double
  let y: Double
  let size: Double
  /// Given, words beside the symbol (the selection toolbar's count): the
  /// button is then a capsule `width` wide rather than a circle.
  let title: String?
  /// False while the place it stands for is off screen.
  let visible: Bool?
  /// Given, the button opens this as a native menu rather than reporting a
  /// tap, and the choice comes back as the `button` event's `action`.
  let menu: [MenuItemArg]?
  /// Given, not one button but a capsule of these side by side, `width` wide
  /// and `size` tall; a tap reports the item's id as the `action`.
  let items: [GroupItemArg]?
  let width: Double?
  /// Given, a native segmented control of these, `width` wide and `size`
  /// tall, with `selected` lit; a change reports the segment's id as the
  /// `action`.
  let segments: [SegmentArg]?
  let selected: String?
  /// How the page draws its own switch, so the native one is drawn the same.
  let look: SegmentLookArg?
  /// The filled accent glass of a sheet's confirm, rather than plain glass.
  let prominent: Bool?
  /// Shown, but not to be pressed (a confirm with nothing to save yet).
  let disabled: Bool?
  /// Given, the button starts at this point (the web view's) and travels to
  /// `x`/`y` over `duration` seconds on the cubic `curve` (four control
  /// values, as CSS's cubic-bezier): riding in or out with a sheet whose
  /// own slide the page is running with the same numbers.
  let fromX: Double?
  let fromY: Double?
  let duration: Double?
  let curve: [Double]?
  /// Given and not empty, a red badge at the button's top right with this
  /// count in it (the Dashboard's Inbox, while captures wait).
  let badge: String?
}

struct SegmentArg: Decodable {
  let id: String
  let title: String
}

/// The page's segmented control as it draws it (`Segmented`, "One segmented
/// control" in app.css), read off the page in the theme on show: colours as
/// `#rrggbbaa`, sizes in points, weights as CSS has them.
struct SegmentLookArg: Decodable {
  let track: String
  let rim: String
  let pill: String
  let ink: String
  let dim: String
  let radius: Double
  let pillRadius: Double
  /// From the control's edge to the segments: its rim and padding.
  let inset: Double
  let gap: Double
  let size: Double
  let weight: Double
  let litWeight: Double
}

/// The page's own switch of views, drawn by UIKit so it can sit above the
/// header glass, in the page's style but made of Liquid Glass: a track of
/// regular glass (Raj's pick over the clear), with the page's fine rim; a pill of glass
/// that reacts to the finger, washed in the page's pill colour, which follows
/// a drag and springs to the nearest choice; and over both, the labels at the
/// page's size and weights in its ink.
final class SegmentSwitch: UIControl {
  private let track: UIVisualEffectView
  private let pill: UIVisualEffectView
  private var labels: [UILabel] = []
  private var look: SegmentLookArg?
  /// The pill colour the pill's glass was last washed in.
  private var washed: String?
  private(set) var index = 0
  /// The label drawn lit: the chosen one, or the one under a dragged pill.
  private var lit = 0
  /// A choice made here, by its place.
  var picked: ((Int) -> Void)?

  /// Clear Liquid Glass rather than regular (Settings, Accessibility).
  private var clear = false

  init(clear: Bool) {
    self.clear = clear
    if #available(iOS 26.0, *) {
      track = UIVisualEffectView(effect: UIGlassEffect(style: clear ? .clear : .regular))
      let glass = UIGlassEffect(style: clear ? .clear : .regular)
      glass.isInteractive = true
      pill = UIVisualEffectView(effect: glass)
    } else {
      track = UIVisualEffectView(effect: UIBlurEffect(style: .systemUltraThinMaterial))
      pill = UIVisualEffectView(effect: nil)
    }
    super.init(frame: .zero)
    backgroundColor = .clear
    track.isUserInteractionEnabled = false
    track.layer.cornerCurve = .continuous
    addSubview(track)
    // Touched, so its glass answers the finger; the labels over it let
    // touches through to it.
    pill.isUserInteractionEnabled = true
    pill.layer.cornerCurve = .continuous
    addSubview(pill)
    addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped(_:))))
    addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(dragged(_:))))
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func setTitles(_ titles: [String]) {
    guard labels.map({ $0.text ?? "" }) != titles else { return }
    labels.forEach { $0.removeFromSuperview() }
    labels = titles.map { title in
      let label = UILabel()
      label.text = title
      label.textAlignment = .center
      label.isUserInteractionEnabled = false
      label.isAccessibilityElement = true
      addSubview(label)
      return label
    }
    index = min(index, max(0, labels.count - 1))
    lit = index
    restyle()
    setNeedsLayout()
  }

  func apply(_ look: SegmentLookArg) {
    self.look = look
    restyle()
    setNeedsLayout()
  }

  /// Regular or clear glass, for the track and the pill alike.
  func setClear(_ clear: Bool) {
    guard clear != self.clear else { return }
    self.clear = clear
    if #available(iOS 26.0, *) {
      track.effect = UIGlassEffect(style: clear ? .clear : .regular)
    }
    washed = nil
    restyle()
  }

  private static func weight(_ css: Double) -> UIFont.Weight {
    if css >= 700 { return .bold }
    if css >= 600 { return .semibold }
    if css >= 500 { return .medium }
    return .regular
  }

  private func restyle() {
    guard let look = look else { return }
    track.layer.cornerRadius = CGFloat(look.radius)
    track.layer.borderWidth = 1
    track.layer.borderColor = UIColor(rgba: look.rim)?.cgColor
    pill.layer.cornerRadius = CGFloat(look.pillRadius)
    if washed != look.pill {
      washed = look.pill
      let colour = UIColor(rgba: look.pill)
      if #available(iOS 26.0, *) {
        let glass = UIGlassEffect(style: clear ? .clear : .regular)
        glass.isInteractive = true
        glass.tintColor = colour?.withAlphaComponent(0.6)
        pill.effect = glass
      } else {
        pill.backgroundColor = colour
      }
    }
    for (place, label) in labels.enumerated() {
      let on = place == lit
      label.font = .systemFont(ofSize: CGFloat(look.size), weight: Self.weight(on ? look.litWeight : look.weight))
      label.textColor = UIColor(rgba: on ? look.ink : look.dim)
      label.accessibilityTraits = place == index ? [.button, .selected] : [.button]
    }
  }

  private var inset: CGFloat { CGFloat(look?.inset ?? 4) }

  /// Where the segment at `place` sits: the segments share the inside of the
  /// track evenly, as the page's do.
  private func slot(_ place: Int) -> CGRect {
    let gap = CGFloat(look?.gap ?? 2)
    let inner = bounds.insetBy(dx: inset, dy: inset)
    let count = CGFloat(max(labels.count, 1))
    let width = (inner.width - gap * (count - 1)) / count
    return CGRect(x: inner.minX + CGFloat(place) * (width + gap), y: inner.minY, width: width, height: inner.height)
  }

  /// The segment nearest `x`.
  private func place(at x: CGFloat) -> Int {
    var best = 0
    var distance = CGFloat.greatestFiniteMagnitude
    for place in labels.indices where abs(slot(place).midX - x) < distance {
      distance = abs(slot(place).midX - x)
      best = place
    }
    return best
  }

  /// The pill on a slot: by its size and centre, since it may be scaled.
  private func rest(on frame: CGRect) {
    pill.bounds = CGRect(origin: .zero, size: frame.size)
    pill.center = CGPoint(x: frame.midX, y: frame.midY)
  }

  private var dragging = false

  override func layoutSubviews() {
    super.layoutSubviews()
    track.frame = bounds
    for (place, label) in labels.enumerated() { label.frame = slot(place) }
    if !dragging { rest(on: slot(index)) }
  }

  private func spring(_ moves: @escaping () -> Void) {
    UIView.animate(
      withDuration: 0.42, delay: 0, usingSpringWithDamping: 0.78, initialSpringVelocity: 0,
      options: [.beginFromCurrentState, .allowUserInteraction], animations: moves)
  }

  /// Lights `place` among the labels, cross-fading them.
  private func light(_ place: Int, animated: Bool) {
    guard place != lit else { return }
    lit = place
    if animated {
      for label in labels {
        UIView.transition(with: label, duration: 0.16, options: [.transitionCrossDissolve], animations: nil)
      }
    }
    restyle()
  }

  func select(_ place: Int, animated: Bool) {
    guard place >= 0, place < labels.count, place != index, !dragging else { return }
    index = place
    let target = slot(place)
    if animated { spring { self.rest(on: target) } } else { rest(on: target) }
    light(place, animated: animated)
    restyle()
  }

  private func choose(_ place: Int) {
    guard place != index else {
      spring { self.rest(on: self.slot(self.index)) }
      light(index, animated: true)
      return
    }
    select(place, animated: true)
    UISelectionFeedbackGenerator().selectionChanged()
    picked?(place)
    sendActions(for: .valueChanged)
  }

  @objc private func tapped(_ tap: UITapGestureRecognizer) {
    choose(place(at: tap.location(in: self).x))
  }

  /// The pill follows the finger along the track, a little lifted, lighting
  /// the label it is over; let go, it springs to the nearest.
  @objc private func dragged(_ pan: UIPanGestureRecognizer) {
    let home = slot(index)
    let inner = bounds.insetBy(dx: inset, dy: inset)
    let half = home.width / 2
    let x = min(max(pan.location(in: self).x, inner.minX + half), inner.maxX - half)
    switch pan.state {
    case .began:
      dragging = true
      spring {
        self.pill.transform = CGAffineTransform(scaleX: 1.06, y: 1.14)
        self.pill.center = CGPoint(x: x, y: home.midY)
      }
    case .changed:
      pill.center = CGPoint(x: x, y: home.midY)
      let over = place(at: x)
      if over != lit {
        light(over, animated: true)
        UISelectionFeedbackGenerator().selectionChanged()
      }
    default:
      dragging = false
      let target = place(at: pill.center.x)
      spring { self.pill.transform = .identity }
      if target != index {
        index = target
        spring { self.rest(on: self.slot(target)) }
        light(target, animated: true)
        restyle()
        picked?(target)
        sendActions(for: .valueChanged)
      } else {
        spring { self.rest(on: home) }
        light(index, animated: true)
      }
    }
  }
}

struct GroupItemArg: Decodable {
  let id: String
  let symbol: String
  /// Lit: a filter applied, a search standing.
  let on: Bool?
}

struct MenuItemArg: Decodable, Equatable {
  let id: String
  let title: String
  let symbol: String?
  let destructive: Bool?
}

/// A confirmation the page asks UIKit to put up as a native alert.
struct ConfirmArgs: Decodable {
  let title: String
  let message: String?
  /// The button that goes ahead, beside Cancel.
  let confirmLabel: String
  /// Drawn in red: a delete, an erase.
  let destructive: Bool?
}

/// A date the page asks UIKit to pick, from a field at this frame in the web
/// view's points. Dates are `YYYY-MM-DD`.
struct PickDateArgs: Decodable {
  let value: String?
  let max: String?
  let x: Double
  let y: Double
  let width: Double
  let height: Double
}

/// iOS's own calendar in a Liquid Glass popover over the field that opened
/// it, as a compact `UIDatePicker` opens its own. A day picked closes it.
final class DatePopover: UIViewController, UIPopoverPresentationControllerDelegate {
  let picker = UIDatePicker()
  var finish: ((Date?) -> Void)?
  private var done = false

  override func viewDidLoad() {
    super.viewDidLoad()
    picker.datePickerMode = .date
    picker.preferredDatePickerStyle = .inline
    picker.tintColor = GlassStyle.accent
    picker.translatesAutoresizingMaskIntoConstraints = false
    picker.addAction(UIAction { [weak self] _ in self?.close(with: self?.picker.date) }, for: .valueChanged)
    view.addSubview(picker)
    NSLayoutConstraint.activate([
      picker.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 8),
      picker.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -8),
      picker.topAnchor.constraint(equalTo: view.topAnchor, constant: 8),
      picker.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -8),
    ])
    let fits = picker.systemLayoutSizeFitting(UIView.layoutFittingCompressedSize)
    preferredContentSize = CGSize(width: max(fits.width, 320) + 16, height: fits.height + 16)
  }

  private func close(with date: Date?) {
    guard !done else { return }
    done = true
    finish?(date)
    dismiss(animated: true)
  }

  /// A popover on the phone too, rather than UIKit turning it into a sheet.
  func adaptivePresentationStyle(
    for controller: UIPresentationController, traitCollection: UITraitCollection
  ) -> UIModalPresentationStyle { .none }

  /// Tapped away: nothing picked.
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    guard !done else { return }
    done = true
    finish?(nil)
  }
}

struct ButtonIdArgs: Decodable {
  let id: String
}

/// The glass bar behind a page's pinned head (`set_bar`): whether it is up,
/// how far down the screen it reaches, and the head's title as the page
/// draws it, since the page's own title would be under the glass, blurred.
struct BarArgs: Decodable {
  let shown: Bool
  /// The bar's lower edge, in the web view's points.
  let bottom: Double?
  /// The head as a PNG in base64, drawn over the glass at `titleX`, `titleY`,
  /// `titleWidth` by `titleHeight`. Empty takes the last one down.
  let title: String?
  let titleX: Double?
  let titleY: Double?
  let titleWidth: Double?
  let titleHeight: Double?
  /// The PNG's pixels per point.
  let scale: Double?
  /// False: in or out at once, for a page that has just moved under it.
  let animated: Bool?
  /// How round its lower corners are (glass only). Left out, as last sent.
  let radius: Double?
  /// A wash over it, as `#rrggbbaa`: on the soft bar, the colour it fades
  /// from; on glass, the glass's tint. Empty for none.
  let tint: String?
  /// `soft`: a blur washed in the page's ground, fading out under the head,
  /// the way iOS softens what scrolls under a title (Settings). `regular` or
  /// `clear`: a slab of Liquid Glass.
  let style: String?
  /// How far under `bottom` the soft bar takes to fade out, in points.
  let fade: Double?
  /// The soft bar's blur: `ultraThin`, `thin`, `regular`, `chrome` or `none`.
  let blur: String?
}

/// A view that is one vertical gradient: the soft bar's fade (as its mask)
/// and its wash.
private final class GradientView: UIView {
  override class var layerClass: AnyClass { CAGradientLayer.self }
  var gradient: CAGradientLayer { layer as! CAGradientLayer }
}

/// The app's one Liquid Glass look, taken from the page's floating + (the
/// `--glass-*` tokens in mobile.css): clear glass washed white (dark slate in
/// the dark), a fine white rim, a soft navy shadow, icons in the app's ink at
/// semibold, and the navy accent for whatever is lit.
enum GlassStyle {
  private static func dynamic(_ light: UIColor, _ dark: UIColor) -> UIColor {
    UIColor { $0.userInterfaceStyle == .dark ? dark : light }
  }
  /// Lit things: the selected tab, a button that is on, a badge. `--solid`.
  static let accent = dynamic(UIColor(hex: "#20294c")!, UIColor(hex: "#eef0f7")!)
  /// What sits on the accent. `--on-solid`.
  static let onAccent = dynamic(UIColor(hex: "#f0f1f5")!, UIColor(hex: "#10152a")!)
  /// Every glyph on glass. `--glass-ink`.
  static let icon = dynamic(UIColor(hex: "#20294c")!, .white)
  /// The wash over the glass. `--glass-bg`.
  static let wash = dynamic(
    UIColor(white: 1, alpha: 0.42), UIColor(red: 40 / 255, green: 44 / 255, blue: 60 / 255, alpha: 0.45))
  /// The rim. `--glass-border`.
  static let rim = dynamic(UIColor(white: 1, alpha: 0.55), UIColor(white: 1, alpha: 0.14))
  static let weight: UIImage.SymbolWeight = .semibold
  static let pointSize: CGFloat = 17

  static func symbol(_ name: String, size: CGFloat = pointSize) -> UIImage? {
    UIImage(
      systemName: name,
      withConfiguration: UIImage.SymbolConfiguration(pointSize: size, weight: weight, scale: .medium))
  }

  static func makeGlass() -> UIVisualEffectView {
    if #available(iOS 26.0, *) {
      let effect = UIGlassEffect()
      effect.isInteractive = true
      effect.tintColor = wash
      return UIVisualEffectView(effect: effect)
    }
    let view = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    view.contentView.backgroundColor = wash
    return view
  }

  static func round(_ view: UIView, radius: CGFloat, traits: UITraitCollection) {
    view.layer.cornerRadius = radius
    view.layer.cornerCurve = .continuous
    view.clipsToBounds = true
    view.layer.borderWidth = 1
    view.layer.borderColor = rim.resolvedColor(with: traits).cgColor
  }

  /// `0 10px 28px -8px rgba(16, 24, 48, 0.35)`, near enough.
  static func shadow(_ view: UIView) {
    view.layer.shadowColor = UIColor(red: 16 / 255, green: 24 / 255, blue: 48 / 255, alpha: 1).cgColor
    view.layer.shadowOpacity = 0.3
    view.layer.shadowRadius = 12
    view.layer.shadowOffset = CGSize(width: 0, height: 8)
  }
}

struct BadgeArgs: Decodable {
  let id: String
  let value: String?
}

/// The switch in the tab bar's bottom accessory (`set_accessory`): no
/// segments takes the accessory down.
struct AccessoryArgs: Decodable {
  let segments: [SegmentArg]?
  let selected: String?
}

/// Lets every touch through to the web view underneath except the ones that
/// land on the tab bar itself. The tab bar controller's own view covers the
/// whole screen — that is how it lays its bar out against the safe area — and
/// without this it would swallow every tap on the page.
private final class PassThroughView: UIView {
  weak var bar: UIView?
  /// The bottom accessory's content (the Dashboard's switch), which UIKit
  /// lays out beside the bar rather than inside it.
  weak var accessory: UIView?
  /// The glass the page places over itself (`StageView`), and the web view,
  /// which sits in the selected tab's page beneath it.
  weak var stage: UIView?
  weak var web: UIView?

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard let hit = super.hitTest(point, with: event), let bar = bar else { return nil }
    if hit.isDescendant(of: bar) { return hit }
    if let accessory = accessory, hit.isDescendant(of: accessory) { return hit }
    // The tab bar's own full-screen layers take nothing: what is under the
    // finger is the glass over the page, or else the page.
    if let stage = stage, let found = stage.hitTest(convert(point, to: stage), with: event) { return found }
    if let web = web, web.window != nil, let found = web.hitTest(convert(point, to: web), with: event) {
      return found
    }
    return nil
  }
}

/// The layer the page's glass is drawn in (buttons, fields, the head's
/// glass): over the web view in the tab's page, under the tab bar. It takes
/// no touch itself, only its glass does.
private final class StageView: UIView {
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    return hit === self ? nil : hit
  }
}

/// A tab's page. Empty and clear: the web view is put in the selected one.
/// It tells when its safe area changes, so the web view's can be kept the
/// screen's (`matchSafeArea`) rather than taking the tab bar's in too.
private final class TabPage: UIViewController {
  var safeAreaChanged: ((TabPage) -> Void)?

  override func viewSafeAreaInsetsDidChange() {
    super.viewSafeAreaInsetsDidChange()
    safeAreaChanged?(self)
  }
}

/// What the tab bar's bottom accessory holds: the choices laid out as the
/// tab bar lays out its tabs, each standing on its own in the accessory's
/// glass with no track around them, the chosen one in the tint on a soft
/// capsule that slides to the next as the bar's selection does. Laid out
/// again when UIKit moves the accessory inline beside the minimized bar,
/// where it is narrower and shorter.
final class AccessorySwitch: UIControl {
  private var labels: [UILabel] = []
  private let lit = UIView()
  /// The soft fill the chosen one rests on.
  private let fill = UIView()
  /// Held, the pill lifts into a lens of Liquid Glass, as the tab bar's
  /// own selection does, and follows the finger.
  private var lens: UIVisualEffectView?
  private(set) var selectedIndex = -1
  private var holding = false

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    lit.isUserInteractionEnabled = false
    fill.isUserInteractionEnabled = false
    fill.backgroundColor = UIColor { traits in
      traits.userInterfaceStyle == .dark
        ? UIColor.white.withAlphaComponent(0.14) : UIColor.black.withAlphaComponent(0.07)
    }
    fill.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    lit.addSubview(fill)
    if #available(iOS 26.0, *) {
      let glass = UIGlassEffect(style: .clear)
      glass.isInteractive = true
      let lens = UIVisualEffectView(effect: glass)
      lens.isUserInteractionEnabled = false
      lens.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      lens.alpha = 0
      lens.clipsToBounds = true
      lit.addSubview(lens)
      self.lens = lens
    }
    addSubview(lit)
    // Down, drag and up as one: a touch that lifts where it went down is a
    // tap, one that moves carries the pill with it.
    let hold = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
    hold.minimumPressDuration = 0
    hold.allowableMovement = .greatestFiniteMagnitude
    addGestureRecognizer(hold)
    isAccessibilityElement = false
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  var count: Int { labels.count }

  func setTitles(_ titles: [String]) {
    labels.forEach { $0.removeFromSuperview() }
    labels = titles.map { title in
      let label = UILabel()
      label.text = title
      label.textAlignment = .center
      label.isAccessibilityElement = true
      label.accessibilityLabel = title
      label.accessibilityTraits = .button
      addSubview(label)
      return label
    }
    selectedIndex = -1
    setNeedsLayout()
  }

  private var inline: Bool {
    if #available(iOS 26.0, *) { return traitCollection.tabAccessoryEnvironment == .inline }
    return false
  }

  private func slot(_ place: Int) -> CGRect {
    let inset: CGFloat = inline ? 4 : 5
    let width = (bounds.width - inset * 2) / CGFloat(max(1, labels.count))
    return CGRect(
      x: inset + width * CGFloat(place), y: inset, width: width, height: max(0, bounds.height - inset * 2))
  }

  private func paint() {
    for (place, label) in labels.enumerated() {
      let on = place == selectedIndex
      label.font = UIFont.systemFont(ofSize: inline ? 14 : 15, weight: on ? .semibold : .medium)
      label.textColor = on ? tintColor : .label
      label.accessibilityTraits = on ? [.button, .selected] : .button
    }
  }

  override func tintColorDidChange() {
    super.tintColorDidChange()
    paint()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    for (place, label) in labels.enumerated() { label.frame = slot(place) }
    if selectedIndex >= 0, !holding {
      rest(on: slot(selectedIndex))
    }
    lit.isHidden = selectedIndex < 0
    paint()
  }

  override func traitCollectionDidChange(_ previous: UITraitCollection?) {
    super.traitCollectionDidChange(previous)
    setNeedsLayout()
  }

  func select(_ place: Int, animated: Bool) {
    guard place != selectedIndex, place >= 0, place < labels.count else { return }
    let first = selectedIndex < 0
    selectedIndex = place
    committed = place
    let move = { self.rest(on: self.slot(place)) }
    lit.isHidden = false
    if animated && !first {
      UIView.animate(
        withDuration: 0.38, delay: 0, usingSpringWithDamping: 0.82, initialSpringVelocity: 0,
        options: [.allowUserInteraction, .beginFromCurrentState], animations: move)
    } else {
      move()
    }
    paint()
  }

  /// The pill at rest on a slot, with its corners round.
  private func rest(on frame: CGRect) {
    lit.transform = .identity
    lit.frame = frame
    let radius = frame.height / 2
    lit.layer.cornerRadius = radius
    fill.frame = lit.bounds
    fill.layer.cornerRadius = radius
    lens?.frame = lit.bounds
    lens?.layer.cornerRadius = radius
  }

  private func place(at x: CGFloat) -> Int {
    labels.indices.first(where: { slot($0).minX <= x && x < slot($0).maxX })
      ?? (x < bounds.midX ? 0 : max(0, labels.count - 1))
  }

  private func spring(_ moves: @escaping () -> Void) {
    UIView.animate(
      withDuration: 0.42, delay: 0, usingSpringWithDamping: 0.74, initialSpringVelocity: 0,
      options: [.allowUserInteraction, .beginFromCurrentState], animations: moves)
  }

  /// Lifted: the fill gives way to glass and the pill swells past its slot,
  /// as the tab bar's does under a finger.
  private func lift(_ up: Bool) {
    spring {
      self.lit.transform = up ? CGAffineTransform(scaleX: 1.12, y: 1.28) : .identity
      self.fill.alpha = up && self.lens != nil ? 0 : 1
      self.lens?.alpha = up ? 1 : 0
    }
  }

  @objc private func held(_ hold: UILongPressGestureRecognizer) {
    guard !labels.isEmpty, selectedIndex >= 0 else { return }
    let home = slot(selectedIndex)
    let half = home.width / 2
    let x = min(max(hold.location(in: self).x, slot(0).minX + half), slot(labels.count - 1).maxX - half)
    switch hold.state {
    case .began:
      holding = true
      lift(true)
      spring { self.lit.center = CGPoint(x: x, y: home.midY) }
    case .changed:
      lit.center = CGPoint(x: x, y: home.midY)
      let over = place(at: x)
      if over != selectedIndex {
        selectedIndex = over
        paint()
        UISelectionFeedbackGenerator().selectionChanged()
      }
    case .ended:
      holding = false
      let target = place(at: hold.location(in: self).x)
      let changed = target != committed
      selectedIndex = target
      committed = target
      lift(false)
      spring { self.rest(on: self.slot(target)) }
      paint()
      if changed { sendActions(for: .valueChanged) }
    default:
      holding = false
      selectedIndex = committed
      lift(false)
      spring { self.rest(on: self.slot(self.committed)) }
      paint()
    }
  }

  /// The choice as last sent, which a cancelled drag goes back to.
  private var committed = 0
}

/// The phone's tab bar, as iOS draws it for a real `UITabBarController`: four
/// tabs in one Liquid Glass bar and the add button as the search-role tab,
/// which iOS 26 sets apart as its own glass circle at the trailing end, lined
/// up with the bar by the system rather than by us.
///
/// The controller's pages are empty and transparent; the page is the web view
/// behind it. The bar only says what was tapped (`select`, and `add` for the
/// circle, which is never actually selected). Where that goes is the page's
/// business, and the page says back which tab is lit (`setSelected`).
class NativeTabsPlugin: Plugin, UITabBarControllerDelegate, UIGestureRecognizerDelegate {
  private weak var webview: WKWebView?
  private var controller: UITabBarController?
  private var container: PassThroughView?
  /// The view the web view first sat in (Tauri's), which the glass and the
  /// tab bar are placed against. The web view itself moves into the
  /// selected tab's page (`seatWebview`), so its superview is no longer it.
  private weak var savedHost: UIView?
  private var host: UIView? { savedHost ?? webview?.superview }
  /// Where the page's glass is drawn: over the web view, under the tab bar.
  private var stage: StageView?
  private weak var holdGesture: UIGestureRecognizer?
  /// Glass buttons the page has placed over itself, by id (`placeButton`).
  private var buttons: [String: UIButton] = [:]
  /// While a sheet or the drawer is up, the glass steps down with the bar.
  private var covered = false
  /// Whether the bar has been sent down (`set_hidden`); an animation that
  /// finishes after it was called back up must not hide it.
  private var barDown = false
  /// The app's navy, the splash screen's ground.
  private var tint: UIColor = GlassStyle.accent
  /// The glass behind the pinned head, and the head's title drawn over it.
  private var bar: UIVisualEffectView?
  private var barTitle: UIImageView?
  /// The slab the glass fills: it cuts the glass to its corners when they
  /// are rounded.
  private var barClip: UIView?
  /// Whether the page wants the bar (`set_bar`), and whether it is up: a
  /// sheet or the drawer (`covered`) takes it down without the page asking.
  private var barWanted = false
  private var barUp = false
  /// Counts every change, so a fade that finishes after the bar was called
  /// back up does not take it down.
  private var barTurn = 0
  /// How the bar is drawn: the last of each the page sent (`set_bar`).
  private var barTint: UIColor?
  private var barStyle = "soft"
  private var barRadius: CGFloat = 0
  private var barFade: CGFloat = 20
  private var barBlur = "ultraThin"
  /// Where the head's foot is, in the host's points.
  private var barEdge: CGFloat = 0
  /// The soft bar's wash of the page's ground, over its blur.
  private var barWash: GradientView?

  /// Ids are the page's routes. Icons only: the four are few enough to be
  /// told apart by shape. The page sends its own list with `show`, so a
  /// change of tabs needs no rebuild; this is what is drawn if it does not.
  private var routes: [TabArg] = [
    TabArg(id: "overview", symbol: "square.grid.2x2"),
    TabArg(id: "transactions", symbol: "list.bullet.rectangle"),
    TabArg(id: "investments", symbol: "chart.line.uptrend.xyaxis"),
    TabArg(id: "cards", symbol: "creditcard"),
  ]

  override func load(webview: WKWebView) {
    self.webview = webview
    paintLaunchGround(webview)
    hideFormAccessoryBar(webview)
    NativeTabsPlugin.letPageFocusFields()
    holdPageStill(webview)
    // Notification buttons are answered here, so a tap that launched the
    // app is still heard.
    NotificationsBridge.start()
  }

  private var offsetLock: NSKeyValueObservation?
  private var keyboardWatch: NSObjectProtocol?

  /// WebKit scrolls the whole page up to keep a focused field clear of the
  /// keyboard, as if the page were a document. This one is an app: its panes
  /// scroll inside it and its layout makes room for the keyboard itself
  /// (`--kb`), so that scroll only carried the header off the top, and the
  /// page jumped when it was put back. The web view's own scroll view is held
  /// where it rests, and the page is told the keyboard's height as the
  /// keyboard starts to move, with how long it will take, so the layout can
  /// rise with it rather than after it.
  private func holdPageStill(_ webview: WKWebView) {
    offsetLock = webview.scrollView.observe(\.contentOffset, options: [.new]) { view, _ in
      let rest = CGPoint(x: -view.adjustedContentInset.left, y: -view.adjustedContentInset.top)
      if view.contentOffset != rest { view.contentOffset = rest }
    }
    keyboardWatch = NotificationCenter.default.addObserver(
      forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main
    ) { [weak self] note in
      self?.tellKeyboard(note)
    }
  }

  private func tellKeyboard(_ note: Notification) {
    guard
      let webview = webview, let window = webview.window,
      let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
    else { return }
    let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
    let keyboard = window.convert(end, from: window.screen.coordinateSpace)
    let page = webview.convert(webview.bounds, to: window)
    let covered = max(0, page.maxY - keyboard.minY)
    // The composers ride the keyboard themselves, on its own curve.
    keyboardCover = covered
    let curve = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt) ?? 7
    if let host = self.host {
      UIView.animate(
        withDuration: duration, delay: 0,
        options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState, .allowUserInteraction]
      ) {
        for (id, field) in self.fields where self.fieldArgs[id]?.bottom != nil {
          if let args = self.fieldArgs[id] {
            field.frame = self.fieldFrame(args, field, host: host, webview: webview)
            field.layoutIfNeeded()
          }
        }
      }
    }
    let js =
      "window.dispatchEvent(new CustomEvent('native-keyboard',{detail:{height:\(Int(covered.rounded())),duration:\(Int(duration * 1000))}}))"
    webview.evaluateJavaScript(js, completionHandler: nil)
  }

  private static var focusAllowed = false

  /// WebKit only brings up the keyboard for a field the page focuses while
  /// it is handling a tap. A chat that focuses its field once it has slid
  /// in, or a sheet opened by a native glass button (whose tap reaches the
  /// page as an event, not a touch), got a caret and no keyboard. WKWebView
  /// has no public switch for this, so the content view's focus handler is
  /// told every focus is the user's, the way Capacitor's keyboard plugin
  /// does it. If a future iOS renames the method, nothing is changed and
  /// fields simply behave as before.
  private static func letPageFocusFields() {
    if focusAllowed { return }
    focusAllowed = true
    guard let content = NSClassFromString("WKContentView") else { return }
    let selector = sel_getUid(
      "_elementDidFocus:userIsInteracting:blurPreviousNode:activityStateChanges:userObject:")
    guard let method = class_getInstanceMethod(content, selector) else { return }
    let original = method_getImplementation(method)
    // `activityStateChanges` is an option set of flags, not a Bool: carried
    // through whole, as a full register, so none of its bits are lost.
    typealias Focus = @convention(c) (Any, Selector, UnsafeRawPointer, Bool, Bool, UInt64, Any?) -> Void
    let block: @convention(block) (Any, UnsafeRawPointer, Bool, Bool, UInt64, Any?) -> Void = {
      me, info, _, blurPrevious, changes, userObject in
      let call = unsafeBitCast(original, to: Focus.self)
      call(me, selector, info, true, blurPrevious, changes, userObject)
    }
    method_setImplementation(method, imp_implementationWithBlock(block))
  }

  // MARK: - The keyboard

  /// WebKit puts a bar of its own over the keyboard whenever a field has
  /// focus: back, forward and Done, on a strip of glass that shows whatever
  /// is under the page through it. The app has no forms to step through and
  /// every sheet has its own way out, so the bar goes. It is the content
  /// view's `inputAccessoryView`; the content view is swapped, once, for a
  /// subclass of its own class that answers nil.
  private func hideFormAccessoryBar(_ webview: WKWebView) {
    guard
      let content = webview.scrollView.subviews.first(where: {
        String(describing: type(of: $0)).hasPrefix("WKContent")
      })
    else { return }
    let base: AnyClass = type(of: content)
    let name = "FlowNoAccessory_\(NSStringFromClass(base))"
    if NSStringFromClass(base) == name { return }
    var bare: AnyClass? = NSClassFromString(name)
    if bare == nil, let made = objc_allocateClassPair(base, name, 0) {
      let none: @convention(block) (AnyObject) -> AnyObject? = { _ in nil }
      class_addMethod(
        made, #selector(getter: UIResponder.inputAccessoryView),
        imp_implementationWithBlock(none), "@@:")
      objc_registerClassPair(made)
      bare = made
    }
    if let bare = bare { object_setClass(content, bare) }
  }

  /// The page's own ground, as `#rrggbb`, for everything UIKit draws around
  /// it: the web view, the scroll view the keyboard pushes up, and what shows
  /// past the page's end. These start as the splash's navy (`tauri.conf`),
  /// which is what showed through above the keyboard in every theme.
  @objc public func setGround(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(GroundArgs.self), let color = UIColor(hex: args.color)
    else {
      invoke.reject("setGround needs a #rrggbb color.")
      return
    }
    DispatchQueue.main.async {
      if let splash = args.splash, UIColor(hex: splash) != nil {
        UserDefaults.standard.set(splash, forKey: Self.groundKey)
        UserDefaults.standard.set(args.scheme ?? "system", forKey: Self.schemeKey)
      }
      if let scheme = args.scheme {
        self.appearance = scheme == "dark" ? .dark : scheme == "light" ? .light : .unspecified
        self.applyAppearance()
      }
      if let tint = args.tint {
        self.tabTint = tint.isEmpty ? nil : UIColor(rgba: tint)
      }
      self.tintTabBar()
      if let glass = args.glass, (glass == "clear") != self.clearGlass {
        self.clearGlass = glass == "clear"
        self.reglass()
      }
      if let webview = self.webview {
        webview.backgroundColor = color
        webview.scrollView.backgroundColor = color
        if #available(iOS 15.0, *) { webview.underPageBackgroundColor = color }
        self.host?.backgroundColor = color
        webview.window?.backgroundColor = color
      }
      invoke.resolve()
    }
  }

  /// What the splash looked like last time the app ran: its ground and the
  /// app's light or dark. Until the page paints, the web view shows its own
  /// background (the light navy in `tauri.conf`) and, while it is still
  /// being laid out narrower than the screen, the window behind it shows
  /// down the side (white). On a phone in dark both were light: the
  /// splash glitched in light for a moment before the dark one drew.
  private static let groundKey = "flow.launch.ground"
  private static let schemeKey = "flow.launch.scheme"

  /// Puts last launch's splash ground on everything UIKit draws before the
  /// page does: the web view, its scroll view, and once it is in one, the
  /// window and the view it sits in. The window takes last launch's light or
  /// dark too, so the page's `prefers-color-scheme` and the status bar agree
  /// with the app from the first frame.
  private func paintLaunchGround(_ webview: WKWebView) {
    let defaults = UserDefaults.standard
    guard let hex = defaults.string(forKey: Self.groundKey), let color = UIColor(hex: hex) else { return }
    let scheme = defaults.string(forKey: Self.schemeKey)
    appearance = scheme == "dark" ? .dark : scheme == "light" ? .light : .unspecified
    let paint = { [weak self, weak webview] in
      guard let webview = webview else { return }
      webview.backgroundColor = color
      webview.scrollView.backgroundColor = color
      if #available(iOS 15.0, *) { webview.underPageBackgroundColor = color }
      (self?.host ?? webview.superview)?.backgroundColor = color
      webview.window?.backgroundColor = color
      self?.applyAppearance()
    }
    paint()
    // The web view is usually put in its window, and given its colour by
    // the config, just after this: paint again once that has happened.
    DispatchQueue.main.async(execute: paint)
  }

  /// The app's light or dark (`set_ground`), put on the whole window: the
  /// tab bar, the glass buttons, the bar behind the head and the status bar
  /// are then drawn in the app's theme rather than the phone's, unless the
  /// app follows the phone (`.unspecified`).
  private var appearance: UIUserInterfaceStyle = .unspecified
  private func applyAppearance() {
    guard let window = webview?.window, window.overrideUserInterfaceStyle != appearance else { return }
    window.overrideUserInterfaceStyle = appearance
  }

  /// Whether the app's own glass is clear rather than regular (`set_ground`).
  private var clearGlass = true

  /// Every piece of glass the app has up drawn again in the glass chosen:
  /// the buttons, the capsules, the switches.
  private func reglass() {
    for (id, button) in buttons { glassButton(button, prominent: prominentButtons.contains(id)) }
    for field in fields.values { field.setClear(clearGlass) }
    for view in groups.values {
      if let control = view as? SegmentSwitch {
        control.setClear(clearGlass)
      } else if #available(iOS 26.0, *), let capsule = view as? UIVisualEffectView,
        capsule.effect is UIGlassEffect
      {
        let glass = UIGlassEffect(style: clearGlass ? .clear : .regular)
        glass.isInteractive = true
        capsule.effect = glass
      }
    }
  }

  /// The buttons drawn in the accent's prominent glass (a sheet's confirm).
  private var prominentButtons: Set<String> = []
  /// Buttons on their way somewhere with a sheet (`placeButton`'s `fromY`).
  private var rides: [String: UIViewPropertyAnimator] = [:]

  /// A glass button's look in the glass chosen, keeping its symbol.
  private func glassButton(_ button: UIButton, prominent: Bool = false) {
    guard #available(iOS 26.0, *) else { return }
    var config: UIButton.Configuration =
      prominent ? .prominentGlass() : clearGlass ? .clearGlass() : .glass()
    config.image = button.configuration?.image
    config.attributedTitle = button.configuration?.attributedTitle
    config.imagePadding = button.configuration?.imagePadding ?? 0
    config.cornerStyle = .capsule
    // No insets of its own: the frame decides the size, so it stays round.
    config.contentInsets = .zero
    button.configuration = config
  }

  /// The tab bar's glass tinted as the header's is (`set_ground`). UIKit
  /// gives a tab bar no tint of its own for its glass, so every piece of
  /// Liquid Glass inside it (the bar, the add circle) is handed a copy of its
  /// effect with the tint; UIKit can rebuild them when the look changes, so
  /// it is done again then, and once more a moment later.
  private var tabTint: UIColor?
  private func tintTabBar() {
    guard #available(iOS 26.0, *), let bar = controller?.tabBar else { return }
    let apply = { [weak self] in
      guard let self = self else { return }
      var count = 0
      var stack: [UIView] = [bar]
      while let view = stack.popLast() {
        if let effectView = view as? UIVisualEffectView, let glass = effectView.effect as? UIGlassEffect,
          glass.tintColor != self.tabTint
        {
          // A copy keeps the effect's own style and liveliness.
          if let copy = glass.copy() as? UIGlassEffect {
            copy.tintColor = self.tabTint
            effectView.effect = copy
            count += 1
          }
        }
        stack.append(contentsOf: view.subviews)
      }
      if count > 0 { NSLog("[flow] tab bar glass tinted: %d", count) }
    }
    apply()
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.35, execute: apply)
  }

  private func emptyPage() -> UIViewController {
    let page = TabPage()
    page.view.backgroundColor = .clear
    page.safeAreaChanged = { [weak self] page in self?.matchSafeArea(page) }
    return page
  }

  /// Built on first use rather than in `load`, which runs before the web
  /// view has been put in its window.
  private func install() -> UITabBarController? {
    if let controller = controller { return controller }
    guard #available(iOS 18.0, *) else { return nil }
    guard let webview = webview, let host = host,
      let parent = manager.viewController
    else { return nil }

    let controller = UITabBarController(tabs: makeTabs())
    markProminent(controller)
    controller.delegate = self
    // A long press on the add circle is the manual form, straight away.
    let hold = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
    hold.minimumPressDuration = 0.45
    // The page is under this view too now: only a press on the add circle
    // is its business, and it never takes a touch from the page.
    hold.cancelsTouchesInView = false
    hold.delegate = self
    controller.view.addGestureRecognizer(hold)
    holdGesture = hold
    controller.view.backgroundColor = .clear
    controller.view.tintColor = tint
    controller.tabBar.tintColor = tint
    // Unlit tabs and the add circle in the glass's ink, as the floating + is.
    controller.tabBar.unselectedItemTintColor = GlassStyle.icon

    let container = PassThroughView()
    container.translatesAutoresizingMaskIntoConstraints = false
    container.backgroundColor = .clear
    container.bar = controller.tabBar
    host.addSubview(container)
    NSLayoutConstraint.activate([
      container.leadingAnchor.constraint(equalTo: host.leadingAnchor),
      container.trailingAnchor.constraint(equalTo: host.trailingAnchor),
      container.topAnchor.constraint(equalTo: host.topAnchor),
      container.bottomAnchor.constraint(equalTo: host.bottomAnchor),
    ])

    parent.addChild(controller)
    controller.view.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(controller.view)
    NSLayoutConstraint.activate([
      controller.view.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      controller.view.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      controller.view.topAnchor.constraint(equalTo: container.topAnchor),
      controller.view.bottomAnchor.constraint(equalTo: container.bottomAnchor),
    ])
    controller.didMove(toParent: parent)

    self.controller = controller
    self.container = container
    self.savedHost = host
    // Down until the page first asks for it, so it slides in (`show`).
    if #available(iOS 18.0, *) { controller.isTabBarHidden = true }
    let stage = StageView()
    stage.backgroundColor = .clear
    stage.frame = controller.view.bounds
    stage.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    self.stage = stage
    container.stage = stage
    container.web = webview
    // Glass placed before the bar was up moves onto the stage.
    for view in host.subviews where view !== container && view !== webview && !(view is GlassToast) {
      if buttons.values.contains(where: { $0 === view }) || groups.values.contains(where: { $0 === view })
        || fields.values.contains(where: { $0 === view }) || view === barClip || view === barWash
        || view === barTitle
      {
        stage.addSubview(view)
      }
    }
    // iOS 26's tab bar shrinks to a pill as the page scrolls down and comes
    // back as it scrolls up, the bottom accessory taking the room it leaves.
    if #available(iOS 26.0, *) {
      controller.tabBarMinimizeBehavior = .onScrollDown
    }
    watchScrolling(webview)
    seatWebview()
    return controller
  }

  /// The web view lives in the selected tab's page, the stage just above
  /// that page, so that UIKit finds the page's scrolling where it looks for
  /// it (inside the tab's own view controller) and shrinks the bar with it.
  /// Called whenever the selected page may have changed.
  private func seatWebview() {
    guard let controller = controller, let webview = webview,
      let page = controller.selectedViewController
    else { return }
    page.loadViewIfNeeded()
    if webview.superview !== page.view {
      let responder = webview.firstResponderDescendant
      webview.removeFromSuperview()
      webview.frame = page.view.bounds
      webview.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      page.view.insertSubview(webview, at: 0)
      responder?.becomeFirstResponder()
      trackedScroll = nil
    }
    if let page = page as? TabPage { matchSafeArea(page) }
    if let stage = stage {
      controller.view.layoutIfNeeded()
      let under = controller.view.subviews.first { page.view.isDescendant(of: $0) }
      if let under = under {
        if stage.superview !== controller.view
          || controller.view.subviews.firstIndex(of: stage) != controller.view.subviews.firstIndex(of: under)! + 1
        {
          controller.view.insertSubview(stage, aboveSubview: under)
        }
      } else if stage.superview !== controller.view {
        controller.view.insertSubview(stage, at: 0)
      }
      stage.frame = controller.view.bounds
    }
  }

  /// The tab bar controller counts its bar into its pages' safe area; the
  /// page in the web view lays itself out against the screen's and makes
  /// room for the bar itself (`show` answers how much), so the web view is
  /// given the screen's back.
  private func matchSafeArea(_ page: TabPage) {
    guard let host = host, page.isViewLoaded else { return }
    var extra = page.additionalSafeAreaInsets
    let natural = page.view.safeAreaInsets
    let wantTop = extra.top + host.safeAreaInsets.top - natural.top
    let wantBottom = extra.bottom + host.safeAreaInsets.bottom - natural.bottom
    guard abs(wantTop - extra.top) > 0.5 || abs(wantBottom - extra.bottom) > 0.5 else { return }
    extra.top = wantTop
    extra.bottom = wantBottom
    page.additionalSafeAreaInsets = extra
  }

  /// Whether UIKit has the bar (and its accessory) down: sheets and the
  /// drawer put it down with UIKit's own slide (`setTabBarHidden`), which
  /// moves only the bar, never the page that now shares its controller.
  private var chromeHidden: Bool {
    guard let controller = controller else { return true }
    if #available(iOS 18.0, *) { return controller.isTabBarHidden }
    return controller.tabBar.isHidden
  }

  /// The bar and the accessory's glass, the views that slide off the bottom
  /// edge and back for a sheet or the drawer (UIKit's own hide only fades).
  private func slidingViews() -> [UIView] {
    guard let controller = controller else { return [] }
    let bar = controller.tabBar
    var views: [UIView] = [bar]
    if let parent = bar.superview, let content = accessorySwitch {
      var view: UIView? = content
      while let current = view, let up = current.superview, up !== parent { view = up }
      if let found = view, found.superview === parent, found !== bar { views.append(found) }
    }
    return views
  }

  /// How far down the sliding views go to be wholly off the screen.
  private func slideAway(_ views: [UIView]) -> CGAffineTransform {
    guard let host = host else { return .identity }
    let top = views.map { $0.convert($0.bounds, to: host).minY }.min() ?? host.bounds.height
    return CGAffineTransform(translationX: 0, y: max(0, host.bounds.height - top) + 24)
  }

  /// Slides the bar (and accessory) down and off, or up and back.
  private var slideTurn = 0
  private func slideBar(hidden: Bool) {
    guard let controller = controller else { return }
    slideTurn += 1
    let turn = slideTurn
    if hidden {
      let views = slidingViews()
      let away = slideAway(views)
      UIView.animate(
        withDuration: 0.3, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: 0,
        options: [.beginFromCurrentState, .allowUserInteraction],
        animations: { for view in views { view.transform = away } }
      ) { _ in
        guard turn == self.slideTurn else { return }
        for view in views { view.transform = .identity }
        self.setBarHidden(true, animated: false)
      }
    } else {
      let wasDown = chromeHidden
      setBarHidden(false, animated: false)
      controller.view.layoutIfNeeded()
      let views = slidingViews()
      if wasDown {
        let away = slideAway(views)
        for view in views { view.transform = away }
      }
      UIView.animate(
        withDuration: 0.46, delay: 0, usingSpringWithDamping: 0.86, initialSpringVelocity: 0,
        options: [.beginFromCurrentState, .allowUserInteraction],
        animations: { for view in views { view.transform = .identity } }
      )
    }
  }

  /// The accessory taken down with the bar (UIKit leaves it standing when
  /// only the bar is hidden), put back when the bar comes up.
  private var parkedAccessory: AnyObject?

  private func setBarHidden(_ hidden: Bool, animated: Bool) {
    guard let controller = controller else { return }
    if #available(iOS 26.0, *) {
      if hidden, let accessory = controller.bottomAccessory {
        parkedAccessory = accessory
        controller.setBottomAccessory(nil, animated: animated)
      } else if !hidden, let accessory = parkedAccessory as? UITabAccessory {
        parkedAccessory = nil
        controller.setBottomAccessory(accessory, animated: animated)
      }
    }
    if #available(iOS 18.0, *) {
      controller.setTabBarHidden(hidden, animated: animated)
    } else {
      controller.tabBar.isHidden = hidden
    }
  }

  /// Puts a piece of the page's glass on the stage (over the page, under
  /// the tab bar), or in the host while there is no bar yet.
  private func stageAdd(_ view: UIView) {
    if let stage = stage {
      if view.superview !== stage { stage.addSubview(view) }
    } else if let host = host, view.superview !== host {
      host.addSubview(view)
    }
  }

  @available(iOS 18.0, *)
  private func makeTabs() -> [UITab] {
    var tabs: [UITab] = routes.map { route in
      UITab(
        title: "",
        image: GlassStyle.symbol(route.symbol),
        identifier: route.id
      ) { [weak self] _ in self?.emptyPage() ?? UIViewController() }
    }
    let add = UISearchTab { [weak self] _ in self?.emptyPage() ?? UIViewController() }
    add.title = ""
    add.image = GlassStyle.symbol("plus", size: 18)
    tabs.append(add)
    return tabs
  }

  /// iOS 26 sets the search tab apart on its own. iOS 27 only does that for
  /// the tab it is told is prominent, and otherwise draws it in the bar as a
  /// fifth item.
  @available(iOS 18.0, *)
  private func markProminent(_ controller: UITabBarController) {
    if #available(iOS 27.0, *),
      let add = controller.tabs.first(where: { $0 is UISearchTab })
    {
      controller.prominentTabIdentifier = add.identifier
    }
  }

  /// When the last long press on the add circle began. The tap UIKit may
  /// still deliver when it lifts is that press's, not a tap of its own.
  private var heldAt: Date?

  /// Whether a point in the controller's view is on the add circle. iOS draws
  /// it at the trailing end of the bar's row, about as wide as the bar is
  /// tall, so that end of the row is where it is.
  private func onAdd(_ point: CGPoint) -> Bool {
    guard let controller = controller else { return false }
    let bar = controller.tabBar
    let local = controller.view.convert(point, to: bar)
    guard bar.bounds.insetBy(dx: 0, dy: -12).contains(local) else { return false }
    let rtl = bar.effectiveUserInterfaceLayoutDirection == .rightToLeft
    let reach: CGFloat = 96
    return rtl ? local.x <= reach : local.x >= bar.bounds.width - reach
  }

  @objc private func held(_ gesture: UILongPressGestureRecognizer) {
    guard gesture.state == .began, let view = gesture.view else { return }
    guard onAdd(gesture.location(in: view)) else { return }
    heldAt = Date()
    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    trigger("addLong", data: [:])
  }

  // MARK: - UITabBarControllerDelegate

  @available(iOS 18.0, *)
  func tabBarController(_ tabBarController: UITabBarController, shouldSelectTab tab: UITab) -> Bool {
    if tab is UISearchTab {
      if let at = heldAt, Date().timeIntervalSince(at) < 3 {
        heldAt = nil
        return false
      }
      trigger("add", data: [:])
      return false
    }
    return true
  }

  @available(iOS 18.0, *)
  func tabBarController(
    _ tabBarController: UITabBarController, didSelectTab selectedTab: UITab, previousTab: UITab?
  ) {
    guard !(selectedTab is UISearchTab) else { return }
    seatWebview()
    trigger("select", data: ["id": selectedTab.identifier])
    tintTabBar()
    expandBar()
  }

  // MARK: - Commands

  /// Puts the bar up and answers with how much of the bottom of the screen it
  /// covers, home indicator included.
  @objc public func show(_ invoke: Invoke) {
    let wanted = (try? invoke.parseArgs(ShowArgs.self))?.tabs
    DispatchQueue.main.async {
      // The bar outlives a reload of the page, so a new list of tabs is
      // swapped into the one already up rather than waiting for a relaunch.
      var changed = false
      if let wanted = wanted, !wanted.isEmpty, wanted != self.routes {
        self.routes = wanted
        changed = true
      }
      // Coming up from nothing (the app opening, a reload): it rises into
      // place rather than appearing, once its height is known.
      let arriving = self.controller == nil || self.chromeHidden || self.barDown
      guard let controller = self.install(), let container = self.container,
        let host = container.superview
      else {
        invoke.reject("No native tab bar here (needs iOS 18 and a web view in a window).")
        return
      }
      if changed, #available(iOS 18.0, *) {
        controller.setTabs(self.makeTabs(), animated: false)
        self.markProminent(controller)
      }
      self.seatWebview()
      self.barDown = false
      container.isHidden = false
      container.alpha = 1
      if arriving { self.slideBar(hidden: false) } else { self.setBarHidden(false, animated: false) }
      // Up again means nothing is covering the page: a reload puts the bar
      // down first (`set_hidden`), and the glass buttons must not stay down
      // with it once the bar is back.
      self.covered = false
      for button in self.buttons.values { button.isHidden = false }
      for group in self.groups.values { group.isHidden = false }
      self.applyBar(animated: false)
      self.applyAppearance()
      self.tintTabBar()
      host.bringSubviewToFront(container)
      host.layoutIfNeeded()
      let bar = controller.tabBar
      let covered = host.bounds.height - bar.convert(bar.bounds, to: host).minY
      var answer: [String: Any] = ["height": Double(covered)]
      // Where the bar's glass actually runs, side to side, so a toast can
      // be exactly as wide. The bar itself spans the screen; its glass
      // (the tabs' platter and the add circle) is inset within it.
      if let span = self.glassSpan(bar, in: host) {
        answer["left"] = Double(span.minX)
        answer["width"] = Double(span.width)
      }
      invoke.resolve(answer)
    }
  }

  /// The union of the visible glass and buttons inside the tab bar, in the
  /// host's points: everything narrower than the bar itself, three levels
  /// down. Nil when nothing like that is found, and the page keeps its own
  /// inset.
  /// The tab bar's glass as it stands now, when the bar is up.
  private func barGlassSpan(in host: UIView) -> CGRect? {
    guard let controller = controller, container != nil, !chromeHidden, !barDown
    else { return nil }
    let bar = controller.tabBar
    bar.layoutIfNeeded()
    var span: CGRect?
    func walk(_ view: UIView, depth: Int) {
      for child in view.subviews where !child.isHidden && child.alpha > 0.01 {
        let frame = child.convert(child.bounds, to: host)
        let name = String(describing: type(of: child))
        let glassy = child is UIVisualEffectView || name.contains("Platter") || name.contains("Glass")
        if glassy, frame.width > 20, frame.width < bar.bounds.width - 1 {
          span = span.map { $0.union(frame) } ?? frame
        }
        if depth < 8 { walk(child, depth: depth + 1) }
      }
    }
    walk(bar, depth: 0)
    guard let found = span, found.width > host.bounds.width * 0.5 else { return nil }
    return found
  }

  private func glassSpan(_ bar: UIView, in host: UIView) -> CGRect? {
    var span: CGRect?
    func walk(_ view: UIView, depth: Int) {
      for child in view.subviews where !child.isHidden && child.alpha > 0.01 {
        let frame = child.convert(child.bounds, to: host)
        let glassy = child is UIVisualEffectView || child is UIControl
          || String(describing: type(of: child)).contains("Platter")
        if glassy, frame.width > 20, frame.width < bar.bounds.width - 1 {
          span = span.map { $0.union(frame) } ?? frame
        }
        if depth < 3 { walk(child, depth: depth + 1) }
      }
    }
    walk(bar, depth: 0)
    guard let found = span, found.width > host.bounds.width * 0.5 else { return nil }
    return found
  }

  @objc public func setSelected(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(SelectArgs.self) else {
      invoke.reject("setSelected needs an id.")
      return
    }
    DispatchQueue.main.async {
      if #available(iOS 18.0, *), let controller = self.controller,
        let tab = controller.tabs.first(where: { $0.identifier == args.id })
      {
        if controller.selectedTab !== tab { self.expandBar() }
        controller.selectedTab = tab
        self.seatWebview()
      } else {
        // A page from the drawer: it starts at its top, so the bar is whole.
        self.expandBar()
      }
      invoke.resolve()
    }
  }

  /// For what has to cover the whole screen — a sheet, the drawer — since the
  /// bar sits above the web view and would otherwise be drawn over it.
  @objc public func setHidden(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(HiddenArgs.self) else {
      invoke.reject("setHidden needs hidden.")
      return
    }
    DispatchQueue.main.async {
      self.covered = args.buttons ?? args.hidden
      // The quick chat's own buttons (`chat-…`) stand on the sheet that
      // covers the page, so a cover never takes them down.
      for (id, button) in self.buttons where !id.hasPrefix("chat-") && !id.hasPrefix("sheet-") {
        button.isHidden = self.covered
      }
      for group in self.groups.values { group.isHidden = self.covered }
      self.applyBar(animated: true)
      guard let container = self.container else {
        invoke.resolve()
        return
      }
      // The bar slides off the bottom edge and back up, rather than fading:
      // it leaves the way the drawer and sheets push it, and returns the
      // same way. From wherever it is, so a quick open and close reverses
      // mid-slide instead of jumping.
      guard args.hidden != self.barDown else {
        invoke.resolve()
        return
      }
      self.barDown = args.hidden
      container.alpha = 1
      self.slideBar(hidden: args.hidden)
      self.followBarWithToasts()
      invoke.resolve()
    }
  }

  /// The accent the selected tab and the add circle are drawn in, as `#rrggbb`.
  @objc public func setTint(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(TintArgs.self), let color = UIColor(hex: args.color)
    else {
      invoke.reject("setTint needs a #rrggbb color.")
      return
    }
    DispatchQueue.main.async {
      self.tint = color
      self.controller?.view.tintColor = color
      self.controller?.tabBar.tintColor = color
      invoke.resolve()
    }
  }

  // MARK: - Glass buttons over the page

  /// Puts a glass button over the web view at the frame the page measured
  /// for it, or moves one already there. The page calls it again as it
  /// scrolls, so the button stays on the line it was drawn into.
  @objc public func placeButton(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(ButtonArgs.self) else {
      invoke.reject("placeButton needs id, symbol, x, y and size.")
      return
    }
    if let items = args.items, !items.isEmpty {
      placeGroup(invoke, args, items)
      return
    }
    if let segments = args.segments, !segments.isEmpty {
      placeSegments(invoke, args, segments)
      return
    }
    DispatchQueue.main.async {
      guard let webview = self.webview, let host = self.host else {
        invoke.reject("The web view isn't in a window yet.")
        return
      }
      let fresh = self.buttons[args.id] == nil
      let button = self.buttons[args.id] ?? self.makeButton(id: args.id, symbol: args.symbol, in: host)
      // The same place can stand for another page's button (the ⋯, a +).
      if !args.symbol.isEmpty, button.accessibilityIdentifier != args.symbol {
        button.accessibilityIdentifier = args.symbol
        var config = button.configuration
        config?.image = UIImage(
          systemName: args.symbol,
          withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold))
        button.configuration = config
        if args.symbol == "plus" { button.accessibilityLabel = "New" }
      }
      // Words beside the glyph, in the glyph's weight.
      if let title = args.title, button.configuration?.title != title {
        var config = button.configuration
        var font = AttributeContainer()
        font.font = UIFont.systemFont(ofSize: 17, weight: .semibold)
        config?.attributedTitle = AttributedString(title, attributes: font)
        config?.imagePadding = 6
        button.configuration = config
        button.accessibilityValue = title
      }
      // A circle whatever the page measured: the slot's centre, and a square
      // of the size asked for around it.
      // A capsule instead, when the page gave it a width (a titled button).
      let side = CGFloat(args.size)
      let wide = CGFloat(args.width ?? args.size)
      let centre = webview.convert(
        CGPoint(x: args.x + Double(wide) / 2, y: args.y + args.size / 2), to: host)
      let target = CGRect(x: centre.x - wide / 2, y: centre.y - side / 2, width: wide, height: side)
      // Where it is on screen this moment, mid-ride or not.
      let shown = button.layer.presentation()?.frame ?? button.frame
      let wasShowing = !button.isHidden && button.superview != nil
      self.rides[args.id]?.stopAnimation(true)
      self.rides[args.id] = nil
      if let duration = args.duration, duration > 0.02 {
        // A ride: from `fromY` when the page says where it starts, else on
        // from wherever it is (a slide joining one already under way).
        if let fromY = args.fromY {
          let start = webview.convert(
            CGPoint(x: (args.fromX ?? args.x) + Double(wide) / 2, y: fromY + args.size / 2), to: host)
          button.frame = CGRect(x: start.x - wide / 2, y: start.y - side / 2, width: wide, height: side)
        } else {
          button.frame = shown
        }
        let c = (args.curve?.count ?? 0) >= 4 ? args.curve! : [0.32, 0.72, 0, 1]
        let ride = UIViewPropertyAnimator(
          duration: duration,
          controlPoint1: CGPoint(x: c[0], y: c[1]),
          controlPoint2: CGPoint(x: c[2], y: c[3])
        ) { button.frame = target }
        ride.addCompletion { [weak self] _ in self?.rides[args.id] = nil }
        self.rides[args.id] = ride
        ride.startAnimation()
      } else if wasShowing, args.visible != false, hypot(shown.midX - target.midX, shown.midY - target.midY) > 0.5,
        hypot(shown.midX - target.midX, shown.midY - target.midY) < 60
      {
        // A little off where a ride left it: eased the last bit, not snapped.
        button.frame = shown
        let settle = UIViewPropertyAnimator(duration: 0.18, curve: .easeOut) { button.frame = target }
        settle.addCompletion { [weak self] _ in self?.rides[args.id] = nil }
        self.rides[args.id] = settle
        settle.startAnimation()
      } else {
        button.frame = target
      }
      button.layer.cornerRadius = side / 2
      let prominent = args.prominent == true
      if prominent != self.prominentButtons.contains(args.id) {
        if prominent { self.prominentButtons.insert(args.id) } else { self.prominentButtons.remove(args.id) }
        self.glassButton(button, prominent: prominent)
      }
      button.isEnabled = args.disabled != true
      self.badge(button, args.badge)
      // A sheet's own head buttons (`sheet-…`) stand on the sheet that
      // covers the page, so a cover never takes them down.
      let onSheet = args.id.hasPrefix("chat-") || args.id.hasPrefix("sheet-")
      button.isHidden = (self.covered && !onSheet) || args.visible == false
      if let items = args.menu, !items.isEmpty {
        let id = args.id
        button.menu = UIMenu(children: items.map { item in
          UIAction(
            title: item.title,
            image: item.symbol.flatMap { UIImage(systemName: $0) },
            attributes: item.destructive == true ? .destructive : []
          ) { [weak self] _ in
            self?.trigger("button", data: ["id": id, "action": item.id])
          }
        })
        button.showsMenuAsPrimaryAction = true
      } else {
        button.menu = nil
        button.showsMenuAsPrimaryAction = false
      }
      // Under the tab bar's layer, so a sheet's own stepping-down covers both.
      self.stageAdd(button)
      if fresh, args.id.hasPrefix("dock-"), !button.isHidden { self.riseIn(button) }
      invoke.resolve()
    }
  }

  /// A count in a red capsule riding the button's top right corner, as on
  /// an app icon; nil or empty takes it off.
  private func badge(_ button: UIButton, _ value: String?) {
    let tag = 0x0BAD6E
    let existing = button.viewWithTag(tag) as? UILabel
    guard let value = value, !value.isEmpty else {
      if let existing = existing {
        existing.removeFromSuperview()
        button.accessibilityValue = nil
      }
      return
    }
    let label = existing ?? {
      let made = UILabel()
      made.tag = tag
      made.textColor = .white
      made.backgroundColor = .systemRed
      made.font = UIFont.monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
      made.textAlignment = .center
      made.layer.masksToBounds = true
      made.isUserInteractionEnabled = false
      button.clipsToBounds = false
      button.addSubview(made)
      return made
    }()
    label.text = value
    let height: CGFloat = 18
    let width = max(height, label.intrinsicContentSize.width + 10)
    label.frame = CGRect(
      x: button.bounds.width - width * 0.6, y: -height * 0.3, width: width, height: height)
    label.layer.cornerRadius = height / 2
    label.autoresizingMask = [.flexibleLeftMargin, .flexibleBottomMargin]
    button.bringSubviewToFront(label)
    button.accessibilityValue = "\(value) waiting"
  }

  @objc public func removeButton(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(ButtonIdArgs.self) else {
      invoke.reject("removeButton needs an id.")
      return
    }
    DispatchQueue.main.async {
      let gone: [UIView] = [
        self.buttons.removeValue(forKey: args.id) as UIView?, self.groups.removeValue(forKey: args.id),
      ].compactMap { $0 }
      for view in gone {
        // The selection toolbar sinks away as the tab bar comes back up.
        if args.id.hasPrefix("dock-"), !view.isHidden, view.window != nil {
          UIView.animate(
            withDuration: 0.24, delay: 0, options: [.curveEaseIn, .beginFromCurrentState]
          ) {
            view.transform = CGAffineTransform(translationX: 0, y: 90)
            view.alpha = 0
          } completion: { _ in
            view.removeFromSuperview()
          }
        } else {
          view.removeFromSuperview()
        }
      }
      invoke.resolve()
    }
  }

  /// The selection toolbar's glass rising into the tab bar's place as the
  /// bar sinks out of it.
  private func riseIn(_ view: UIView) {
    view.transform = CGAffineTransform(translationX: 0, y: 90)
    view.alpha = 0
    UIView.animate(
      withDuration: 0.5, delay: 0.04, usingSpringWithDamping: 0.84, initialSpringVelocity: 0,
      options: [.allowUserInteraction, .beginFromCurrentState]
    ) {
      view.transform = .identity
      view.alpha = 1
    }
  }

  /// Capsules of glass buttons over the page, by id: a head's tools.
  private var groups: [String: UIView] = [:]

  /// A capsule of buttons that belong together (the ledger's search and
  /// filters), drawn afresh whenever what it holds or where it sits changes,
  /// which the page only asks for when it does.
  /// The segment ids of each segmented control up (`placeSegments`), in order.
  private var segmentIds: [String: [String]] = [:]

  /// A switch of views on a page's head (the Dashboard's Wealth and
  /// Spending), drawn natively in the page's own style (`SegmentSwitch`) so
  /// it sits sharp above the header glass. Kept, not remade, while it is up,
  /// so a change the page makes slides its pill across as a tap would.
  private func placeSegments(_ invoke: Invoke, _ args: ButtonArgs, _ segments: [SegmentArg]) {
    DispatchQueue.main.async {
      guard let webview = self.webview, let host = self.host else {
        invoke.reject("The web view isn't in a window yet.")
        return
      }
      let ids = segments.map { $0.id }
      let control: SegmentSwitch
      let fresh: Bool
      if let existing = self.groups[args.id] as? SegmentSwitch {
        control = existing
        fresh = false
      } else {
        self.groups.removeValue(forKey: args.id)?.removeFromSuperview()
        control = SegmentSwitch(clear: self.clearGlass)
        let id = args.id
        control.picked = { [weak self] place in
          guard let self = self, let ids = self.segmentIds[id], place < ids.count else { return }
          self.trigger("button", data: ["id": id, "action": ids[place]])
        }
        // Under the tab bar's layer, as the glass buttons are.
        self.stageAdd(control)
        self.groups[args.id] = control
        fresh = true
      }
      self.segmentIds[args.id] = ids
      control.setTitles(segments.map { $0.title })
      if let look = args.look { control.apply(look) }
      let origin = webview.convert(CGPoint(x: args.x, y: args.y), to: host)
      // By bounds and centre, which hold while it is sliding in or out.
      let size = CGSize(
        width: CGFloat(args.width ?? args.size * Double(segments.count)), height: CGFloat(args.size))
      control.bounds = CGRect(origin: .zero, size: size)
      control.center = CGPoint(x: origin.x + size.width / 2, y: origin.y + size.height / 2)
      if let selected = args.selected, let place = ids.firstIndex(of: selected) {
        control.select(place, animated: !fresh && !control.isHidden)
      }
      // Asked down (the drawer opening) it slides off to the right with the
      // page and fades, and comes back the same way, rather than blinking.
      let hide = self.covered || args.visible == false
      let showing = !control.isHidden && control.alpha > 0.01
      if fresh || self.covered {
        control.layer.removeAllAnimations()
        control.alpha = 1
        control.transform = .identity
        control.isHidden = hide
      } else if hide && showing {
        UIView.animate(
          withDuration: 0.24, delay: 0, options: [.curveEaseIn, .beginFromCurrentState]
        ) {
          control.alpha = 0
          control.transform = CGAffineTransform(translationX: 48, y: 0)
        } completion: { done in
          if done, control.alpha < 0.01 {
            control.isHidden = true
            control.transform = .identity
          }
        }
      } else if !hide && !showing {
        control.isHidden = false
        control.alpha = 0
        control.transform = CGAffineTransform(translationX: 48, y: 0)
        UIView.animate(
          withDuration: 0.42, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0,
          options: [.allowUserInteraction, .beginFromCurrentState]
        ) {
          control.alpha = 1
          control.transform = .identity
        }
      }
      invoke.resolve()
    }
  }

  private func placeGroup(_ invoke: Invoke, _ args: ButtonArgs, _ items: [GroupItemArg]) {
    DispatchQueue.main.async {
      guard let webview = self.webview, let host = self.host else {
        invoke.reject("The web view isn't in a window yet.")
        return
      }
      let fresh = self.groups[args.id] == nil
      self.groups.removeValue(forKey: args.id)?.removeFromSuperview()
      let height = CGFloat(args.size)
      let width = CGFloat(args.width ?? args.size * Double(items.count))
      let origin = webview.convert(CGPoint(x: args.x, y: args.y), to: host)
      let capsule: UIVisualEffectView
      if #available(iOS 26.0, *) {
        let glass = UIGlassEffect(style: self.clearGlass ? .clear : .regular)
        glass.isInteractive = true
        capsule = UIVisualEffectView(effect: glass)
      } else {
        capsule = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
        capsule.clipsToBounds = true
      }
      capsule.frame = CGRect(x: origin.x, y: origin.y, width: width, height: height)
      capsule.layer.cornerRadius = height / 2
      capsule.layer.cornerCurve = .continuous
      let row = UIStackView(frame: capsule.bounds.insetBy(dx: 2, dy: 2))
      row.axis = .horizontal
      row.distribution = .fillEqually
      row.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      capsule.contentView.addSubview(row)
      let id = args.id
      for item in items {
        let image = UIImage(
          systemName: item.symbol,
          withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold))
        var config: UIButton.Configuration = item.on == true ? .filled() : .plain()
        config.image = image
        config.cornerStyle = .capsule
        config.contentInsets = .zero
        if item.on == true {
          config.baseBackgroundColor = self.tint
          config.baseForegroundColor = .white
        }
        let button = UIButton(configuration: config)
        button.tintColor = self.tint
        button.accessibilityLabel = item.id
        button.addAction(
          UIAction { [weak self] _ in self?.trigger("button", data: ["id": id, "action": item.id]) },
          for: .touchUpInside)
        row.addArrangedSubview(button)
      }
      capsule.isHidden = self.covered || args.visible == false
      self.stageAdd(capsule)
      self.groups[args.id] = capsule
      if fresh, args.id.hasPrefix("dock-"), !capsule.isHidden { self.riseIn(capsule) }
      invoke.resolve()
    }
  }

  // MARK: - Glass fields

  /// Fields the page has asked for, by id, and what it last said of each.
  private var fields: [String: GlassField] = [:]
  private var fieldArgs: [String: FieldArgs] = [:]
  /// How much of the bottom of the web view the keyboard covers now.
  private var keyboardCover: CGFloat = 0

  /// Where a field stands: the page's frame across; down, at its `y`, or on
  /// the keyboard (or `bottom` above the foot of the screen when it is down),
  /// as tall as its text, growing upward.
  private func fieldFrame(_ args: FieldArgs, _ field: GlassField, host: UIView, webview: UIView) -> CGRect {
    let width = CGFloat(args.width)
    let height = field.wantedHeight(width: width)
    let origin = webview.convert(CGPoint(x: args.x, y: args.y ?? 0), to: host)
    if let bottom = args.bottom {
      let foot = host.bounds.height - max(CGFloat(bottom), keyboardCover + CGFloat(args.lift ?? 8))
      return CGRect(x: origin.x, y: foot - height, width: width, height: height)
    }
    return CGRect(x: origin.x, y: origin.y, width: width, height: height)
  }

  private func makeField(_ id: String, in host: UIView) -> GlassField {
    let field = GlassField(clear: clearGlass)
    field.report = { [weak self] kind, data in
      guard let self = self else { return }
      if kind == "resize" {
        self.refitField(id)
        return
      }
      var payload = data
      payload["id"] = id
      payload["kind"] = kind
      self.trigger("field", data: payload)
    }
    // Under the tab bar, as the glass buttons are; over the page.
    stageAdd(field)
    fields[id] = field
    return field
  }

  /// A field whose text has grown or shrunk a line: it stands taller or
  /// shorter on the same foot, and the page hears how tall, to keep its
  /// conversation clear of it.
  private func refitField(_ id: String) {
    guard let field = fields[id], let args = fieldArgs[id], let webview = webview,
      let host = host
    else { return }
    let target = fieldFrame(args, field, host: host, webview: webview)
    guard abs(target.height - field.frame.height) > 0.5 else { return }
    UIView.animate(
      withDuration: 0.22, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut]
    ) {
      field.frame = target
      field.layoutIfNeeded()
    }
    trigger("field", data: ["id": id, "kind": "height", "height": Double(target.height)])
  }

  /// Puts a glass field over the page, or updates the one there.
  @objc public func placeField(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(FieldArgs.self) else {
      invoke.reject("placeField needs id, x, width and height.")
      return
    }
    DispatchQueue.main.async {
      guard let webview = self.webview, let host = self.host else {
        invoke.reject("The web view isn't in a window yet.")
        return
      }
      let fresh = self.fields[args.id] == nil
      let field = self.fields[args.id] ?? self.makeField(args.id, in: host)
      let wasHeight = field.frame.height
      self.fieldArgs[args.id] = args
      field.accent = self.tint
      field.apply(args)
      let hidden = args.visible == false
      let target = self.fieldFrame(args, field, host: host, webview: webview)
      if fresh {
        if let fx = args.fromX, let fy = args.fromY, let fw = args.fromWidth, let fh = args.fromHeight {
          // Grows out of the button it was opened from: the button's glass
          // stretching into a field.
          let from = webview.convert(CGRect(x: fx, y: fy, width: fw, height: fh), to: host)
          field.frame = from
          field.layoutIfNeeded()
          field.alpha = 0.4
          UIView.animate(
            withDuration: 0.5, delay: 0, usingSpringWithDamping: 0.8, initialSpringVelocity: 0,
            options: [.allowUserInteraction]
          ) {
            field.frame = target
            field.alpha = 1
            field.layoutIfNeeded()
          }
        } else {
          field.frame = target
          field.layoutIfNeeded()
          field.alpha = 0
          field.transform = CGAffineTransform(translationX: 0, y: 10).scaledBy(x: 0.97, y: 0.97)
          UIView.animate(
            withDuration: 0.42, delay: 0, usingSpringWithDamping: 0.86, initialSpringVelocity: 0,
            options: [.allowUserInteraction]
          ) {
            field.alpha = 1
            field.transform = .identity
          }
        }
        field.isHidden = hidden
      } else {
        if field.isHidden != hidden {
          field.isHidden = hidden
          if !hidden {
            field.alpha = 0
            UIView.animate(withDuration: 0.2) { field.alpha = 1 }
          }
        }
        if field.frame != target {
          UIView.animate(
            withDuration: 0.25, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut]
          ) {
            field.frame = target
            field.layoutIfNeeded()
          }
        }
      }
      if hidden, field.text.isFirstResponder { field.text.resignFirstResponder() }
      if args.focus == true, !hidden, !field.text.isFirstResponder { field.text.becomeFirstResponder() }
      if abs(target.height - wasHeight) > 0.5 {
        self.trigger("field", data: ["id": args.id, "kind": "height", "height": Double(target.height)])
      }
      self.raiseToasts(in: host)
      invoke.resolve()
    }
  }

  /// Gives a field the keyboard, or takes it away.
  @objc public func focusField(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(FieldFocusArgs.self) else {
      invoke.reject("focusField needs id and focus.")
      return
    }
    DispatchQueue.main.async {
      if let field = self.fields[args.id] {
        if args.focus { field.text.becomeFirstResponder() } else { field.text.resignFirstResponder() }
      }
      invoke.resolve()
    }
  }

  /// Takes a field down: back into the button it came from, given its frame,
  /// or faded out.
  @objc public func removeField(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(FieldIdArgs.self) else {
      invoke.reject("removeField needs an id.")
      return
    }
    DispatchQueue.main.async {
      self.fieldArgs.removeValue(forKey: args.id)
      guard let field = self.fields.removeValue(forKey: args.id) else {
        invoke.resolve()
        return
      }
      if field.text.isFirstResponder { field.text.resignFirstResponder() }
      field.report = nil
      field.isUserInteractionEnabled = false
      if let webview = self.webview, let host = self.host, let tx = args.toX, let ty = args.toY,
        let tw = args.toWidth, let th = args.toHeight
      {
        let to = webview.convert(CGRect(x: tx, y: ty, width: tw, height: th), to: host)
        UIView.animate(
          withDuration: 0.36, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0,
          options: [.beginFromCurrentState]
        ) {
          field.frame = to
          field.alpha = 0
          field.layoutIfNeeded()
        } completion: { _ in field.removeFromSuperview() }
      } else {
        UIView.animate(withDuration: 0.18, delay: 0, options: [.beginFromCurrentState]) {
          field.alpha = 0
        } completion: { _ in field.removeFromSuperview() }
      }
      invoke.resolve()
    }
  }

  // MARK: - Toasts

  private var toasts: [GlassToast] = []
  private var toastLayout: ToastsArgs?

  /// Toasts on top of everything: the tab bar, the glass, the fields.
  private func raiseToasts(in host: UIView) {
    for toast in toasts { host.bringSubviewToFront(toast) }
  }

  /// The page's toasts, all of them, drawn as Liquid Glass capsules stacked
  /// up from `bottom`: new ones rise in, gone ones fall away, the rest move
  /// to make room. A tap on a toast's button is told back as `toast`.
  @objc public func setToasts(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(ToastsArgs.self) else {
      invoke.reject("setToasts needs toasts and bottom.")
      return
    }
    DispatchQueue.main.async {
      guard let webview = self.webview, let host = self.host else {
        invoke.resolve()
        return
      }
      self.toastLayout = args
      let wanted = Set(args.toasts.map { $0.id })
      for gone in self.toasts where !wanted.contains(gone.id) {
        gone.isUserInteractionEnabled = false
        UIView.animate(
          withDuration: 0.24, delay: 0, options: [.beginFromCurrentState, .curveEaseIn]
        ) {
          gone.alpha = 0
          gone.transform = CGAffineTransform(translationX: 0, y: 8).scaledBy(x: 0.96, y: 0.96)
        } completion: { _ in gone.removeFromSuperview() }
      }
      var next: [GlassToast] = []
      var fresh: Set<String> = []
      for arg in args.toasts {
        if let have = self.toasts.first(where: { $0.id == arg.id }) {
          if have.arg != arg { have.update(arg) }
          next.append(have)
        } else {
          // Regular glass always, whatever the Settings choice: a toast is
          // read over anything, and clear glass lets the page show through.
          let toast = GlassToast(arg, clear: false)
          toast.tapped = { [weak self] id in self?.trigger("toast", data: ["id": id]) }
          host.addSubview(toast)
          next.append(toast)
          fresh.insert(arg.id)
        }
      }
      self.toasts = next
      let frames = self.toastFrames(args, in: host)
      for toast in next {
        guard let frame = frames[toast.id] else { continue }
        host.bringSubviewToFront(toast)
        if fresh.contains(toast.id) {
          toast.transform = .identity
          toast.frame = frame
          toast.layoutIfNeeded()
          toast.alpha = 0
          toast.transform = CGAffineTransform(translationX: 0, y: 20).scaledBy(x: 0.94, y: 0.94)
          UIView.animate(
            withDuration: 0.5, delay: 0, usingSpringWithDamping: 0.78, initialSpringVelocity: 0,
            options: [.allowUserInteraction]
          ) {
            toast.alpha = 1
            toast.transform = .identity
          }
        } else {
          UIView.animate(
            withDuration: 0.4, delay: 0, usingSpringWithDamping: 0.86, initialSpringVelocity: 0,
            options: [.beginFromCurrentState, .allowUserInteraction]
          ) {
            toast.bounds = CGRect(origin: .zero, size: frame.size)
            toast.center = CGPoint(x: frame.midX, y: frame.midY)
            toast.layoutIfNeeded()
          }
        }
      }
      invoke.resolve()
    }
  }

  /// The width the toasts take: the whole tab bar's glass, as last seen
  /// whole (a shrunk bar is only a pill), else the page's figure.
  private var toastSpan: CGRect?

  /// Where each toast stands: stacked up from just above whatever is at the
  /// bottom of the screen now, the tab bar's glass or the accessory over it,
  /// whole or shrunk, so they ride down and up with the bar as the page
  /// scrolls. The page's `bottom` stands when the bar is down.
  private func toastFrames(_ args: ToastsArgs, in host: UIView) -> [String: CGRect] {
    var width = CGFloat(args.width ?? Double(host.bounds.width - 24))
    var left = CGFloat(args.left ?? 12)
    if let span = barGlassSpan(in: host), span.width > host.bounds.width * 0.6 { toastSpan = span }
    if let span = toastSpan {
      left = span.minX
      width = span.width
    }
    var foot = host.bounds.height - CGFloat(args.bottom)
    if let top = chromeTop(in: host) { foot = top - 10 }
    var frames: [String: CGRect] = [:]
    for toast in toasts.reversed() {
      let h = toast.height(for: width)
      frames[toast.id] = CGRect(x: left, y: foot - h, width: width, height: h)
      foot -= h + 8
    }
    return frames
  }

  /// The top of the bar's glass, or of the accessory when it stands higher,
  /// as they are laid out now. Nil while the bar is down.
  private func chromeTop(in host: UIView) -> CGFloat? {
    guard let controller = controller, !chromeHidden, !barDown else { return nil }
    controller.view.layoutIfNeeded()
    var top = barGlassSpan(in: host)?.minY
    if let accessory = accessorySwitch, accessory.window != nil, accessory.bounds.height > 1 {
      let y = accessory.convert(accessory.bounds, to: host).minY
      top = min(top ?? y, y)
    }
    return top
  }

  /// The toasts moved to where the bar now has them stand, after the bar
  /// shrinks or grows back (followed through the page's scrolling).
  private var toastsQueued = false
  private func followBarWithToasts() {
    guard !toasts.isEmpty, !toastsQueued else { return }
    toastsQueued = true
    DispatchQueue.main.async {
      self.toastsQueued = false
      guard let args = self.toastLayout, let host = self.host else { return }
      let frames = self.toastFrames(args, in: host)
      for toast in self.toasts {
        guard let frame = frames[toast.id], abs(toast.center.y - frame.midY) > 0.5 else { continue }
        UIView.animate(
          withDuration: 0.4, delay: 0, usingSpringWithDamping: 0.86, initialSpringVelocity: 0,
          options: [.beginFromCurrentState, .allowUserInteraction]
        ) {
          toast.bounds = CGRect(origin: .zero, size: frame.size)
          toast.center = CGPoint(x: frame.midX, y: frame.midY)
        }
      }
    }
  }

  private var paneWatch: NSKeyValueObservation?

  // MARK: - The glass bar behind a pinned head

  /// Puts up, moves or takes down the bar behind the page's pinned head,
  /// which comes in once the page has scrolled under the head and goes again
  /// at the top, as a navigation bar does: a soft blur fading out under the
  /// head, as Settings has, or a slab of Liquid Glass (`style`). It is laid over
  /// the web view, so the head's title is drawn on it from a picture the
  /// page takes of its own (`title`); the page hides its own while the bar
  /// is up. The glass buttons stay above it.
  @objc public func setBar(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(BarArgs.self) else {
      invoke.reject("setBar needs shown.")
      return
    }
    DispatchQueue.main.async {
      guard let webview = self.webview, let host = self.host else {
        invoke.resolve()
        return
      }
      if let tint = args.tint { self.barTint = tint.isEmpty ? nil : UIColor(rgba: tint) }
      if let style = args.style { self.barStyle = style }
      if let radius = args.radius { self.barRadius = CGFloat(max(0, radius)) }
      if let fade = args.fade { self.barFade = CGFloat(max(0, fade)) }
      if let blur = args.blur { self.barBlur = blur }
      if self.bar == nil { _ = self.makeBar(in: host, over: webview) }
      if let bottom = args.bottom {
        self.barEdge = max(0, webview.convert(CGPoint(x: 0, y: bottom), to: host).y)
      }
      let restyled = args.tint != nil || args.style != nil || args.blur != nil
      if args.bottom != nil || args.radius != nil || args.fade != nil || restyled {
        self.layoutBar(in: host)
      }
      // A change of look while the bar is up shows at once.
      if restyled, self.barUp, let bar = self.bar {
        bar.effect = self.barEffect()
        self.barWash?.alpha = self.washed ? 1 : 0
      }
      if let title = args.title {
        self.setBarTitle(title, args, webview: webview, host: host)
      }
      self.barWanted = args.shown
      self.applyBar(animated: args.animated != false)
      invoke.resolve()
    }
  }

  private func makeBar(in host: UIView, over webview: UIView) -> UIVisualEffectView {
    let clip = UIView()
    clip.isUserInteractionEnabled = false
    clip.clipsToBounds = true
    clip.backgroundColor = .clear
    clip.layer.cornerCurve = .continuous
    clip.autoresizingMask = [.flexibleWidth]
    // Over the page, under every glass button and the tab bar.
    if let stage = stage {
      stage.insertSubview(clip, at: 0)
    } else if webview.superview === host {
      host.insertSubview(clip, aboveSubview: webview)
    } else {
      host.addSubview(clip)
    }
    self.barClip = clip
    let bar = UIVisualEffectView(effect: nil)
    bar.isUserInteractionEnabled = false
    bar.isHidden = true
    bar.layer.cornerCurve = .continuous
    clip.addSubview(bar)
    let wash = GradientView()
    wash.isUserInteractionEnabled = false
    wash.isHidden = true
    wash.alpha = 0
    wash.autoresizingMask = [.flexibleWidth]
    (clip.superview ?? host).insertSubview(wash, aboveSubview: clip)
    self.barWash = wash
    let title = UIImageView()
    title.isUserInteractionEnabled = false
    title.isHidden = true
    title.contentMode = .scaleToFill
    (wash.superview ?? host).insertSubview(title, aboveSubview: wash)
    self.bar = bar
    self.barTitle = title
    return bar
  }

  private func setBarTitle(_ base64: String, _ args: BarArgs, webview: UIView, host: UIView) {
    guard let view = barTitle else { return }
    guard !base64.isEmpty, let data = Data(base64Encoded: base64),
      let image = UIImage(data: data, scale: CGFloat(args.scale ?? Double(webview.traitCollection.displayScale)))
    else {
      view.image = nil
      view.isHidden = true
      return
    }
    view.image = image
    // A new title while the bar is already up goes straight on it.
    view.isHidden = !barUp
    let origin = webview.convert(CGPoint(x: args.titleX ?? 0, y: args.titleY ?? 0), to: host)
    view.frame = CGRect(
      x: origin.x, y: origin.y,
      width: CGFloat(args.titleWidth ?? Double(image.size.width)),
      height: CGFloat(args.titleHeight ?? Double(image.size.height)))
  }

  private var soft: Bool { barStyle == "soft" }
  /// Whether the soft bar has a wash to show.
  private var washed: Bool { soft && barTint != nil }

  /// Lays the bar out down to the head's foot: the glass slab exactly
  /// there, its corners as asked; the soft bar solid to there and fading
  /// out over `barFade` under it, its wash fading with it.
  private func layoutBar(in host: UIView) {
    guard let bar = bar, let clip = barClip, let wash = barWash else { return }
    let corner = soft ? 0 : barRadius
    let height = barEdge + (soft ? barFade : 0)
    // A rounded slab is taller than it shows by its rounding, which sits
    // above the screen's top edge: only its lower corners are seen.
    clip.frame = CGRect(x: 0, y: -corner, width: host.bounds.width, height: height + corner)
    clip.layer.cornerRadius = corner
    // Only a rounded slab needs cutting to shape; square, the glass is left
    // whole, since cropping it takes the rim and the bend of light at its
    // edges, which are what make it read as glass.
    clip.clipsToBounds = corner > 0
    // The glass runs `bleed` past the top of the screen and its sides, so
    // its rim shows only along the foot, where it meets the page. The soft
    // bar is a plain blur with no rim, and fades by its own mask.
    let bleed: CGFloat = soft ? 0 : 40
    bar.frame = CGRect(
      x: -bleed, y: -bleed, width: clip.bounds.width + bleed * 2, height: clip.bounds.height + bleed)
    wash.frame = CGRect(x: 0, y: 0, width: host.bounds.width, height: height)
    guard soft, height > 0 else {
      bar.mask = nil
      return
    }
    let solid = NSNumber(value: Double(barEdge / height))
    let mask = (bar.mask as? GradientView) ?? GradientView()
    mask.frame = bar.bounds
    mask.gradient.colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor]
    mask.gradient.locations = [0, solid, 1]
    bar.mask = mask
    let tint = barTint ?? .clear
    let alpha = tint.cgColor.alpha
    wash.gradient.colors = [
      tint.cgColor, tint.withAlphaComponent(alpha * 0.85).cgColor, tint.withAlphaComponent(0).cgColor,
    ]
    wash.gradient.locations = [0, solid, 1]
  }

  /// What the bar is made of: on the soft bar, a blur (its wash is a view
  /// of its own); otherwise Liquid Glass, tinted only if the page asks.
  private func barEffect() -> UIVisualEffect? {
    if !soft {
      if #available(iOS 26.0, *) {
        let glass = UIGlassEffect(style: barStyle == "clear" ? .clear : .regular)
        glass.tintColor = barTint
        return glass
      }
    }
    switch barBlur {
    case "none": return nil
    case "thin": return UIBlurEffect(style: .systemThinMaterial)
    case "regular": return UIBlurEffect(style: .systemMaterial)
    case "chrome": return UIBlurEffect(style: .systemChromeMaterial)
    default: return UIBlurEffect(style: .systemUltraThinMaterial)
    }
  }

  /// Brings the bar in or out to match what the page wants, unless a sheet
  /// or the drawer has the screen. The glass materialises coming in, the
  /// way UIKit brings Liquid Glass in, but fades going out: taking the
  /// effect away flared the glass bright on its way. The title is up for
  /// the whole of it, over the page's own, which is the same picture.
  private func applyBar(animated: Bool) {
    guard let bar = bar, let clip = barClip, let wash = barWash, let title = barTitle else { return }
    let up = barWanted && !covered
    guard up != barUp else { return }
    barUp = up
    barTurn += 1
    let turn = barTurn
    if up {
      bar.isHidden = false
      wash.isHidden = false
      title.isHidden = title.image == nil
      title.layer.removeAllAnimations()
      title.alpha = 1
      let effect = barEffect()
      let washAlpha: CGFloat = washed ? 1 : 0
      // Caught on its way out: back from where the fade had got to.
      let fading = clip.alpha < 1
      if animated || fading {
        UIView.animate(withDuration: fading ? 0.2 : 0.32, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
          bar.effect = effect
          wash.alpha = washAlpha
          clip.alpha = 1
        }
      } else {
        UIView.performWithoutAnimation {
          bar.effect = effect
          wash.alpha = washAlpha
          clip.alpha = 1
        }
      }
    } else {
      // Faded rather than dematerialised, the title with it (the page's own
      // is back under it, the same picture), and only then taken off. Even
      // the bar sent down at once, for a page about to move, fades: briefly,
      // so it isn't a flash.
      let gone = { [weak self] in
        guard let self = self, self.barTurn == turn else { return }
        bar.isHidden = true
        wash.isHidden = true
        title.isHidden = true
        UIView.performWithoutAnimation {
          bar.effect = nil
          clip.alpha = 1
          title.alpha = 1
        }
      }
      UIView.animate(
        withDuration: animated ? 0.24 : 0.12, delay: 0, options: [.beginFromCurrentState, .curveEaseOut],
        animations: {
          clip.alpha = 0
          wash.alpha = 0
          title.alpha = 0
        }
      ) { _ in gone() }
    }
  }

  /// The last word before something that cannot be taken back, as UIKit's
  /// own alert: Liquid Glass on iOS 26, presented above everything, the tab
  /// bar and the glass buttons included, which the page's own dialog could
  /// only ever be drawn under. Resolves with whether the action was chosen.
  @objc public func confirm(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(ConfirmArgs.self) else {
      invoke.reject("confirm needs a title and a confirmLabel.")
      return
    }
    DispatchQueue.main.async {
      guard var top = self.manager.viewController else {
        invoke.reject("There is nothing to present the alert from.")
        return
      }
      while let shown = top.presentedViewController, !shown.isBeingDismissed { top = shown }
      let message = args.message?.trimmingCharacters(in: .whitespacesAndNewlines)
      let alert = UIAlertController(
        title: args.title,
        message: message?.isEmpty == false ? message : nil,
        preferredStyle: .alert)
      let answer: (Bool) -> Void = { confirmed in
        let reply: [String: Any] = ["confirmed": confirmed]
        invoke.resolve(reply)
      }
      alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in answer(false) })
      let go = UIAlertAction(
        title: args.confirmLabel,
        style: args.destructive == true ? .destructive : .default
      ) { _ in answer(true) }
      alert.addAction(go)
      // A delete is never the default: Return should not fire it.
      if args.destructive != true { alert.preferredAction = go }
      top.present(alert, animated: true)
    }
  }

  /// The day as `YYYY-MM-DD` on the phone's own calendar, both ways.
  private static let isoDay: DateFormatter = {
    let format = DateFormatter()
    format.calendar = Calendar(identifier: .gregorian)
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = .current
    format.dateFormat = "yyyy-MM-dd"
    return format
  }()

  /// A date field's calendar, drawn by UIKit: the system's inline calendar
  /// in a glass popover pointing at the field. Resolves with the day picked,
  /// or with none when it was tapped away.
  @objc public func pickDate(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(PickDateArgs.self) else {
      invoke.reject("pickDate needs the field's frame.")
      return
    }
    DispatchQueue.main.async {
      guard let webview = self.webview, var top = self.manager.viewController else {
        invoke.reject("There is nothing to present the calendar from.")
        return
      }
      while let shown = top.presentedViewController, !shown.isBeingDismissed { top = shown }
      let popover = DatePopover()
      popover.loadViewIfNeeded()
      if let value = args.value, let date = NativeTabsPlugin.isoDay.date(from: value) {
        popover.picker.date = date
      }
      if let max = args.max, let date = NativeTabsPlugin.isoDay.date(from: max) {
        popover.picker.maximumDate = date
      }
      popover.finish = { date in
        var reply: [String: Any] = [:]
        if let date = date { reply["value"] = NativeTabsPlugin.isoDay.string(from: date) }
        invoke.resolve(reply)
      }
      popover.modalPresentationStyle = .popover
      if let place = popover.popoverPresentationController {
        place.sourceView = webview
        place.sourceRect = CGRect(x: args.x, y: args.y, width: args.width, height: args.height)
        place.permittedArrowDirections = [.up, .down]
        place.delegate = popover
      }
      top.present(popover, animated: true)
    }
  }

  /// The paperclip's choices (`AttachPicker`): held while it is up.
  private var attaching: AttachPicker?

  /// Take a photo, pick from Photos, or choose a file; answers with the
  /// paths of what was picked (none when cancelled).
  @objc public func pickAttachments(_ invoke: Invoke) {
    let args = try? invoke.parseArgs(PickAttachmentsArgs.self)
    DispatchQueue.main.async {
      guard let webview = self.webview, var top = self.manager.viewController else {
        invoke.reject("There is nothing to present the picker from.")
        return
      }
      while let shown = top.presentedViewController, !shown.isBeingDismissed { top = shown }
      // Straight to a picker, the keyboard goes with it; for the choice
      // sheet it stays, since a sheet laid out over a keyboard that is
      // falling is left hanging where the keyboard was.
      if args?.source != nil {
        webview.endEditing(true)
        for field in self.fields.values { field.endEditing(true) }
      }
      let picker = AttachPicker { [weak self] paths in
        self?.attaching = nil
        invoke.resolve(["paths": paths])
      }
      self.attaching = picker
      let anchor = CGRect(
        x: args?.x ?? Double(webview.bounds.midX), y: args?.y ?? Double(webview.bounds.maxY - 80),
        width: args?.width ?? 1, height: args?.height ?? 1)
      picker.present(source: args?.source, from: top, anchor: anchor, in: webview)
    }
  }

  private var pickingContact: ContactPicker?

  /// One person from Contacts, through iOS's own picker. Needs no access:
  /// the app sees only the contact chosen. Answers `{}` when cancelled.
  @objc public func pickContact(_ invoke: Invoke) {
    DispatchQueue.main.async {
      guard let webview = self.webview, var top = self.manager.viewController else {
        invoke.reject("There is nothing to present the picker from.")
        return
      }
      while let shown = top.presentedViewController, !shown.isBeingDismissed { top = shown }
      webview.endEditing(true)
      for field in self.fields.values { field.endEditing(true) }
      let picker = ContactPicker { [weak self] contact in
        self?.pickingContact = nil
        var answer: [String: Any] = [:]
        if let contact = contact { answer["contact"] = contact }
        invoke.resolve(answer)
      }
      self.pickingContact = picker
      picker.present(from: top)
    }
  }

  /// Whether Contacts can be read, asking the first time when `request`.
  /// How notifications stand; with `request`, asks the first time.
  @objc public func notifyAccess(_ invoke: Invoke) {
    let args = try? invoke.parseArgs(ContactsAccessArgs.self)
    if args?.request == true {
      NotificationsBridge.request { status in invoke.resolve(["status": status]) }
    } else {
      NotificationsBridge.status { status in invoke.resolve(["status": status]) }
    }
  }

  /// flow's ready-made shortcuts, natively, with Apple's Shortcuts button.
  @objc public func showShortcuts(_ invoke: Invoke) {
    DispatchQueue.main.async {
      ShortcutsSheet.present(from: self.manager.viewController)
      invoke.resolve()
    }
  }

  /// The evening reminder: on at `hour:minute` every day, or off.
  @objc public func setReminder(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(ReminderArgs.self) else {
      invoke.reject("setReminder needs on, hour and minute.")
      return
    }
    NotificationsBridge.setReminder(on: args.on, hour: args.hour, minute: args.minute)
    invoke.resolve()
  }

  @objc public func contactsAccess(_ invoke: Invoke) {
    let args = try? invoke.parseArgs(ContactsAccessArgs.self)
    if args?.request == true {
      ContactsBridge.request { status in invoke.resolve(["status": status]) }
    } else {
      invoke.resolve(["status": ContactsBridge.status()])
    }
  }

  /// Contacts whose name holds what has been typed. Empty without access.
  @objc public func searchContacts(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(SearchContactsArgs.self) else {
      invoke.reject("searchContacts needs a query.")
      return
    }
    guard ContactsBridge.canRead() else {
      invoke.resolve(["contacts": [] as [Any], "status": ContactsBridge.status()])
      return
    }
    DispatchQueue.global(qos: .userInitiated).async {
      let found = ContactsBridge.search(args.query, limit: args.limit ?? 6)
      invoke.resolve(["contacts": found, "status": ContactsBridge.status()])
    }
  }

  /// The contacts with these ids as they are now, or with no ids, every
  /// contact's id and name (for matching the names already in the book).
  @objc public func getContacts(_ invoke: Invoke) {
    let ids = (try? invoke.parseArgs(GetContactsArgs.self))?.ids
    guard ContactsBridge.canRead() else {
      invoke.resolve(["contacts": [] as [Any], "status": ContactsBridge.status()])
      return
    }
    DispatchQueue.global(qos: .utility).async {
      let found = ids.map { ContactsBridge.fetch($0) } ?? ContactsBridge.all()
      invoke.resolve(["contacts": found, "status": ContactsBridge.status()])
    }
  }

  /// A light tap under the finger, for a long press that changed mode.
  @objc public func haptic(_ invoke: Invoke) {
    DispatchQueue.main.async {
      let generator = UIImpactFeedbackGenerator(style: .light)
      generator.prepare()
      generator.impactOccurred()
      invoke.resolve()
    }
  }

  private func makeButton(id: String, symbol: String, in host: UIView) -> UIButton {
    let button = UIButton(type: .system)
    let image = UIImage(
      systemName: symbol,
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold))
    if #available(iOS 26.0, *) {
      var config: UIButton.Configuration = clearGlass ? .clearGlass() : .glass()
      config.image = image
      config.cornerStyle = .capsule
      // No insets of its own: the frame decides the size, so it stays round.
      config.contentInsets = .zero
      button.configuration = config
    } else {
      var config = UIButton.Configuration.gray()
      config.image = image
      config.cornerStyle = .capsule
      button.configuration = config
    }
    button.tintColor = tint
    button.accessibilityIdentifier = symbol
    button.accessibilityLabel =
      id == "back" ? "Back" : id == "more" || id == "dock-more" ? "More" : id == "dock-done" ? "Clear selection" : id
    button.addAction(UIAction { [weak self] _ in self?.trigger("button", data: ["id": id]) }, for: .touchUpInside)
    stageAdd(button)
    buttons[id] = button
    return button
  }

  // MARK: - Minimizing on scroll

  /// The pane the finger last went down on. The page never scrolls the web
  /// view's own scroll view (it is held still, `holdPageStill`): its panes
  /// scroll inside it, and WebKit gives each one a scroll view of its own
  /// (`WKChildScrollView`) in the web view's tree. UIKit minimizes the tab
  /// bar by watching the page's content scroll view, so that is set to the
  /// pane under the finger as each touch starts, before it moves.
  private weak var trackedScroll: UIScrollView?
  private var scrollWatch: UIGestureRecognizer?

  private func watchScrolling(_ webview: WKWebView) {
    guard scrollWatch == nil else { return }
    // Never recognizes anything: it is only asked, at each touch-down,
    // whether it wants the touch (`shouldReceive`), and always says no, so
    // the page's own gestures are untouched.
    let watch = UIPanGestureRecognizer(target: nil, action: nil)
    watch.cancelsTouchesInView = false
    watch.delaysTouchesBegan = false
    watch.delaysTouchesEnded = false
    watch.delegate = self
    webview.addGestureRecognizer(watch)
    scrollWatch = watch
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    if gestureRecognizer === holdGesture, let view = gestureRecognizer.view {
      return onAdd(touch.location(in: view))
    }
    guard gestureRecognizer === scrollWatch else { return true }
    if let webview = webview {
      let point = touch.location(in: webview)
      if let pane = paneUnder(point, in: webview) { adopt(pane) }
    }
    return false
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
  ) -> Bool {
    gestureRecognizer === scrollWatch
  }

  /// The innermost scroll view under a point that scrolls up and down:
  /// a carousel that only scrolls sideways is passed over for the pane it
  /// sits in.
  private func paneUnder(_ point: CGPoint, in webview: WKWebView) -> UIScrollView? {
    var best: UIScrollView?
    var bestArea = CGFloat.greatestFiniteMagnitude
    var stack: [UIView] = webview.scrollView.subviews
    while let view = stack.popLast() {
      if view.isHidden || view.alpha < 0.01 { continue }
      if let scroll = view as? UIScrollView, scroll !== webview.scrollView,
        scroll.contentSize.height > scroll.bounds.height + 1
      {
        let frame = scroll.convert(scroll.bounds, to: webview)
        let area = frame.width * frame.height
        if frame.contains(point), area < bestArea {
          best = scroll
          bestArea = area
        }
      }
      stack.append(contentsOf: view.subviews)
    }
    return best
  }

  /// UIKit shrinks the bar by following the selected page's content scroll
  /// view, and only hears one inside that page: the web view sits there
  /// (`seatWebview`), so the pane under the finger is handed over as is.
  private func adopt(_ scroll: UIScrollView) {
    guard let controller = controller, let page = controller.selectedViewController,
      scroll.isDescendant(of: page.view)
    else { return }
    if page.contentScrollView(for: .bottom) !== scroll {
      page.setContentScrollView(scroll, for: .bottom)
      NSLog("[flow] tab bar follows pane %@ (content %.0f in %.0f)",
        String(describing: type(of: scroll)), scroll.contentSize.height, scroll.bounds.height)
    }
    trackedScroll = scroll
    paneWatch = scroll.observe(\.contentOffset, options: []) { [weak self] _, _ in
      self?.followBarWithToasts()
    }
  }

  /// The whole bar back, as at the top of a page: a new page starts there.
  /// UIKit has no call for it; asking it never to minimize, then to minimize
  /// on scroll again, brings the bar back out.
  private func expandBar() {
    guard #available(iOS 26.0, *), let controller = controller,
      controller.tabBarMinimizeBehavior != .never
    else { return }
    // The next touch hands the new page's pane over afresh.
    trackedScroll = nil
    controller.tabBarMinimizeBehavior = .never
    DispatchQueue.main.async {
      controller.tabBarMinimizeBehavior = .onScrollDown
    }
  }

  // MARK: - The bottom accessory

  /// The switch in the tab bar's bottom accessory (the Dashboard's Wealth
  /// and Spending): above the whole bar at the top of the page, inline
  /// beside the minimized bar once it has shrunk.
  private var accessorySwitch: AccessorySwitch?
  private var accessoryIds: [String] = []

  /// Puts the accessory up with these segments, or takes it down when there
  /// are none. Answers whether it is up, and how much taller than the bar
  /// alone the bottom of the screen it covers is.
  @objc public func setAccessory(_ invoke: Invoke) {
    let args = try? invoke.parseArgs(AccessoryArgs.self)
    DispatchQueue.main.async {
      guard #available(iOS 26.0, *), let controller = self.install(), let host = self.container?.superview
      else {
        invoke.resolve(["placed": false, "height": 0])
        return
      }
      let segments = args?.segments ?? []
      if segments.isEmpty {
        if controller.bottomAccessory != nil { controller.setBottomAccessory(nil, animated: true) }
        self.parkedAccessory = nil
        self.accessorySwitch = nil
        self.accessoryIds = []
        self.container?.accessory = nil
        invoke.resolve(["placed": false, "height": 0])
        return
      }
      let ids = segments.map { $0.id }
      let content: AccessorySwitch
      if let existing = self.accessorySwitch, controller.bottomAccessory != nil || self.parkedAccessory != nil {
        content = existing
      } else {
        content = AccessorySwitch()
        content.tintColor = self.tint
        content.addTarget(self, action: #selector(self.accessoryPicked(_:)), for: .valueChanged)
        self.accessorySwitch = content
        self.container?.accessory = content
        let accessory = UITabAccessory(contentView: content)
        if self.barDown {
          self.parkedAccessory = accessory
        } else {
          controller.setBottomAccessory(accessory, animated: true)
        }
      }
      if ids != self.accessoryIds || content.count != segments.count {
        content.setTitles(segments.map { $0.title })
        self.accessoryIds = ids
      }
      let place = args?.selected.flatMap { ids.firstIndex(of: $0) } ?? max(0, content.selectedIndex)
      content.select(place, animated: content.window != nil)
      controller.view.layoutIfNeeded()
      let bar = controller.tabBar
      let barTop = bar.convert(bar.bounds, to: host).minY
      var extra: CGFloat = 0
      if content.window != nil, content.bounds.height > 1 {
        let top = content.convert(content.bounds, to: host).minY
        if top < barTop { extra = barTop - top }
      }
      // Not laid out yet (it is still coming in): about what UIKit gives it.
      if extra < 1 { extra = 56 }
      invoke.resolve(["placed": true, "height": Double(extra)])
    }
  }

  @objc private func accessoryPicked(_ control: AccessorySwitch) {
    let place = control.selectedIndex
    guard place >= 0, place < accessoryIds.count else { return }
    UISelectionFeedbackGenerator().selectionChanged()
    trigger("accessory", data: ["action": accessoryIds[place]])
  }

  @objc public func setBadge(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(BadgeArgs.self) else {
      invoke.reject("setBadge needs an id.")
      return
    }
    DispatchQueue.main.async {
      if #available(iOS 18.0, *),
        let tab = self.controller?.tabs.first(where: { $0.identifier == args.id })
      {
        tab.badgeValue = args.value?.isEmpty == false ? args.value : nil
      }
      invoke.resolve()
    }
  }
}

extension UIColor {
  /// `#rrggbbaa`, or `#rrggbb` taken as opaque.
  convenience init?(rgba: String) {
    let digits = rgba.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    guard digits.count == 6 || digits.count == 8, let value = UInt64(digits, radix: 16) else { return nil }
    let full = digits.count == 6 ? (value << 8) | 0xff : value
    self.init(
      red: CGFloat((full >> 24) & 0xff) / 255,
      green: CGFloat((full >> 16) & 0xff) / 255,
      blue: CGFloat((full >> 8) & 0xff) / 255,
      alpha: CGFloat(full & 0xff) / 255)
  }

  convenience init?(hex: String) {
    let digits = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    guard digits.count == 6, let value = UInt32(digits, radix: 16) else { return nil }
    self.init(
      red: CGFloat((value >> 16) & 0xff) / 255,
      green: CGFloat((value >> 8) & 0xff) / 255,
      blue: CGFloat(value & 0xff) / 255,
      alpha: 1)
  }
}

@_cdecl("init_plugin_native_tabs")
func initPlugin() -> Plugin {
  return NativeTabsPlugin()
}

extension UIView {
  /// The view in this one's tree that has the keyboard, if any: a move to
  /// another superview drops it, so it is handed back after.
  var firstResponderDescendant: UIView? {
    if isFirstResponder { return self }
    for child in subviews {
      if let found = child.firstResponderDescendant { return found }
    }
    return nil
  }
}
