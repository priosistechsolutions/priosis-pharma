import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, "/");
          if (normalized.includes("/node_modules/")) {
            if (
              /\/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom)\//.test(
                normalized
              )
            ) {
              return "vendor-react";
            }
            if (normalized.includes("/node_modules/@supabase/")) {
              return "vendor-supabase";
            }
            if (/\/node_modules\/(@radix-ui|lucide-react)\//.test(normalized)) {
              return "vendor-ui";
            }
            return undefined;
          }
          if (normalized.includes("/src/modules/website-builder/")) {
            return "chunk-website-builder";
          }
          if (normalized.includes("/src/modules/compliance/")) {
            return "chunk-compliance";
          }
          if (
            normalized.includes("/src/modules/platform-settings/") ||
            normalized.includes("/src/modules/legal/")
          ) {
            return "chunk-platform-legal";
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
  },
});
