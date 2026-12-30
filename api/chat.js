/**
 * api/chat.js - Vercel serverless function for the AI investigation assistant.
 *
 * Environment variables (set in the Vercel dashboard, never in the repo):
 *   ANTHROPIC_API_KEY      sk-ant-...        (required)
 *   ANTHROPIC_MODEL        claude-sonnet-5   (optional - this is the default)
 *   RATE_LIMIT_PER_MINUTE  6
 *   RATE_LIMIT_PER_DAY     30
 */

import { Readable } from "node:stream";
import {
  buildSystemPrompt,
  validateRequest,
  checkRateLimit,
  clientKey,
  openAnthropicStream,
  transformAnthropicStream,
  DEFAULT_MODEL,
} from "./_shared/chat-core.js";

export const config = {
  runtime: "nodejs20.x",
  maxDuration: 60,
};

/* ------------------------------------------------------------------ *
 * helpers
 * ------------------------------------------------------------------ */

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
      resolve(req.body);
      return;
    }
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 100_000) {
        reject(new Error("payload_too_large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    req.on("error", reject);
  });
}

/* ------------------------------------------------------------------ *
 * handler
 * ------------------------------------------------------------------ */

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    return sendJson(res, 405, {
      error: { code: "method_not_allowed", message: "Use POST." },
    });
  }

  const headersObject = new Headers({
    "x-forwarded-for": req.headers["x-forwarded-for"] || "",
    "cf-connecting-ip": req.headers["cf-connecting-ip"] || "",
    "x-real-ip": req.headers["x-real-ip"] || "",
    "user-agent": req.headers["user-agent"] || "",
  });

  const key = clientKey(req, headersObject);
  const limit = checkRateLimit(key);

  if (!limit.allowed) {
    return sendJson(res, 429, {
      error: { code: limit.code, message: limit.message },
      remaining: limit.remaining,
    });
  }

  let body;
  try {
    body = await readBody(req);
  } catch {
    return sendJson(res, 400, {
      error: { code: "bad_request", message: "Could not read the request body." },
    });
  }

  const validated = validateRequest(body);
  if (!validated.ok) {
    return sendJson(res, validated.status, {
      error: { code: validated.code, message: validated.message },
      remaining: limit.remaining,
    });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return sendJson(res, 503, {
      error: {
        code: "server_misconfigured",
        message:
          "The assistant is not configured yet - the server is missing the ANTHROPIC_API_KEY environment variable.",
      },
    });
  }

  const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
  const system = buildSystemPrompt(validated.mode);

  let upstream;
  try {
    upstream = await openAnthropicStream({
      apiKey,
      model,
      system,
      messages: validated.messages,
    });
  } catch {
    return sendJson(res, 502, {
      error: {
        code: "network_error",
        message: "Could not reach the model provider. Please try again.",
      },
    });
  }

  if (!upstream.ok) {
    let detail = "The model provider rejected the request.";
    try {
      const data = await upstream.json();
      detail = data?.error?.message || detail;
    } catch {
      /* keep the default message */
    }
    return sendJson(res, 502, {
      error: { code: "provider_error", message: detail },
    });
  }

  const stream = transformAnthropicStream(upstream, { remaining: limit.remaining });

  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
    "x-content-type-options": "nosniff",
  });

  await new Promise((resolve) => {
    Readable.fromWeb(stream).pipe(res);
    res.on("finish", resolve);
    res.on("close", resolve);
  });
}
