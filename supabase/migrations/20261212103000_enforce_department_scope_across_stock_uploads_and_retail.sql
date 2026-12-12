create or replace function private.can_access_department(p_department text)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select exists (
    select 1 from public.profiles p
    where p.user_id=(select auth.uid()) and p.status='active' and p.deleted_at is null
      and (
        p.is_super_admin is true
        or lower(trim(coalesce(p.designation,''))) in ('admin','general manager')
        or (
          cardinality(coalesce(p.department_access,array[]::text[]))>0
          and (case when upper(trim(coalesce(p_department,''))) in ('LLM','LMM') then 'lmm' else lower(trim(coalesce(p_department,''))) end)
            = any(select case when upper(trim(a.dept)) in ('LLM','LMM') then 'lmm' else lower(trim(a.dept)) end
                  from unnest(coalesce(p.department_access,array[]::text[])) as a(dept))
        )
        or (
          cardinality(coalesce(p.department_access,array[]::text[]))=0
          and (case when upper(trim(coalesce(p_department,''))) in ('LLM','LMM') then 'lmm' else lower(trim(coalesce(p_department,''))) end)
            = (case when upper(trim(coalesce(p.department,''))) in ('LLM','LMM') then 'lmm' else lower(trim(coalesce(p.department,''))) end)
        )
      )
  );
$function$;
revoke all on function private.can_access_department(text) from public;
grant execute on function private.can_access_department(text) to authenticated;

drop policy if exists department_insert_vehicles on public.vehicles;
create policy department_insert_vehicles on public.vehicles as restrictive for insert to authenticated
with check (private.can_access_department(department));

drop policy if exists department_insert_stock_import_batches on public.stock_import_batches;
create policy department_insert_stock_import_batches on public.stock_import_batches as permissive for insert to authenticated
with check (
  private.can_access_department(department)
  and (private.has_permission('common_excel_upload'::public.app_module,'create'::public.app_action)
       or private.has_permission('backup_restore'::public.app_module,'restore'::public.app_action))
);

drop policy if exists stock_import_batches_department_scope on public.stock_import_batches;
create policy stock_import_batches_department_scope on public.stock_import_batches as restrictive for select to authenticated
using (private.can_access_department(department));

drop policy if exists vehicle_exit_records_insert on public.vehicle_exit_records;
create policy vehicle_exit_records_insert on public.vehicle_exit_records as permissive for insert to authenticated
with check (
  created_by=(select auth.uid())
  and private.can_access_department(department)
  and private.has_permission('stock_register'::public.app_module,'view'::public.app_action)
  and exists (
    select 1 from public.profiles p
    where p.user_id=(select auth.uid()) and p.status='active' and p.deleted_at is null
      and (p.is_super_admin is true or p.designation=any(array[
        'Super Admin','Admin','General Manager','Manager','HR','DMS','Accountant'
      ]::text[]))
  )
);

create or replace function public.import_stock_vehicles(p_rows jsonb,p_file_name text default 'Stock Report'::text)
returns integer language plpgsql set search_path to 'public','private','pg_temp'
as $function$
declare v_inserted integer:=0;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not private.has_permission('common_excel_upload'::public.app_module,'create'::public.app_action)
     and not private.is_super_admin() then
    raise exception 'You do not have Excel Upload create permission';
  end if;
  if jsonb_typeof(p_rows)<>'array' then raise exception 'Import rows must be a JSON array'; end if;
  if exists (
    select 1 from jsonb_to_recordset(p_rows) as x(department text)
    where x.department is null
      or not private.can_access_department(case when upper(trim(x.department))='LLM' then 'LMM' else x.department end)
  ) then
    raise exception 'Excel upload is restricted to your assigned department. Remove rows from other departments and upload again.';
  end if;
  with incoming as (
    select * from jsonb_to_recordset(p_rows) as x(
      department text,chassis_number text,excel_number text,model text,variant text,seating text,colour text,
      oem_invoice_date date,engine_number text,sc_name text,customer_name text,status text,stage text,place text,
      source text,imported_at timestamptz,created_by uuid)
  ), cleaned as (
    select upper(btrim(department)) department,upper(btrim(chassis_number)) chassis_number,
      nullif(upper(btrim(excel_number)),'') excel_number,coalesce(nullif(btrim(model),''),'Unknown') model,
      nullif(btrim(variant),'') variant,nullif(btrim(seating),'') seating,nullif(btrim(colour),'') colour,
      oem_invoice_date,nullif(btrim(engine_number),'') engine_number,nullif(btrim(sc_name),'') sc_name,
      nullif(btrim(customer_name),'') customer_name,coalesce(nullif(btrim(status),''),'Received') status,
      coalesce(nullif(btrim(stage),''),'OPEN') stage,nullif(btrim(place),'') place,
      coalesce(nullif(btrim(source),''),'standard_stock_report') source,imported_at,created_by
    from incoming
    where department is not null and upper(btrim(department)) in ('PERSONAL','EV','COMMERCIAL','LLM','LMM')
      and chassis_number is not null and btrim(chassis_number)<>'' and oem_invoice_date>=date '2025-01-01'
  ), deduped as (
    select c.*,row_number() over(partition by chassis_number order by oem_invoice_date desc nulls last) cr,
      case when excel_number is null then 1 else row_number() over(partition by excel_number order by oem_invoice_date desc nulls last) end vr
    from cleaned c
  ), inserted as (
    insert into public.vehicles(department,chassis_number,excel_number,model,variant,seating,colour,oem_invoice_date,
      engine_number,sc_name,customer_name,status,stage,place,source,imported_at,created_by)
    select case department when 'EV' then 'EV' when 'LLM' then 'LMM' when 'LMM' then 'LMM'
      when 'PERSONAL' then 'Personal' when 'COMMERCIAL' then 'Commercial' end,
      chassis_number,excel_number,model,variant,seating,colour,oem_invoice_date,engine_number,sc_name,customer_name,
      status,stage,place,source,coalesce(imported_at,now()),created_by
    from deduped where cr=1 and vr=1 on conflict do nothing returning id
  )
  select count(*) into v_inserted from inserted;
  return v_inserted;
