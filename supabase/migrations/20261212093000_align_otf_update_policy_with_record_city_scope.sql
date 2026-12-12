-- Keep OTF update scope consistent with OTF select/delete scope.
-- Managers can edit records only when the shared OTF visibility rule permits
-- access to the record's department and city.
drop policy if exists otf_order_books_update on public.otf_order_books;

create policy otf_order_books_update
on public.otf_order_books
for update
to authenticated
using (
  private.can_view_otf_record(
    department,
    created_by,
    coalesce(nullif(trim(unit_city), ''), nullif(trim(city), ''))
  )
  and private.has_permission('otf_management'::app_module, 'edit'::app_action)
  and (
    private.is_super_admin()
    or exists (
      select 1
      from public.profiles p
      where p.user_id = (select auth.uid())
        and p.status = 'active'
        and p.deleted_at is null
        and lower(trim(coalesce(p.designation, ''))) = any (
          array['admin','general manager','manager','accountant','accounts','hr','dms']
        )
    )
  )
)
with check (
  private.can_view_otf_record(
    department,
    created_by,
    coalesce(nullif(trim(unit_city), ''), nullif(trim(city), ''))
  )
  and private.has_permission('otf_management'::app_module, 'edit'::app_action)
  and (
    private.is_super_admin()
    or exists (
      select 1
      from public.profiles p
      where p.user_id = (select auth.uid())
        and p.status = 'active'
        and p.deleted_at is null
        and lower(trim(coalesce(p.designation, ''))) = any (
          array['admin','general manager','manager','accountant','accounts','hr','dms']
        )
    )
  )
);
