/**
 * Tiny zero-dependency static server for local development.
 *
 *   npm run dev     -> rebuilds CSS then starts this server
 *   npm start       -> starts this server only
 *
 * It mimics the production hosts:
 *   - clean URLs:  /case/blackwood-house  ->  SPA fallback (or 404 page)
 *   - legacy hash URLs are handled client side by js/router.js
 *   - /api/chat serves a MOCK streaming answer by default so the chat UI
 *     can be tested without an API key. Set MOCK_AI=0 to disable it.
 *     The real endpoint only exists on Vercel / Netlify / Cloudflare.
 */

import http from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function send(res, code, body, type = "text/plain; charset=utf-8") {
  res.writeHead(code, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

/**
 * Development stand-in for the real serverless function.
 * Enabled with:  MOCK_AI=1  (or `npm run dev` which sets it for you).
 * Streams a canned answer so the streaming / retry / error paths in
 * js/chatbot.js can be exercised without an API key.
 */
function mockChat(req, res) {
  let raw = "";
  req.on("data", (chunk) => {
    raw += chunk;
  });
  req.on("end", () => {
    let payload = {};
    try {
      payload = JSON.parse(raw || "{}");
    } catch {
      /* ignore */
    }

    const mode = payload.mode || "about";
    const lastUser = [...(payload.messages || [])]
      .reverse()
      .find((m) => m.role === "user");

    const reply = [
      `**Mock assistant (mode: ${mode}).**`,
      "",
      `You asked: \`${(lastUser && lastUser.content ? lastUser.content : "").slice(0, 80)}\``,
      "",
      "This answer is generated locally by the dev server so you can see the " +
        "streaming UI working. Deploy to Vercel, Netlify or Cloudflare and set " +
        "`ANTHROPIC_API_KEY` to get real Claude responses.",
      "",
      "- Case files live at `/articles`",
      "- The knowledge base and system prompt are server side",
      "- Nothing is cached: `Cache-Control: no-store`",
    ].join("\n");

    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
    });

    const chunks = reply.match(/[\s\S]{1,18}/g) || [];
    let i = 0;
    const timer = setInterval(() => {
      if (i >= chunks.length) {
        res.write(`event: done\ndata: {"remaining":24}\n\n`);
        res.end();
        clearInterval(timer);
        return;
      }
      res.write(`event: delta\ndata: ${JSON.stringify({ text: chunks[i] })}\n\n`);
      i += 1;
    }, 18);
  });
}

function safeJoin(root, urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const target = normalize(join(root, decoded));
  if (!target.startsWith(root + sep) && target !== root) return null;
  return target;
}

const server = http.createServer((req, res) => {
  let urlPath = (req.url || "/").split("?")[0];

  if (urlPath === "/api/chat") {
    if (process.env.MOCK_AI !== "0") return mockChat(req, res);
    return send(
      res,
      501,
      JSON.stringify({
        error: {
          code: "local_stub",
          message:
            "The AI endpoint is not served by the local static server. Deploy to Vercel/Netlify/Cloudflare to get real answers.",
        },
      }),
      "application/json; charset=utf-8"
    );
  }

  if (urlPath.startsWith("/api/")) {
    return send(
      res,
      501,
      JSON.stringify({
        error: { code: "local_stub", message: "This API route is not served locally." },
      }),
      "application/json; charset=utf-8"
    );
  }

  let file = safeJoin(ROOT, urlPath);
  if (!file) return send(res, 403, "Forbidden");

  if (existsSync(file) && statSync(file).isDirectory()) {
    file = join(file, "index.html");
  }

  // clean-URL fallback: /case/blackwood-house -> /case/blackwood-house.html
  if (!existsSync(file) && !extname(file)) {
    const html = `${file}.html`;
    if (existsSync(html)) file = html;
  }

  if (!existsSync(file)) {
    // SPA fallback: clean URLs such as /case/blackwood-house are served by
    // the client-side router. Only requests for a missing *file* 404.
    if (!extname(file)) {
      const index = join(ROOT, "index.html");
      if (existsSync(index)) {
        res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-store" });
        return createReadStream(index).pipe(res);
      }
    }
    const notFound = join(ROOT, "404.html");
    if (existsSync(notFound)) {
      res.writeHead(404, { "Content-Type": MIME[".html"] });
      return createReadStream(notFound).pipe(res);
    }
    return send(res, 404, "Not found");
  }

  const type = MIME[extname(file).toLowerCase()] || "application/octet-stream";
  res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
  createReadStream(file).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`\n  RKS Mystery World (dev)\n  -> http://${HOST}:${PORT}\n`);
});
