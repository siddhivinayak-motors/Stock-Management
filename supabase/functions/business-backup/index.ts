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
const PAGE_SIZE = 1000;
const APP_DEPARTMENTS = ["Personal", "EV", "Commercial", "LMM"];
const DB_DEPARTMENTS = ["Personal", "EV", "Commercial", "LMM", "LLM"];
const normalizeDepartment = (value: unknown) => {
  const v = String(value || "").trim().toUpperCase();
  return v === "LLM" ? "LMM" : v;
};
async function fetchAll(query: any) {
  const rows: any[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await query.range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows;
}
async function fetchByIds(client: any, table: string, column: string, ids: string[]) {
  const rows: any[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    rows.push(...await fetchAll(client.from(table).select("*").in(column, ids.slice(i, i + 200))));
  }
  return rows;
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "Server backup configuration is missing." }, 500);
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false, autoRefreshToken: false } });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await caller.auth.getUser();
  if (authError || !authData.user) return json({ error: "Invalid or expired session." }, 401);
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("user_id,status,designation,is_super_admin,department,department_access")
    .eq("user_id", authData.user.id).maybeSingle();
  if (profileError || !profile || profile.status !== "active") return json({ error: "An active employee profile is required." }, 403);
  const role = String(profile.designation || "").trim().toLowerCase();
  const isRoot = profile.is_super_admin === true || role === "super admin";
  if (!isRoot && !["admin", "general manager", "manager"].includes(role)) {
    return json({ error: "Backup is permitted only for Super Admin, Admin, General Manager and Manager." }, 403);
  }
  const isOrgWide = isRoot || role === "admin";
  const assigned = Array.isArray(profile.department_access) && profile.department_access.length
    ? profile.department_access : [profile.department].filter(Boolean);
  const scope = isOrgWide ? APP_DEPARTMENTS : APP_DEPARTMENTS.filter(d => assigned.some((x: unknown) => normalizeDepartment(x) === d));
  if (!scope.length) return json({ error: "No assigned departments are available for backup." }, 403);
  const dbScope = [...new Set(scope.flatMap(d => d === "LMM" ? ["LMM", "LLM"] : [d]))];
  try {
    const tables: Record<string, any[]> = {};
    const directDepartmentTables = [
      "vehicles", "stock_holds", "otf_order_books", "price_list_import_batches",
      "price_list_items", "price_list_versions", "quotations",
      "vehicle_exit_records", "vehicle_stock_archive",
    ];
    for (const table of directDepartmentTables) {
      tables[table] = await fetchAll(admin.from(table).select("*").in("department", dbScope));
    }
    // Stock import batches can cover more than one department (for example "Personal + EV").
    // Include a batch only when every department named in it is inside this caller's scope.
    const allImportBatches = await fetchAll(admin.from("stock_import_batches").select("*"));
    tables.stock_import_batches = isOrgWide ? allImportBatches : allImportBatches.filter((row: any) => {
      const batchDepartments = String(row.department || "").split(/[+,]/).map(normalizeDepartment).filter(Boolean);
      return batchDepartments.length > 0 && batchDepartments.every((d: string) => scope.includes(d));
    });
    const quotationIds = tables.quotations.map((r: any) => r.id).filter(Boolean);
    tables.quotation_items = quotationIds.length ? await fetchByIds(admin, "quotation_items", "quotation_id", quotationIds) : [];
    tables.quotation_vehicle_legacy_archive = quotationIds.length
      ? await fetchByIds(admin, "quotation_vehicle_legacy_archive", "quotation_id", quotationIds) : [];
    const batchIds = tables.price_list_import_batches.map((r: any) => r.id).filter(Boolean);
    tables.price_list_import_items = batchIds.length ? await fetchByIds(admin, "price_list_import_items", "batch_id", batchIds) : [];
    // This global configuration contains shared bank/contact details; only org-wide roles receive it.
    if (isOrgWide) {
      tables.quotation_company_settings = await fetchAll(admin.from("quotation_company_settings").select("*"));
    } else {
      tables.quotation_company_settings = [];
    }
    const counts = Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.length]));
    const totalRows = Object.values(counts).reduce((sum: number, n: any) => sum + Number(n || 0), 0);
    const payload = {
      format: "SVM-SUPABASE-BUSINESS-BACKUP",
      version: 1,
      createdAt: new Date().toISOString(),
      project: "Siddhivinayak-Stock-Management",
      requestedBy: { userId: authData.user.id, email: authData.user.email || null, designation: profile.designation },
      backupScope: isOrgWide ? "all_departments" : "assigned_departments",
      departmentScope: scope,
      totalRows,
      rowCounts: counts,
      excluded: ["auth.users and login credentials", "profiles and employee_permissions", "audit_logs", "Supabase Storage objects and platform configuration"],
      tables,
    };
    return json(payload);
  } catch (error) {
    console.error("business-backup failed", error);
    return json({ error: error instanceof Error ? error.message : "Database backup failed." }, 500);
  }
});