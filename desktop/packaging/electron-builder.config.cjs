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
  files: ["electron-dist/**/*", "dist/**/*", "electron/preload.cjs", "package.json"],
  extraResources: [
    { from: "helpers/z8l-reply-draft", to: "helpers/z8l-reply-draft" },
    { from: "helpers/libz8l_snooze_notify.dylib", to: "helpers/libz8l_snooze_notify.dylib" },
    { from: "helpers/libz8l_app_icon.dylib", to: "helpers/libz8l_app_icon.dylib" },
    { from: "../Resources/AppIcons", to: "AppIcons" },
  ],
  asarUnpack: ["**/node_modules/koffi/**/*", "**/node_modules/@koromix/**/*"],
  publish: {
    provider: "github",
    owner: "rhagerty32",
    repo: "z8l",
  },
  mac: {
    category: "public.app-category.productivity",
    icon: "../Resources/AppIcons/AppIconLight.png",
    target: [
      { target: "dmg", arch: ["arm64"] },
      { target: "zip", arch: ["arm64"] },
    ],
    minimumSystemVersion: "12.0",
    hardenedRuntime: signed,
    gatekeeperAssess: false,
    // "-" is an ad-hoc signature, same as Tap's signingIdentity. Skipping signing leaves
    // Electron's original signature, which no longer matches the bundle, so macOS says "damaged".
    identity: signed ? identityName || undefined : "-",
    entitlements: push ? "packaging/entitlements.mac.push.plist" : "packaging/entitlements.mac.plist",
    entitlementsInherit: "packaging/entitlements.mac.inherit.plist",
    provisioningProfile: push ? provisioningProfile : undefined,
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
