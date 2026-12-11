-- Keep vehicle exit history department values aligned with the canonical
-- department names used by vehicles and the Tally reconciliation workflow.
alter table public.vehicle_exit_records
  drop constraint if exists vehicle_exit_records_department_check;

alter table public.vehicle_exit_records
  add constraint vehicle_exit_records_department_check
  check (department = any (array['Personal','EV','Commercial','LMM']::text[]));
