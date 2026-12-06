const signed = Boolean(process.env.CSC_LINK || process.env.CSC_NAME);
const notarize = signed && Boolean(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID);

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
      { target: "dmg", arch: ["arm64", "x64"] },
      { target: "zip", arch: ["arm64", "x64"] },
    ],
    minimumSystemVersion: "12.0",
    hardenedRuntime: signed,
    gatekeeperAssess: false,
    identity: signed ? process.env.CSC_NAME || undefined : null,
    entitlements: "packaging/entitlements.mac.plist",
    entitlementsInherit: "packaging/entitlements.mac.inherit.plist",
    notarize,
  },
};
