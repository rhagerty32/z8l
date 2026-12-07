import AppKit
import CoreServices

/// Writes the icon onto the app bundle itself. Finder, the Dock (once z8l is quit),
/// Launchpad and Spotlight use that file icon; `dock.setIcon` only lasts while the
/// process is running. The picture goes in an `Icon\r` file at the top of the .app,
/// outside the sealed Contents, so the signature, notarization and Gatekeeper still pass.
/// Every call returns 0 on success.

/// Tells Finder, Launch Services and the Dock that the app's icon changed. `setIcon` only writes the
/// `Icon\r` file. Without this the Dock keeps showing the picture it cached for the quit app, which is
/// the default icon, until it is restarted.
private func refreshIconCaches(_ bundle: String) {
  NSWorkspace.shared.noteFileSystemChanged(bundle)
  _ = LSRegisterURL(URL(fileURLWithPath: bundle) as CFURL, true)
}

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
    guard NSWorkspace.shared.setIcon(image, forFile: bundle, options: []) else { return 3 }
    refreshIconCaches(bundle)
    return 0
  }
}

/// Removes the custom icon, so the app shows the icon inside its bundle again.
@_cdecl("z8l_clear_dock_file_icon")
public func z8l_clear_dock_file_icon(_ bundlePath: UnsafePointer<CChar>?) -> Int32 {
  guard let bundlePath else { return 1 }
  let bundle = String(cString: bundlePath)
  return onMain {
    guard NSWorkspace.shared.setIcon(nil, forFile: bundle, options: []) else { return 3 }
    refreshIconCaches(bundle)
    return 0
  }
}

/// Asks macOS to re-read the app's icon without changing it. Run at launch and right before quit, so the
/// Dock tile that remains after z8l exits is drawn from the current `Icon\r`, not a cached copy.
@_cdecl("z8l_refresh_bundle_icon")
public func z8l_refresh_bundle_icon(_ bundlePath: UnsafePointer<CChar>?) -> Int32 {
  guard let bundlePath else { return 1 }
  let bundle = String(cString: bundlePath)
  return onMain {
    refreshIconCaches(bundle)
    return 0
  }
}

/// Puts the running Dock tile back to the bundle's own icon (undoes `dock.setIcon`).
@_cdecl("z8l_reset_dock_tile")
public func z8l_reset_dock_tile() -> Int32 {
  return onMain {
    NSApplication.shared.applicationIconImage = nil
    return 0
  }
}
