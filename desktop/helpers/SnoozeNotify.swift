import Foundation
import UserNotifications

private let prefix = "z8l.snooze."
private let mailPrefix = "z8l.mail."
private let lock = NSLock()
private var previousDelegate: UNUserNotificationCenterDelegate?
private var activationPath = ""
private let proxy = SnoozeNotifyProxy()

private func cString(_ ptr: UnsafePointer<CChar>?) -> String {
  guard let ptr else { return "" }
  return String(cString: ptr)
}

private func writeCString(_ text: String, to out: UnsafeMutablePointer<CChar>?, length: Int32) -> Int32 {
  guard let out, length > 1 else { return -1 }
  var chars = Array(text.utf8CString)
  if chars.count > Int(length) { return -1 }
  out.update(from: &chars, count: chars.count)
  return Int32(chars.count - 1)
}

private func requestID(for conversationID: String) -> String {
  "\(prefix)\(conversationID)"
}

private func conversationID(from requestID: String, userInfo: [AnyHashable: Any]) -> String? {
  if let id = userInfo["conversationID"] as? String, !id.isEmpty { return id }
  if let thread = userInfo["threadId"] as? String, !thread.isEmpty { return "thread:\(thread)" }
  if requestID.hasPrefix(prefix) {
    let id = String(requestID.dropFirst(prefix.count))
    return id.isEmpty ? nil : id
  }
  if requestID.hasPrefix(mailPrefix) {
    let id = String(requestID.dropFirst(mailPrefix.count))
    return id.isEmpty ? nil : id
  }
  return nil
}

private func writeActivation(_ conversationID: String) {
  let path = lock.withLock { activationPath }
  guard !path.isEmpty else { return }
  try? conversationID.write(to: URL(fileURLWithPath: path), atomically: true, encoding: .utf8)
}

private func onMain(_ work: () -> Void) {
  if Thread.isMainThread {
    work()
  } else {
    DispatchQueue.main.sync(execute: work)
  }
}

final class SnoozeNotifyProxy: NSObject, UNUserNotificationCenterDelegate {
  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    if notification.request.identifier.hasPrefix(prefix) {
      completionHandler([.banner, .list, .sound])
      return
    }
    let previous = lock.withLock { previousDelegate }
    if let previous {
      previous.userNotificationCenter?(center, willPresent: notification, withCompletionHandler: completionHandler)
    } else {
      completionHandler([.banner, .list, .sound])
    }
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    if let id = conversationID(
      from: response.notification.request.identifier,
      userInfo: response.notification.request.content.userInfo
    ) {
      writeActivation(id)
    }
    let previous = lock.withLock { previousDelegate }
    if let previous {
      previous.userNotificationCenter?(center, didReceive: response, withCompletionHandler: completionHandler)
    } else {
      completionHandler()
    }
  }
}

private func authorizeAndRun(_ work: @escaping (UNUserNotificationCenter) -> Void) {
  let center = UNUserNotificationCenter.current()
  center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
    if !granted {
      NSLog("[z8l-snooze] not authorized: %@", error?.localizedDescription ?? "denied")
    }
    work(center)
  }
}

@_cdecl("z8l_set_activation_path")
public func z8l_set_activation_path(_ path: UnsafePointer<CChar>?) -> Int32 {
  let next = cString(path)
  lock.lock()
  activationPath = next
  lock.unlock()
  return next.isEmpty ? -1 : 0
}

@_cdecl("z8l_install_delegate")
public func z8l_install_delegate() -> Int32 {
  var result: Int32 = 0
  onMain {
    lock.lock()
    let center = UNUserNotificationCenter.current()
    let current = center.delegate
    if current !== proxy {
      if previousDelegate == nil, let current, !(current is SnoozeNotifyProxy) {
        previousDelegate = current
      }
      center.delegate = proxy
    }
    lock.unlock()
    result = 0
  }
  return result
}

