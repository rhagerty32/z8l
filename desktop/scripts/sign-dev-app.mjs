import path from "node:path";
import { fileURLToPath } from "node:url";
import { sign as signApp } from "@electron/osx-sign";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [app, identity, profile] = process.argv.slice(2);
if (!app || !identity || !profile) {
  console.error("usage: sign-dev-app.mjs <app> <identity> <provisionprofile>");
  process.exit(1);
}

const push = path.join(desktopRoot, "packaging/entitlements.mac.push.plist");
const helpers = path.join(desktopRoot, "packaging/entitlements.mac.plist");
const mainExecutable = path.join(path.resolve(app), "Contents/MacOS/Electron");

await signApp({
  app,
  identity,
  platform: "darwin",
  provisioningProfile: profile,
  preAutoEntitlements: false,
  preEmbedProvisioningProfile: true,
  optionsForFile(filePath) {
    // Only the outer app gets the push entitlement. Helper processes run the page
    // and need JIT; inherit-only leaves V8 unable to allocate code and the window stays blank.
    const entitlements = path.resolve(filePath) === mainExecutable ? push : helpers;
    return { entitlements, hardenedRuntime: true, timestamp: "none" };
  },
});
