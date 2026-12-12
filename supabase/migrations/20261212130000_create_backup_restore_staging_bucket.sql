insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'svm-backup-restore-staging',
  'svm-backup-restore-staging',
  false,
  524288000,
  array[
    'application/zip',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'application/octet-stream'
  ]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Active Super Admin can upload restore files" on storage.objects;
create policy "Active Super Admin can upload restore files"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'svm-backup-restore-staging'
  and exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid()
      and p.status = 'active'
      and (p.is_super_admin is true or lower(coalesce(p.designation,'')) = 'super admin')
  )
);

drop policy if exists "Active Super Admin can delete restore files" on storage.objects;
create policy "Active Super Admin can delete restore files"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'svm-backup-restore-staging'
  and exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid()
      and p.status = 'active'
      and (p.is_super_admin is true or lower(coalesce(p.designation,'')) = 'super admin')
  )
);