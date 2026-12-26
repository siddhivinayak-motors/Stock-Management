-- Commercial OTF draft support.
-- Commercial may be saved before a chassis/vehicle/address is assigned.
-- Other departments retain the original mandatory stock/external vehicle and address validations.
begin;

alter table public.otf_order_books
  alter column chassis_number drop not null,
  alter column model drop not null;

create or replace function public.validate_otf_order_book_vehicle()
returns trigger
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
  v public.vehicles%rowtype;
begin
  new.chassis_number := upper(regexp_replace(trim(coalesce(new.chassis_number,'')), '\\s+', '', 'g'));

  -- A Commercial booking may be saved as a draft without a vehicle.
  -- Later, an editor can add chassis/model details through OTF Management.
  if new.department = 'Commercial' and new.vehicle_id is null and not new.is_external_vehicle then
    return new;
  end if;

  if new.chassis_number = '' then
    raise exception 'Chassis number is required.' using errcode='23514';
  end if;

  if new.vehicle_id is not null then
    select * into v from public.vehicles where id=new.vehicle_id;
    if not found then
      raise exception 'Selected stock vehicle no longer exists.' using errcode='23503';
    end if;
    if v.department <> new.department
       or upper(regexp_replace(trim(v.chassis_number), '\\s+', '', 'g')) <> new.chassis_number then
      raise exception 'Chassis number does not match the selected department stock vehicle.' using errcode='23514';
    end if;
    if upper(regexp_replace(trim(coalesce(v.model,'')), '[^A-Z0-9]', '', 'g')) <> upper(regexp_replace(trim(coalesce(new.model,'')), '[^A-Z0-9]', '', 'g'))
       or upper(regexp_replace(trim(coalesce(v.variant,'')), '[^A-Z0-9]', '', 'g')) <> upper(regexp_replace(trim(coalesce(new.variant,'')), '[^A-Z0-9]', '', 'g')) then
      raise exception 'Selected stock vehicle model/variant does not match the OTF booking.' using errcode='23514';
    end if;
    new.is_external_vehicle := false;
  else
    if not new.is_external_vehicle then
      raise exception 'Choose a stock chassis or explicitly mark this as an external vehicle.' using errcode='23514';
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists trg_validate_otf_order_book_vehicle on public.otf_order_books;
create trigger trg_validate_otf_order_book_vehicle
before insert or update of department,vehicle_id,chassis_number,model,variant,is_external_vehicle
on public.otf_order_books
for each row
execute function public.validate_otf_order_book_vehicle();

revoke all on function public.validate_otf_order_book_vehicle() from public, anon, authenticated;
grant execute on function public.validate_otf_order_book_vehicle() to postgres;

commit;
