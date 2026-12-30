/**
 * functions/api/moderate.js - Cloudflare Pages Function for moderation.
 *
 * Requires SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MODERATION_ADMIN_TOKEN
 * in Cloudflare Pages environment variables.
 */

import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  (globalThis.SUPABASE_URL || "").toString(),
  (globalThis.SUPABASE_SERVICE_ROLE_KEY || "").toString(),
  { auth: { persistSession: false } }
);

export async function onRequestPost({ request, env }) {
  const adminToken = request.headers.get("x-admin-token");
  if (adminToken !== env.MODERATION_ADMIN_TOKEN) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { action, submissionId } = body;

  if (!action || !submissionId) {
    return new Response(JSON.stringify({ error: "Missing action or submissionId" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const sb = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  try {
    if (action === "approve") {
      const { error } = await sb
        .from("submissions")
        .update({ status: "approved", updated_at: new Date().toISOString() })
        .eq("id", submissionId);
      if (error) throw error;
      return new Response(JSON.stringify({ success: true, status: "approved" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (action === "reject") {
      const { error } = await sb
        .from("submissions")
        .update({ status: "rejected", updated_at: new Date().toISOString() })
        .eq("id", submissionId);
      if (error) throw error;
      return new Response(JSON.stringify({ success: true, status: "rejected" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (action === "delete") {
      const { error } = await sb.from("submissions").delete().eq("id", submissionId);
      if (error) throw error;
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (action === "list-pending") {
      const { data, error } = await sb
        .from("submissions")
        .select("*")
        .eq("status", "pending")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return new Response(JSON.stringify({ submissions: data || [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Invalid action" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[moderate] error:", err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}