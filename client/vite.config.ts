import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const sharedDir = path.resolve(__dirname, "../shared/src");

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@shared": sharedDir,
      "@": path.resolve(__dirname, "src"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    // `shared/` lives outside the Vite root: allow reading it and keep it out
    // of the dependency pre-bundler so edits trigger a reload.
    fs: { allow: [path.resolve(__dirname, "..")] },
    watch: { ignored: ["**/node_modules/**", "**/target/**"] },
  },
  optimizeDeps: { exclude: ["@shared"] },
  build: { target: "es2022", sourcemap: true },
});
