import react from "@vitejs/plugin-react";
import { type Plugin, defineConfig } from "vite";

function healthPlugin(): Plugin {
  return {
    name: "vela-health",
    configureServer(server) {
      server.middlewares.use("/health", (_req, res) => {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ status: "ok" }));
      });
    }
  };
}

export default defineConfig({
  plugins: [react(), healthPlugin()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.VELA_WEB_PORT ?? "5173"),
    proxy: {
      "/api": process.env.VELA_API_PROXY_TARGET ?? "http://127.0.0.1:8787"
    }
  }
});
