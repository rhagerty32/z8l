import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  define: {
    "import.meta.env.Z8L_UI_PREVIEW": JSON.stringify(
      process.env.Z8L_UI_PREVIEW === "1" || process.env.Z8L_UI_PREVIEW?.toLowerCase() === "true",
    ),
    "import.meta.env.Z8L_SEND_LOG": JSON.stringify(
      process.env.Z8L_SEND_LOG === "1" || process.env.Z8L_SEND_LOG?.toLowerCase() === "true",
    ),
    "import.meta.env.VITE_Z8L_VERSION": JSON.stringify(process.env.npm_package_version ?? "0.0.0"),
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    open: false,
    fs: {
      allow: [path.resolve(import.meta.dirname, "..")],
    },
  },
});
