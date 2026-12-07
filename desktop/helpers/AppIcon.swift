import AppKit

/// Writes the icon onto the app bundle itself. The Dock uses that file icon
/// after z8l quits; `dock.setIcon` only lasts while the process is running.
/// Returns 0 on success.
@_cdecl("z8l_set_dock_file_icon")
public func z8l_set_dock_file_icon(
  _ bundlePath: UnsafePointer<CChar>?,
  _ imagePath: UnsafePointer<CChar>?
) -> Int32 {
  guard let bundlePath, let imagePath else { return 1 }
  let bundle = String(cString: bundlePath)
  let imageFile = String(cString: imagePath)
  let apply = { () -> Int32 in
    guard let image = NSImage(contentsOfFile: imageFile), image.isValid else { return 2 }
    return NSWorkspace.shared.setIcon(image, forFile: bundle, options: []) ? 0 : 3
  }
  if Thread.isMainThread { return apply() }
  let sem = DispatchSemaphore(value: 0)
  var status: Int32 = 1
  DispatchQueue.main.async {
    status = apply()
    sem.signal()
  }
  if sem.wait(timeout: .now() + 3) == .timedOut { return 4 }
  return status
}
