CREATE OR REPLACE FUNCTION private.next_monthly_quote_number(p_department text, p_customer_name text, p_quote_date date DEFAULT CURRENT_DATE)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_prefix text := CASE upper(trim(coalesce(p_department,'')))
    WHEN 'PERSONAL' THEN 'PV'
    WHEN 'PV' THEN 'PV'
    WHEN 'EV' THEN 'EV'
    WHEN 'COMMERCIAL' THEN 'CV'
    WHEN 'CV' THEN 'CV'
    WHEN 'LMM' THEN 'LLM'
    WHEN 'LLM' THEN 'LLM'
    WHEN 'LV' THEN 'LLM'
    ELSE NULL
  END;
  v_date date := coalesce(p_quote_date, CURRENT_DATE);
  v_month text;
  v_seq bigint;
  v_short_name text;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF NOT private.has_permission('quotation_management','create') THEN
    RAISE EXCEPTION 'Quotation create permission required' USING ERRCODE = '42501';
  END IF;
  IF v_prefix IS NULL THEN
    RAISE EXCEPTION 'Invalid quotation department';
  END IF;

  v_month := to_char(v_date, 'YYYYMM');
  INSERT INTO private.quote_number_monthly_counters(month_key,last_value)
  VALUES (v_month,1)
  ON CONFLICT (month_key) DO UPDATE
    SET last_value = private.quote_number_monthly_counters.last_value + 1
  RETURNING last_value INTO v_seq;

  v_short_name := trim(regexp_replace(
    regexp_replace(upper(coalesce(p_customer_name,'')), '[^A-Z0-9 ]', '', 'g'),
    '[[:space:]]+', ' ', 'g'
  ));
  IF v_short_name = '' THEN
    v_short_name := 'CUSTOMER';
  ELSIF length(v_short_name) > 12 AND position(' ' in v_short_name) > 0 THEN
    v_short_name := left(split_part(v_short_name,' ',1),10) || ' ' || left(split_part(v_short_name,' ',2),1);
  ELSE
    v_short_name := left(v_short_name,12);
  END IF;

  RETURN v_short_name || ' - ' || v_prefix || '-' ||
    to_char(v_date,'DDMMYY') || '-' || lpad(v_seq::text,4,'0');
END;
$function$