@_cdecl("z8l_schedule_snooze")
public func z8l_schedule_snooze(
  _ conversationID: UnsafePointer<CChar>?,
  _ title: UnsafePointer<CChar>?,
  _ subtitle: UnsafePointer<CChar>?,
  _ body: UnsafePointer<CChar>?,
  _ fireAtUnix: Double
) -> Int32 {
  let id = cString(conversationID)
  if id.isEmpty { return -1 }
  let fireAt = Date(timeIntervalSince1970: fireAtUnix)
  if fireAt.timeIntervalSinceNow < 0.5 { return -1 }
  let contentTitle = cString(title)
  let contentSubtitle = cString(subtitle)
  let contentBody = cString(body)
  DispatchQueue.global(qos: .userInitiated).async {
    authorizeAndRun { center in
      let content = UNMutableNotificationContent()
      content.title = contentTitle.isEmpty ? "Remind me later" : contentTitle
      if !contentSubtitle.isEmpty { content.subtitle = contentSubtitle }
      content.body = contentBody.isEmpty ? "This conversation is ready for you." : contentBody
      content.sound = .default
      content.userInfo = ["conversationID": id, "kind": "snooze"]
      content.threadIdentifier = id
      var comps = Calendar.current.dateComponents(
        [.year, .month, .day, .hour, .minute, .second],
        from: fireAt
      )
      comps.calendar = Calendar.current
      let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)
      let request = UNNotificationRequest(
        identifier: requestID(for: id),
        content: content,
        trigger: trigger
      )
      center.add(request) { error in
        if let error {
          NSLog("[z8l-snooze] add failed: %@", error.localizedDescription)
        } else {
          NSLog("[z8l-snooze] scheduled %@", id)
        }
      }
    }
  }
  return 0
}

@_cdecl("z8l_cancel_snooze")
public func z8l_cancel_snooze(_ conversationID: UnsafePointer<CChar>?) -> Int32 {
  let id = cString(conversationID)
  if id.isEmpty { return -1 }
  let identifier = requestID(for: id)
  DispatchQueue.global(qos: .userInitiated).async {
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: [identifier])
    center.removeDeliveredNotifications(withIdentifiers: [identifier])
  }
  return 0
}

@_cdecl("z8l_cancel_all_snoozes")
public func z8l_cancel_all_snoozes() -> Int32 {
  DispatchQueue.global(qos: .userInitiated).async {
    let center = UNUserNotificationCenter.current()
    center.getPendingNotificationRequests { requests in
      let ids = requests.map(\.identifier).filter { $0.hasPrefix(prefix) }
      if !ids.isEmpty {
        center.removePendingNotificationRequests(withIdentifiers: ids)
      }
    }
    center.getDeliveredNotifications { notes in
      let ids = notes.map(\.request.identifier).filter { $0.hasPrefix(prefix) }
      if !ids.isEmpty {
        center.removeDeliveredNotifications(withIdentifiers: ids)
      }
    }
  }
  return 0
}

