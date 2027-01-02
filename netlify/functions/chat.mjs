/**
 * netlify/functions/chat.mjs - Netlify serverless function.
 *
 * Environment variables (Netlify -> Site configuration -> Environment variables):
 *   ANTHROPIC_API_KEY      sk-ant-...        (required)
 *   ANTHROPIC_MODEL        claude-sonnet-5   (optional - this is the default)
 *   RATE_LIMIT_PER_MINUTE  6
 *   RATE_LIMIT_PER_DAY     30
 *
 * netlify.toml redirects /api/chat to this function.
 */

import {
  buildSystemPrompt,
  validateRequest,
  checkRateLimit,
  clientKey,
  openAnthropicStream,
  transformAnthropicStream,
  DEFAULT_MODEL,
} from "./_shared/chat-core.js";

export default async (req) => {
  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: { code: "method_not_allowed", message: "Use POST." } }),
      {
        status: 405,
        headers: { "content-type": "application/json; charset=utf-8", allow: "POST" },
      }
    );
  }

  const key = clientKey(req, req.headers);

  let body;
  try {
    body = await req.json();
  } catch {
    return new Response(
      JSON.stringify({
        error: { code: "bad_request", message: "Could not read the request body." },
      }),
      { status: 400, headers: { "content-type": "application/json; charset=utf-8" } }
    );
  }

  const validated = validateRequest(body);
  if (!validated.ok) {
    return new Response(
      JSON.stringify({
        error: { code: validated.code, message: validated.message },
      }),
      { status: validated.status, headers: { "content-type": "application/json; charset=utf-8" } }
    );
  }

  // Rate limit only well-formed requests - malformed bodies are rejected
  // above without burning the caller's quota.
  const limit = checkRateLimit(key);

  if (!limit.allowed) {
    return new Response(
      JSON.stringify({
        error: { code: limit.code, message: limit.message },
        remaining: limit.remaining,
      }),
      { status: 429, headers: { "content-type": "application/json; charset=utf-8" } }
    );
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return new Response(
      JSON.stringify({
        error: {
          code: "server_misconfigured",
          message:
            "The assistant is not configured yet - the server is missing the ANTHROPIC_API_KEY environment variable.",
        },
      }),
      { status: 503, headers: { "content-type": "application/json; charset=utf-8" } }
    );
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
    return new Response(
      JSON.stringify({
        error: {
          code: "network_error",
          message: "Could not reach the model provider. Please try again.",
        },
      }),
      { status: 502, headers: { "content-type": "application/json; charset=utf-8" } }
    );
  }

  if (!upstream.ok) {
    let detail = "The model provider rejected the request.";
    try {
      const data = await upstream.json();
      detail = data?.error?.message || detail;
    } catch {
      /* keep the default message */
    }
    return new Response(
      JSON.stringify({ error: { code: "provider_error", message: detail } }),
      { status: 502, headers: { "content-type": "application/json; charset=utf-8" } }
    );
  }

  const stream = transformAnthropicStream(upstream, { remaining: limit.remaining });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff",
    },
  });
};
