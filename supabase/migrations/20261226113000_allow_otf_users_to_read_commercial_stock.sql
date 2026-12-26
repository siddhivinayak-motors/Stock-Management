-- OTF users with Commercial department access can read Commercial stock
-- from the OTF vehicle picker without granting general Stock Register access.
begin;

drop policy if exists vehicles_select on public.vehicles;

create policy vehicles_select
on public.vehicles
for select
to authenticated
using (
  (
    private.can_access_department(department)
    and private.has_permission('stock_register'::public.app_module, 'view'::public.app_action)
    and (
      stage <> 'PENDING_EXIT'
      or exists (
        select 1
        from public.profiles p
        where p.user_id = (select auth.uid())
          and p.status = 'active'
          and (
            p.is_super_admin = true
            or p.designation = any(array['Super Admin','Admin','General Manager','Manager'])
          )
      )
    )
  )
  or
  (
    department = 'Commercial'
    and private.can_access_department(department)
    and private.has_permission('otf_management'::public.app_module, 'view'::public.app_action)
    and stage not in ('PENDING_EXIT','RETAIL')
  )
);

commit;
