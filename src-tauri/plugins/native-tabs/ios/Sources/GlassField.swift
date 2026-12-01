import Tauri
import UIKit

/// One button at either end of a glass field (`place_field`): an SF Symbol,
/// lit (`on`), drawn as the filled accent disc (`prominent`, the send), or
/// greyed out (`disabled`).
struct FieldItemArg: Decodable, Equatable {
  let id: String
  let symbol: String
  let on: Bool?
  let prominent: Bool?
  let disabled: Bool?
  /// Given, the button opens this menu from itself instead of reporting a
  /// tap; a choice is reported as the action `id:choice`.
  let menu: [MenuItemArg]?
}

/// A field the page asks UIKit to draw in Liquid Glass, over the web view.
///
/// `x` and `width` place it across; down the screen it is either at `y`
/// (top-anchored, the ledger's search), or `bottom` points above the foot of
/// the screen when the keyboard is down and `lift` points above the keyboard
/// when it is up (the chat composers), so it rides the keyboard itself,
/// on the keyboard's own curve, rather than waiting for the page to move.
struct FieldArgs: Decodable {
  let id: String
  let x: Double
  let width: Double
  let y: Double?
  let bottom: Double?
  let lift: Double?
  /// The height with one line in it; it grows from there to `maxHeight`.
  let height: Double
  let maxHeight: Double?
  let radius: Double?
  let placeholder: String?
  /// Given, the text is set to this (the page clearing it after a send, or
  /// putting a question back). Left out, what is typed stays.
  let value: String?
  let multiline: Bool?
  /// `send` or `search`: the return key's label and what it does.
  let returnKey: String?
  /// A magnifying glass at the start, inside the field.
  let icon: String?
  let leading: [FieldItemArg]?
  let trailing: [FieldItemArg]?
  let enabled: Bool?
  let visible: Bool?
  /// Takes the keyboard as it goes up.
  let focus: Bool?
  /// Grows in from this frame (`fromX`, `fromY`, `fromWidth`, `fromHeight`):
  /// the search button it was opened from.
  let fromX: Double?
  let fromY: Double?
  let fromWidth: Double?
  let fromHeight: Double?
}

struct FieldIdArgs: Decodable {
  let id: String
  /// For `remove_field`: shrinks into this frame on the way out.
  let toX: Double?
  let toY: Double?
  let toWidth: Double?
  let toHeight: Double?
}

struct FieldFocusArgs: Decodable {
  let id: String
  let focus: Bool
}

/// A Liquid Glass field: a capsule of glass with buttons at either end and a
/// native text view between them. Everything typed is reported to the page,
/// which keeps its own (hidden) field in step, so its logic is unchanged.
final class GlassField: UIView, UITextViewDelegate {
  let glass: UIVisualEffectView
  let text = UITextView()
  private let placeholder = UILabel()
  private var icon: UIImageView?
  private var leading: [UIButton] = []
  private var trailing: [UIButton] = []
  private var leadingArgs: [FieldItemArg] = []
  private var trailingArgs: [FieldItemArg] = []
  var multiline = true
  var returnKind = "send"
  var oneLine: CGFloat = 44
  var maxHeight: CGFloat = 132
  var radius: CGFloat?
  /// Told of every change, by kind: `change`, `submit`, `focus`, `blur`,
  /// `height`, or `action` with the item's id.
  var report: ((String, JSObject) -> Void)?
  var accent: UIColor = GlassStyle.accent
  private var clear: Bool

  init(clear: Bool) {
    self.clear = clear
    if #available(iOS 26.0, *) {
      let effect = UIGlassEffect(style: clear ? .clear : .regular)
      effect.isInteractive = true
      glass = UIVisualEffectView(effect: effect)
    } else {
      glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
      glass.contentView.backgroundColor = GlassStyle.wash
    }
    super.init(frame: .zero)
    backgroundColor = .clear
    glass.layer.cornerCurve = .continuous
    glass.clipsToBounds = true
    addSubview(glass)
    layer.shadowColor = UIColor(red: 16 / 255, green: 24 / 255, blue: 48 / 255, alpha: 1).cgColor
    layer.shadowOpacity = 0.16
    layer.shadowRadius = 14
    layer.shadowOffset = CGSize(width: 0, height: 6)

    text.backgroundColor = .clear
    text.font = .systemFont(ofSize: 16)
    text.textColor = .label
    text.tintColor = GlassStyle.accent
    text.textContainer.lineFragmentPadding = 0
    text.isScrollEnabled = false
    text.delegate = self
    text.keyboardDismissMode = .none
    glass.contentView.addSubview(text)

