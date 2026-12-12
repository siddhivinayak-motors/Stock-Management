import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "Server restore configuration is missing." }, 500);
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false, autoRefreshToken: false } });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await caller.auth.getUser();
  if (authError || !authData.user) return json({ error: "Invalid or expired session." }, 401);
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("user_id,status,designation,is_super_admin")
    .eq("user_id", authData.user.id).maybeSingle();
  const isRoot = !!profile && (profile.is_super_admin === true || String(profile.designation || "").trim().toLowerCase() === "super admin");
  if (profileError || !profile || profile.status !== "active" || !isRoot) {
    return json({ error: "Only the active Super Admin can restore a database backup." }, 403);
  }
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON request." }, 400); }
  const payload = body?.payload;
  if (!payload || payload.format !== "SVM-SUPABASE-BUSINESS-BACKUP" || payload.version !== 1 ||
      payload.backupScope !== "all_departments" || !payload.tables || typeof payload.tables !== "object") {
    return json({ error: "Only a supported full-system database backup can be restored." }, 400);
  }
  try {
    const { data, error } = await admin.rpc("restore_business_backup", {
      p_actor_id: authData.user.id,
      p_payload: payload,
    });
    if (error) {
      console.error("business-restore RPC failed", error);
      return json({ error: error.message || "Restore transaction failed. No partial restore was committed." }, 400);
    }
    return json(data || { success: true });
  } catch (error) {
    console.error("business-restore failed", error);
    return json({ error: error instanceof Error ? error.message : "Database restore failed." }, 500);
  }
});