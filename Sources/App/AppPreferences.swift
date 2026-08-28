import AppKit
import SwiftUI

enum AppAppearance: String, CaseIterable, Identifiable, Sendable {
    case system
    case light
    case dark

    var id: String { rawValue }

    var title: String {
        switch self {
        case .system: "System"
        case .light: "Light"
        case .dark: "Dark"
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }

    var nsAppearance: NSAppearance? {
        switch self {
        case .system: nil
        case .light: NSAppearance(named: .aqua)
        case .dark: NSAppearance(named: .darkAqua)
        }
    }
}

enum MessagePreviewLength: String, CaseIterable, Identifiable, Sendable {
    case small
    case medium
    case large
    case unlimited

    var id: String { rawValue }

    var title: String {
        switch self {
        case .small: "Small"
        case .medium: "Medium"
        case .large: "Large"
        case .unlimited: "Unlimited"
        }
    }

    var maxHeight: CGFloat? {
        switch self {
        case .small: 140
        case .medium: 260
        case .large: 440
        case .unlimited: nil
        }
    }

    var lineLimit: Int? {
        switch self {
        case .small: 6
        case .medium: 12
        case .large: 22
        case .unlimited: nil
        }
    }

    var characterLimit: Int? {
        switch self {
        case .small: 420
        case .medium: 960
        case .large: 1800
        case .unlimited: nil
        }
    }

    func truncatesText(_ text: String) -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        if let lineLimit {
            let lines = trimmed.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
            if lines.count > lineLimit { return true }
        }
        if let characterLimit, trimmed.count > characterLimit { return true }
        return false
    }
}

enum AppIconStyle: String, CaseIterable, Identifiable, Sendable {
    case light
    case dark
    case clear

    var id: String { rawValue }

    var title: String {
        switch self {
        case .light: "Light"
        case .dark: "Dark"
        case .clear: "Clear"
        }
    }

    var resourceName: String {
        switch self {
        case .light: "AppIconLight"
        case .dark: "AppIconDark"
        case .clear: "AppIconClear"
        }
    }

    var previewImage: NSImage {
        AppIconStyle.image(named: resourceName) ?? NSImage(size: NSSize(width: 128, height: 128))
    }

    var dockImage: NSImage? {
        AppIconStyle.image(named: resourceName)?.paddedToMacIconGrid()
    }

    static func image(named name: String) -> NSImage? {
        let bundle = Bundle.main
        if let url = bundle.url(forResource: name, withExtension: "png") {
            return NSImage(contentsOf: url)
        }
        if let url = bundle.url(forResource: name, withExtension: "png", subdirectory: "AppIcons") {
            return NSImage(contentsOf: url)
        }
        return NSImage(named: name)
    }
}

enum UnreadAccent: String, CaseIterable, Identifiable, Sendable {
    case blue, indigo, purple, pink, red, orange, yellow, green, teal, gray

    var id: String { rawValue }

    var title: String {
        switch self {
        case .blue: "Blue"
        case .indigo: "Indigo"
        case .purple: "Purple"
        case .pink: "Pink"
        case .red: "Red"
        case .orange: "Orange"
        case .yellow: "Yellow"
        case .green: "Green"
        case .teal: "Teal"
        case .gray: "Gray"
        }
    }

    var hex: String {
        switch self {
        case .blue: "5B9CFF"
        case .indigo: "818CF8"
        case .purple: "C084FC"
        case .pink: "F472B6"
        case .red: "F87171"
        case .orange: "FB923C"
        case .yellow: "FFE374"
        case .green: "4ADE80"
        case .teal: "2DD4BF"
        case .gray: "94A3B8"
        }
    }

    var color: Color {
        Color(rgbHex: hex)
    }

    var backgroundFill: Color {
        color.opacity(0.22)
    }
}

@Observable
@MainActor
final class AppPreferences {
    static let shared = AppPreferences()

    var appearance: AppAppearance {
        didSet { persist(Keys.appearance, appearance.rawValue); applyAppearance() }
    }
    var sidebarOpen: Bool {
        didSet { persist(Keys.sidebarOpen, sidebarOpen) }
    }
    var conversationListOpen: Bool {
        didSet { persist(Keys.conversationListOpen, conversationListOpen) }
    }
    var inspectorOpen: Bool {
        didSet { persist(Keys.inspectorOpen, inspectorOpen) }
    }
    var appIcon: AppIconStyle {
        didSet { persist(Keys.appIcon, appIcon.rawValue); applyDockIcon() }
    }
    var hotkeys: HotkeyBindings {
        didSet { persistHotkeys() }
    }
    var messagePreviewLength: MessagePreviewLength {
        didSet { persist(Keys.messagePreviewLength, messagePreviewLength.rawValue) }
    }
    var unreadShowDot: Bool {
        didSet { persist(Keys.unreadShowDot, unreadShowDot) }
    }
    var unreadShowBackground: Bool {
        didSet { persist(Keys.unreadShowBackground, unreadShowBackground) }
    }
    var unreadBold: Bool {
        didSet { persist(Keys.unreadBold, unreadBold) }
    }
    var unreadAccent: UnreadAccent {
        didSet { persist(Keys.unreadAccent, unreadAccent.rawValue) }
    }

