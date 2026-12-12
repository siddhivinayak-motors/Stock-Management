create or replace function private.next_monthly_quote_number(
  p_department text,
  p_customer_name text,
  p_quote_date date default current_date
)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_department text;
  v_prefix text;
  v_date date := coalesce(p_quote_date,current_date);
  v_month text;
  v_seq bigint;
  v_short_name text;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if not private.has_permission('quotation_management','create') then
    raise exception 'Quotation create permission required' using errcode='42501';
  end if;

  v_department := case upper(trim(coalesce(p_department,'')))
    when 'PERSONAL' then 'Personal'
    when 'PV' then 'Personal'
    when 'EV' then 'EV'
    when 'COMMERCIAL' then 'Commercial'
    when 'CV' then 'Commercial'
    when 'LMM' then 'LMM'
    when 'LLM' then 'LMM'
    when 'LV' then 'LMM'
    else null
  end;
  v_prefix := case v_department
    when 'Personal' then 'PV'
    when 'EV' then 'EV'
    when 'Commercial' then 'CV'
    when 'LMM' then 'LMM'
    else null
  end;

  if v_prefix is null then
    raise exception 'Invalid quotation department';
  end if;
  if not private.can_access_department(v_department) then
    raise exception 'You do not have access to this quotation department' using errcode='42501';
  end if;

  v_month := to_char(v_date,'YYYYMM');
  insert into private.quote_number_department_monthly_counters(department_key,month_key,last_value)
  values (v_prefix,v_month,1)
  on conflict (department_key,month_key) do update
    set last_value = private.quote_number_department_monthly_counters.last_value + 1
  returning last_value into v_seq;

  v_short_name := trim(regexp_replace(
    regexp_replace(upper(coalesce(p_customer_name,'')),'[^A-Z0-9 ]','','g'),
    '[[:space:]]+',' ','g'
  ));
  if v_short_name = '' then
    v_short_name := 'CUSTOMER';
  elsif length(v_short_name)>12 and position(' ' in v_short_name)>0 then
    v_short_name := left(split_part(v_short_name,' ',1),10) || ' ' || left(split_part(v_short_name,' ',2),1);
  else
    v_short_name := left(v_short_name,12);
  end if;

  return v_prefix || '-' || to_char(v_date,'DDMMYY') || '-' ||
    lpad(v_seq::text,4,'0') || ' - ' || v_short_name;
end;
$function$;

revoke all on function private.next_monthly_quote_number(text,text,date) from public, anon;
grant execute on function private.next_monthly_quote_number(text,text,date) to authenticated;