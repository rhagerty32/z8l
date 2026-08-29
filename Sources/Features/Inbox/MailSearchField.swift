import AppKit
import SwiftUI

struct MailSearchField: NSViewRepresentable {
    @Binding var text: String
    var focusNonce: Int
    var prompt: String
    var onSubmit: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeNSView(context: Context) -> InnerSearchField {
        let field = InnerSearchField()
        field.placeholderString = prompt
        field.delegate = context.coordinator
        field.target = context.coordinator
        field.action = #selector(Coordinator.submitted(_:))
        field.sendsSearchStringImmediately = true
        field.sendsWholeSearchString = false
        field.controlSize = .small
        field.font = .systemFont(ofSize: 13)
        field.focusRingType = .none
        field.maximumRecents = 0
        field.stringValue = text
        field.setContentHuggingPriority(.defaultLow, for: .horizontal)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        if let cell = field.cell as? NSSearchFieldCell {
            cell.controlSize = .small
            cell.font = .systemFont(ofSize: 13)
            cell.sendsSearchStringImmediately = true
            cell.sendsWholeSearchString = false
        }
        return field
    }

    func updateNSView(_ field: InnerSearchField, context: Context) {
        context.coordinator.parent = self
        field.placeholderString = prompt
        if field.currentEditor() == nil, field.stringValue != text {
            field.stringValue = text
        }
        if focusNonce != context.coordinator.lastFocusNonce {
            context.coordinator.lastFocusNonce = focusNonce
            if focusNonce > 0 {
                DispatchQueue.main.async {
                    guard let window = field.window else { return }
                    window.makeFirstResponder(field)
                    let length = (field.stringValue as NSString).length
                    field.currentEditor()?.selectedRange = NSRange(location: 0, length: length)
                }
            }
        }
    }

    final class InnerSearchField: NSSearchField {
        override var intrinsicContentSize: NSSize {
            NSSize(width: NSView.noIntrinsicMetric, height: 22)
        }
    }

    final class Coordinator: NSObject, NSSearchFieldDelegate {
        var parent: MailSearchField
        var lastFocusNonce = 0

        init(parent: MailSearchField) {
            self.parent = parent
        }

        func controlTextDidChange(_ obj: Notification) {
            guard let field = obj.object as? NSSearchField else { return }
            parent.text = field.stringValue
        }

        func control(
            _ control: NSControl,
            textView: NSTextView,
            doCommandBy commandSelector: Selector
        ) -> Bool {
            if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
                guard let field = control as? NSSearchField else { return false }
                if !field.stringValue.isEmpty {
                    field.stringValue = ""
                    parent.text = ""
                    return true
                }
                field.window?.makeFirstResponder(nil)
                return true
            }
            return false
        }

        @objc
        func submitted(_ sender: NSSearchField) {
            parent.text = sender.stringValue
            parent.onSubmit()
        }
    }
}