    init() {
        let defaults = UserDefaults.standard
        appearance = AppAppearance(rawValue: defaults.string(forKey: Keys.appearance) ?? "") ?? .system
        sidebarOpen = defaults.object(forKey: Keys.sidebarOpen) as? Bool ?? true
        conversationListOpen = defaults.object(forKey: Keys.conversationListOpen) as? Bool ?? true
        inspectorOpen = defaults.object(forKey: Keys.inspectorOpen) as? Bool ?? true
        appIcon = AppIconStyle(rawValue: defaults.string(forKey: Keys.appIcon) ?? "") ?? .light
        if let data = defaults.data(forKey: Keys.hotkeys),
           let decoded = try? JSONDecoder().decode(HotkeyBindings.self, from: data) {
            hotkeys = decoded
        } else {
            hotkeys = HotkeyBindings()
        }
        messagePreviewLength = MessagePreviewLength(
            rawValue: defaults.string(forKey: Keys.messagePreviewLength) ?? ""
        ) ?? .medium
        unreadShowDot = defaults.object(forKey: Keys.unreadShowDot) as? Bool ?? true
        unreadShowBackground = defaults.object(forKey: Keys.unreadShowBackground) as? Bool ?? false
        unreadBold = defaults.object(forKey: Keys.unreadBold) as? Bool ?? true
        unreadAccent = UnreadAccent(rawValue: defaults.string(forKey: Keys.unreadAccent) ?? "") ?? .blue
    }

    @discardableResult
    func assignHotkey(_ chord: HotkeyChord, to action: HotkeyAction) -> HotkeyAction? {
        var next = hotkeys
        let displaced = next.assign(chord, to: action)
        hotkeys = next
        return displaced
    }

    func resetHotkey(_ action: HotkeyAction) {
        var next = hotkeys
        next.reset(action)
        hotkeys = next
    }

    func resetAllHotkeys() {
        var next = hotkeys
        next.resetAll()
        hotkeys = next
    }

    func apply() {
        applyAppearance()
        applyDockIcon()
    }

    func applyAppearance() {
        guard let application = NSApp else { return }
        application.appearance = appearance.nsAppearance
    }

    func applyDockIcon() {
        guard let application = NSApp else { return }
        if let image = appIcon.dockImage {
            application.applicationIconImage = image
            return
        }
        if let url = Bundle.main.url(forResource: "z8l", withExtension: "icns"),
           let image = NSImage(contentsOf: url) {
            application.applicationIconImage = image
            return
        }
        if let image = NSImage(named: "z8l") {
            application.applicationIconImage = image
        }
    }

    private func persist(_ key: String, _ value: String) {
        UserDefaults.standard.set(value, forKey: key)
    }

    private func persist(_ key: String, _ value: Bool) {
        UserDefaults.standard.set(value, forKey: key)
    }

    private func persistHotkeys() {
        if let data = try? JSONEncoder().encode(hotkeys) {
            UserDefaults.standard.set(data, forKey: Keys.hotkeys)
        }
    }

    private enum Keys {
        static let appearance = "z8l.appearance"
        static let sidebarOpen = "z8l.sidebarOpen"
        static let conversationListOpen = "z8l.conversationListOpen"
        static let inspectorOpen = "z8l.inspectorOpen"
        static let appIcon = "z8l.appIcon"
        static let hotkeys = "z8l.hotkeys"
        static let messagePreviewLength = "z8l.messagePreviewLength"
        static let unreadShowDot = "z8l.unreadShowDot"
        static let unreadShowBackground = "z8l.unreadShowBackground"
        static let unreadBold = "z8l.unreadBold"
        static let unreadAccent = "z8l.unreadAccent"
    }
}

private extension Color {
    init(rgbHex: String) {
        let hex = rgbHex.filter(\.isHexDigit)
        var value: UInt64 = 0
        Scanner(string: hex).scanHexInt64(&value)
        let red = Double((value >> 16) & 0xFF) / 255
        let green = Double((value >> 8) & 0xFF) / 255
        let blue = Double(value & 0xFF) / 255
        self.init(.sRGB, red: red, green: green, blue: blue, opacity: 1)
    }
}

private extension NSImage {
    /// macOS template: artwork is 13/16 of the 1024 canvas so Dock icons
    /// sit with the same inset as Xcode, Figma, and other system apps.
    func paddedToMacIconGrid() -> NSImage {
        let canvas = 1024
        let art = Int((CGFloat(canvas) * 13.0 / 16.0).rounded())
        let origin = (canvas - art) / 2
        guard let bitmap = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: canvas,
            pixelsHigh: canvas,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        ) else { return self }
        bitmap.size = NSSize(width: canvas, height: canvas)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        NSGraphicsContext.current?.imageInterpolation = .high
        NSColor.clear.setFill()
        NSRect(x: 0, y: 0, width: canvas, height: canvas).fill()
        draw(
            in: NSRect(x: origin, y: origin, width: art, height: art),
            from: .zero,
            operation: .sourceOver,
            fraction: 1,
            respectFlipped: true,
            hints: [.interpolation: NSImageInterpolation.high]
        )
        NSGraphicsContext.restoreGraphicsState()
        let image = NSImage(size: NSSize(width: canvas, height: canvas))
        image.addRepresentation(bitmap)
        return image
    }
}
