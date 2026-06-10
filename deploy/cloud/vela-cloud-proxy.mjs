#!/usr/bin/env node
import http from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const listenPort = Number(process.env.VELA_PUBLIC_PORT ?? "8080");
export const routes = [
  { prefix: "/api/", target: new URL(`http://127.0.0.1:${process.env.VELA_API_PORT ?? "8787"}`) },
  { prefix: "/opencode-server/", target: new URL(`http://127.0.0.1:${process.env.VELA_OPENCODE_PORT_START ?? "4096"}`), stripPrefix: "/opencode-server" },
  { prefix: "/opencode/", target: new URL(`http://127.0.0.1:${process.env.VELA_OPENCODE_APP_PORT ?? "5174"}`), stripPrefix: "/opencode" },
  { prefix: "/", target: new URL(`http://127.0.0.1:${process.env.VELA_WEB_PORT ?? "5173"}`) },
];

export function selectRoute(pathname) {
  return routes.find((route) => pathname.startsWith(route.prefix)) ?? routes[routes.length - 1];
}

export function resolveProxyTarget(rawUrl) {
  const sourceUrl = new URL(rawUrl ?? "/", "http://vela.local");
  const route = selectRoute(sourceUrl.pathname);
  const targetPath = route.stripPrefix && sourceUrl.pathname.startsWith(route.stripPrefix)
    ? `${sourceUrl.pathname.slice(route.stripPrefix.length) || "/"}${sourceUrl.search}`
    : `${sourceUrl.pathname}${sourceUrl.search}`;
  return { route, targetPath };
}

export function proxyRequest(req, res) {
  const sourceUrl = new URL(req.url ?? "/", "http://vela.local");
  const { route, targetPath } = resolveProxyTarget(sourceUrl.pathname + sourceUrl.search);

  const headers = { ...req.headers };
  delete headers.host;
  headers["x-forwarded-host"] = req.headers.host ?? "";
  headers["x-forwarded-proto"] = "https";

  const upstream = http.request(
    {
      hostname: route.target.hostname,
      port: route.target.port,
      path: targetPath,
      method: req.method,
      headers,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );

  upstream.on("error", (error) => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "application/json" });
    }
    res.end(JSON.stringify({ error: "vela_cloud_proxy_error", message: error.message }));
  });

  req.pipe(upstream);
}

export function createVelaCloudProxyServer() {
  return http.createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    proxyRequest(req, res);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  createVelaCloudProxyServer().listen(listenPort, "0.0.0.0", () => {
    console.log(`Vela cloud proxy listening on 0.0.0.0:${listenPort}`);
  });
}
