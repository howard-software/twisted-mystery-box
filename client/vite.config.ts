import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const sharedDir = path.resolve(__dirname, "../shared/src");

// Vite rejects requests whose Host header it does not recognise (DNS-rebinding
// guard). Behind the demo proxy the browser sends the public hostname, so it
// has to be allowlisted; unset keeps Vite's localhost-only default.
const allowedHosts = (process.env.CLIENT_ALLOWED_HOSTS ?? "")
  .split(",")
  .map((host) => host.trim())
  .filter(Boolean);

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
    ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
    // `shared/` lives outside the Vite root: allow reading it and keep it out
    // of the dependency pre-bundler so edits trigger a reload.
    fs: { allow: [path.resolve(__dirname, "..")] },
    watch: { ignored: ["**/node_modules/**", "**/target/**"] },
  },
  optimizeDeps: { exclude: ["@shared"] },
  // Sourcemaps are for local debugging; the hosted demo publishes the bundle,
  // so a production build ships without them unless VITE_SOURCEMAP=true.
  build: { target: "es2022", sourcemap: process.env.VITE_SOURCEMAP === "true" },
});