end;
$function$;

create or replace function public.classify_vehicle_exit(
  p_exit_record_id uuid,p_exit_type text,p_exit_date date default current_date,
  p_reason text default null,p_destination text default null,p_customer_name text default null,p_notes text default null
)
returns public.vehicle_exit_records language plpgsql security definer set search_path to ''
as $function$
declare
  v_uid uuid:=auth.uid();
  v_exit public.vehicle_exit_records%rowtype;
  v_vehicle public.vehicles%rowtype;
  v_type text:=upper(coalesce(p_exit_type,''));
  v_status text;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  if v_type not in ('RETAIL','STOCK_OUT','DEMO','DAMAGE','TRANSFER_OUT','OTHER') then raise exception 'Choose a valid exit classification.'; end if;
  if p_exit_date is null then raise exception 'Exit date is required.'; end if;
  if v_type<>'RETAIL' and coalesce(trim(p_reason),'')='' then raise exception 'Please enter the reason for this stock exit.'; end if;
  select * into v_exit from public.vehicle_exit_records where id=p_exit_record_id for update;
  if not found then raise exception 'Exit record not found.'; end if;
  if v_exit.approval_status='PENDING' or v_exit.exit_type='PENDING_EXIT' then raise exception 'Pending entries must be edited and approved from the Retail Register.'; end if;
  if v_exit.approval_status<>'APPROVED' then raise exception 'This exit record is not approved.'; end if;
  select * into v_vehicle from public.vehicles where id=v_exit.vehicle_id for update;
  if not found then raise exception 'Linked vehicle record not found.'; end if;
  if not exists(
    select 1 from public.profiles p
    where p.user_id=v_uid and p.status='active' and p.deleted_at is null
      and (p.is_super_admin is true or p.designation=any(array['Super Admin','Admin','General Manager','Manager','HR','DMS','Accountant']::text[]))
      and private.can_access_department(v_vehicle.department)
  ) then raise exception 'You do not have permission to edit this Retail Register record.'; end if;
  v_status:=case v_type when 'RETAIL' then 'Delivered' when 'STOCK_OUT' then 'Stock Out'
    when 'DEMO' then 'Moved to Demo' when 'DAMAGE' then 'Moved to Damage'
    when 'TRANSFER_OUT' then 'Transferred Out' else 'Moved Out - Other' end;
  update public.vehicles set stage=v_type,status=v_status,
    customer_name=coalesce(nullif(trim(p_customer_name),''),customer_name),
    retail_date=case when v_type='RETAIL' then p_exit_date else null end,
    retailed_by=case when v_type='RETAIL' then v_uid else null end,
    updated_by=v_uid,updated_at=now()
  where id=v_vehicle.id;
  update public.vehicle_exit_records
  set exit_type=v_type,approval_status='APPROVED',exit_date=p_exit_date,
    reason=nullif(trim(coalesce(p_reason,'')),''),
    destination=nullif(trim(coalesce(p_destination,'')),''),
    customer_name=coalesce(nullif(trim(p_customer_name),''),v_vehicle.customer_name),
    sc_name=v_vehicle.sc_name,
    vehicle_snapshot=coalesce(vehicle_snapshot,'{}'::jsonb)||to_jsonb(v_vehicle)
      ||jsonb_build_object('exit_type',v_type,'exit_date',p_exit_date,
        'reason',nullif(trim(coalesce(p_reason,'')),''),
        'destination',nullif(trim(coalesce(p_destination,'')),''),
        'notes',nullif(trim(coalesce(p_notes,'')),''))
  where id=p_exit_record_id returning * into v_exit;
  return v_exit;
end;
$function$;