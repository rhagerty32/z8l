import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      "@app-icons": path.resolve(import.meta.dirname, "../Resources/AppIcons"),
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
