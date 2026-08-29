import AppKit
import SwiftUI
import WebKit

struct RenderedHTMLSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    let message: Message

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            if let html = message.fullHTMLBody {
                MailWebView(html: html)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ContentUnavailableView(
                    "No HTML body",
                    systemImage: "doc.richtext",
                    description: Text("This message doesn’t include HTML.")
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(minWidth: 1000, idealWidth: 1180, minHeight: 740, idealHeight: 880)
        .presentationSizing(.page)
        .background(.background)
    }

    private var header: some View {
        let person = appState.store.person(for: message.from)
        return HStack(spacing: 10) {
            PersonAvatar(person: person, size: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text("Rendered HTML")
                    .font(.headline)
                Text("\(appState.store.displayName(for: message.from)) · \(Formatters.messageTime(message.sentAt))")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 12)
            Button("Close") { dismiss() }
                .keyboardShortcut(.cancelAction)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 14)
    }
}

private struct MailWebView: NSViewRepresentable {
    var html: String

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.allowsMagnification = true
        view.allowsBackForwardNavigationGestures = false
        view.appearance = NSAppearance(named: .aqua)
        view.setContentHuggingPriority(.defaultLow, for: .horizontal)
        view.setContentHuggingPriority(.defaultLow, for: .vertical)
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        context.coordinator.load(html, into: view)
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {
        context.coordinator.load(html, into: view)
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        private var loaded: String?

        func load(_ html: String, into view: WKWebView) {
            guard loaded != html else { return }
            loaded = html
            view.loadHTMLString(Self.document(from: html), baseURL: nil)
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            if navigationAction.navigationType == .linkActivated, let url = navigationAction.request.url {
                NSWorkspace.shared.open(url)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = navigationAction.request.url {
                NSWorkspace.shared.open(url)
            }
            return nil
        }

        private static func document(from html: String) -> String {
            let clean = MailHTML.sanitizeForPreview(html)
            if clean.range(of: #"(?i)<html[\s>]"#, options: .regularExpression) != nil {
                return clean
            }
            return """
            <!DOCTYPE html>
            <html>
            <head>
            <meta charset="utf-8">
            <style>
            html, body { margin: 0; background: #fff; color: #222; }
            body {
              padding: 28px 32px;
              font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
              word-wrap: break-word;
            }
            img, video { max-width: 100%; height: auto; }
            table { max-width: 100%; }
            a { color: #0b57d0; }
            </style>
            </head>
            <body>\(clean)</body>
            </html>
            """
        }
    }
}
