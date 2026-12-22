function signingName(raw) {
  return String(raw || "")
    .trim()
    .replace(
      /^(Developer ID Application|Developer ID Installer|3rd Party Mac Developer Application|3rd Party Mac Developer Installer):\s*/,
      "",
    );
}

const signed = Boolean(process.env.CSC_LINK || process.env.CSC_NAME);
const identityName = signingName(process.env.CSC_NAME);
const notarize = signed && Boolean(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD);
const provisioningProfile = process.env.APPLE_PROVISIONING_PROFILE || "";
const push = signed && Boolean(provisioningProfile);

/** GitHub Releases feed. electron-builder writes app-update.yml into the .app from `publish`. */
module.exports = {
  appId: "app.z8l.desktop",
  productName: "z8l",
  copyright: "Copyright © z8l",
  directories: {
    output: "release",
  },
  // electron-builder 27 groups the copy lists under fileOptions and the ASAR options under asar.
  fileOptions: {
    files: [
      "electron-dist/**/*",
      "dist/**/*",
      "electron/preload.cjs",
      "package.json",
      // Local search: ship only the macOS arm64 ONNX Runtime (linux is 343 MB, win32 137 MB, darwin x64 unused).
      "!**/node_modules/onnxruntime-node/bin/napi-v6/{linux,win32}/**",
      "!**/node_modules/onnxruntime-node/bin/napi-v6/darwin/x64/**",
    ],
    extraResources: [
      { from: "helpers/z8l-reply-draft", to: "helpers/z8l-reply-draft" },
      { from: "helpers/z8l-speech", to: "helpers/z8l-speech" },
      { from: "helpers/libz8l_snooze_notify.dylib", to: "helpers/libz8l_snooze_notify.dylib" },
      { from: "helpers/libz8l_app_icon.dylib", to: "helpers/libz8l_app_icon.dylib" },
      { from: "../Resources/AppIcons", to: "AppIcons" },
    ],
  },
  asar: {
    unpack: [
      "**/node_modules/koffi/**/*",
      "**/node_modules/@koromix/**/*",
      // Local search: the utility process bundle and its worker_thread load from disk, and so do the
      // native ONNX Runtime binding and pdf.js (its fonts resolve by real path).
      "electron-dist/search/**/*",
      "**/node_modules/onnxruntime-node/**/*",
      "**/node_modules/onnxruntime-common/**/*",
      "**/node_modules/pdfjs-dist/**/*",
    ],
  },
  // Installed copies run electron-updater 6, which reads only the JSON block map. Keep writing that
  // format so 0.1.x installs can still update themselves (electron-builder 27 defaults to ">=7").
  electronUpdaterCompatibility: ">=6",
  publish: {
    provider: "github",
    owner: "rhagerty32",
    repo: "z8l",
  },
  mac: {
    category: "public.app-category.productivity",
    // Brynn's layered Icon Composer bundle. electron-builder compiles it with actool (Xcode 26+) into
    // Assets.car, so macOS draws Default, Dark, Clear and Tinted itself, and into an .icns for older macOS.
    icon: "../z8l.icon",
    target: [
      { target: "dmg", arch: ["arm64"] },
      { target: "zip", arch: ["arm64"] },
    ],
    minimumSystemVersion: "12.0",
    extendInfo: {
      NSMicrophoneUsageDescription:
        "z8l uses the microphone to dictate into a message. Speech stays on this Mac.",
    },
    // electron-builder 27 moved the signing options under mac.sign. gatekeeperAssess is gone:
    // @electron/osx-sign 2 no longer runs `spctl --assess`, which is what `false` turned off.
    sign: {
      hardenedRuntime: signed,
      // "-" is an ad-hoc signature, same as Tap's signingIdentity. Skipping signing leaves
      // Electron's original signature, which no longer matches the bundle, so macOS says "damaged".
      identity: signed ? identityName || undefined : "-",
      entitlements: push ? "packaging/entitlements.mac.push.plist" : "packaging/entitlements.mac.plist",
      entitlementsInherit: "packaging/entitlements.mac.inherit.plist",
      ...(push ? { provisioningProfile } : {}),
    },
    notarize,
  },
  dmg: {
    title: "z8l",
    icon: "packaging/dmg/volume.icns",
    background: "packaging/dmg/background.png",
    // Window size is the pixel size of background.png (the @2x sibling is only for sharpness).
    // A 2x file used alone opens a window twice as big as this artwork.
    iconSize: 128,
    window: { width: 660, height: 400 },
    contents: [
      { x: 180, y: 188, type: "file" },
      { x: 480, y: 188, type: "link", path: "/Applications" },
    ],
  },
};
