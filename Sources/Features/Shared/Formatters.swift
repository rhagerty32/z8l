import Foundation

enum Formatters {
    static func bytes(_ count: Int64) -> String {
        let kb: Double = 1024
        let mb = kb * 1024
        let value = Double(count)
        if value >= mb {
            return String(format: "%.1f MB", value / mb)
        }
        if value >= kb {
            return String(format: "%.0f KB", value / kb)
        }
        return "\(count) B"
    }

    static func messageTime(_ date: Date) -> String {
        date.formatted(date: .omitted, time: .shortened)
    }

    static func relativeListTime(_ date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) {
            return date.formatted(date: .omitted, time: .shortened)
        }
        if calendar.isDateInYesterday(date) {
            return "Yesterday"
        }
        if calendar.isDate(date, equalTo: Date(), toGranularity: .weekOfYear) {
            return date.formatted(.dateTime.weekday(.abbreviated))
        }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }

    static func dateSeparator(_ date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) {
            return "Today"
        }
        if calendar.isDateInYesterday(date) {
            return "Yesterday"
        }
        return date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }

    static func lastChecked(_ date: Date?, now: Date = .now) -> String {
        guard let date else { return "Waiting to check…" }
        let seconds = now.timeIntervalSince(date)
        if seconds < 4 {
            return "Checked just now"
        }
        if seconds < 60 {
            return "Checked \(max(1, Int(seconds)))s ago"
        }
        if seconds < 3600 {
            let minutes = max(1, Int(seconds / 60))
            return minutes == 1 ? "Checked 1m ago" : "Checked \(minutes)m ago"
        }
        return "Checked \(date.formatted(date: .omitted, time: .shortened))"
    }
}
