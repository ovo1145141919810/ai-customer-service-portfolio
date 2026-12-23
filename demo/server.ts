import { createServer, type IncomingMessage } from "node:http";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { caseIds, commands, languages } from "./cases.js";
import { runCase } from "./engine.js";

const input = z.object({
  id: z.enum(caseIds), locale: z.enum(languages), steps: z.array(z.enum(commands)).max(24),
}).strict();

async function readInput(req: IncomingMessage) {
  if (req.headers["content-type"] !== "application/json") throw new Error("Expected JSON");
  let body = "";
  for await (const chunk of req) {
    if (body.length + chunk.length > 2048) throw new Error("Too large");
    body += chunk.toString("utf8");
  }
  return input.parse(JSON.parse(body));
}

const port = Number(process.env.DEMO_PORT ?? 4173);
const origin = "http://127.0.0.1:" + port;
const server = createServer(async (req, res) => {
  res.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  if ("http://" + req.headers.host !== origin || (req.headers.origin && req.headers.origin !== origin)) {
    res.writeHead(403).end();
    return;
  }
  if (req.method === "POST" && req.url === "/api/replay") {
    try {
      const {id, locale, steps} = await readInput(req);
      const snapshot = await runCase(id, locale, steps);
      res.writeHead(200, {"Content-Type": "application/json"}).end(JSON.stringify(snapshot));
    } catch {
      res.writeHead(400).end("Unknown fixture or disallowed action");
    }
    return;
  }
  const path = req.url === "/" ? "index.html" : req.url?.slice(1) ?? "";
  if (req.method !== "GET" || !/^(index\.html|desk\.svg|assets\/[a-zA-Z0-9_-]+\.(css|js))$/.test(path)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const file = await readFile(new URL("../web/" + path, import.meta.url));
    const mime = path.endsWith(".svg") ? "image/svg+xml" : path.endsWith(".css") ? "text/css" : path.endsWith(".js") ? "text/javascript" : "text/html";
    res.writeHead(200, {"Content-Type": mime + "; charset=utf-8"}).end(file);
  } catch {
    res.writeHead(404).end();
  }
});

server.listen(port, "127.0.0.1", () => console.log("Review Desk is ready at " + origin));
