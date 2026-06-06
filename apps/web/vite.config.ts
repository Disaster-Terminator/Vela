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
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) {
            return undefined;
          }
          if (id.includes("@codemirror") || id.includes("codemirror") || id.includes("@uiw")) {
            return "editor";
          }
          if (id.includes("react") || id.includes("scheduler")) {
            return "react";
          }
          if (id.includes("lucide-react")) {
            return "icons";
          }
          return "vendor";
        }
      }
    }
  },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.VELA_WEB_PORT ?? "5173"),
    proxy: {
      "/api": process.env.VELA_API_PROXY_TARGET ?? "http://127.0.0.1:8787"
    }
  }
});
