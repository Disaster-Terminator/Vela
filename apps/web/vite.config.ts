import { defineConfig } from "vite";

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": process.env.VELA_API_PROXY_TARGET ?? "http://127.0.0.1:8787"
    }
  }
});
