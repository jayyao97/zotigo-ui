import ExpoModulesCore
import UIKit

struct TextRun: Record {
  @Field var text: String = ""
  @Field var bold: Bool = false
  @Field var italic: Bool = false
  @Field var code: Bool = false
  @Field var color: UIColor? = nil
  @Field var strike: Bool = false
  @Field var link: String = ""
}

public class SelectableTextModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ZotigoSelectableText")
    View(SelectableTextView.self) {
      Events("onMeasure", "onAction", "onLink", "onSelecting")
      Prop("monospace") { (view, enabled: Bool) in view.monospace = enabled }
      Prop("allowReference") { (view, allowed: Bool) in view.allowReference = allowed }
      Prop("menuTitles") { (view, titles: [String: String]) in view.menuTitles = titles }
      Prop("highlight") { (view, text: String?) in view.highlight = text ?? "" }
      Prop("runs") { (view, runs: [TextRun]) in view.runs = runs }
      Prop("fontSize") { (view, size: Double) in view.fontSize = size }
      Prop("lineHeight") { (view, height: Double) in view.lineHeight = height }
      Prop("textColor") { (view, color: UIColor) in view.textColor = color }
      Prop("linkColor") { (view, color: UIColor) in view.linkColor = color }
      OnViewDidUpdateProps { (view: SelectableTextView) in view.updateText() }
    }
  }
}