private func mailTokens(_ packed: String) -> Set<String> {
  Set(
    packed
      .split(whereSeparator: { $0 == "\n" || $0 == "\0" })
      .map { String($0).trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
  )
}

private func matchesMailToken(_ note: UNNotification, tokens: Set<String>) -> Bool {
  let identifier = note.request.identifier
  if identifier.hasPrefix(prefix) { return false }
  if tokens.contains(identifier) { return true }
  if identifier.hasPrefix(mailPrefix) {
    let bare = String(identifier.dropFirst(mailPrefix.count))
    if tokens.contains(bare) { return true }
  }
  let info = note.request.content.userInfo
  for key in ["conversationID", "threadId", "threadID", "gmailThreadID"] {
    if let value = info[key] as? String, tokens.contains(value) { return true }
  }
  return false
}

/// Remove delivered mail banners for these conversation or thread ids. Snooze reminders stay.
@_cdecl("z8l_cancel_mail")
public func z8l_cancel_mail(_ packed: UnsafePointer<CChar>?) -> Int32 {
  let tokens = mailTokens(cString(packed))
  if tokens.isEmpty { return 0 }
  DispatchQueue.global(qos: .userInitiated).async {
    let center = UNUserNotificationCenter.current()
    let identifiers = tokens.flatMap { ["\(mailPrefix)\($0)", $0] }
    center.removeDeliveredNotifications(withIdentifiers: identifiers)
    center.getDeliveredNotifications { notes in
      let extra = notes.filter { matchesMailToken($0, tokens: tokens) }.map(\.request.identifier)
      if !extra.isEmpty {
        center.removeDeliveredNotifications(withIdentifiers: extra)
      }
    }
  }
  return 0
}

/// Remove every delivered banner except a snooze reminder. Pending snooze requests stay.
@_cdecl("z8l_cancel_all_mail")
public func z8l_cancel_all_mail() -> Int32 {
  DispatchQueue.global(qos: .userInitiated).async {
    let center = UNUserNotificationCenter.current()
    center.getDeliveredNotifications { notes in
      let ids = notes.map(\.request.identifier).filter { !$0.hasPrefix(prefix) }
      if !ids.isEmpty {
        center.removeDeliveredNotifications(withIdentifiers: ids)
      }
    }
  }
  return 0
}

/// Write one token per line: the mail id, plus any conversation or thread id stored on the banner.
@_cdecl("z8l_write_delivered_mail")
public func z8l_write_delivered_mail(_ path: UnsafePointer<CChar>?) -> Int32 {
  let file = cString(path)
  if file.isEmpty { return -1 }
  let sem = DispatchSemaphore(value: 0)
  var lines: [String] = []
  let center = UNUserNotificationCenter.current()
  center.getDeliveredNotifications { notes in
    for note in notes {
      let identifier = note.request.identifier
      if identifier.hasPrefix(prefix) { continue }
      if identifier.hasPrefix(mailPrefix) {
        lines.append(String(identifier.dropFirst(mailPrefix.count)))
      } else {
        lines.append(identifier)
      }
      let info = note.request.content.userInfo
      for key in ["conversationID", "threadId", "threadID", "gmailThreadID"] {
        if let value = info[key] as? String {
          let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
          if !trimmed.isEmpty { lines.append(trimmed) }
        }
      }
    }
    sem.signal()
  }
  if sem.wait(timeout: .now() + 4) == .timedOut { return -1 }
  do {
    try lines.joined(separator: "\n").write(to: URL(fileURLWithPath: file), atomically: true, encoding: .utf8)
    return 0
  } catch {
    return -1
  }
}

@_cdecl("z8l_take_activation")
public func z8l_take_activation(_ out: UnsafeMutablePointer<CChar>?, _ length: Int32) -> Int32 {
  let path = lock.withLock { activationPath }
  guard !path.isEmpty else { return 0 }
  let url = URL(fileURLWithPath: path)
  guard let text = try? String(contentsOf: url, encoding: .utf8) else { return 0 }
  let id = text.trimmingCharacters(in: .whitespacesAndNewlines)
  try? FileManager.default.removeItem(at: url)
  if id.isEmpty { return 0 }
  return writeCString(id, to: out, length: length)
}

@_cdecl("z8l_recent_delivered")
public func z8l_recent_delivered(
  _ maxAgeSeconds: Double,
  _ out: UnsafeMutablePointer<CChar>?,
  _ length: Int32
) -> Int32 {
  let sem = DispatchSemaphore(value: 0)
  var found = ""
  let center = UNUserNotificationCenter.current()
  center.getDeliveredNotifications { notes in
    let cutoff = Date().addingTimeInterval(-max(maxAgeSeconds, 1))
    let match = notes
      .filter { $0.request.identifier.hasPrefix(prefix) && $0.date >= cutoff }
      .sorted { $0.date > $1.date }
      .first
    if let match {
      found = conversationID(from: match.request.identifier, userInfo: match.request.content.userInfo) ?? ""
    }
    sem.signal()
  }
  _ = sem.wait(timeout: .now() + 4)
  if found.isEmpty { return 0 }
  return writeCString(found, to: out, length: length)
}
