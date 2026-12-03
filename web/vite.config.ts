import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The gateway (src/gateway.ts) serves web/dist in production; in dev, /api and /oauth go to it.
const gateway = process.env.PA_GATEWAY ?? "http://127.0.0.1:18790";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  server: { port: 5178, proxy: { "/api": gateway, "/oauth": gateway, "/login": gateway } },
  preview: { port: 5179 },
  build: { outDir: "dist", emptyOutDir: true },
});