final class SelectableTextView: ExpoView, UITextViewDelegate {
  let onMeasure = EventDispatcher()
  let onAction = EventDispatcher()
  let onLink = EventDispatcher()
  let onSelecting = EventDispatcher()
  var allowReference = true
  var monospace = false
  var menuTitles: [String: String] = [:]
  var highlight = ""
  var runs: [TextRun] = []
  var fontSize = 16.0
  var lineHeight = 26.0
  var textColor = UIColor.white
  var linkColor = UIColor.systemBlue
  private let textView = UITextView()
  private var measuredHeight: CGFloat = 0
  private var measuredWidth: CGFloat = 0
  private var pendingText: NSAttributedString?
  // Layout runs whenever the frame changes; dragging the iPad sidebar changes
  // it every frame. The text is laid out once per (text, width) and its
  // natural width, which does not depend on the frame, once per text.
  private var laidOutWidth: CGFloat = -1
  private var naturalWidth: CGFloat?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    textView.delegate = self
    textView.isEditable = false
    textView.isSelectable = true
    textView.isScrollEnabled = false
    textView.backgroundColor = .clear
    textView.textContainerInset = .zero
    textView.textContainer.lineFragmentPadding = 0
    textView.adjustsFontForContentSizeCategory = true
    addSubview(textView)
  }

  func updateText() {
    let result = NSMutableAttributedString(string: "")
    let paragraph = NSMutableParagraphStyle()
    let scaledFontSize = UIFontMetrics.default.scaledValue(for: CGFloat(fontSize))
    paragraph.minimumLineHeight = UIFontMetrics.default.scaledValue(for: CGFloat(lineHeight))
    var maximumFontLineHeight: CGFloat = 0
    for run in runs {
      let base = run.code || monospace
        ? UIFont.monospacedSystemFont(ofSize: run.code ? scaledFontSize * 0.875 : scaledFontSize, weight: .regular)
        : UIFont.systemFont(ofSize: scaledFontSize)
      var traits: UIFontDescriptor.SymbolicTraits = []
      if run.bold { traits.insert(.traitBold) }
      if run.italic { traits.insert(.traitItalic) }
      let font = base.fontDescriptor.withSymbolicTraits(traits).map { UIFont(descriptor: $0, size: base.pointSize) } ?? base
      maximumFontLineHeight = max(maximumFontLineHeight, font.lineHeight)
      var attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: run.color ?? textColor, .paragraphStyle: paragraph]
      if run.code { attrs[.backgroundColor] = UIColor(white: 0.18, alpha: 1) }
      if run.strike { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
      if !run.link.isEmpty { attrs[.link] = run.link }
      result.append(NSAttributedString(string: run.text, attributes: attrs))
    }
    // Match React Native: split extra line leading above and below the shared baseline.
    let baselineOffset = max(0, (paragraph.minimumLineHeight - maximumFontLineHeight) / 2)
    result.addAttribute(.baselineOffset, value: baselineOffset, range: NSRange(location: 0, length: result.length))
    if !highlight.isEmpty {
      let source = result.string as NSString
      var remaining = NSRange(location: 0, length: source.length)
      while remaining.length > 0 {
        let match = source.range(of: highlight, options: [.caseInsensitive], range: remaining)
        if match.location == NSNotFound { break }
        result.addAttribute(.backgroundColor, value: UIColor.systemOrange.withAlphaComponent(0.4), range: match)
        remaining = NSRange(location: NSMaxRange(match), length: source.length - NSMaxRange(match))
      }
    }
    textView.linkTextAttributes = [.foregroundColor: linkColor, .underlineStyle: NSUnderlineStyle.single.rawValue]
    // Do not replace the attributed buffer under a user's active selection.
    if textView.isFirstResponder && textView.selectedRange.length > 0 {
      pendingText = result
      return
    }
    pendingText = nil
    if !textView.attributedText.isEqual(to: result) { setText(result) }
    setNeedsLayout()
  }

  /// Replaces the text and forgets measurements made for the old one.
  private func setText(_ text: NSAttributedString) {
    textView.attributedText = text
    laidOutWidth = -1
    naturalWidth = nil
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let available = bounds.width
    guard available > 0, abs(available - laidOutWidth) > 0.5 else { return }
    laidOutWidth = available
    // The text view measures its own height: it accounts for a trailing
    // newline and TextKit 2 line heights, which a string measurement does not.
    let height = ceil(textView.sizeThatFits(CGSize(width: available, height: .greatestFiniteMagnitude)).height)
    let frame = CGRect(x: 0, y: 0, width: available, height: height)
    if textView.frame != frame { textView.frame = frame }
    // Natural width, independent of the frame, so a shrink-to-fit bubble can
    // grow again when its text changes.
    let width = naturalWidth ?? ceil(textView.attributedText.boundingRect(
      with: CGSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude),
      options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil
    ).width)
    naturalWidth = width
    if abs(height - measuredHeight) > 0.5 || abs(width - measuredWidth) > 0.5 {
      measuredHeight = height
      measuredWidth = width
      onMeasure(["height": height, "width": width])
    }
  }

  func textViewDidChangeSelection(_ textView: UITextView) {
    if textView.isFirstResponder && textView.selectedRange.length > 0 { onSelecting([:]) }
    else if let pending = pendingText {
      pendingText = nil
      setText(pending)
      setNeedsLayout()
    }
  }

  func textViewDidEndEditing(_ textView: UITextView) {
    if let pending = pendingText {
      pendingText = nil
      setText(pending)
      setNeedsLayout()
    }
  }

  func textView(_ textView: UITextView, shouldInteractWith URL: URL, in characterRange: NSRange, interaction: UITextItemInteraction) -> Bool {
    // A long press asks for the link's actions (open, copy) instead of the
    // system preview, which cannot open file links or copy a file path.
    onLink(["url": URL.absoluteString, "menu": interaction == .presentActions])
    return false
  }

  func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
    // Outside a conversation use UIKit's selection actions, including Copy.
    if menuTitles.isEmpty { return UIMenu(children: suggestedActions) }
    let source = textView.text as NSString
    guard range.length > 0, NSMaxRange(range) <= source.length else { return nil }
    let text = source.substring(with: range)
    let actions = [
      UIAction(title: menuTitles["reference"] ?? "Add to conversation", image: UIImage(systemName: "text.bubble")) { [weak self] _ in self?.send("reference", text: text) },
      UIAction(title: menuTitles["copy"] ?? "Copy", image: UIImage(systemName: "doc.on.doc")) { _ in UIPasteboard.general.string = text },
      UIAction(title: menuTitles["translate"] ?? "Translate", image: UIImage(systemName: "character.bubble")) { [weak self] _ in self?.send("translate", text: text) }
    ]
    if text.utf16.count > 8000 { actions[0].attributes = .disabled; actions[2].attributes = .disabled }
    return UIMenu(children: allowReference ? actions : Array(actions.dropFirst()))
  }

  private func send(_ action: String, text: String) {
    onAction(["action": action, "text": text])
    textView.selectedRange = NSRange(location: 0, length: 0)
    textView.resignFirstResponder()
  }
}
