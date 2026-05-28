import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.VELA_WEB_PORT ?? "5173"),
    proxy: {
      "/api": process.env.VELA_API_PROXY_TARGET ?? "http://127.0.0.1:8787"
    }
  }
});
