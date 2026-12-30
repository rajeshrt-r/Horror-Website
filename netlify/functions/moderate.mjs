/**
 * netlify/functions/moderate.mjs - Netlify edge function for moderation.
 *
 * Requires SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MODERATION_ADMIN_TOKEN
 * in Netlify environment variables.
 */

import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

export default async (req, context) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const adminToken = req.headers.get("x-admin-token");
  if (adminToken !== process.env.MODERATION_ADMIN_TOKEN) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body;
  try {
    body = await req.json();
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

  try {
    if (action === "approve") {
      const { error } = await supabase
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
      const { error } = await supabase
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
      const { error } = await supabase.from("submissions").delete().eq("id", submissionId);
      if (error) throw error;
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (action === "list-pending") {
      const { data, error } = await supabase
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
};