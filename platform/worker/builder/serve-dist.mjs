// Serves a built game on loopback, the only interface a build container has under `--network none`.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/** Serves `dir` under `base`, as the site does: a game lives in a folder there, never at the top. */
export function serve(dir, base = "") {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      // The browser auto-probes /favicon.ico; a 404 there would log a spurious
      // console.error and fail an otherwise-fine open game. Answer it emptily.
      if (urlPath === "/favicon.ico") {
        res.writeHead(204).end();
        return;
      }
      if (!urlPath.startsWith(`${base}/`)) {
        res.writeHead(404).end();
        return;
      }
      urlPath = urlPath.slice(base.length);
      if (urlPath === "/" || urlPath.endsWith("/")) urlPath += "index.html";
      // Prevent path traversal; resolve within dist.
      const filePath = path.join(dir, path.normalize(urlPath).replace(/^(\.\.[/\\])+/, ""));
      if (!filePath.startsWith(path.resolve(dir))) {
        res.writeHead(403).end();
        return;
      }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, {
          "Content-Type": CONTENT_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream",
        });
        res.end(data);
      });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}
