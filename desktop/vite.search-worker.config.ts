import path from "node:path";
import { builtinModules } from "node:module";
import { defineConfig } from "vite";

/**
 * Node bundle of `search-worker/` for the "z8l-search" utility process (plan §7.2). Output goes to
 * electron-dist/search/, not dist/, so the renderer bundle budget is unaffected. Native and
 * file-resolving packages stay external and load from node_modules (unpacked from the asar).
 */
const root = import.meta.dirname;

export default defineConfig({
  root,
  logLevel: "warn",
  resolve: {
    // electron/*.ts imports use .js specifiers (Node16 style); resolve them to the .ts sources.
    extensions: [".ts", ".js", ".mjs", ".json"],
  },
  build: {
    ssr: true,
    target: "node24",
    outDir: path.join(root, "electron-dist/search"),
    emptyOutDir: true,
    minify: false,
    sourcemap: false,
    reportCompressedSize: false,
    rollupOptions: {
      input: {
        searchHost: path.join(root, "search-worker/searchHost.ts"),
        indexerWorker: path.join(root, "search-worker/indexerWorker.ts"),
      },
      external: [
        "electron",
        "onnxruntime-node",
        /^pdfjs-dist(\/.*)?$/,
        "sqlite-vec",
        ...builtinModules,
        ...builtinModules.map((name) => `node:${name}`),
      ],
      output: {
        format: "es",
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
      },
    },
  },
  ssr: {
    // Bundle the pure-JS deps (tokenizers, postal-mime) so the packaged app needs no extra files for them.
    noExternal: ["@huggingface/tokenizers", "postal-mime"],
  },
});
