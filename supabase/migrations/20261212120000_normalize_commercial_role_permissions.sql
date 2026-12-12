-- Normalize Commercial-only staff permissions to their designation baseline.
-- Department assignments are intentionally preserved.
update public.employee_permissions ep
set actions = case ep.module::text
  when 'dashboard' then array['view']::public.app_action[]
  when 'stock_register' then array['view']::public.app_action[]
  when 'stock_hold_management' then array['view','create']::public.app_action[]
  when 'price_list_management' then array['view']::public.app_action[]
  when 'quotation_management' then array['view','create','edit']::public.app_action[]
  when 'retail_reports' then array['view']::public.app_action[]
  when 'otf_management' then array['view','create','edit']::public.app_action[]
  else ep.actions
end,
updated_at = now()
from public.profiles p
where p.user_id = ep.user_id and p.status = 'active' and p.deleted_at is null
  and p.designation = 'Executive'
  and ('Commercial' = any(coalesce(p.department_access, array[]::text[])) or p.department = 'Commercial')
  and ep.module::text in ('dashboard','stock_register','stock_hold_management','price_list_management','quotation_management','retail_reports','otf_management');

-- A Manager assigned only to Commercial receives the Manager baseline, not organization-admin actions.
update public.employee_permissions ep
set actions = case ep.module::text
  when 'dashboard' then array['view']::public.app_action[]
  when 'stock_register' then array['view','create','edit','delete','export']::public.app_action[]
  when 'stock_hold_management' then array['view','create','approve']::public.app_action[]
  when 'price_list_management' then array['view']::public.app_action[]
  when 'quotation_management' then array['view','create','edit','approve','export']::public.app_action[]
  when 'employee_management' then array['view','create','edit','delete','manage_users']::public.app_action[]
  when 'common_excel_upload' then array['view','create']::public.app_action[]
  when 'retail_reports' then array['view']::public.app_action[]
  when 'otf_management' then array['view','create','edit','approve','delete','export']::public.app_action[]
  else ep.actions
end,
updated_at = now()
from public.profiles p
where p.user_id = ep.user_id and p.status = 'active' and p.deleted_at is null
  and p.designation = 'Manager'
  and coalesce(array_length(p.department_access,1),0) = 1
  and p.department_access @> array['Commercial']::text[]
  and ep.module::text in ('dashboard','stock_register','stock_hold_management','price_list_management','quotation_management','employee_management','common_excel_upload','retail_reports','otf_management');
