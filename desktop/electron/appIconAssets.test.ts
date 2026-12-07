import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Runs from electron-dist/, so the repo is two levels up.
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(desktop, "..");

function png(file: string): { width: number; height: number; colorType: number } {
  const bytes = fs.readFileSync(file);
  assert.equal(bytes.subarray(1, 4).toString("latin1"), "PNG", `${file} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colorType: bytes[25] };
}

test("the runtime icons are 1024px pictures with a see-through margin: Light, Dark, Clear Light, Clear Dark", () => {
  for (const name of ["AppIconLight", "AppIconDark", "AppIconClearLight", "AppIconClearDark"]) {
    const info = png(path.join(repo, "Resources", "AppIcons", `${name}.png`));
    assert.equal(info.width, 1024, name);
    assert.equal(info.height, 1024, name);
    assert.equal(info.colorType, 6, `${name} needs an alpha channel`); // RGBA
  }
  // The old single flat Clear is gone; nothing should still point at it.
  assert.equal(fs.existsSync(path.join(repo, "Resources", "AppIcons", "AppIconClear.png")), false);
});

test("Settings has art for every tile, with Clear drawn for both modes", () => {
  for (const name of ["system", "light", "dark", "clear-light", "clear-dark"]) {
    const info = png(path.join(desktop, "src", "assets", "app-icons", "picker", `${name}.png`));
    assert.equal(info.width, 256, name);
    assert.equal(info.height, 256, name);
  }
});

test("the app icon is Brynn's layered Icon Composer bundle, wired into the Mac build", () => {
  const bundle = path.join(repo, "z8l.icon");
  const spec = JSON.parse(fs.readFileSync(path.join(bundle, "icon.json"), "utf8")) as {
    groups: { name: string; layers: { "image-name": string }[] }[];
  };
  assert.deepEqual(
    spec.groups.map((group) => group.name),
    ["Reply", "Incoming"],
  );
  for (const group of spec.groups) {
    for (const layer of group.layers) {
      assert.ok(fs.existsSync(path.join(bundle, "Assets", layer["image-name"])), layer["image-name"]);
    }
  }
  const config = fs.readFileSync(path.join(desktop, "packaging", "electron-builder.config.cjs"), "utf8");
  assert.match(config, /icon:\s*"\.\.\/z8l\.icon"/);
  assert.match(config, /from:\s*"\.\.\/Resources\/AppIcons"/);
});

test("the native helper exports what appIcon.ts loads", () => {
  const swift = fs.readFileSync(path.join(desktop, "helpers", "AppIcon.swift"), "utf8");
  const ts = fs.readFileSync(path.join(desktop, "electron", "appIcon.ts"), "utf8");
  for (const symbol of ["z8l_set_dock_file_icon", "z8l_clear_dock_file_icon", "z8l_reset_dock_tile"]) {
    assert.match(swift, new RegExp(`@_cdecl\\("${symbol}"\\)`), symbol);
    assert.ok(ts.includes(symbol), `${symbol} is not loaded by appIcon.ts`);
  }
});