    placeholder.font = .systemFont(ofSize: 16)
    placeholder.textColor = .placeholderText
    placeholder.isUserInteractionEnabled = false
    placeholder.lineBreakMode = .byTruncatingTail
    glass.contentView.addSubview(placeholder)

    // A tap anywhere on the glass that isn't a button puts the caret in.
    let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
    tap.cancelsTouchesInView = false
    glass.addGestureRecognizer(tap)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  @objc private func tapped() {
    if !text.isFirstResponder, text.isEditable { text.becomeFirstResponder() }
  }

  func setClear(_ clear: Bool) {
    guard clear != self.clear else { return }
    self.clear = clear
    if #available(iOS 26.0, *) {
      let effect = UIGlassEffect(style: clear ? .clear : .regular)
      effect.isInteractive = true
      glass.effect = effect
    }
  }

  func apply(_ args: FieldArgs) {
    multiline = args.multiline ?? true
    returnKind = args.returnKey ?? (multiline ? "send" : "search")
    oneLine = CGFloat(args.height)
    maxHeight = CGFloat(args.maxHeight ?? (multiline ? 132 : args.height))
    radius = args.radius.map { CGFloat($0) }
    let keyType: UIReturnKeyType = returnKind == "search" ? .search : returnKind == "done" ? .done : .send
    if text.returnKeyType != keyType {
      text.returnKeyType = keyType
      if text.isFirstResponder { text.reloadInputViews() }
    }
    text.enablesReturnKeyAutomatically = returnKind != "search"
    if let value = args.value, value != text.text {
      text.text = value
    }
    placeholder.text = args.placeholder
    let enabled = args.enabled ?? true
    text.isEditable = enabled
    if !enabled, text.isFirstResponder { text.resignFirstResponder() }
    setIcon(args.icon)
    let lead = args.leading ?? []
    let trail = args.trailing ?? []
    if lead != leadingArgs {
      leadingArgs = lead
      leading = rebuild(leading, lead)
    }
    if trail != trailingArgs {
      trailingArgs = trail
      trailing = rebuild(trailing, trail)
    }
    refreshPlaceholder()
    setNeedsLayout()
  }

  private func setIcon(_ name: String?) {
    guard let name = name, !name.isEmpty else {
      icon?.removeFromSuperview()
      icon = nil
      return
    }
    let view = icon ?? UIImageView()
    view.image = UIImage(
      systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold))
    view.tintColor = .secondaryLabel
    view.contentMode = .center
    if view.superview == nil { glass.contentView.addSubview(view) }
    icon = view
  }

  private func rebuild(_ old: [UIButton], _ items: [FieldItemArg]) -> [UIButton] {
    old.forEach { $0.removeFromSuperview() }
    return items.map { item in
      let image = UIImage(
        systemName: item.symbol,
        withConfiguration: UIImage.SymbolConfiguration(
          pointSize: item.prominent == true ? 15 : 17, weight: item.prominent == true ? .bold : .semibold))
      var config: UIButton.Configuration
      if item.prominent == true {
        config = .filled()
        config.baseBackgroundColor = accent
        config.baseForegroundColor = GlassStyle.onAccent
      } else {
        config = .plain()
        config.baseForegroundColor = item.on == true ? accent : .secondaryLabel
      }
      config.image = image
      config.cornerStyle = .capsule
      config.contentInsets = .zero
      let button = UIButton(configuration: config)
      button.isEnabled = item.disabled != true
      button.accessibilityLabel = item.id
      let id = item.id
      if let menu = item.menu, !menu.isEmpty {
        // A menu straight from the button, the keyboard left where it is.
        button.menu = UIMenu(children: menu.map { choice in
          UIAction(
            title: choice.title,
            image: choice.symbol.flatMap { UIImage(systemName: $0) }
          ) { [weak self] _ in self?.report?("action", ["action": "\(id):\(choice.id)"]) }
        })
        button.showsMenuAsPrimaryAction = true
      } else {
        button.addAction(
          UIAction { [weak self] _ in
            UISelectionFeedbackGenerator().selectionChanged()
            self?.report?("action", ["action": id])
          }, for: .touchUpInside)
      }
      glass.contentView.addSubview(button)
      return button
    }
  }

  private func refreshPlaceholder() {
    placeholder.isHidden = !(text.text ?? "").isEmpty
  }

  /// The height the text wants, between one line and `maxHeight`.
  func wantedHeight(width: CGFloat) -> CGFloat {
    guard multiline else { return oneLine }
    let inner = textWidth(for: width)
    // The insets are what centre one line in `oneLine`, so the fit counts them.
    let font = text.font ?? .systemFont(ofSize: 16)
    let vertical = max(0, (oneLine - ceil(font.lineHeight)) / 2)
    if text.textContainerInset.top != vertical {
      text.textContainerInset = UIEdgeInsets(top: vertical, left: 0, bottom: vertical, right: 0)
    }
    let fits = text.sizeThatFits(CGSize(width: inner, height: .greatestFiniteMagnitude)).height
    return min(max(oneLine, ceil(fits)), maxHeight)
  }

  private let pad: CGFloat = 4
  private let item: CGFloat = 36

  private func textWidth(for width: CGFloat) -> CGFloat {
    var used = pad * 2
    used += CGFloat(leading.count + trailing.count) * (item + 2)
    if icon != nil { used += 26 }
    used += (leading.isEmpty && icon == nil) ? 12 : 4
    used += trailing.isEmpty ? 12 : 4
    return max(40, width - used)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    glass.frame = bounds
    let corner = radius ?? min(oneLine / 2, 22)
    if #available(iOS 26.0, *) {
      // UIKit's own corners, which the glass keeps through the morph into
      // the paperclip's menu and back. A layer radius was dropped while the
      // morph rebuilt the glass, and came back square for a second.
      glass.cornerConfiguration = .corners(radius: .fixed(corner))
    } else {
      glass.layer.cornerRadius = corner
    }
    layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: corner).cgPath
    let h = bounds.height
    // Buttons sit at the foot, where the last line is, as Messages has them.
    let buttonY = h - pad - item - (oneLine - item - pad * 2) / 2
    var x = pad
    for button in leading {
      button.frame = CGRect(x: x, y: buttonY, width: item, height: item)
      x += item + 2
    }
    if let icon = icon {
      icon.frame = CGRect(x: x + 6, y: (oneLine - 20) / 2, width: 20, height: 20)
      x += 26
    }
    x += (leading.isEmpty && icon == nil) ? 12 : 4
    var right = bounds.width - pad
    for button in trailing.reversed() {
      right -= item
      button.frame = CGRect(x: right, y: buttonY, width: item, height: item)
      right -= 2
    }
    right -= trailing.isEmpty ? 10 : 4
    let width = max(40, right - x)
    let font = text.font ?? .systemFont(ofSize: 16)
    let line = ceil(font.lineHeight)
    let vertical = max(0, (oneLine - line) / 2)
    text.textContainerInset = UIEdgeInsets(top: vertical, left: 0, bottom: vertical, right: 0)
    text.frame = CGRect(x: x, y: 0, width: width, height: h)
    text.isScrollEnabled = multiline && h >= maxHeight - 0.5
    placeholder.frame = CGRect(x: x, y: vertical, width: width, height: line)
  }

  // MARK: UITextViewDelegate

  func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText string: String) -> Bool {
    // Return sends (or searches); only a pasted break is kept as one.
    if string == "\n" {
      report?("submit", ["value": textView.text ?? ""])
      if returnKind == "search" || returnKind == "done" { textView.resignFirstResponder() }
      return false
    }
    if !multiline, string.contains("\n") {
      let flat = string.replacingOccurrences(of: "\n", with: " ")
      if let swap = Range(range, in: textView.text ?? "") {
        textView.text = (textView.text ?? "").replacingCharacters(in: swap, with: flat)
        textViewDidChange(textView)
      }
      return false
    }
    return true
  }

  func textViewDidChange(_ textView: UITextView) {
    refreshPlaceholder()
    report?("change", ["value": textView.text ?? ""])
    report?("resize", [:])
  }

  func textViewDidBeginEditing(_ textView: UITextView) { report?("focus", [:]) }
  func textViewDidEndEditing(_ textView: UITextView) { report?("blur", ["value": textView.text ?? ""]) }
}

