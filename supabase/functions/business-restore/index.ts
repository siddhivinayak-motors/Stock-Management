import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import * as XLSX from "npm:xlsx@0.18.5";
import JSZip from "npm:jszip@3.10.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const BUCKET = "svm-backup-restore-staging";
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const TABLES = [
  "vehicles","quotations","price_list_versions","price_list_import_batches","stock_import_batches",
  "stock_holds","vehicle_exit_records","vehicle_stock_archive","quotation_items",
  "quotation_vehicle_legacy_archive","price_list_items","price_list_import_items",
  "otf_order_books","quotation_company_settings",
];
const SHEET_TABLES: Record<string,string> = {
  vehicles:"vehicles", quotations:"quotations", price_list_versions:"price_list_versions",
  price_list_import_batches:"price_list_import_batches", stock_import_batches:"stock_import_batches",
  stock_holds:"stock_holds", vehicle_exit_records:"vehicle_exit_records",
  vehicle_stock_archive:"vehicle_stock_archive", quotation_items:"quotation_items",
  quotation_vehicle_legacy_archiv:"quotation_vehicle_legacy_archive",
  quotation_vehicle_legacy_archive:"quotation_vehicle_legacy_archive",
  price_list_items:"price_list_items", price_list_import_items:"price_list_import_items",
  otf_order_books:"otf_order_books", quotation_company_settings:"quotation_company_settings",
  "Vehicle Stock":"vehicles", "All Quotations":"quotations", "Quotation Items":"quotation_items",
  "Legacy Vehicle Archive":"quotation_vehicle_legacy_archive", "Stock Holds":"stock_holds",
  "Retail Exit Records":"vehicle_exit_records", "Vehicle Stock Archive":"vehicle_stock_archive",
  "OTF Records":"otf_order_books", "Stock Import Batches":"stock_import_batches",
  "Price Import Batches":"price_list_import_batches", "Price Import Items":"price_list_import_items",
  "Price List Versions":"price_list_versions", "All Price List Items":"price_list_items",
  "Company Settings":"quotation_company_settings",
};
const JSON_FIELDS: Record<string,string[]> = {
  quotations:["terms","bank_details"],
  otf_order_books:["quotation_snapshot","vehicle_snapshot","exchange_details","accessories_details","payment_details","terms"],
  price_list_import_items:["source_payload","validation_messages"],
  price_list_items:["other_data"],
  quotation_company_settings:["terms","bank_details","helplines"],
  vehicle_exit_records:["vehicle_snapshot"],
  vehicle_stock_archive:["payload"],
};
const NON_TEXT_FIELDS: Record<string,string[]> = {
  otf_order_books:["id","quotation_id","vehicle_id","booking_amount","booking_date","dob","marriage_anniversary","nominee_age","created_by","updated_by","created_at","updated_at","is_external_vehicle"],
  price_list_import_batches:["id","total_rows","valid_rows","duplicate_rows","error_rows","uploaded_by","reviewed_by","reviewed_at","published_version_id","created_at","updated_at"],
  price_list_import_items:["id","batch_id","row_number","ex_showroom","rto","created_at"],
  price_list_items:["id","version_id","ex_showroom","rto"],
  price_list_versions:["id","row_count","published_by","published_at"],
  quotation_company_settings:["id","updated_by","updated_at"],
  quotation_items:["id","quotation_id","line_no","amount","is_discount","is_custom"],
  quotation_vehicle_legacy_archive:["quotation_id","archived_at"],
  quotations:["id","quote_date","vehicle_count","subtotal","discount","total","approved_by","approved_at","print_count","created_by","updated_by","created_at","updated_at"],
  stock_holds:["id","vehicle_id","approver_id","approved_at","created_by","created_at","updated_at"],
  stock_import_batches:["id","imported_rows","skipped_rows","error_rows","created_by","created_at"],
  vehicle_exit_records:["id","vehicle_id","exit_date","created_by","created_at"],
  vehicle_stock_archive:["original_id","archived_at"],
  vehicles:["id","manufacturing_year","oem_invoice_date","imported_at","created_by","updated_by","created_at","updated_at","retail_date","retailed_by","sr_no","ageing","alloted_date","alloted_ageing","source_row"],
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});
const emptyTables = () => Object.fromEntries(TABLES.map(name => [name, [] as any[]]));
function parseJsonFields(table:string,row:any) {
  for (const field of NON_TEXT_FIELDS[table] || []) {
    if (row[field] === "" || row[field] === undefined) row[field] = null;
  }
  for (const field of JSON_FIELDS[table] || []) {
    const value = row[field];
    if (value === "" || value === undefined) row[field] = null;
    else if (typeof value === "string") {
      try { row[field] = JSON.parse(value); }
      catch { throw new Error("Invalid structured value in " + table + "." + field + "."); }
    }
  }
  return row;
}
function readWorkbook(bytes:ArrayBuffer, requireFull=false) {
  const wb = XLSX.read(bytes,{type:"array",cellDates:true});
  const tables:any = emptyTables();
  const found = new Set<string>();
  for (const sheetName of wb.SheetNames || []) {
    const table = SHEET_TABLES[String(sheetName || "").trim()];
    if (!table) continue;
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName],{defval:null,raw:true});
    tables[table] = rows
      .filter((row:any) => row && Object.keys(row).some(k => row[k] !== null && row[k] !== ""))
      .map((row:any) => parseJsonFields(table,row));
    found.add(table);
  }
  if (requireFull) {
    const missing = TABLES.filter(name => !found.has(name));
    if (missing.length) throw new Error("Raw Data Archive is incomplete. Missing sheets: " + missing.join(", "));
  }
  if (!found.size) throw new Error("This Excel workbook has no supported backup data sheets.");
  return {tables,found:[...found]};
}
function rowCount(tables:any) {
  return Object.values(tables).reduce((sum:any,rows:any) => sum + (Array.isArray(rows) ? rows.length : 0),0);
}
async function parseZip(bytes:ArrayBuffer) {
  const zip = await JSZip.loadAsync(bytes,{checkCRC32:true});
  const archive = zip.file("99_Raw_Data_Archive.xlsx");
  const summaryFile = zip.file("00_Backup_Summary.xlsx");
  if (!archive || !summaryFile) throw new Error("ZIP is not a supported Siddhivinayak full backup. Required archive or summary workbook is missing.");
  const summaryWb = XLSX.read(await summaryFile.async("arraybuffer"),{type:"array"});
  const summaryRows = XLSX.utils.sheet_to_json(summaryWb.Sheets[summaryWb.SheetNames[0]],{defval:"",raw:true}) as any[];
  const summary = Object.fromEntries(summaryRows.map(row => [String(row.Field || "").trim(),row.Value]));
  if (String(summary["Backup Scope"] || "").trim().toLowerCase() !== "all departments") {
    throw new Error("ZIP Restore accepts only a full All Departments backup.");
  }
  const deptText = String(summary["Department Scope"] || "").toLowerCase();
  if (!["personal","ev","commercial","lmm"].every(d => deptText.includes(d))) {
    throw new Error("ZIP backup does not contain all four departments.");
  }
  const parsed = readWorkbook(await archive.async("arraybuffer"),true);
  return {tables:parsed.tables,createdAt:summary["Backup Created At"] || null,full:true};
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({error:"Method not allowed."},405);
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({error:"Server restore configuration is missing."},500);
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json({error:"Authentication required."},401);
  const caller = createClient(url,anonKey,{global:{headers:{Authorization:authHeader}},auth:{persistSession:false,autoRefreshToken:false}});
  const admin = createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:authData,error:authError} = await caller.auth.getUser();
  if (authError || !authData.user) return json({error:"Invalid or expired session."},401);
  const {data:profile,error:profileError} = await admin.from("profiles")
    .select("user_id,status,designation,is_super_admin")
    .eq("user_id",authData.user.id).maybeSingle();
  const isRoot = !!profile && (profile.is_super_admin === true || String(profile.designation || "").trim().toLowerCase() === "super admin");
  if (profileError || !profile || profile.status !== "active" || !isRoot) {
    return json({error:"Only the active Super Admin can restore a database backup."},403);
  }
  let body:any;
  try { body = await req.json(); } catch { return json({error:"Invalid restore request."},400); }
  const mode = String(body?.mode || "");
  const validateOnly = body?.validateOnly === true;
  const paths = Array.isArray(body?.storagePaths) ? body.storagePaths.map((x:any)=>String(x||"")) : [];
  if (!["zip","excel"].includes(mode) || !paths.length || paths.length > 15) return json({error:"Select a supported ZIP or Excel backup file."},400);
  if (paths.some((p:string)=>!p.startsWith(authData.user.id + "/") || p.includes("..") || p.startsWith("/"))) {
    return json({error:"Invalid temporary restore file path."},400);
  }
  let keepForConfirmation = false;
  try {
    const downloaded:any[] = [];
    let totalBytes = 0;
    for (const path of paths) {
      const {data,error} = await admin.storage.from(BUCKET).download(path);
      if (error || !data) throw new Error("Unable to read uploaded restore file: " + path);
      totalBytes += data.size;
      if (data.size > MAX_FILE_BYTES || totalBytes > MAX_FILE_BYTES) throw new Error("Restore files exceed the 100 MB processing limit.");
      downloaded.push({path,bytes:await data.arrayBuffer(),name:path.split("/").pop() || ""});
    }
    let tables:any = emptyTables();
    let full = false;
    if (mode === "zip") {
      if (downloaded.length !== 1 || !downloaded[0].name.toLowerCase().endsWith(".zip")) throw new Error("Upload exactly one ZIP backup file.");
      const parsed = await parseZip(downloaded[0].bytes);
      tables = parsed.tables; full = true;
    } else if (downloaded.some(x => x.name.toLowerCase().includes("99_raw_data_archive"))) {
      if (downloaded.length !== 1) throw new Error("Select the Raw Data Archive workbook by itself, or select individual data workbooks.");
      tables = readWorkbook(downloaded[0].bytes,true).tables;
    } else {
      const seen = new Set<string>();
      for (const item of downloaded) {
        if (!item.name.toLowerCase().endsWith(".xlsx") && !item.name.toLowerCase().endsWith(".xls")) throw new Error("Excel Restore accepts Excel workbooks only.");
        const parsed = readWorkbook(item.bytes,false);
        for (const table of parsed.found) {
          if (seen.has(table)) throw new Error("Selected workbooks contain duplicate data for " + table + ". Select one source workbook per data group.");
          seen.add(table);
          tables[table] = parsed.tables[table];
        }
      }
      if (!seen.size) throw new Error("No supported data sheets were found in the selected workbooks.");
    }
    const totalRows = rowCount(tables);
    if (!totalRows) throw new Error("Selected backup contains no restorable records.");
    const rowCounts = Object.fromEntries(Object.entries(tables).map(([name,rows]:any)=>[name,rows.length]));
    if (validateOnly) {
      keepForConfirmation = true;
      return json({validated:true,fullBackup:full,restoredRows:totalRows,rowCounts,tableNames:Object.keys(rowCounts).filter(k=>rowCounts[k]>0)});
    }
    if (body?.confirm !== true) throw new Error("Restore confirmation is required.");
    const payload = {
      format:"SVM-SUPABASE-BUSINESS-BACKUP",version:1,createdAt:null,
      requestedBy:{userId:authData.user.id,email:authData.user.email || null},
      backupScope:"all_departments",departmentScope:["Personal","EV","Commercial","LMM"],
      totalRows,rowCounts,tables,
    };
    const {data,error} = await admin.rpc("restore_business_backup",{p_actor_id:authData.user.id,p_payload:payload});
    if (error) {
      console.error("business-restore RPC failed",error);
      return json({error:error.message || "Restore transaction failed. No partial restore was committed."},400);
    }
    return json({...data,fullBackup:full,restoredRows:totalRows});
  } catch (error) {
    console.error("business-restore failed",error);
    return json({error:error instanceof Error ? error.message : "Database restore failed."},400);
  } finally {
    if (!keepForConfirmation) {
      try { await admin.storage.from(BUCKET).remove(paths); }
      catch (cleanupError) { console.warn("Restore staging cleanup failed",cleanupError); }
    }
  }
});