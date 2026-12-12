import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
  base: "/panel/",
  build: {
    outDir: "dist/panel",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      // 本地 dev：/authserver /sessionserver /admin /api 转给 wrangler dev（127.0.0.1:8787）
      "/authserver": "http://127.0.0.1:8787",
      "/sessionserver": "http://127.0.0.1:8787",
      "/admin": "http://127.0.0.1:8787",
      "/api": "http://127.0.0.1:8787",
    },
  },
});