/// One toast the page has up (`set_toasts`).
struct ToastArg: Decodable, Equatable {
  let id: String
  /// `ok`, `error` or `busy`.
  let tone: String
  let message: String
  /// The one button on it, if any: an action's label, or Undo.
  let button: String?
}

struct ToastsArgs: Decodable {
  let toasts: [ToastArg]
  /// The stack's foot, in points above the bottom of the screen.
  let bottom: Double
  let left: Double?
  let width: Double?
}

/// A toast as a capsule of Liquid Glass: a glyph, the message, and a button.
final class GlassToast: UIView {
  let id: String
  private let glass: UIVisualEffectView
  private let glyph = UIImageView()
  private var spinner: UIActivityIndicatorView?
  private let label = UILabel()
  private var button: UIButton?
  private(set) var arg: ToastArg
  var tapped: ((String) -> Void)?

  init(_ arg: ToastArg, clear: Bool) {
    id = arg.id
    self.arg = arg
    if #available(iOS 26.0, *) {
      let effect = UIGlassEffect(style: clear ? .clear : .regular)
      effect.isInteractive = true
      glass = UIVisualEffectView(effect: effect)
    } else {
      glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
      glass.contentView.backgroundColor = GlassStyle.wash
    }
    super.init(frame: .zero)
    glass.layer.cornerCurve = .continuous
    glass.clipsToBounds = true
    addSubview(glass)
    layer.shadowColor = UIColor(red: 16 / 255, green: 24 / 255, blue: 48 / 255, alpha: 1).cgColor
    layer.shadowOpacity = 0.18
    layer.shadowRadius = 16
    layer.shadowOffset = CGSize(width: 0, height: 8)
    label.font = .systemFont(ofSize: 15, weight: .medium)
    label.textColor = .label
    label.numberOfLines = 2
    glyph.contentMode = .center
    glass.contentView.addSubview(glyph)
    glass.contentView.addSubview(label)
    update(arg)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func update(_ arg: ToastArg) {
    self.arg = arg
    label.text = arg.message
    if arg.tone == "busy" {
      glyph.isHidden = true
      if spinner == nil {
        let s = UIActivityIndicatorView(style: .medium)
        s.startAnimating()
        glass.contentView.addSubview(s)
        spinner = s
      }
    } else {
      spinner?.removeFromSuperview()
      spinner = nil
      glyph.isHidden = false
      let ok = arg.tone == "ok"
      // `review`: something waiting on you (captures to check), not a fault.
      let review = arg.tone == "review"
      glyph.image = UIImage(
        systemName: review ? "tray.full.fill" : ok ? "checkmark.circle.fill" : "exclamationmark.circle.fill",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold))
      glyph.tintColor = review ? UIColor.systemOrange : ok ? UIColor.systemGreen : UIColor.systemRed
    }
    if let title = arg.button, !title.isEmpty {
      let b = button ?? UIButton(type: .system)
      var config: UIButton.Configuration
      if #available(iOS 26.0, *) {
        config = .glass()
      } else {
        config = .gray()
      }
      config.title = title
      config.cornerStyle = .capsule
      config.baseForegroundColor = GlassStyle.accent
      config.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 14, bottom: 6, trailing: 14)
      config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attrs in
        var a = attrs
        a.font = .systemFont(ofSize: 15, weight: .semibold)
        return a
      }
      b.configuration = config
      if button == nil {
        let id = self.id
        b.addAction(UIAction { [weak self] _ in self?.tapped?(id) }, for: .touchUpInside)
        glass.contentView.addSubview(b)
        button = b
      }
    } else {
      button?.removeFromSuperview()
      button = nil
    }
    setNeedsLayout()
  }

  func height(for width: CGFloat) -> CGFloat {
    let textWidth = width - 18 - 28 - buttonWidth() - 12
    let fits = label.sizeThatFits(CGSize(width: max(40, textWidth), height: .greatestFiniteMagnitude)).height
    return max(52, ceil(fits) + 28)
  }

  private func buttonWidth() -> CGFloat {
    guard let button = button else { return 0 }
    return button.sizeThatFits(CGSize(width: 200, height: 36)).width + 8
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    glass.frame = bounds
    glass.layer.cornerRadius = min(bounds.height / 2, 26)
    layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: glass.layer.cornerRadius).cgPath
    let h = bounds.height
    glyph.frame = CGRect(x: 16, y: (h - 22) / 2, width: 22, height: 22)
    spinner?.center = glyph.center
    var right = bounds.width - 8
    if let button = button {
      let size = button.sizeThatFits(CGSize(width: 200, height: 36))
      right -= size.width
      button.frame = CGRect(x: right, y: (h - 36) / 2, width: size.width, height: 36)
      right -= 8
    }
    let x = glyph.frame.maxX + 10
    label.frame = CGRect(x: x, y: 0, width: max(20, right - x), height: h)
  }
}
