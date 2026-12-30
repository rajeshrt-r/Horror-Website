/**
 * functions/api/chat.js - Cloudflare Pages Function.
 *
 * Environment variables (Cloudflare dashboard -> Pages -> Settings -> Variables):
 *   ANTHROPIC_API_KEY      sk-ant-...        (required, secret)
 *   ANTHROPIC_MODEL        claude-sonnet-5   (optional - this is the default)
 *   RATE_LIMIT_PER_MINUTE  6
 *   RATE_LIMIT_PER_DAY     30
 *
 * NOTE: Cloudflare isolates run the module per request in some plans, so the
 * in-memory rate limiter is best effort. Use Cloudflare KV / Durable Objects
 * for strict limits.
 */

import {
  buildSystemPrompt,
  validateRequest,
  checkRateLimit,
  clientKey,
  openAnthropicStream,
  transformAnthropicStream,
  DEFAULT_MODEL,
} from "../../api/_shared/chat-core.js";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

export async function onRequestPost({ request, env }) {
  const limit = checkRateLimit(clientKey(request, request.headers));

  if (!limit.allowed) {
    return json(
      { error: { code: limit.code, message: limit.message }, remaining: limit.remaining },
      429
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json(
      { error: { code: "bad_request", message: "Could not read the request body." } },
      400
    );
  }

  const validated = validateRequest(body);
  if (!validated.ok) {
    return json(
      { error: { code: validated.code, message: validated.message }, remaining: limit.remaining },
      validated.status
    );
  }

  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return json(
      {
        error: {
          code: "server_misconfigured",
          message:
            "The assistant is not configured yet - the server is missing the ANTHROPIC_API_KEY environment variable.",
        },
      },
      503
    );
  }

  const model = env.ANTHROPIC_MODEL || DEFAULT_MODEL;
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
    return json(
      {
        error: {
          code: "network_error",
          message: "Could not reach the model provider. Please try again.",
        },
      },
      502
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
    return json({ error: { code: "provider_error", message: detail } }, 502);
  }

  const stream = transformAnthropicStream(upstream, { remaining: limit.remaining });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-content-type-options": "nosniff",
    },
  });
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type",
    },
  });
}
