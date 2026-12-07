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
        case .clear: Self.macIsDark ? "AppIconClearDark" : "AppIconClearLight"
        }
    }

    /// Clear has a Light and a Dark version, drawn for the Mac's light or dark mode.
    private static var macIsDark: Bool {
        UserDefaults.standard.string(forKey: "AppleInterfaceStyle") == "Dark"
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
    var labelHotkeys: [String: HotkeyChord] {
        didSet { persistLabelHotkeys() }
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
    /// Classic separate Sent folder. Off by default: outbound mail stays in the inbox.
    var legacySentMailbox: Bool {
        didSet { persist(Keys.legacySentMailbox, legacySentMailbox) }
    }
    var slashSnippets: [SlashSnippet] {
        didSet { persistSnippets() }
    }
    var desktopNotificationsEnabled: Bool {
        didSet {
            persist(Keys.desktopNotificationsEnabled, desktopNotificationsEnabled)
            if desktopNotificationsEnabled {
                Task { await MailNotifications.shared.requestAuthorizationIfNeeded() }
            }
            MailWatchService.syncWithPreferences()
        }
    }
    var dockUnreadBadge: Bool {
        didSet {
            persist(Keys.dockUnreadBadge, dockUnreadBadge)
            MailNotifications.shared.refreshDockBadge()
        }
    }
    var mutedThreadIDs: Set<UUID> {
        didSet { persistMutedThreads() }
    }
    var mutedSenders: [String] {
        didSet { persistMutedSenders() }
    }
    var signature: MailSignature {
        didSet { persistSignature() }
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
        if let data = defaults.data(forKey: Keys.labelHotkeys),
           let decoded = try? JSONDecoder().decode([String: HotkeyChord].self, from: data)
        {
            labelHotkeys = decoded
        } else {
            labelHotkeys = [:]
        }
        messagePreviewLength = MessagePreviewLength(
            rawValue: defaults.string(forKey: Keys.messagePreviewLength) ?? ""
        ) ?? .medium
        unreadShowDot = defaults.object(forKey: Keys.unreadShowDot) as? Bool ?? true
        unreadShowBackground = defaults.object(forKey: Keys.unreadShowBackground) as? Bool ?? false
        unreadBold = defaults.object(forKey: Keys.unreadBold) as? Bool ?? true
        unreadAccent = UnreadAccent(rawValue: defaults.string(forKey: Keys.unreadAccent) ?? "") ?? .blue
        legacySentMailbox = defaults.object(forKey: Keys.legacySentMailbox) as? Bool ?? false
        if let data = defaults.data(forKey: Keys.slashSnippets),
           let decoded = try? JSONDecoder().decode([SlashSnippet].self, from: data)
        {
            slashSnippets = decoded
        } else {
            slashSnippets = []
        }
        desktopNotificationsEnabled = defaults.object(forKey: Keys.desktopNotificationsEnabled) as? Bool ?? true
        dockUnreadBadge = defaults.object(forKey: Keys.dockUnreadBadge) as? Bool ?? true
        if let data = defaults.data(forKey: Keys.mutedThreadIDs),
           let decoded = try? JSONDecoder().decode([UUID].self, from: data)
        {
            mutedThreadIDs = Set(decoded)
        } else {
            mutedThreadIDs = []
        }
        if let data = defaults.data(forKey: Keys.mutedSenders),
           let decoded = try? JSONDecoder().decode([String].self, from: data)
        {
            mutedSenders = decoded
        } else {
            mutedSenders = []
        }
        if let data = defaults.data(forKey: Keys.signature),
           let decoded = try? JSONDecoder().decode(MailSignature.self, from: data)
        {
            signature = decoded
        } else {
            signature = .default
        }
    }

    @discardableResult
    func assignHotkey(_ chord: HotkeyChord, to action: HotkeyAction) -> HotkeyAction? {
        var next = hotkeys
        let displaced = next.assign(chord, to: action)
        hotkeys = next
        pruneLabelHotkeys(matching: chord)
        return displaced
    }

    func labelHotkey(for id: String) -> HotkeyChord? {
        labelHotkeys[id]
    }

    func displayLabelHotkey(for id: String) -> String {
        labelHotkeys[id]?.display ?? "None"
    }

    func labelID(matching chord: HotkeyChord) -> String? {
        labelHotkeys.first { $0.value == chord }?.key
    }

    @discardableResult
    func assignLabelHotkey(_ chord: HotkeyChord, to labelID: String) -> HotkeyAction? {
        var displacedAction: HotkeyAction?
        if let action = hotkeys.action(matching: chord) {
            var next = hotkeys
            next.overrides[action.rawValue] = .unbound
            hotkeys = next
            displacedAction = action
        }
        var next = labelHotkeys
        for (otherID, otherChord) in next where otherID != labelID && otherChord == chord {
            next[otherID] = nil
        }
        next[labelID] = chord
        labelHotkeys = next
        return displacedAction
    }

    func clearLabelHotkey(_ labelID: String) {
        var next = labelHotkeys
        next[labelID] = nil
        labelHotkeys = next
    }

    private func pruneLabelHotkeys(matching chord: HotkeyChord) {
        let next = labelHotkeys.filter { $0.value != chord }
        if next.count != labelHotkeys.count {
            labelHotkeys = next
        }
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
        labelHotkeys = [:]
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

    func upsertSnippet(_ snippet: SlashSnippet) {
        let trigger = SlashSnippet.normalizedTrigger(snippet.trigger)
        guard !trigger.isEmpty, !SlashCatalog.reserved.contains(trigger) else { return }
        var next = slashSnippets
        if let index = next.firstIndex(where: { $0.id == snippet.id }) {
            next[index] = SlashSnippet(id: snippet.id, trigger: trigger, html: snippet.html)
        } else {
            next.removeAll { $0.trigger == trigger }
            next.append(SlashSnippet(id: snippet.id, trigger: trigger, html: snippet.html))
        }
        slashSnippets = next.sorted { $0.trigger < $1.trigger }
    }

    func removeSnippet(_ id: UUID) {
        slashSnippets.removeAll { $0.id == id }
    }

    func isThreadMuted(_ id: UUID) -> Bool {
        mutedThreadIDs.contains(id)
    }

    func setThreadMuted(_ id: UUID, muted: Bool) {
        if muted {
            mutedThreadIDs.insert(id)
        } else {
            mutedThreadIDs.remove(id)
        }
    }

    func isSenderMuted(_ email: String) -> Bool {
        let key = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !key.isEmpty else { return false }
        return mutedSenders.contains { rule in
            if rule.hasPrefix("@") {
                return key.hasSuffix(rule)
            }
            return key == rule
        }
    }

    @discardableResult
    func addMutedSender(_ raw: String) -> Bool {
        guard let rule = Self.normalizedMuteRule(raw) else { return false }
        if mutedSenders.contains(rule) { return true }
        mutedSenders = (mutedSenders + [rule]).sorted()
        return true
    }

    func removeMutedSender(_ rule: String) {
        mutedSenders.removeAll { $0 == rule }
    }

    static func normalizedMuteRule(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !trimmed.isEmpty else { return nil }
        if trimmed.hasPrefix("@") {
            let domain = String(trimmed.dropFirst())
            guard domain.contains("."), !domain.contains("@") else { return nil }
            return "@" + domain
        }
        guard TeamAlignment.isValidEmail(trimmed) else { return nil }
        return trimmed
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

    private func persistLabelHotkeys() {
        if let data = try? JSONEncoder().encode(labelHotkeys) {
            UserDefaults.standard.set(data, forKey: Keys.labelHotkeys)
        }
    }

    private func persistSnippets() {
        if let data = try? JSONEncoder().encode(slashSnippets) {
            UserDefaults.standard.set(data, forKey: Keys.slashSnippets)
        }
    }

    private func persistMutedThreads() {
        if let data = try? JSONEncoder().encode(Array(mutedThreadIDs)) {
            UserDefaults.standard.set(data, forKey: Keys.mutedThreadIDs)
        }
    }

    private func persistMutedSenders() {
        if let data = try? JSONEncoder().encode(mutedSenders) {
            UserDefaults.standard.set(data, forKey: Keys.mutedSenders)
        }
    }

    private func persistSignature() {
        if let data = try? JSONEncoder().encode(signature) {
            UserDefaults.standard.set(data, forKey: Keys.signature)
        }
    }

    private enum Keys {
        static let appearance = "z8l.appearance"
        static let sidebarOpen = "z8l.sidebarOpen"
        static let conversationListOpen = "z8l.conversationListOpen"
        static let inspectorOpen = "z8l.inspectorOpen"
        static let appIcon = "z8l.appIcon"
        static let hotkeys = "z8l.hotkeys"
        static let labelHotkeys = "z8l.labelHotkeys"
        static let messagePreviewLength = "z8l.messagePreviewLength"
        static let unreadShowDot = "z8l.unreadShowDot"
        static let unreadShowBackground = "z8l.unreadShowBackground"
        static let unreadBold = "z8l.unreadBold"
        static let unreadAccent = "z8l.unreadAccent"
        static let legacySentMailbox = "z8l.legacySentMailbox"
        static let slashSnippets = "z8l.slashSnippets"
        static let desktopNotificationsEnabled = "z8l.desktopNotificationsEnabled"
        static let dockUnreadBadge = "z8l.dockUnreadBadge"
        static let mutedThreadIDs = "z8l.mutedThreadIDs"
        static let mutedSenders = "z8l.mutedSenders"
        static let signature = "z8l.signature"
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
