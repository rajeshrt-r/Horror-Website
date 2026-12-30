/**
 * api/moderate.js - Server-side moderation endpoints.
 *
 * Uses the Supabase SERVICE_ROLE_KEY (never exposed to the browser).
 * Deploy as a Vercel/Netlify/Cloudflare function at /api/moderate.
 *
 * Required env vars:
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

export default async function handler(req, res) {
  // Only allow POST
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Simple admin token check (replace with proper admin auth in production)
  const adminToken = req.headers["x-admin-token"] || req.body?.admin_token;
  if (adminToken !== process.env.MODERATION_ADMIN_TOKEN) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { action, submissionId } = req.body;

  if (!action || !submissionId) {
    return res.status(400).json({ error: "Missing action or submissionId" });
  }

  try {
    if (action === "approve") {
      const { error } = await supabase
        .from("submissions")
        .update({ status: "approved", updated_at: new Date().toISOString() })
        .eq("id", submissionId);

      if (error) throw error;

      return res.json({ success: true, status: "approved" });
    }

    if (action === "reject") {
      const { error } = await supabase
        .from("submissions")
        .update({ status: "rejected", updated_at: new Date().toISOString() })
        .eq("id", submissionId);

      if (error) throw error;

      return res.json({ success: true, status: "rejected" });
    }

    if (action === "delete") {
      const { error } = await supabase.from("submissions").delete().eq("id", submissionId);
      if (error) throw error;
      return res.json({ success: true });
    }

    if (action === "list-pending") {
      const { data, error } = await supabase
        .from("submissions")
        .select("*")
        .eq("status", "pending")
        .order("created_at", { ascending: true });

      if (error) throw error;
      return res.json({ submissions: data || [] });
    }

    return res.status(400).json({ error: "Invalid action" });
  } catch (err) {
    console.error("[moderate] error:", err);
    return res.status(500).json({ error: err.message });
  }
}