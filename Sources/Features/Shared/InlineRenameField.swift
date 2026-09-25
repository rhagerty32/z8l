import AppKit
import SwiftUI

/// Single-line rename field that scrolls with the caret instead of clipping.
struct InlineRenameField: NSViewRepresentable {
    @Environment(AppState.self) private var appState
    @Binding var text: String
    var style: Style = .body(semibold: false)
    var alignment: NSTextAlignment = .natural
    var onSubmit: () -> Void
    var onCancel: () -> Void

    enum Style {
        case body(semibold: Bool)
        case headline
        case caption

        var font: NSFont {
            switch self {
            case .body(let semibold):
                .systemFont(ofSize: NSFont.systemFontSize, weight: semibold ? .semibold : .regular)
            case .headline:
                .preferredFont(forTextStyle: .headline)
            case .caption:
                .systemFont(ofSize: NSFont.smallSystemFontSize)
            }
        }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeNSView(context: Context) -> InnerField {
        let field = InnerField()
        field.isBordered = false
        field.drawsBackground = false
        field.backgroundColor = .clear
        field.focusRingType = .none
        field.font = style.font
        field.textColor = .labelColor
        field.alignment = alignment
        field.delegate = context.coordinator
        field.lineBreakMode = .byClipping
        field.cell?.wraps = false
        field.cell?.isScrollable = true
        field.cell?.truncatesLastVisibleLine = false
        field.stringValue = text
        field.onCancel = {
            context.coordinator.discarding = true
            context.coordinator.parent.onCancel()
        }
        DispatchQueue.main.async {
            guard let window = field.window else { return }
            window.makeFirstResponder(field)
            let length = (field.stringValue as NSString).length
            field.currentEditor()?.selectedRange = NSRange(location: 0, length: length)
        }
        return field
    }

    func updateNSView(_ nsView: InnerField, context: Context) {
        context.coordinator.parent = self
        context.coordinator.appState = appState
        context.coordinator.setRenameActive(true)
        nsView.font = style.font
        nsView.alignment = alignment
        nsView.onCancel = {
            context.coordinator.discarding = true
            context.coordinator.parent.onCancel()
        }
        if nsView.currentEditor() == nil, nsView.stringValue != text {
            nsView.stringValue = text
        }
    }

    static func dismantleNSView(_ nsView: InnerField, coordinator: Coordinator) {
        coordinator.setRenameActive(false)
    }

    final class InnerField: NSTextField {
        var onCancel: (() -> Void)?

        override var intrinsicContentSize: NSSize {
            NSSize(width: NSView.noIntrinsicMetric, height: super.intrinsicContentSize.height)
        }

        override func cancelOperation(_ sender: Any?) {
            onCancel?()
        }
    }

    final class Coordinator: NSObject, NSTextFieldDelegate {
        var parent: InlineRenameField
        var appState: AppState?
        var discarding = false

        init(parent: InlineRenameField) {
            self.parent = parent
        }

        func setRenameActive(_ active: Bool) {
            let state = appState
            Task { @MainActor in
                state?.renameFieldActive = active
            }
        }

        func submitIfNeeded(from text: String) {
            guard !discarding else { return }
            discarding = true
            parent.text = text
            parent.onSubmit()
        }

        func controlTextDidChange(_ obj: Notification) {
            guard let field = obj.object as? NSTextField else { return }
            parent.text = field.stringValue
        }

        func controlTextDidEndEditing(_ obj: Notification) {
            let value = (obj.object as? NSTextField)?.stringValue ?? parent.text
            submitIfNeeded(from: value)
        }

        func control(
            _ control: NSControl,
            textView: NSTextView,
            doCommandBy commandSelector: Selector
        ) -> Bool {
            if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
                discarding = true
                parent.onCancel()
                return true
            }
            if commandSelector == #selector(NSResponder.insertNewline(_:))
                || commandSelector == #selector(NSResponder.insertNewlineIgnoringFieldEditor(_:))
            {
                submitIfNeeded(from: textView.string)
                return true
            }
            return false
        }
    }
}

/// Pass-through double-click detector so List/header clicks still select.
struct DoubleClickCatcher: NSViewRepresentable {
    var enabled: Bool = true
    var action: () -> Void

    func makeNSView(context: Context) -> DoubleClickMonitorView {
        let view = DoubleClickMonitorView()
        view.action = action
        view.isEnabled = enabled
        return view
    }

    func updateNSView(_ nsView: DoubleClickMonitorView, context: Context) {
        nsView.action = action
        nsView.isEnabled = enabled
    }
}

final class DoubleClickMonitorView: NSView {
    var action: () -> Void = {}
    var isEnabled = true
    private var monitor: Any?

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if window != nil {
            installMonitor()
        } else {
            removeMonitor()
        }
    }

    deinit {
        removeMonitor()
    }

    private func installMonitor() {
        guard monitor == nil else { return }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
            self?.consider(event)
            return event
        }
    }

    private func removeMonitor() {
        if let monitor {
            NSEvent.removeMonitor(monitor)
            self.monitor = nil
        }
    }

    private func consider(_ event: NSEvent) {
        guard isEnabled, event.clickCount == 2, event.window === window else { return }
        let local = convert(event.locationInWindow, from: nil)
        guard bounds.contains(local) else { return }
        if hitsButton(event) { return }
        Task { @MainActor in
            action()
        }
    }

    private func hitsButton(_ event: NSEvent) -> Bool {
        guard let content = window?.contentView else { return false }
        let point = content.convert(event.locationInWindow, from: nil)
        var view = content.hitTest(point)
        var hops = 0
        while let current = view, hops < 8 {
            if current is NSButton { return true }
            view = current.superview
            hops += 1
        }
        return false
    }
}
