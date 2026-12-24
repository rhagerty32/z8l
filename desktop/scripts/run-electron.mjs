import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveElectronBinary, spawnElectron } from "./electronBin.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electron = spawnElectron(resolveElectronBinary(root, require("electron")), ["."], {
  cwd: root,
  env: process.env,
});
electron.on("exit", (code) => process.exit(code ?? 0));
