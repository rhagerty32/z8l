import AppKit

/// Writes the icon onto the app bundle itself. Finder, the Dock (once z8l is quit),
/// Launchpad and Spotlight use that file icon; `dock.setIcon` only lasts while the
/// process is running. The picture goes in an `Icon\r` file at the top of the .app,
/// outside the sealed Contents, so the signature, notarization and Gatekeeper still pass.
/// Every call returns 0 on success.

private func onMain(_ work: @escaping () -> Int32) -> Int32 {
  if Thread.isMainThread { return work() }
  let sem = DispatchSemaphore(value: 0)
  var status: Int32 = 1
  DispatchQueue.main.async {
    status = work()
    sem.signal()
  }
  if sem.wait(timeout: .now() + 3) == .timedOut { return 4 }
  return status
}

@_cdecl("z8l_set_dock_file_icon")
public func z8l_set_dock_file_icon(
  _ bundlePath: UnsafePointer<CChar>?,
  _ imagePath: UnsafePointer<CChar>?
) -> Int32 {
  guard let bundlePath, let imagePath else { return 1 }
  let bundle = String(cString: bundlePath)
  let imageFile = String(cString: imagePath)
  return onMain {
    guard let image = NSImage(contentsOfFile: imageFile), image.isValid else { return 2 }
    return NSWorkspace.shared.setIcon(image, forFile: bundle, options: []) ? 0 : 3
  }
}

/// Removes the custom icon, so the app shows the icon inside its bundle again.
@_cdecl("z8l_clear_dock_file_icon")
public func z8l_clear_dock_file_icon(_ bundlePath: UnsafePointer<CChar>?) -> Int32 {
  guard let bundlePath else { return 1 }
  let bundle = String(cString: bundlePath)
  return onMain { NSWorkspace.shared.setIcon(nil, forFile: bundle, options: []) ? 0 : 3 }
}

/// Puts the running Dock tile back to the bundle's own icon (undoes `dock.setIcon`).
@_cdecl("z8l_reset_dock_tile")
public func z8l_reset_dock_tile() -> Int32 {
  return onMain {
    NSApplication.shared.applicationIconImage = nil
    return 0
  }
}
